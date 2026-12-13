import { Router } from "express";
import { one, rows } from "../db.mjs";
import { authenticated } from "../security.mjs";
import { date, ensure, id } from "../validation.mjs";
import { reportScope, scope } from "./professor-scope.mjs";

const lectureScope = `${scope}, events AS (
 SELECT p.professor_id,p.professor_name,e.lecture_id,e.title,e.location,e.status,
        e.lecture_start_at,e.lecture_end_at
 FROM scoped p JOIN lecture_event e ON e.professor_id=p.professor_id
 WHERE (:lecture IS NULL OR e.lecture_id=:lecture)
 AND (:since IS NULL OR e.lecture_start_at>=TO_DATE(:since,'YYYY-MM-DD'))
 AND (:until IS NULL OR e.lecture_start_at<TO_DATE(:until,'YYYY-MM-DD')+1)
), participants AS (
 SELECT e.lecture_id,r.registration_id,r.participant_name,r.participant_type,
 CASE WHEN a.confirmation_status='CONFIRMED' THEN 'CONFIRMED'
      WHEN a.confirmation_status='PENDING' THEN 'PENDING'
      WHEN a.confirmation_status='REJECTED' THEN 'REJECTED'
      WHEN e.status='COMPLETED' OR (e.status<>'CANCELLED' AND e.lecture_end_at<CURRENT_TIMESTAMP)
      THEN 'ABSENT' ELSE 'WAITING' END attendance
 FROM events e JOIN lecture_registration r ON r.lecture_id=e.lecture_id
 LEFT JOIN lecture_attendance a ON a.lecture_id=e.lecture_id AND a.registration_id=r.registration_id
 WHERE r.status='REGISTERED'
), ratings AS (
 SELECT e.lecture_id,q.question_id,q.question_text,d.score
 FROM events e JOIN satisfaction_survey s ON s.lecture_id=e.lecture_id
 JOIN survey_response r ON r.survey_id=s.survey_id AND r.response_status='COMPLETED'
 JOIN survey_response_detail d ON d.response_id=r.response_id AND d.survey_id=s.survey_id
 JOIN survey_question q ON q.survey_id=s.survey_id AND q.question_id=d.question_id
 WHERE q.is_active='Y' AND q.question_type='SCORE' AND d.score IS NOT NULL
)`;

const lectureSql = `${lectureScope}
 SELECT e.*,NVL(a.applicants,0) applicants,NVL(a.confirmed,0) confirmed,NVL(a.absent,0) absent,
 NVL(s.points,0) points,NVL(s.answers,0) answers,ROUND(s.points/s.answers,2) satisfaction
 FROM events e LEFT JOIN (
 SELECT lecture_id,COUNT(*) applicants,COUNT(CASE WHEN attendance='CONFIRMED' THEN 1 END) confirmed,
 COUNT(CASE WHEN attendance IN ('ABSENT','REJECTED') THEN 1 END) absent
 FROM participants GROUP BY lecture_id) a ON a.lecture_id=e.lecture_id
 LEFT JOIN (SELECT lecture_id,SUM(score) points,COUNT(*) answers FROM ratings GROUP BY lecture_id) s
 ON s.lecture_id=e.lecture_id ORDER BY e.lecture_start_at DESC,e.lecture_id`;

const budgetSql = `${scope}
 SELECT p.professor_id,p.professor_name,j.project_name,b.project_budget_id,b.budget_name,b.budget_code,
 b.use_start_date,b.use_end_date,b.current_amount allocated,NVL(x.approved,0) approved
 FROM scoped p JOIN professor_project m ON m.professor_id=p.professor_id
 JOIN budget_project j ON j.project_id=m.project_id
 JOIN project_budget b ON b.project_id=j.project_id
 LEFT JOIN (SELECT project_budget_id,SUM(expense_amount) approved FROM expense
 WHERE status='APPROVED'
 AND (:since IS NULL OR expense_date>=TO_DATE(:since,'YYYY-MM-DD'))
 AND (:until IS NULL OR expense_date<TO_DATE(:until,'YYYY-MM-DD')+1)
 GROUP BY project_budget_id) x ON x.project_budget_id=b.project_budget_id
 WHERE b.deleted_at IS NULL AND (:budget IS NULL OR b.project_budget_id=:budget)
 AND (:since IS NULL OR b.use_end_date IS NULL OR b.use_end_date>=TO_DATE(:since,'YYYY-MM-DD'))
 AND (:until IS NULL OR b.use_start_date IS NULL OR b.use_start_date<TO_DATE(:until,'YYYY-MM-DD')+1)
 ORDER BY p.professor_id,j.project_name,b.project_budget_id`;

