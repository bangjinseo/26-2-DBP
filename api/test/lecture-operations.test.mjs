import test from "node:test";
import assert from "node:assert/strict";
import supertest from "supertest";
import { createApp } from "../src/app.mjs";
import { transaction } from "../src/db.mjs";

const origin = "https://localhost:5173";
const access = "a".repeat(43);

function setup({ user = null, permissions = [], handler = () => ({ rows: [] }) } = {}) {
  const calls = [], events = [];
  const c = {
    execute: async (sql, binds = {}) => {
      calls.push({ sql, binds });
      if (sql.includes("FROM auth_session WHERE token_hash")) return { rows: [{ USER_ID: user?.USER_ID ?? 101 }] };
      if (sql.includes("SELECT u.user_id,u.login_id,u.user_type,s.student_id")) return { rows: [user ?? { USER_ID: 101, LOGIN_ID: "student1", USER_TYPE: "STUDENT", STUDENT_ID: 1 }] };
      if (sql.startsWith("SELECT p.function_code")) return { rows: permissions.map((FUNCTION_CODE) => ({ FUNCTION_CODE })) };
      return handler(sql, binds);
    },
    commit: async () => events.push("commit"),
    rollback: async () => events.push("rollback"),
    close: async () => events.push("close"),
  };
  const db = { transaction: (fn) => transaction({ getConnection: async () => c }, fn) };
  const app = createApp({ db, origin, rateLimits: false });
  const req = (method, path, body, signedIn = false) => {
    let request = supertest(app)[method]("/api" + path).set("Origin", origin);
    if (signedIn) request = request.set("Cookie", `__Host-portal=${access}`);
    return body === undefined ? request : request.send(body);
  };
  return { calls, events, req };
}

test("monthly lecture summary binds the requested month and aggregates once per lecture", async () => {
  const h = setup({ permissions: ["LECTURE_READ"], handler: (sql) => sql.includes("lecture_count")
    ? { rows: [{ LECTURE_COUNT: 2, REGISTRATION_COUNT: 7, CONFIRMED_COUNT: 4, PENDING_COUNT: 1 }] }
    : { rows: [] } });
  const response = await h.req("get", "/lectures/summary?from=2026-12-01&to=2026-12-31", undefined, true).expect(200);
  assert.deepEqual(response.body.summary, { LECTURE_COUNT: 2, REGISTRATION_COUNT: 7, CONFIRMED_COUNT: 4, PENDING_COUNT: 1 });
  const summaryQuery = h.calls.find(({ sql }) => sql.includes("lecture_count"));
  assert.equal(summaryQuery.binds.from_date, "2026-12-01");
  assert.equal(summaryQuery.binds.to_date, "2026-12-31");
  assert.match(summaryQuery.sql, /SELECT COUNT\(\*\) FROM lecture_registration/);
  assert.match(summaryQuery.sql, /a\.is_unregistered='Y'/);
  assert.deepEqual(h.events, ["commit", "close", "commit", "close"]);
});

test("logged-in student registration uses the session student and ignores a forged student id", async () => {
  const h = setup({ handler: (sql) => sql.includes("lecture_workflow.register_student")
    ? { outBinds: { out_id: 77 } }
    : { rows: [] } });
  await h.req("post", "/lectures/12/registrations", { participantType: "STUDENT", studentId: 999 }, true).expect(201);
  const call = h.calls.find(({ sql }) => sql.includes("lecture_workflow.register_student"));
  assert.equal(call.binds.student, 1);
  assert.equal(call.binds.actor, 101);
});

test("anonymous public registration retains the guest policy", async () => {
  const h = setup({ handler: (sql) => sql.includes("lecture_workflow.register_guest")
    ? { outBinds: { out_id: 78 } }
    : { rows: [] } });
  await h.req("post", "/lectures/12/registrations", { participantName: "Guest", contactInfo: "guest@example.test" }).expect(201);
  const call = h.calls.find(({ sql }) => sql.includes("lecture_workflow.register_guest"));
  assert.equal(call.binds.name, "Guest");
  assert.equal(h.calls.some(({ sql }) => sql.includes("auth_session WHERE token_hash")), false);
});

