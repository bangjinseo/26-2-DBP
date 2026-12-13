import { Router } from "express";
import { rows, one, outNumber } from "../db.mjs";
import { authenticated, permit } from "../security.mjs";
import { paging, pageResult } from "../validation.mjs";
import { id, text, date, choice, ensure, optionalText, csvText } from "./operations-common.mjs";

async function resultReader(c, user, surveyId) {
  if (["ADMIN", "MASTER"].includes(user.role)) return;
  const allowed = await one(c,
    `SELECT COUNT(*) allowed FROM satisfaction_survey s JOIN lecture_event e ON e.lecture_id=s.lecture_id
      JOIN lecture_professor_user pu ON pu.professor_id=e.professor_id
      WHERE s.survey_id=:survey AND pu.user_id=:actor`,
    { survey: surveyId, actor: user.userId },
  );
  ensure(Number(allowed?.ALLOWED) === 1, 403, "담당 프로그램의 만족도 결과만 조회할 수 있습니다.");
}

export function surveysRouter(db) {
  const r = Router();
  r.use(["/surveys", "/survey-questions", "/survey-responses"], authenticated(db));

  r.get("/surveys", permit("SATISFACTION_RESPOND", "SATISFACTION_MANAGE", "SATISFACTION_RESULT_READ"), async (req, res) => {
    const q = optionalText(req.query.q, 100);
    const program = req.query.programId ? id(req.query.programId) : null;
    res.json(await db.transaction(async (c) => pageResult(await rows(c,
      `SELECT s.survey_id,s.program_id,s.lecture_id,s.survey_name,s.start_date,s.end_date,s.survey_status,
              s.created_by,p.detail_program_name program_name,COUNT(DISTINCT r.response_id) response_count
         FROM satisfaction_survey s JOIN program p ON p.program_id=s.program_id
         LEFT JOIN survey_response r ON r.survey_id=s.survey_id AND r.response_status='COMPLETED'
        WHERE (:status IS NULL OR s.survey_status=:status)
          AND (:program IS NULL OR s.program_id=:program OR EXISTS(SELECT 1 FROM program child WHERE child.program_id=s.program_id AND child.parent_program_id=:program))
          AND (:q IS NULL OR UPPER(s.survey_name) LIKE :like_q OR UPPER(p.detail_program_name) LIKE :like_q)
          AND (EXISTS(SELECT 1 FROM user_account u WHERE u.user_id=:actor AND u.user_type IN ('ADMIN','MASTER') AND u.is_active='Y')
               OR EXISTS(SELECT 1 FROM lecture_event e JOIN lecture_professor_user pu ON pu.professor_id=e.professor_id
                          WHERE e.lecture_id=s.lecture_id AND pu.user_id=:actor)
               OR (s.survey_status='OPEN' AND EXISTS(SELECT 1 FROM user_account u WHERE u.user_id=:actor AND u.user_type='STUDENT' AND u.is_active='Y')))
        GROUP BY s.survey_id,s.program_id,s.lecture_id,s.survey_name,s.start_date,s.end_date,s.survey_status,s.created_by,p.detail_program_name
        ORDER BY s.start_date DESC,s.survey_id DESC
        OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY`, {
        status: req.query.status ? choice(req.query.status, ["DRAFT", "OPEN", "CLOSED"]) : null,
        q, program, like_q: `%${(q || "").toUpperCase()}%`, actor: req.user.userId, ...paging(req.query),
      },
    ))));
  });

  r.post("/surveys", permit("SATISFACTION_MANAGE"), async (req, res) => {
    const result = await db.transaction(async (c) => {
      const created = await c.execute(
        "BEGIN satisfaction_workflow.create_survey(:actor,:program,:name,TO_DATE(:start_date,'YYYY-MM-DD'),TO_DATE(:end_date,'YYYY-MM-DD'),:out_id); END;", {
          actor: req.user.userId, program: id(req.body.programId), name: text(req.body.name, "조사명", 150),
          start_date: date(req.body.startDate), end_date: date(req.body.endDate), out_id: outNumber(),
        },
      );
      if (req.body.lectureId) {
        const linked = await c.execute("UPDATE satisfaction_survey SET lecture_id=:lecture WHERE survey_id=:survey AND program_id=:program", {
          lecture: id(req.body.lectureId), survey: created.outBinds.out_id, program: id(req.body.programId),
        });
        ensure(linked.rowsAffected === 1, 400, "강연과 프로그램이 일치하지 않습니다.");
      }
      return created;
    });
    res.status(201).json({ surveyId: result.outBinds.out_id });
  });

  r.patch("/surveys/:id", permit("SATISFACTION_MANAGE"), async (req, res) => {
    await db.transaction((c) => c.execute(
      "BEGIN lecture_survey_workflow.update_draft(:actor,:survey,:program,:lecture,:name,TO_DATE(:start_date,'YYYY-MM-DD'),TO_DATE(:end_date,'YYYY-MM-DD')); END;", {
        actor: req.user.userId, survey: id(req.params.id), program: id(req.body.programId),
        lecture: req.body.lectureId ? id(req.body.lectureId) : null, name: text(req.body.name, "조사명", 150),
        start_date: date(req.body.startDate), end_date: date(req.body.endDate),
      },
    ));
    res.json({ message: "작성 중인 조사가 수정되었습니다." });
  });

  r.get("/surveys/:id/questions", permit("SATISFACTION_RESPOND", "SATISFACTION_RESULT_READ", "SATISFACTION_MANAGE"), async (req, res) => {
    const survey = id(req.params.id);
    const questions = await db.transaction(async (c) => {
      if (req.user.role === "PROFESSOR") await resultReader(c, req.user, survey);
      return rows(c,
        "SELECT question_id,survey_id,question_order,question_text,question_type,is_required,is_active FROM survey_question WHERE survey_id=:survey ORDER BY question_order",
        { survey },
      );
    });
    res.json({ questions });
  });

  r.post("/surveys/:id/questions", permit("SATISFACTION_MANAGE"), async (req, res) => {
    const result = await db.transaction((c) => c.execute(
      "BEGIN satisfaction_workflow.add_question(:actor,:survey,:order_no,:question_text,:type,:required,:out_id); END;", {
        actor: req.user.userId, survey: id(req.params.id), order_no: id(req.body.questionOrder),
        question_text: text(req.body.questionText, "문항", 500), type: choice(req.body.questionType, ["SCORE", "TEXT"]),
        required: req.body.isRequired === false || req.body.isRequired === "false" ? "N" : "Y", out_id: outNumber(),
      },
    ));
    res.status(201).json({ questionId: result.outBinds.out_id });
  });

  r.patch("/survey-questions/:id", permit("SATISFACTION_MANAGE"), async (req, res) => {
    await db.transaction((c) => c.execute(
      "BEGIN satisfaction_workflow.update_question(:actor,:question,:order_no,:question_text,:type,:required); END;", {
        actor: req.user.userId, question: id(req.params.id), order_no: id(req.body.questionOrder),
        question_text: text(req.body.questionText, "문항", 500), type: choice(req.body.questionType, ["SCORE", "TEXT"]),
        required: req.body.isRequired === false || req.body.isRequired === "false" ? "N" : "Y",
      },
    ));
    res.json({ message: "문항이 수정되었습니다." });
  });

  r.delete("/survey-questions/:id", permit("SATISFACTION_MANAGE"), async (req, res) => {
    await db.transaction((c) => c.execute("BEGIN satisfaction_workflow.delete_question(:actor,:question); END;", {
      actor: req.user.userId, question: id(req.params.id),
    }));
    res.json({ message: "문항이 삭제되었습니다." });
  });

  r.post("/surveys/:id/status", permit("SATISFACTION_MANAGE"), async (req, res) => {
    await db.transaction((c) => c.execute("BEGIN satisfaction_workflow.set_survey_status(:actor,:survey,:status,:reason); END;", {
      actor: req.user.userId, survey: id(req.params.id), status: choice(req.body.status, ["OPEN", "CLOSED"]),
      reason: text(req.body.reason, "상태 변경 사유"),
    }));
    res.json({ message: "조사 상태가 변경되었습니다." });
  });

  r.post("/surveys/:id/copy", permit("SATISFACTION_MANAGE"), async (req, res) => {
    const surveyId = id(req.params.id);
    const copiedId = await db.transaction(async (c) => {
      const source = await one(c, "SELECT program_id,lecture_id,start_date,end_date FROM satisfaction_survey WHERE survey_id=:survey", { survey: surveyId });
      ensure(source, 404, "조사가 없습니다.");
      const created = await c.execute(
        "BEGIN satisfaction_workflow.create_survey(:actor,:program,:name,:start_date,:end_date,:out_id); END;", {
          actor: req.user.userId, program: source.PROGRAM_ID, name: text(req.body.name || "만족도 조사 사본", "조사명", 150),
          start_date: source.START_DATE, end_date: source.END_DATE, out_id: outNumber(),
        },
      );
      const target = created.outBinds.out_id;
      await c.execute("UPDATE satisfaction_survey SET lecture_id=:lecture WHERE survey_id=:survey", { lecture: source.LECTURE_ID, survey: target });
      const questions = await rows(c, "SELECT question_order,question_text,question_type,is_required FROM survey_question WHERE survey_id=:survey AND is_active='Y' ORDER BY question_order", { survey: surveyId });
      for (const q of questions) await c.execute(
        "BEGIN satisfaction_workflow.add_question(:actor,:survey,:order_no,:question_text,:type,:required,:out_id); END;", {
          actor: req.user.userId, survey: target, order_no: q.QUESTION_ORDER, question_text: q.QUESTION_TEXT,
          type: q.QUESTION_TYPE, required: q.IS_REQUIRED, out_id: outNumber(),
        },
      );
      return target;
    });
    res.status(201).json({ surveyId: copiedId });
  });

  r.get("/surveys/:id/results", permit("SATISFACTION_RESULT_READ", "SATISFACTION_MANAGE"), async (req, res) => {
    const survey = id(req.params.id);
    const results = await db.transaction(async (c) => {
      await resultReader(c, req.user, survey);
      return rows(c, "SELECT * FROM v_satisfaction_summary WHERE survey_id=:survey ORDER BY question_order", { survey });
    });
    if (String(req.query.format).toLowerCase() === "csv") {
      const headers = ["SURVEY_ID", "SURVEY_NAME", "PROGRAM_ID", "DETAIL_PROGRAM_NAME", "QUESTION_ID", "QUESTION_ORDER", "QUESTION_TEXT", "QUESTION_TYPE", "AVERAGE_SCORE", "RESPONSE_COUNT"];
      return res.type("text/csv").attachment(`survey-${survey}-results.csv`).send(csvText(headers, results));
    }
    res.json({ results });
  });

  r.post("/surveys/:id/responses", permit("SATISFACTION_RESPOND"), async (req, res) => {
    ensure(req.user.role === "STUDENT" && req.user.studentId, 403, "학생 본인만 응답할 수 있습니다.");
    const result = await db.transaction((c) => c.execute(
      "BEGIN satisfaction_workflow.start_response(:actor,:student,:survey,:out_id); END;",
      { actor: req.user.userId, student: req.user.studentId, survey: id(req.params.id), out_id: outNumber() },
    ));
    res.status(201).json({ responseId: result.outBinds.out_id });
  });

  r.post("/survey-responses/:id/answers", permit("SATISFACTION_RESPOND"), async (req, res) => {
    const score = req.body.score === null || req.body.score === undefined || req.body.score === "" ? null : Number(req.body.score);
    ensure(score === null || (Number.isInteger(score) && score >= 1 && score <= 5), 400, "만족도 점수는 1~5점입니다.");
    await db.transaction((c) => c.execute(
      "BEGIN satisfaction_workflow.answer_question(:actor,:response,:question,:score,:answer); END;", {
        actor: req.user.userId, response: id(req.params.id), question: id(req.body.questionId), score,
        answer: score === null ? text(req.body.answerText, "주관식 답변", 2000) : null,
      },
    ));
    res.json({ message: "답변이 저장되었습니다." });
  });

  r.post("/survey-responses/:id/complete", permit("SATISFACTION_RESPOND"), async (req, res) => {
    await db.transaction((c) => c.execute("BEGIN satisfaction_workflow.complete_response(:actor,:response); END;", {
      actor: req.user.userId, response: id(req.params.id),
    }));
    res.json({ message: "응답이 제출되었습니다." });
  });
  return r;
}
