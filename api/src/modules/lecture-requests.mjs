import { Router } from "express";
import { rows, one, outNumber, audit } from "../db.mjs";
import { authenticated, permit, staff } from "../security.mjs";
import { defaultProgramMileage } from "./program-mileage.mjs";
import {
  choice,
  date,
  ensure,
  id,
  optionalText,
  text,
} from "./operations-common.mjs";

const states = ["DRAFT", "PENDING", "REJECTED", "APPROVED", "CANCELLED"];
const profileSql = `SELECT p.professor_id,p.name professor_name,p.affiliation
 FROM lecture_professor_user u JOIN professor p ON p.professor_id=u.professor_id
 WHERE u.user_id=:actor AND p.is_active='Y'`;
const budgetSql = `SELECT b.project_budget_id,b.project_name,b.budget_name,b.adjustable_balance available_amount
 FROM v_budget_management b JOIN professor_project m ON m.project_id=b.project_id
 JOIN budget_project j ON j.project_id=b.project_id
 WHERE m.professor_id=:prof AND b.status='CONFIRMED' AND j.status='ACTIVE'`;

async function profile(c, actor) {
  const matches = await rows(c, profileSql, { actor });
  ensure(
    matches.length === 1,
    403,
    "관리자에게 교수 계정 연결을 확인해 달라고 요청하세요.",
  );
  return matches[0];
}
async function checkBudget(c, prof, budget) {
  if (budget != null)
    ensure(
      await one(c, budgetSql + " AND b.project_budget_id=:budget", {
        prof,
        budget,
      }),
      403,
      "담당 사업의 사용 가능한 예산만 선택하세요.",
    );
}
function localTime(v) {
  if (!v) return null;
  ensure(
    typeof v === "string" &&
      /^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d$/.test(v),
    400,
    "희망 일시를 확인하세요.",
  );
  date(v.slice(0, 10));
  return v;
}
const optionalId = (v) => (v == null || v === "" ? null : id(v));
function fields(body) {
  const amount = body.requestedAmount ?? 0;
  ensure(
    Number.isSafeInteger(amount) && amount >= 0 && amount <= 9999999999999,
    400,
    "예산은 0 이상의 정수로 입력하세요.",
  );
  const values = {
    operating_mode: choice(body.operatingMode || "EXISTING", ["EXISTING", "INDEPENDENT"]),
    program_id: optionalId(body.programId),
    program_category_code: optionalText(body.programCategoryCode, 30),
    title: text(body.title, "강연명", 150),
    lecturer_name: optionalText(body.lecturerName, 100),
    description: optionalText(body.description, 1000),
    start_at: localTime(body.startAt),
    end_at: localTime(body.endAt),
    location: optionalText(body.location, 200),
    capacity: optionalId(body.capacity),
    project_budget_id: optionalId(body.projectBudgetId),
    requested_amount: amount,
    budget_purpose: optionalText(body.budgetPurpose),
    notes: optionalText(body.notes),
  };
  ensure(values.operating_mode === "EXISTING" ? values.program_category_code === null : values.program_id === null,
    400, "강연 운영 형태와 프로그램 연결을 확인하세요.");
  ensure(values.capacity <= 999999, 400, "정원은 999999명 이하입니다.");
  ensure(
    !values.start_at || !values.end_at || values.start_at < values.end_at,
    400,
    "종료 일시는 시작 일시 이후여야 합니다.",
  );
  return values;
}
function complete(v) {
  ensure(
    ((v.OPERATING_MODE || "EXISTING") === "EXISTING" ? v.PROGRAM_ID : v.PROGRAM_CATEGORY_CODE) &&
      v.LECTURER_NAME &&
      v.DESCRIPTION &&
      v.START_AT &&
      v.END_AT &&
      v.LOCATION &&
      v.CAPACITY,
    400,
    "운영 형태, 강연자, 상세 내용, 일시, 장소와 정원을 확인하세요.",
  );
  ensure(
    !v.REQUESTED_AMOUNT || (v.PROJECT_BUDGET_ID && v.BUDGET_PURPOSE),
    400,
    "요청 금액이 있으면 담당 예산과 사용 목적이 필요합니다.",
  );
}

