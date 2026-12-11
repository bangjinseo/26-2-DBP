import { Router } from "express";
import { rows, one, audit } from "../db.mjs";
import {
  authenticated,
  permit,
  master,
  revoke,
  loadUser,
} from "../security.mjs";
import {
  id,
  text,
  choice,
  ensure,
  paging,
  pageResult,
} from "../validation.mjs";
export function adminRouter(db) {
  const r = Router();
  r.use(authenticated(db), master, permit("USER_MANAGE"));
  r.get("/signup-requests", async (req, res) =>
    res.json(
      await db.transaction(async (c) =>
        pageResult(
          await rows(
            c,
            `SELECT q.request_id,q.display_name,q.requested_role,q.request_status,q.requested_at,q.process_comment,u.login_id,u.email,s.student_no FROM signup_request q JOIN user_account u ON u.user_id=q.user_id LEFT JOIN student s ON s.student_id=q.student_id WHERE (:status IS NULL OR q.request_status=:status) ORDER BY q.request_id DESC OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY`,
            {
              status: req.query.status
                ? choice(req.query.status, ["PENDING", "APPROVED", "REJECTED"])
                : null,
              ...paging(req.query),
            },
          ),
        ),
      ),
    ),
  );
  for (const [action, status, account] of [
    ["approve", "APPROVED", "ACTIVE"],
    ["reject", "REJECTED", "REJECTED"],
  ])
    r.patch(`/signup-requests/:id/${action}`, async (req, res) => {
      const requestId = id(req.params.id),
        reason = text(req.body.reason, "처리 사유");
      await db.transaction(async (c) => {
        const q = await one(
          c,
          "SELECT * FROM signup_request WHERE request_id=:id FOR UPDATE",
          { id: requestId },
        );
        ensure(q, 404, "가입 신청이 없습니다.");
        ensure(q.REQUEST_STATUS === "PENDING", 409, "이미 처리된 신청입니다.");
        await c.execute(
          `UPDATE user_account SET account_status=:status,updated_at=SYSTIMESTAMP WHERE user_id=:id`,
          { status: account, id: q.USER_ID },
        );
        if (action === "approve" && q.STUDENT_ID) {
          const s = await one(
            c,
            "SELECT user_id FROM student WHERE student_id=:sid FOR UPDATE",
            { sid: q.STUDENT_ID },
          );
          ensure(s, 404, "연결할 학생 정보가 없습니다.");
          await c.execute(
            "UPDATE student SET user_id=:newUser WHERE student_id=:sid",
            { newUser: q.USER_ID, sid: q.STUDENT_ID },
          );
          await revoke(c, s.USER_ID);
          await audit(
            c,
            req.user.userId,
            "STUDENT",
            q.STUDENT_ID,
            "ACCOUNT_LINK",
            String(s.USER_ID),
            String(q.USER_ID),
            reason,
          );
        }
        await c.execute(
          `UPDATE signup_request SET request_status=:status,processor_id=:actor,processed_at=SYSTIMESTAMP,process_comment=:reason WHERE request_id=:id`,
          { status, actor: req.user.userId, reason, id: requestId },
        );
        await audit(
          c,
          req.user.userId,
          "SIGNUP_REQUEST",
          requestId,
          action.toUpperCase(),
          "PENDING",
          status,
          reason,
        );
      });
      res.json({ message: "처리되었습니다." });
    });
  r.get("/users", async (req, res) =>
    res.json(
      await db.transaction(async (c) =>
        pageResult(
          await rows(
            c,
            `SELECT user_id,login_id,email,user_type,account_status,last_login_at,created_at FROM user_account WHERE (:q IS NULL OR LOWER(login_id) LIKE '%'||LOWER(:q)||'%' OR LOWER(email) LIKE '%'||LOWER(:q)||'%') ORDER BY user_id OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY`,
            {
              q:
                typeof req.query.q === "string"
                  ? req.query.q.slice(0, 100)
                  : null,
              ...paging(req.query),
            },
          ),
        ),
      ),
    ),
  );
  for (const kind of ["status", "role"])
    r.patch(`/users/:id/${kind}`, async (req, res) => {
      const target = id(req.params.id),
        reason = text(req.body.reason, "변경 사유");
      ensure(
        target !== req.user.userId,
        409,
        "자신의 상태·역할은 변경할 수 없습니다.",
      );
      const value =
        kind === "status"
          ? choice(req.body.status, ["ACTIVE", "SUSPENDED"])
          : choice(req.body.role, ["ADMIN", "PROFESSOR"]);
      await db.transaction(async (c) => {
        const u = await one(
          c,
          "SELECT user_type,account_status FROM user_account WHERE user_id=:id FOR UPDATE",
          { id: target },
        );
        ensure(u, 404, "계정이 없습니다.");
        ensure(
          u.USER_TYPE !== "MASTER",
          403,
          "마스터 계정은 운영자 CLI로 관리합니다.",
        );
        ensure(
          !["PENDING", "REJECTED"].includes(u.ACCOUNT_STATUS),
          409,
          "가입 승인 절차를 먼저 완료하세요.",
        );
        const old = kind === "status" ? u.ACCOUNT_STATUS : u.USER_TYPE;
        ensure(old !== value, 409, "기존 값과 같습니다.");
        if (kind === "role") {
          ensure(
            u.USER_TYPE !== "STUDENT",
            409,
            "학생 연결 계정의 역할은 변경할 수 없습니다.",
          );
          const role = await one(
            c,
            `SELECT role_id FROM role WHERE role_code=:role AND is_active='Y'`,
            { role: value },
          );
          ensure(role, 400, "활성 역할이 아닙니다.");
          await c.execute(
            "UPDATE user_account SET role_id=:roleId,user_type=:value,updated_at=SYSTIMESTAMP WHERE user_id=:id",
            { roleId: role.ROLE_ID, value, id: target },
          );
        } else
          await c.execute(
            "UPDATE user_account SET account_status=:value,updated_at=SYSTIMESTAMP WHERE user_id=:id",
            { value, id: target },
          );
        await revoke(c, target);
        await audit(
          c,
          req.user.userId,
          "USER_ACCOUNT",
          target,
          kind.toUpperCase(),
          old,
          value,
          reason,
        );
      });
      res.json({ message: "변경되었습니다. 기존 세션이 종료됩니다." });
    });
  return r;
}