function ratio(n, d) {
  return d ? Number((n / d).toFixed(2)) : null;
}

// Fold independent rows once per professor. Shared projects are never summed across professors.
export function summarize(professors, lectures, budgets) {
  const map = new Map(
    professors.map((p) => [
      p.PROFESSOR_ID,
      {
        ...p,
        LECTURES: 0,
        APPLICANTS: 0,
        CONFIRMED: 0,
        ABSENT: 0,
        POINTS: 0,
        ANSWERS: 0,
        ALLOCATED: 0,
        APPROVED: 0,
      },
    ]),
  );
  for (const l of lectures) {
    const p = map.get(l.PROFESSOR_ID);
    if (!p || l.STATUS === "CANCELLED") continue;
    p.LECTURES++;
    for (const key of [
      "APPLICANTS",
      "CONFIRMED",
      "ABSENT",
      "POINTS",
      "ANSWERS",
    ])
      p[key] += l[key];
  }
  for (const b of budgets) {
    const p = map.get(b.PROFESSOR_ID);
    if (!p) continue;
    p.ALLOCATED += b.ALLOCATED;
    p.APPROVED += b.APPROVED;
  }
  return Array.from(map.values(), ({ POINTS, ANSWERS, ...p }) => ({
    ...p,
    SATISFACTION: ratio(POINTS, ANSWERS),
    RATE: ratio(100 * p.APPROVED, p.ALLOCATED),
  }));
}

export function professorDashboardRouter(db) {
  const r = Router();
  r.use(authenticated(db), (req, res, next) => {
    res.locals.scope = reportScope(req);
    next();
  });
  r.get("/", async (req, res) => {
    const binds = res.locals.scope;
    const since = req.query.from === undefined ? null : date(req.query.from);
    const until = req.query.to === undefined ? null : date(req.query.to);
    ensure(!since || !until || since <= until, 400, "조회 기간을 확인하세요.");
    res.json(
      await db.transaction(async (c) => {
        const professors = await rows(
          c,
          scope + " SELECT * FROM scoped ORDER BY professor_name,professor_id",
          binds,
        );
        ensure(
          !binds.prof || professors.length,
          403,
          "조회할 수 없는 교수입니다.",
        );
        const lectures = await rows(c, lectureSql, {
          ...binds,
          since,
          until,
          lecture: null,
        });
        const budgets = await rows(c, budgetSql, {
          ...binds,
          since,
          until,
          budget: null,
        });
        return {
          summary: summarize(professors, lectures, budgets),
          lectures,
          budgets,
        };
      }),
    );
  });
  r.get("/lectures/:id", async (req, res) => {
    const binds = {
      ...res.locals.scope,
      lecture: id(req.params.id),
      since: null,
      until: null,
    };
    res.json(
      await db.transaction(async (c) => {
        const lecture = await one(c, lectureSql, binds);
        ensure(lecture, 403, "담당 강연만 조회할 수 있습니다.");
        const participants = await rows(
          c,
          lectureScope + " SELECT * FROM participants ORDER BY registration_id",
          binds,
        );
        const ratings = await rows(
          c,
          lectureScope +
            ` SELECT question_id,question_text,COUNT(*) answers,ROUND(AVG(score),2) average_score
        FROM ratings GROUP BY question_id,question_text ORDER BY question_id`,
          binds,
        );
        return { lecture, participants, ratings };
      }),
    );
  });
  r.get("/budgets/:id", async (req, res) => {
    const budget = await db.transaction((c) =>
      one(c, budgetSql, {
        ...res.locals.scope,
        budget: id(req.params.id),
        since: null,
        until: null,
      }),
    );
    ensure(budget, 403, "담당 사업 예산만 조회할 수 있습니다.");
    res.json({ budget });
  });
  return r;
}
