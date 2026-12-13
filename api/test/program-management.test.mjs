import test from "node:test";
import assert from "node:assert/strict";
import supertest from "supertest";
import { createApp } from "../src/app.mjs";
import { transaction } from "../src/db.mjs";

const origin = "https://localhost:5173";
const access = "p".repeat(43);

function setup({ permissions = [], user = { USER_ID: 101, LOGIN_ID: "admin", USER_TYPE: "ADMIN", STUDENT_ID: null }, handler = () => ({ rows: [] }) } = {}) {
  const calls = [];
  const c = {
    execute: async (sql, binds = {}) => {
      calls.push({ sql, binds });
      if (sql.includes("FROM auth_session WHERE token_hash")) return { rows: [{ USER_ID: user.USER_ID }] };
      if (sql.includes("SELECT u.user_id,u.login_id,u.user_type,s.student_id")) return { rows: [user] };
      if (sql.startsWith("SELECT p.function_code")) return { rows: permissions.map((FUNCTION_CODE) => ({ FUNCTION_CODE })) };
      return handler(sql, binds);
    },
    commit: async () => {}, rollback: async () => {}, close: async () => {},
  };
  const db = { transaction: (fn) => transaction({ getConnection: async () => c }, fn) };
  const app = createApp({ db, origin, rateLimits: false });
  const req = (method, path, body) => {
    let r = supertest(app)[method]("/api" + path).set("Origin", origin).set("Cookie", `__Host-portal=${access}`);
    return body === undefined ? r : r.send(body);
  };
  return { calls, req };
}

test("program list filters top-level rows and aggregates without joining one-to-many data", async () => {
  const h = setup({ permissions: ["PROGRAM_READ"], handler: (sql) => sql.includes("FROM program p LEFT JOIN program_type")
    ? { rows: [{ PROGRAM_ID: 4, ACTIVITY_COUNT: 2, LECTURE_COUNT: 3, PARTICIPANT_COUNT: 8 }] }
    : { rows: [] } });
  const response = await h.req("get", "/programs?category=CAPSTONE&year=2026&month=2&form=COMPOSITE&page=1").expect(200);
  assert.equal(response.body.items[0].ACTIVITY_COUNT, 2);
  const list = h.calls.find(({ sql }) => sql.includes("FROM program p LEFT JOIN program_type"));
  assert.match(list.sql, /parent_program_id IS NULL/);
  assert.match(list.sql, /SELECT COUNT\(\*\) FROM program child/);
  assert.match(list.sql, /SELECT COUNT\(\*\) FROM lecture_registration/);
  assert.equal(list.binds.category, "CAPSTONE");
  assert.equal(list.binds.year, 2026);
  assert.equal(list.binds.month, 2);
});

test("program creation validates a configured type and audits the new parent program", async () => {
  const h = setup({ permissions: ["LECTURE_MANAGE"], handler: (sql, binds) => {
    if (sql.includes("SELECT category_code FROM program_type")) return { rows: [{ CATEGORY_CODE: "CAPSTONE" }] };
    if (sql.startsWith("INSERT INTO program(")) return { outBinds: { out_id: [81] } };
    return { rows: [] };
  } });
  await h.req("post", "/programs", {
    programName: "학기 캡스톤", categoryCode: "CAPSTONE", operatingForm: "COMPOSITE",
    startDate: "2026-03-01", endDate: "2026-12-31", hostOrg: "SW사업단", managerName: "담당자",
    status: "PLANNED", description: "상위 프로그램",
  }).expect(201).expect(({ body }) => assert.equal(body.programId, 81));
  const insert = h.calls.find(({ sql }) => sql.startsWith("INSERT INTO program("));
  assert.equal(insert.binds.category, "CAPSTONE");
  assert.equal(insert.binds.form, "COMPOSITE");
  const standard = h.calls.find(({ sql }) => sql.startsWith("MERGE INTO mileage_standard"));
  assert.deepEqual(standard.binds, { program: 81, points: 100 });
  const log = h.calls.find(({ sql }) => sql.includes("INSERT INTO change_log"));
  assert.equal(log.binds.actor, 101);
  assert.equal(log.binds.type, "PROGRAM");
});