test("public lecture lookup allows QR check-in after registration closes", async () => {
  const lecture = { LECTURE_ID: 12, TITLE: "SQL 특강" };
  const h = setup({ handler: (_sql, binds) => ({ rows: binds.check_in ? [lecture] : [] }) });
  await h.req("get", "/public/lectures/12?mode=register").expect(404);
  const response = await h.req("get", "/public/lectures/12?mode=check-in").expect(200);
  assert.deepEqual(response.body.lecture, lecture);
  assert.match(h.calls[1].sql, /e\.status='RECRUITING' OR \(:check_in=1 AND e\.status='ATTENDANCE'\)/);
});

test("attendance correction forwards the session actor and reason to the atomic workflow", async () => {
  const h = setup({ user: { USER_ID: 2, LOGIN_ID: "admin", USER_TYPE: "ADMIN", STUDENT_ID: null },
    permissions: ["LECTURE_ATTENDANCE_CONFIRM", "MILEAGE_PROCESS"],
    handler: (sql) => sql.includes("SELECT COUNT(*) allowed FROM lecture_event") ? { rows: [{ ALLOWED: 1 }] } : { rows: [] } });
  await h.req("post", "/lectures/12/attendance/31/correct", { reason: "잘못 확인한 출석" , actorId: 999 }, true).expect(200);
  const call = h.calls.find(({ sql }) => sql.includes("lecture_correction_workflow.correct_attendance"));
  assert.deepEqual(call.binds, { actor: 2, lecture: 12, attendance: 31, reason: "잘못 확인한 출석" });
});

test("user without attendance permission cannot correct attendance", async () => {
  const h = setup({ permissions: ["LECTURE_READ"] });
  await h.req("post", "/lectures/12/attendance/31/correct", { reason: "forged" }, true).expect(403);
  assert.equal(h.calls.some(({ sql }) => sql.includes("lecture_correction_workflow.correct_attendance")), false);
});

test("assigned lecture roster returns one-row-safe summary and includes the no-show roster", async () => {
  const h = setup({ user: { USER_ID: 2, LOGIN_ID: "admin", USER_TYPE: "ADMIN", STUDENT_ID: null },
    permissions: ["LECTURE_MANAGE"], handler: (sql) => {
      if (sql.includes("SELECT COUNT(*) allowed FROM lecture_event")) return { rows: [{ ALLOWED: 1 }] };
      if (sql.includes("registration_count")) return { rows: [{ REGISTRATION_COUNT: 1, STUDENT_REGISTRATION_COUNT: 1, GUEST_REGISTRATION_COUNT: 0, ATTENDANCE_COUNT: 0, UNREGISTERED_COUNT: 0, PENDING_COUNT: 0, CONFIRMED_COUNT: 0, REJECTED_COUNT: 0, ABSENT_COUNT: 1 }] };
      if (sql.includes("FROM lecture_registration r LEFT JOIN student")) return { rows: [{ REGISTRATION_ID: 1, STUDENT_ID: 1, STATUS: "REGISTERED", ATTENDANCE_ID: null }] };
      return { rows: [] };
    } });
  const response = await h.req("get", "/lectures/12/registrations", undefined, true).expect(200);
  assert.equal(response.body.registrations.length, 1);
  assert.equal(response.body.summary.ABSENT_COUNT, 1);
  const listSql = h.calls.find(({ sql }) => sql.includes("FROM lecture_registration r LEFT JOIN student"))?.sql;
  assert.match(listSql, /LEFT JOIN lecture_attendance/);
  assert.match(listSql, /LEFT JOIN user_account/);
  assert.match(listSql, /correction_status/);
});

test("professor with a lecture permission is denied outside assigned lecture scope", async () => {
  const h = setup({ user: { USER_ID: 55, LOGIN_ID: "prof", USER_TYPE: "PROFESSOR", STUDENT_ID: null },
    permissions: ["LECTURE_ATTENDANCE_CONFIRM"],
    handler: (sql) => sql.includes("SELECT COUNT(*) allowed FROM lecture_event") ? { rows: [{ ALLOWED: 0 }] } : { rows: [] } });
  await h.req("post", "/lectures/12/attendance/31/correct", { reason: "정정" }, true).expect(403);
  assert.equal(h.calls.some(({ sql }) => sql.includes("lecture_correction_workflow.correct_attendance")), false);
});