// SQL identifiers come only from this fixed server-side list.
const columns = [
  "operating_mode",
  "program_id",
  "program_category_code",
  "title",
  "lecturer_name",
  "description",
  "start_at",
  "end_at",
  "location",
  "capacity",
  "project_budget_id",
  "requested_amount",
  "budget_purpose",
  "notes",
];
const bind = (k) =>
  ["start_at", "end_at"].includes(k)
    ? `TO_TIMESTAMP(:${k},'YYYY-MM-DD"T"HH24:MI')`
    : ":" + k;
const selectSql = `SELECT r.*,p.name professor_name,p.affiliation,g.detail_program_name program_name,t.category_name program_category_name,
 TO_CHAR(r.start_at,'YYYY-MM-DD"T"HH24:MI') start_input,TO_CHAR(r.end_at,'YYYY-MM-DD"T"HH24:MI') end_input,
 b.project_name,b.budget_name,b.adjustable_balance available_amount
 FROM lecture_request r JOIN professor p ON p.professor_id=r.professor_id
 LEFT JOIN program g ON g.program_id=r.program_id
 LEFT JOIN program_type t ON t.category_code=r.program_category_code
 LEFT JOIN v_budget_management b ON b.project_budget_id=r.project_budget_id AND EXISTS
 (SELECT 1 FROM professor_project m WHERE m.project_id=b.project_id AND m.professor_id=r.professor_id)`;
const visible = (review) =>
  review
    ? "r.status<>'DRAFT' AND r.submitted_at IS NOT NULL"
    : "r.requester_id=:actor AND EXISTS (SELECT 1 FROM lecture_professor_user u WHERE u.user_id=:actor AND u.professor_id=r.professor_id)";
const owner = (review, actor) => (review ? {} : { actor });

async function history(c, actor, rid, action, prev, next, reason = null) {
  await c.execute(
    `INSERT INTO lecture_request_history(request_id,actor_id,action_type,old_status,new_status,reason)
 VALUES(:rid,:actor,:action,:prev,:newState,:reason)`,
    { rid, actor, action, prev, newState: next, reason },
  );
  await audit(c, actor, "LECTURE_REQUEST", rid, action, prev, next, reason);
}
async function lock(c, req, review) {
  const rid = id(req.params.id);
  const r = await one(
    c,
    `SELECT r.* FROM lecture_request r WHERE r.request_id=:rid AND ${visible(review)} FOR UPDATE OF r.status`,
    { rid, ...owner(review, req.user.userId) },
  );
  ensure(r, 403, "조회하거나 처리할 수 없는 신청입니다.");
  ensure(
    r.REVISION === id(req.body.revision),
    409,
    "신청이 변경되었습니다. 다시 조회하세요.",
  );
  return r;
}
async function save(c, req, creating) {
  const actor = req.user.userId;
  const p = await profile(c, actor);
  const previous = creating ? null : await lock(c, req, false);
  ensure(
    !previous || ["DRAFT", "PENDING", "REJECTED"].includes(previous.STATUS),
    409,
    "수정할 수 없는 신청입니다.",
  );
  const values = fields(req.body);
  if (values.operating_mode === "INDEPENDENT")
    ensure(await one(c, "SELECT category_code FROM program_type WHERE category_code=:code AND is_active='Y'", { code: values.program_category_code }), 400, "사용할 수 없는 프로그램 유형입니다.");
  if (previous?.STATUS === "PENDING" || req.body.submit === true)
    complete(
      Object.fromEntries(
        Object.entries(values).map(([key, value]) => [
          key.toUpperCase(),
          value,
        ]),
      ),
    );
  await checkBudget(c, p.PROFESSOR_ID, values.project_budget_id);
  let rid = previous?.REQUEST_ID;
  if (creating) {
    const result = await c.execute(
      `INSERT INTO lecture_request(professor_id,requester_id,${columns.join(",")})
 VALUES(:prof,:actor,${columns.map(bind).join(",")}) RETURNING request_id INTO :out_id`,
      { prof: p.PROFESSOR_ID, actor, ...values, out_id: outNumber() },
    );
    rid = result.outBinds.out_id[0];
  } else {
    await c.execute(
      `UPDATE lecture_request SET ${columns.map((k) => k + "=" + bind(k)).join(",")},revision=revision+1 WHERE request_id=:rid`,
      { ...values, rid },
    );
  }
  const state = previous?.STATUS ?? "DRAFT";
  await history(
    c,
    actor,
    rid,
    creating ? "CREATE" : "EDIT",
    previous?.STATUS ?? null,
    state,
  );
  const current = await one(
    c,
    "SELECT * FROM lecture_request WHERE request_id=:rid",
    { rid },
  );
  if (req.body.submit === true && state !== "PENDING")
    return transition(
      c,
      actor,
      current,
      state === "REJECTED" ? "resubmit" : "submit",
    );
  return { requestId: rid, revision: current.REVISION, status: state };
}