test("program category defaults, mileage updates and detail use the participation standard", async () => {
  let stored = 50;
  const h = setup({ permissions: ["LECTURE_MANAGE"], handler: (sql, binds) => {
    if (sql.startsWith("SELECT category_code,category_name")) {
      return { rows: ["LECTURE_EDU", "CAPSTONE", "CONTEST", "OTHER"].map((CATEGORY_CODE) => ({ CATEGORY_CODE })) };
    }
    if (sql.includes("SELECT category_code FROM program_type")) return { rows: [{ CATEGORY_CODE: binds.code }] };
    if (sql.includes("parent_program_id IS NULL FOR UPDATE")) return { rows: [{ DETAIL_PROGRAM_NAME: "특강" }] };
    if (sql.includes("SELECT COUNT(*) activity_count FROM program")) return { rows: [{ ACTIVITY_COUNT: 0 }] };
    if (sql.startsWith("MERGE INTO mileage_standard")) stored = binds.points;
    if (sql.includes("m.grant_mileage mileage_points")) return { rows: [{ PROGRAM_ID: binds.program, MILEAGE_POINTS: stored }] };
    return { rows: [] };
  } });
  const types = await h.req("get", "/programs/types").expect(200);
  assert.deepEqual(types.body.items.map((item) => item.DEFAULT_MILEAGE), [30, 100, 100, 0]);
  const details = {
    programName: "특강", categoryCode: "LECTURE_EDU", operatingForm: "SINGLE",
    startDate: "2026-03-01", endDate: "2026-03-01", status: "PLANNED",
  };
  for (const mileagePoints of [-1, 1.5, "", null, "30", types.body.maxMileage + 1]) {
    await h.req("patch", "/programs/81", { ...details, mileagePoints }).expect(400);
  }
  assert.equal(h.calls.some(({ sql }) => sql.startsWith("UPDATE program SET")), false);
  await h.req("patch", "/programs/81", details).expect(200);
  assert.equal(stored, 50);
  await h.req("patch", "/programs/81", { ...details, mileagePoints: 0 }).expect(200);
  await h.req("get", "/programs/81").expect(200).expect(({ body }) => {
    assert.equal(body.program.MILEAGE_POINTS, 0);
  });
});

test("new lectures support the program's participation standard and explicit opt out", async () => {
  const h = setup({ permissions: ["LECTURE_MANAGE"], handler: (sql) => {
    if (sql.startsWith("SELECT standard_id FROM mileage_standard")) return { rows: [{ STANDARD_ID: 19 }] };
    if (sql.includes("lecture_workflow.create_lecture")) return { outBinds: { out_id: 4 } };
    return { rows: [] };
  } });
  const lecture = {
    programId: 81, title: "특강", lecturerName: "가상 강사", location: "강당", capacity: 30,
    lectureStartAt: "2026-04-01T10:00", lectureEndAt: "2026-04-01T11:00",
  };
  await h.req("post", "/lectures", { ...lecture, mileageStandardId: "PROGRAM_DEFAULT" }).expect(201);
  await h.req("post", "/lectures", { ...lecture, mileageStandardId: "" }).expect(201);
  await h.req("post", "/lectures", { ...lecture, mileageStandardId: "20" }).expect(201);
  assert.deepEqual(h.calls.filter(({ sql }) => sql.includes("lecture_workflow.create_lecture")).map(({ binds }) => binds.standard), [19, null, 20]);
});

test("program creation requires program management permission", async () => {
  const h = setup({ permissions: ["PROGRAM_READ"] });
  await h.req("post", "/programs", {}).expect(403);
  assert.equal(h.calls.some(({ sql }) => sql.startsWith("INSERT INTO program(")), false);
});

test("program detail can scope lecture, mileage, and survey lists to a parent and its activities", async () => {
  const h = setup({ permissions: ["LECTURE_READ", "MILEAGE_READ", "SATISFACTION_RESULT_READ"], handler: () => ({ rows: [] }) });
  await h.req("get", "/lectures?programId=11&page=1").expect(200);
  await h.req("get", "/mileage?programId=11&page=1").expect(200);
  await h.req("get", "/surveys?programId=11&page=1").expect(200);
  for (const { sql, binds } of h.calls.filter(({ sql }) => /FROM v_lecture_admin|FROM mileage_application m JOIN|FROM satisfaction_survey s JOIN/.test(sql))) {
    assert.match(sql, /parent_program_id=:program/);
    assert.equal(binds.program, 11);
  }
});

test("adding a child activity upgrades the parent to composite in the same transaction", async () => {
  const h = setup({ permissions: ["LECTURE_MANAGE"], handler: (sql, binds) => {
    if (sql.includes("SELECT category_code FROM program_type")) return { rows: [{ CATEGORY_CODE: binds.code }] };
    if (sql.includes("parent_program_id IS NULL FOR UPDATE")) return { rows: [{ PROGRAM_ID: 11, OPERATING_FORM: "SINGLE" }] };
    if (sql.includes("SELECT COUNT(*) activity_count FROM program")) return { rows: [{ ACTIVITY_COUNT: 0 }] };
    if (sql.startsWith("INSERT INTO program(")) return { outBinds: { out_id: 12 } };
    return { rows: [] };
  } });
  await h.req("post", "/programs/11/activities", {
    programName: "국내 사전 교육", categoryCode: "LECTURE_EDU", startDate: "2026-04-01", endDate: "2026-04-10",
  }).expect(201);
  const parentUpdate = h.calls.find(({ sql }) => sql.includes("UPDATE program SET operating_form='COMPOSITE'"));
  assert.equal(parentUpdate.binds.parent, 11);
  const audit = h.calls.find(({ sql, binds }) => sql.includes("INSERT INTO change_log") && binds.type === "PROGRAM_ACTIVITY");
  assert.equal(audit.binds.type, "PROGRAM_ACTIVITY");
});

