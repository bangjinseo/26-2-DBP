import { Router } from "express";
import { rows } from "../db.mjs";
import { authenticated, permit } from "../security.mjs";
import { paging, pageResult } from "../validation.mjs";
import { id, text } from "./operations-common.mjs";

export function mileageRouter(db) {
  const r = Router();
  r.use(["/mileage", "/mileage-applications", "/lectures"], authenticated(db));

  r.get("/mileage", permit("MILEAGE_READ", "MILEAGE_PROCESS"), async (req, res) => {
    const program = req.query.programId ? id(req.query.programId) : null;
    res.json(await db.transaction(async (c) => pageResult(await rows(c,
    `SELECT m.application_id,m.student_id,s.student_no,s.student_name,m.lecture_id,e.title lecture_title,
            m.applied_mileage,m.applied_at,m.status,c.earned_mileage,c.earned_at,c.status accrual_status
       FROM mileage_application m JOIN student s ON s.student_id=m.student_id
       LEFT JOIN lecture_event e ON e.lecture_id=m.lecture_id
       LEFT JOIN mileage_accrual c ON c.application_id=m.application_id
      WHERE (:status IS NULL OR m.status=:status)
        AND (:program IS NULL OR EXISTS(SELECT 1 FROM program p WHERE p.program_id=e.program_id AND (p.program_id=:program OR p.parent_program_id=:program)))
      ORDER BY m.applied_at DESC,m.application_id DESC
      OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY`,
    { status: req.query.status || null, program, ...paging(req.query) },
  ))));
  });

  r.post("/lectures/:id/create-mileage", permit("MILEAGE_PROCESS"), async (req, res) => {
    await db.transaction((c) => c.execute("BEGIN lecture_workflow.create_mileage(:actor,:lecture,:student); END;", {
      actor: req.user.userId, lecture: id(req.params.id), student: req.body.studentId ? id(req.body.studentId) : null,
    }));
    res.json({ message: "확정 출석자의 마일리지가 처리되었습니다." });
  });

  r.get("/lectures/:id/mileage", permit("MILEAGE_READ", "MILEAGE_PROCESS"), async (req, res) => {
    const mileageItems = await db.transaction((c) => rows(c,
      `SELECT e.lecture_id,e.title,a.attendance_id,a.student_id,s.student_no,s.student_name,
              ms.grant_mileage,m.application_id,m.status application_status,m.applied_mileage,m.applied_at,
              c.accrual_id,c.earned_mileage,c.earned_at,c.status accrual_status
         FROM lecture_attendance a JOIN lecture_event e ON e.lecture_id=a.lecture_id
         JOIN student s ON s.student_id=a.student_id
         LEFT JOIN mileage_standard ms ON ms.standard_id=e.mileage_standard_id
         LEFT JOIN mileage_application m ON m.lecture_id=e.lecture_id AND m.student_id=a.student_id
         LEFT JOIN mileage_accrual c ON c.application_id=m.application_id
        WHERE a.lecture_id=:lecture AND a.student_id IS NOT NULL AND a.confirmation_status='CONFIRMED'
        ORDER BY s.department_id,s.grade,s.student_no`, { lecture: id(req.params.id) },
    ));
    res.json({ mileageItems });
  });

  r.get("/lectures/:id/mileage/history", permit("MILEAGE_READ", "MILEAGE_PROCESS"), async (req, res) => {
    const history = await db.transaction((c) => rows(c,
      `SELECT h.process_history_id,h.application_id,h.old_status,h.process_status,h.processor_id,
              h.processed_at,h.process_comment,m.applied_mileage,m.lecture_id
         FROM mileage_process_history h JOIN mileage_application m ON m.application_id=h.application_id
        WHERE m.lecture_id=:lecture AND m.student_id=:student ORDER BY h.processed_at DESC`,
      { lecture: id(req.params.id), student: id(req.query.studentId) },
    ));
    res.json({ history });
  });

  r.post("/mileage-applications/:id/revoke", permit("MILEAGE_PROCESS"), async (req, res) => {
    await db.transaction((c) => c.execute("BEGIN pbl_workflow.process_mileage(:actor,:application,'REVOKED',:reason); END;", {
      actor: req.user.userId, application: id(req.params.id), reason: text(req.body.reason, "회수 사유"),
    }));
    res.json({ message: "마일리지가 회수되었습니다." });
  });
  return r;
}