async function transition(c, actor, r, action, reason = null) {
  const rid = r.REQUEST_ID;
  const rules = {
    submit: [["DRAFT"], "PENDING"],
    resubmit: [["REJECTED"], "PENDING"],
    cancel: [["DRAFT", "PENDING", "REJECTED"], "CANCELLED"],
    approve: [["PENDING"], "APPROVED"],
    reject: [["PENDING"], "REJECTED"],
  };
  const [allowed, next] = rules[action];
  ensure(
    allowed.includes(r.STATUS),
    409,
    "현재 상태에서는 처리할 수 없습니다.",
  );
  let lecture = null;
  if (next === "PENDING" || next === "APPROVED") {
    complete(r);
    const professor = await profile(c, r.REQUESTER_ID);
    ensure(
      professor.PROFESSOR_ID === r.PROFESSOR_ID,
      403,
      "신청 교수 연결을 확인하세요.",
    );
    await checkBudget(c, r.PROFESSOR_ID, r.PROJECT_BUDGET_ID);
  }
  if (next === "APPROVED") {
    // Use the locked row for the approved content, never the reviewer's payload.
    const result = await c.execute(
      `DECLARE v lecture_request%ROWTYPE; l_id NUMBER; p_id NUMBER; v_org professor.affiliation%TYPE; v_standard NUMBER;
 BEGIN
 SELECT * INTO v FROM lecture_request WHERE request_id=:rid;
 IF v.operating_mode='INDEPENDENT' THEN
   SELECT affiliation INTO v_org FROM professor WHERE professor_id=v.professor_id;
   INSERT INTO program(program_id,program_type,detail_program_name,program_date,host_org,program_category_code,
     operating_form,operating_start_date,operating_end_date,manager_name,description,program_status)
   VALUES(program_seq.NEXTVAL,v.program_category_code,v.title,TRUNC(CAST(v.start_at AS DATE)),v_org,
     v.program_category_code,'SINGLE',TRUNC(CAST(v.start_at AS DATE)),TRUNC(CAST(v.end_at AS DATE)),v.lecturer_name,v.description,'PLANNED')
   RETURNING program_id INTO p_id;
   INSERT INTO mileage_standard(standard_id,program_id,participation_award_type,grant_mileage)
   VALUES(program_mileage_standard_seq.NEXTVAL,p_id,'PARTICIPATION',:points)
   RETURNING standard_id INTO v_standard;
 ELSE p_id:=v.program_id;
   SELECT MAX(standard_id) INTO v_standard FROM mileage_standard
    WHERE program_id=p_id AND participation_award_type='PARTICIPATION';
 END IF;
 lecture_workflow.create_lecture(:actor,p_id,v.title,v.lecturer_name,v.location,v.start_at,v.end_at,v.capacity,v_standard,l_id);
 lecture_workflow.assign_professor(:actor,l_id,v.professor_id,v.requester_id);
 :program_id:=p_id;
 :out_id:=l_id;
 END;`,
      { rid, actor, points: defaultProgramMileage(r.PROGRAM_CATEGORY_CODE), program_id: outNumber(), out_id: outNumber() },
    );
    lecture = result.outBinds.out_id;
    r.PROGRAM_ID = result.outBinds.program_id;
    if (r.OPERATING_MODE === "INDEPENDENT")
      await audit(c, actor, "PROGRAM", r.PROGRAM_ID, "CREATE", null, r.TITLE, "Independent lecture program approved");
  }
  await c.execute(
    `UPDATE lecture_request SET status=:newState,revision=revision+1,
 submitted_at=CASE WHEN :newState='PENDING' THEN LOCALTIMESTAMP ELSE submitted_at END,
 reviewed_by=CASE WHEN :newState IN ('APPROVED','REJECTED') THEN :actor END,
 reviewed_at=CASE WHEN :newState IN ('APPROVED','REJECTED') THEN LOCALTIMESTAMP END,
 rejection_reason=:reason,lecture_id=:lecture,program_id=NVL(:program,program_id) WHERE request_id=:rid`,
    { newState: next, actor, reason, lecture, program: next === "APPROVED" ? r.PROGRAM_ID : null, rid },
  );
  await history(c, actor, rid, action.toUpperCase(), r.STATUS, next, reason);
  return {
    requestId: rid,
    revision: r.REVISION + 1,
    status: next,
    lectureId: lecture,
  };
}