test("professor can submit an independent lecture request without selecting an existing program", async () => {
  const professor = { USER_ID: 202, LOGIN_ID: "professor", USER_TYPE: "PROFESSOR", STUDENT_ID: null };
  const h = setup({ user: professor, permissions: ["LECTURE_REQUEST_SELF_READ", "LECTURE_REQUEST_CREATE"], handler: (sql, binds) => {
    if (sql.includes("FROM lecture_professor_user u JOIN professor p")) return { rows: [{ PROFESSOR_ID: 9, PROFESSOR_NAME: "담당 교수", AFFILIATION: "컴퓨터공학과" }] };
    if (sql.includes("SELECT category_code FROM program_type")) return { rows: [{ CATEGORY_CODE: binds.code }] };
    if (sql.startsWith("INSERT INTO lecture_request")) return { outBinds: { out_id: [31] } };
    if (sql === "SELECT * FROM lecture_request WHERE request_id=:rid") return { rows: [{
      REQUEST_ID: 31, REQUESTER_ID: 202, PROFESSOR_ID: 9, PROGRAM_ID: null, OPERATING_MODE: "INDEPENDENT",
      PROGRAM_CATEGORY_CODE: "LECTURE_EDU", TITLE: "SQL 특강", LECTURER_NAME: "담당 교수", DESCRIPTION: "기초 과정",
      START_AT: "2026-12-14T10:00", END_AT: "2026-12-14T11:00", LOCATION: "공학관", CAPACITY: 30,
      PROJECT_BUDGET_ID: null, REQUESTED_AMOUNT: 0, BUDGET_PURPOSE: null, STATUS: "DRAFT", REVISION: 1,
    }] };
    return { rows: [] };
  } });
  const response = await h.req("post", "/lecture-requests", {
    operatingMode: "INDEPENDENT", programCategoryCode: "LECTURE_EDU", title: "SQL 특강",
    lecturerName: "담당 교수", description: "기초 과정", startAt: "2026-12-14T10:00", endAt: "2026-12-14T11:00",
    location: "공학관", capacity: 30, requestedAmount: 0, submit: true,
  }).expect(201);
  assert.equal(response.body.status, "PENDING");
  const insert = h.calls.find(({ sql }) => sql.startsWith("INSERT INTO lecture_request"));
  assert.equal(insert.binds.operating_mode, "INDEPENDENT");
  assert.equal(insert.binds.program_id, null);
  assert.equal(insert.binds.program_category_code, "LECTURE_EDU");
});

test("independent request approval creates program and lecture atomically and records the program", async () => {
  const admin = { USER_ID: 101, LOGIN_ID: "admin", USER_TYPE: "ADMIN", STUDENT_ID: null };
  const h = setup({ user: admin, permissions: ["LECTURE_REQUEST_REVIEW", "LECTURE_MANAGE"], handler: (sql, binds) => {
    if (sql.includes("SELECT r.* FROM lecture_request")) return { rows: [{
      REQUEST_ID: 31, REQUESTER_ID: 202, PROFESSOR_ID: 9, PROGRAM_ID: null, OPERATING_MODE: "INDEPENDENT",
      PROGRAM_CATEGORY_CODE: "LECTURE_EDU", TITLE: "SQL 특강", LECTURER_NAME: "담당 교수", DESCRIPTION: "기초 과정",
      START_AT: "2026-12-14T10:00", END_AT: "2026-12-14T11:00", LOCATION: "공학관", CAPACITY: 30,
      PROJECT_BUDGET_ID: null, REQUESTED_AMOUNT: 0, BUDGET_PURPOSE: null, STATUS: "PENDING", REVISION: 1,
    }] };
    if (sql.includes("FROM lecture_professor_user u JOIN professor p")) return { rows: [{ PROFESSOR_ID: 9, PROFESSOR_NAME: "담당 교수", AFFILIATION: "컴퓨터공학과" }] };
    if (sql.includes("DECLARE v lecture_request%ROWTYPE")) return { outBinds: { program_id: 81, out_id: 91 } };
    return { rows: [] };
  } });
  const response = await h.req("patch", "/admin/lecture-requests/31/approve", { revision: 1 }).expect(200);
  assert.equal(response.body.status, "APPROVED");
  assert.equal(response.body.lectureId, 91);
  const approval = h.calls.find(({ sql }) => sql.includes("DECLARE v lecture_request%ROWTYPE"));
  assert.match(approval.sql, /INSERT INTO program/);
  assert.match(approval.sql, /lecture_workflow\.create_lecture/);
  assert.equal(approval.binds.points, 30);
  const update = h.calls.find(({ sql }) => sql.includes("UPDATE lecture_request SET status=:newState"));
  assert.equal(update.binds.program, 81);
  const programLog = h.calls.find(({ sql, binds }) => sql.includes("INSERT INTO change_log") && binds.type === "PROGRAM");
  assert.equal(programLog.binds.id, 81);
  assert.equal(programLog.binds.actor, 101);
});
