import express from "express";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { rateLimit } from "express-rate-limit";
import { originGuard } from "./security.mjs";
import { authRouter } from "./modules/auth.mjs";
import { adminRouter } from "./modules/admin.mjs";
import { studentsRouter } from "./modules/students.mjs";
import { topcitRouter } from "./modules/topcit.mjs";
import { budgetsRouter, budgetActionsRouter } from "./modules/budgets.mjs";
import { publicLecturesRouter, lecturesRouter } from "./modules/lectures.mjs";
import { mileageRouter } from "./modules/mileage.mjs";
import { surveysRouter } from "./modules/surveys.mjs";
import { professorDashboardRouter } from "./modules/professor-dashboard.mjs";
import { lectureRequestsRouter } from "./modules/lecture-requests.mjs";
export function createApp({
  db,
  origin = "https://localhost:5173",
  sendReset = null,
  rateLimits = true,
}) {
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet(), express.json({ limit: "16kb" }), cookieParser());
  app.use((req, res, next) => {
    if (
      ["POST", "PATCH", "PUT"].includes(req.method) &&
      (!req.body || typeof req.body !== "object" || Array.isArray(req.body))
    )
      return res.status(400).json({ error: "JSON 객체가 필요합니다." });
    next();
  });
  app.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.use("/api", originGuard(origin));
  if (rateLimits) {
    app.use(
      "/api",
      rateLimit({
        windowMs: 60000,
        limit: 180,
        standardHeaders: "draft-8",
        legacyHeaders: false,
        message: { error: "요청이 너무 많습니다. 잠시 후 시도하세요." },
      }),
    );
    app.use(
      [
        "/api/auth/login",
        "/api/auth/register",
        "/api/auth/forgot-password",
        "/api/auth/reset-password",
        "/api/auth/change-password",
      ],
      rateLimit({
        windowMs: 15 * 60000,
        limit: 30,
        standardHeaders: "draft-8",
        legacyHeaders: false,
        message: { error: "인증 요청이 너무 많습니다. 잠시 후 시도하세요." },
      }),
    );
  }
  app.get("/api/health", async (req, res) => {
    await db.transaction((c) => c.execute("SELECT 1 FROM dual"));
    res.json({ status: "ok" });
  });
  app.use("/api/auth", authRouter(db, sendReset));
  app.use("/api/professor-dashboard", professorDashboardRouter(db));
  app.use("/api/lecture-requests", lectureRequestsRouter(db));
  app.use("/api/admin/lecture-requests", lectureRequestsRouter(db, true));
  // Public lecture routes still pass the origin guard. If a session cookie is
  // supplied it is verified and used for ownership checks; actor IDs are never
  // accepted from request bodies or headers.
  app.use("/api", publicLecturesRouter(db));
  app.use("/api/admin", adminRouter(db));
  app.use("/api/students", studentsRouter(db));
  app.use("/api/topcit", topcitRouter(db));
  app.use("/api/budgets", budgetsRouter(db));
  app.use("/api/budget", budgetsRouter(db));
  app.use("/api", budgetActionsRouter(db));
  app.use("/api", lecturesRouter(db));
  app.use("/api", mileageRouter(db));
  app.use("/api", surveysRouter(db));
  app.use((req, res) =>
    res.status(404).json({ error: "요청한 API가 없습니다." }),
  );
  app.use((err, req, res, next) => {
    let status = err.status || 500,
      message = err.status ? err.message : "요청 처리 중 오류가 발생했습니다.";
    if (err.errorNum === 1) {
      status = 409;
      message = "이미 등록된 계정·이메일 또는 학생/회차 점수입니다.";
    } else if (err.errorNum === 1403) {
      status = 404;
      message = "대상 데이터가 없습니다.";
    } else if ([20001, 20051].includes(err.errorNum)) {
      status = 403;
      message = "업무 접근 권한이 없습니다.";
    } else if (err.errorNum >= 20002 && err.errorNum <= 20059) {
      status = 409;
      message =
        "업무 조건을 확인하세요. 이미 처리되었거나 변경 내용이 현재 정보와 충돌합니다.";
    } else if ([2290, 2291, 12899, 1400].includes(err.errorNum)) {
      status = 400;
      message = "입력값 또는 참조 데이터가 유효하지 않습니다.";
    }
    if (err.type === "entity.parse.failed") {
      status = 400;
      message = "올바른 JSON을 입력하세요.";
    }
    // Never log request bodies, cookies, SQL binds, passwords or tokens.
    if (status >= 500)
      console.error("API failure", err.code || "INTERNAL_ERROR");
    res.status(status).json({ error: message });
  });
  return app;
}
