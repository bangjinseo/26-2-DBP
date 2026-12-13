import { Router } from "express";
import { rows, one, outNumber } from "../db.mjs";
import { authenticated, permit, staff } from "../security.mjs";
import {
  id,
  text,
  email,
  choice,
  ensure,
  paging,
  pageResult,
} from "../validation.mjs";
function scope(user) {
  if (user.role === "STUDENT") {
    ensure(
      user.studentId && user.permissions.includes("STUDENT_SELF_READ"),
      403,
      "본인 학생정보 조회 권한이 없습니다.",
    );
    return user.userId;
  }
  ensure(
    ["ADMIN", "MASTER"].includes(user.role) &&
      user.permissions.includes("STUDENT_MANAGE_READ"),
    403,
    "학생 조회 권한이 없습니다.",
  );
  return null;
}
export function studentsRouter(db) {
  const r = Router();
  r.use(authenticated(db));
  r.get(
    "/codes",
    permit("STUDENT_SELF_READ", "STUDENT_MANAGE_READ"),
    async (req, res) =>
      res.json(
        await db.transaction(async (c) => ({
          statuses: await rows(
            c,
            "SELECT status_code,status_name FROM student_status_code WHERE is_active='Y' ORDER BY status_code",
          ),
          departments: await rows(
            c,
            "SELECT department_id,department_name FROM department WHERE is_active='Y' ORDER BY department_id",
          ),
        })),
      ),
  );
  r.get(
    "/",
    permit("STUDENT_SELF_READ", "STUDENT_MANAGE_READ"),
    async (req, res) => {
      const owner = scope(req.user);
      res.json(
        await db.transaction(async (c) =>
          pageResult(
            await rows(
              c,
              `SELECT * FROM v_student_profile WHERE (:owner IS NULL OR user_id=:owner) AND (:q IS NULL OR student_name LIKE '%'||:q||'%' OR student_no LIKE '%'||:q||'%') ORDER BY student_id OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY`,
              {
                owner,
                q:
                  typeof req.query.q === "string"
                    ? req.query.q.slice(0, 100)
                    : null,
                ...paging(req.query),
              },
            ),
          ),
        ),
      );
    },
  );
  r.get(
    "/change-requests",
    permit("STUDENT_SELF_READ", "STUDENT_MANAGE_READ"),
    async (req, res) => {
      const owner = scope(req.user);
      if (owner !== null) {
        if (req.query.view === "progress") {
          const { offset, limit } = paging(req.query);
          const [latest, ...history] = await db.transaction((c) =>
            rows(
              c,
              `WITH own_requests AS (
                SELECT q.request_id, q.requested_at, q.request_status, q.process_comment,
                       ROW_NUMBER() OVER (ORDER BY q.requested_at DESC, q.request_id DESC) AS request_position
                FROM student_change_request q
                JOIN student s ON s.student_id=q.student_id
                WHERE s.user_id=:owner
              )
              SELECT q.request_id, q.requested_at, q.request_status,
                     CASE WHEN q.request_position=1 AND q.request_status='REJECTED'
                          THEN q.process_comment END AS rejection_reason,
                     (SELECT LISTAGG(d.field_name, ',') WITHIN GROUP (ORDER BY d.detail_id)
                      FROM student_change_request_detail d
                      WHERE d.request_id=q.request_id) AS field_names
              FROM own_requests q
              WHERE q.request_position=1
                 OR q.request_position BETWEEN :history_start AND :history_end
              ORDER BY q.request_position`,
              { owner, history_start: offset + 2, history_end: offset + limit + 1 },
            ),
          );
          return res.json({ latest: latest ?? null, ...pageResult(history) });
        }
        const items = await db.transaction((c) =>
          rows(
            c,
            `SELECT q.request_status FROM student_change_request q
             JOIN student s ON s.student_id=q.student_id
             WHERE s.user_id=:owner
             ORDER BY q.requested_at DESC, q.request_id DESC FETCH FIRST 1 ROW ONLY`,
            { owner },
          ),
        );
        return res.json({ items, hasNext: false });
      }
      res.json(
        await db.transaction(async (c) =>
          pageResult(
            await rows(
              c,
              `SELECT q.*,s.student_name,s.student_no FROM student_change_request q JOIN student s ON s.student_id=q.student_id WHERE (:status IS NULL OR q.request_status=:status) ORDER BY q.request_id DESC OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY`,
              {
                status: req.query.status
                  ? choice(req.query.status, [
                      "PENDING",
                      "APPROVED",
                      "REJECTED",
                    ])
                  : null,
                ...paging(req.query),
              },
            ),
          ),
        ),
      );
    },
  );
  r.get(
    "/change-requests/:id",
    staff,
    permit("STUDENT_MANAGE_READ"),
    async (req, res) => {
      res.json(
        await db.transaction(async (c) => {
          const q = await one(
            c,
            "SELECT * FROM student_change_request WHERE request_id=:id",
            { id: id(req.params.id) },
          );
          ensure(q, 404, "요청이 없습니다.");
          return {
            request: q,
            items: await rows(
              c,
              "SELECT field_name,old_value,new_value FROM student_change_request_detail WHERE request_id=:id ORDER BY detail_id",
              { id: q.REQUEST_ID },
            ),
          };
        }),
      );
    },
  );
  r.patch(
    "/change-requests/:id",
    staff,
    permit("STUDENT_MANAGE"),
    async (req, res) => {
      const binds = {
        actor: req.user.userId,
        request: id(req.params.id),
        action: choice(req.body.action, ["APPROVED", "REJECTED"]),
        reason: text(req.body.reason, "처리 사유"),
      };
      await db.transaction((c) =>
        c.execute(
          "BEGIN student_topcit_workflow.process_student_change(:actor,:request,:action,:reason); END;",
          binds,
        ),
      );
      res.json({ message: "처리되었습니다." });
    },
  );
  r.get(
    "/:id",
    permit("STUDENT_SELF_READ", "STUDENT_MANAGE_READ"),
    async (req, res) => {
      const owner = scope(req.user);
      const studentId = id(req.params.id);
      res.json(
        await db.transaction(async (c) => {
          const student = await one(
            c,
            "SELECT * FROM v_student_profile WHERE student_id=:id AND (:owner IS NULL OR user_id=:owner)",
            { id: studentId, owner },
          );
          ensure(student, 404, "학생 정보가 없습니다.");
          return {
            student,
            history: await rows(
              c,
              "SELECT * FROM student_status_history WHERE student_id=:id ORDER BY change_date DESC,history_id DESC",
              { id: studentId },
            ),
          };
        }),
      );
    },
  );
  r.post(
    "/:id/change-requests",
    permit("STUDENT_CHANGE_REQUEST"),
    async (req, res) => {
      ensure(
        req.user.role === "STUDENT" && req.user.studentId === id(req.params.id),
        403,
        "본인 정보만 변경 요청할 수 있습니다.",
      );
      const b = req.body;
      const mobile = b.mobilePhone ? text(b.mobilePhone, "연락처", 20) : null;
      ensure(
        !mobile || /^[0-9+ -]{7,20}$/.test(mobile),
        400,
        "연락처 형식을 확인하세요.",
      );
      const mail = b.email ? email(b.email) : null;
      ensure(
        !mail || mail.length <= 100,
        400,
        "학생 이메일은 100자 이하입니다.",
      );
      const actor = req.user.userId;
      const student = req.user.studentId;
      const sms = b.smsYn ? choice(b.smsYn, ["Y", "N"]) : null;
      const result = await db.transaction(async (c) => {
        // A fresh count after acquiring the student row lock includes any preceding submission.
        const target = await one(
          c,
          "SELECT student_id FROM student WHERE student_id=:student AND user_id=:actor FOR UPDATE",
          { student, actor },
        );
        ensure(target, 403, "본인 정보만 변경 요청할 수 있습니다.");
        const { REQUEST_COUNT } = await one(
          c,
          `SELECT COUNT(*) AS request_count FROM student_change_request
           WHERE student_id=:student
             AND requested_at > CAST(SYSTIMESTAMP AS TIMESTAMP) - INTERVAL '14' DAY`,
          { student },
        );
        ensure(REQUEST_COUNT < 2, 429, "최근 14일 동안 변경 요청을 2회 신청했습니다.");
        return c.execute(
          "BEGIN student_topcit_workflow.request_student_change(:actor,:student,:mobile,:mail,:sms,:id); END;",
          { actor, student, mobile, mail, sms, id: outNumber() },
        );
      });
      res.status(201).json({ id: result.outBinds.id });
    },
  );
  r.patch("/:id/status", staff, permit("STUDENT_MANAGE"), async (req, res) => {
    await db.transaction((c) =>
      c.execute(
        "BEGIN student_topcit_workflow.change_student_status(:actor,:student,:status,:reason); END;",
        {
          actor: req.user.userId,
          student: id(req.params.id),
          status: text(req.body.status, "학적 상태", 20),
          reason: text(req.body.reason, "변경 사유"),
        },
      ),
    );
    res.json({ message: "학적상태와 이력이 저장되었습니다." });
  });
  return r;
}
