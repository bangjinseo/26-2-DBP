import { Router } from "express";
import { rows, outNumber } from "../db.mjs";
import { authenticated, permit, staff } from "../security.mjs";
import {
  id,
  text,
  score,
  date,
  ensure,
  paging,
  pageResult,
} from "../validation.mjs";
export function topcitRouter(db) {
  const r = Router();
  r.use(authenticated(db));
  const read = (req, res, next) => {
    const own = req.user.role === "STUDENT";
    ensure(
      (own && req.user.permissions.includes("TOPCIT_SELF_READ")) ||
        (["ADMIN", "MASTER"].includes(req.user.role) &&
          req.user.permissions.includes("TOPCIT_MANAGE_READ")),
      403,
      "TOPCIT 조회 권한이 없습니다.",
    );
    next();
  };
  function filters(req) {
    const own = req.user.role === "STUDENT";
    ensure(
      own || ["ADMIN", "MASTER"].includes(req.user.role),
      403,
      "TOPCIT 조회 권한이 없습니다.",
    );
    ensure(!own || req.user.studentId, 403, "연결된 학생이 없습니다.");
    return {
      owner: own ? req.user.userId : null,
      round: req.query.roundId ? id(req.query.roundId) : null,
      department: req.query.departmentId ? id(req.query.departmentId) : null,
      grade: req.query.grade ? id(req.query.grade) : null,
    };
  }
  r.get("/rounds", read, async (req, res) =>
    res.json(
      await db.transaction(async (c) =>
        pageResult(
          await rows(
            c,
            "SELECT * FROM topcit_round ORDER BY exam_date DESC,round_id DESC OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY",
            paging(req.query),
          ),
        ),
      ),
    ),
  );
  r.post("/rounds", staff, permit("TOPCIT_MANAGE"), async (req, res) => {
    const result = await db.transaction((c) =>
      c.execute(
        "BEGIN student_topcit_workflow.create_topcit_round(:actor,:name,TO_DATE(:exam_date,'YYYY-MM-DD'),:id); END;",
        {
          actor: req.user.userId,
          name: text(req.body.name, "회차명", 100),
          exam_date: date(req.body.examDate),
          id: outNumber(),
        },
      ),
    );
    res.status(201).json({ id: result.outBinds.id });
  });
  r.get("/scores", read, async (req, res) =>
    res.json(
      await db.transaction(async (c) =>
        pageResult(
          await rows(
            c,
            `SELECT t.*,s.student_name,s.student_no,s.department_id,s.grade,d.department_name FROM v_topcit_score_change t JOIN student s ON s.student_id=t.student_id JOIN department d ON d.department_id=s.department_id WHERE (:owner IS NULL OR s.user_id=:owner) AND (:round IS NULL OR t.round_id=:round) AND (:department IS NULL OR s.department_id=:department) AND (:grade IS NULL OR s.grade=:grade) ORDER BY t.exam_date DESC,t.score_id DESC OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY`,
            { ...filters(req), ...paging(req.query) },
          ),
        ),
      ),
    ),
  );
  r.post("/scores", staff, permit("TOPCIT_MANAGE"), async (req, res) => {
    const result = await db.transaction((c) =>
      c.execute(
        "BEGIN student_topcit_workflow.register_topcit_score(:actor,:student,:round,:score,:remark,:id); END;",
        {
          actor: req.user.userId,
          student: id(req.body.studentId),
          round: id(req.body.roundId),
          score: score(req.body.score),
          remark: text(req.body.remark, "등록 사유"),
          id: outNumber(),
        },
      ),
    );
    res.status(201).json({ id: result.outBinds.id });
  });
  r.patch("/scores/:id", staff, permit("TOPCIT_MANAGE"), async (req, res) => {
    await db.transaction((c) =>
      c.execute(
        "BEGIN student_topcit_workflow.update_topcit_score(:actor,:id,:score,:remark); END;",
        {
          actor: req.user.userId,
          id: id(req.params.id),
          score: score(req.body.score),
          remark: text(req.body.remark, "수정 사유"),
        },
      ),
    );
    res.json({ message: "점수가 수정되었습니다." });
  });
  r.get("/summary", staff, permit("TOPCIT_MANAGE_READ"), async (req, res) =>
    res.json(
      await db.transaction(async (c) =>
        pageResult(
          await rows(
            c,
            `SELECT tr.round_id,tr.round_name,d.department_id,d.department_name,s.grade,COUNT(*) student_count,ROUND(AVG(t.total_score),2) average_score,MIN(t.total_score) min_score,MAX(t.total_score) max_score FROM topcit_score t JOIN topcit_round tr ON tr.round_id=t.round_id JOIN student s ON s.student_id=t.student_id JOIN department d ON d.department_id=s.department_id WHERE (:round IS NULL OR t.round_id=:round) AND (:department IS NULL OR s.department_id=:department) AND (:grade IS NULL OR s.grade=:grade) GROUP BY tr.round_id,tr.round_name,d.department_id,d.department_name,s.grade ORDER BY tr.round_id DESC,d.department_id,s.grade OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY`,
            {
              round: req.query.roundId ? id(req.query.roundId) : null,
              department: req.query.departmentId
                ? id(req.query.departmentId)
                : null,
              grade: req.query.grade ? id(req.query.grade) : null,
              ...paging(req.query),
            },
          ),
        ),
      ),
    ),
  );
  return r;
}