export function lectureRequestsRouter(db, review = false) {
  const r = Router();
  r.use(authenticated(db));
  if (review) r.use(staff, permit("LECTURE_REQUEST_REVIEW"));
  else
    r.use((req, res, next) => {
      ensure(req.user.role === "PROFESSOR", 403, "교수 전용 기능입니다.");
      next();
    }, permit("LECTURE_REQUEST_SELF_READ"));
  r.get(review ? "/" : "/my", async (req, res) => {
    const q = req.query,
      actor = req.user.userId;
    const filter = {
      ...owner(review, actor),
      keyword: optionalText(q.q, 100),
      dept: optionalText(q.department, 100),
      program: optionalId(q.programId),
      state: q.status ? choice(q.status, states) : null,
      since: q.from ? date(q.from) : null,
      until: q.to ? date(q.to) : null,
    };
    ensure(
      !filter.since || !filter.until || filter.since <= filter.until,
      400,
      "신청 기간을 확인하세요.",
    );
    res.json(
      await db.transaction(async (c) => {
        const professor = review ? null : await profile(c, actor);
        const programs = await rows(
          c,
          "SELECT program_id,detail_program_name program_name FROM program ORDER BY detail_program_name",
        );
        const programTypes = await rows(c,
          "SELECT category_code,category_name FROM program_type WHERE is_active='Y' ORDER BY sort_order,category_code");
        const budgets = review
          ? []
          : await rows(c, budgetSql, { prof: professor.PROFESSOR_ID });
        const items = await rows(
          c,
          `${selectSql} WHERE ${visible(review)}
 AND (:keyword IS NULL OR INSTR(UPPER(p.name),UPPER(:keyword))>0 OR INSTR(UPPER(r.title),UPPER(:keyword))>0)
 AND (:dept IS NULL OR INSTR(p.affiliation,:dept)>0) AND (:program IS NULL OR r.program_id=:program)
 AND (:state IS NULL OR r.status=:state)
 AND (:since IS NULL OR NVL(r.submitted_at,r.created_at)>=TO_DATE(:since,'YYYY-MM-DD'))
 AND (:until IS NULL OR NVL(r.submitted_at,r.created_at)<TO_DATE(:until,'YYYY-MM-DD')+1)
 ORDER BY r.request_id DESC`,
          filter,
        );
        const pending = review
          ? (
              await one(
                c,
                "SELECT COUNT(*) n FROM lecture_request WHERE status='PENDING'",
              )
            ).N
          : null;
        return { professor, programs, programTypes, budgets, items, pending };
      }),
    );
  });
  r.get("/:id", async (req, res) => {
    const rid = id(req.params.id);
    res.json(
      await db.transaction(async (c) => {
        const item = await one(
          c,
          `${selectSql} WHERE r.request_id=:rid AND ${visible(review)}`,
          { rid, ...owner(review, req.user.userId) },
        );
        ensure(item, 403, "조회할 수 없는 신청입니다.");
        const events = await rows(
          c,
          "SELECT h.action_type,h.new_status,h.reason,h.acted_at FROM lecture_request_history h WHERE request_id=:rid ORDER BY history_id",
          { rid },
        );
        return { item, events };
      }),
    );
  });
  if (!review) {
    r.use(permit("LECTURE_REQUEST_CREATE"));
    r.post("/", async (req, res) =>
      res.status(201).json(await db.transaction((c) => save(c, req, true))),
    );
    r.patch("/:id", async (req, res) =>
      res.json(await db.transaction((c) => save(c, req, false))),
    );
  }
  for (const action of review
    ? ["approve", "reject"]
    : ["submit", "resubmit", "cancel"]) {
    r[review ? "patch" : "post"]("/:id/" + action, async (req, res) => {
      const reason =
        action === "reject" ? text(req.body.reason, "반려 사유", 500) : null;
      res.json(
        await db.transaction(async (c) =>
          transition(
            c,
            req.user.userId,
            await lock(c, req, review),
            action,
            reason,
          ),
        ),
      );
    });
  }
  return r;
}
