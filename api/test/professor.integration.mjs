import test from "node:test";
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import request from "supertest";
import { createDb, one, outNumber } from "../src/db.mjs";
import { issueSession } from "../src/security.mjs";
import { createApp } from "../src/app.mjs";

// Run after sql/14 on a seeded development schema. All fixtures and sessions
// stay on one uncommitted connection. Never log session cookies.
test("Oracle professor report", async (t) => {
  const pool = await createDb();
  try {
    await pool.transaction(async (c) => {
      try {
        const app = createApp({
          db: { transaction: (fn) => fn(c) },
          rateLimits: false,
        });
        const insert = async (sql, field, binds = {}) =>
          (
            await c.execute(sql + " returning " + field + " into :new_id", {
              ...binds,
              new_id: outNumber(),
            })
          ).outBinds.new_id[0];
        const base = randomInt(10000000, 90000000);
        const { PROGRAM_ID: program } = await one(
          c,
          "select min(program_id) program_id from program",
        );
        const { STUDENT_ID: student } = await one(
          c,
          "select min(student_id) student_id from student",
        );
        const { PROJECT_ID: project, PROJECT_BUDGET_ID: budget } = await one(
          c,
          "select project_id,project_budget_id from project_budget where deleted_at is null order by project_budget_id fetch first 1 row only",
        );
        async function account(role, key) {
          const { USER_ID: accountId } = await one(
            c,
            "select portal_user_seq.nextval user_id from dual",
          );
          await c.execute(
            `insert into user_account(user_id,role_id,login_id,password_info,user_type,is_active,account_status)
 select :accountId,role_id,:login,'!disabled',role_code,'Y','ACTIVE' from role where role_code=:kind`,
            { accountId, login: "report_" + key, kind: role },
          );
          const { access } = await issueSession(c, accountId);
          const call = (path, method = "get") => {
            const req = request(app)
              [method]("/api" + path)
              .set("Cookie", "__Host-portal=" + access);
            return method === "get"
              ? req
              : req.set("Origin", "https://localhost:5173").send({});
          };
          return { accountId, call };
        }
        const admin = await account("ADMIN", base + 2);
        const master = await account("MASTER", base + 3);
        async function professor(pid) {
          const user = await account("PROFESSOR", pid);
          await c.execute(
            "insert into professor(professor_id,name) values(:pid,'Report test')",
            { pid },
          );
          await c.execute(
            "insert into lecture_professor_user(professor_id,user_id,assigned_by) values(:pid,:accountId,:staff)",
            { pid, accountId: user.accountId, staff: admin.accountId },
          );
          const lecture = await insert(
            `insert into lecture_event(program_id,professor_id,title,lecturer_name,location,lecture_start_at,lecture_end_at,capacity,status,created_by)
 values(:program,:pid,'Report','Lecturer','Lab',timestamp '2025-04-01 12:00:00',timestamp '2025-04-01 13:00:00',10,'COMPLETED',:staff)`,
            "lecture_id",
            { program, pid, staff: admin.accountId },
          );
          return { ...user, lecture };
        }
        const a = await professor(base),
          b = await professor(base + 1);
        await c.execute(
          "insert into professor_project(professor_id,project_id) values(:pid,:project)",
          { pid: base, project },
        );
        const registration = await insert(
          `insert into lecture_registration(lecture_id,student_id,participant_name,participant_type,participant_key)
 values(:lecture,:student,'A','STUDENT',:pkey)`,
          "registration_id",
          { lecture: a.lecture, student, pkey: "S" + base },
        );
        await c.execute(
          `insert into lecture_registration(lecture_id,participant_name,participant_type,participant_key,contact_info)
 values(:lecture,'B','GUEST',:pkey,'private')`,
          { lecture: a.lecture, pkey: "G" + base },
        );
        await c.execute(
          `insert into lecture_attendance(lecture_id,registration_id,student_id,attendance_type,confirmation_status,confirmed_by,confirmed_at)
 values(:lecture,:registration,:student,'MANUAL','CONFIRMED',:staff,systimestamp)`,
          { lecture: a.lecture, registration, student, staff: admin.accountId },
        );
        const survey = await insert(
          `insert into satisfaction_survey(program_id,survey_name,start_date,end_date,created_by,lecture_id)
 values(:program,:title,sysdate-2,sysdate,:staff,:lecture)`,
          "survey_id",
          {
            program,
            title: "Report " + base,
            staff: admin.accountId,
            lecture: a.lecture,
          },
        );
        const response = await insert(
          `insert into survey_response(survey_id,student_id,response_status,completed_at) values(:survey,:student,'COMPLETED',systimestamp)`,
          "response_id",
          { survey, student },
        );
        for (const score of [3, 5]) {
          const question = await insert(
            "insert into survey_question(survey_id,question_order,question_text,question_type) values(:survey,:score,'Score','SCORE')",
            "question_id",
            { survey, score },
          );
          await c.execute(
            "insert into survey_response_detail(response_id,survey_id,question_id,score) values(:response,:survey,:question,:score)",
            { response, survey, question, score },
          );
        }
        const root = "/professor-dashboard";
        const detail = root + "/lectures/" + a.lecture;
        await t.test("mapped budget only, no actor spoofing", async () => {
          const path = root + "/budgets/" + budget;
          assert.equal(
            (await a.call(path).expect(200)).body.budget.PROJECT_BUDGET_ID,
            budget,
          );
          await b.call(path + "?actor=" + a.accountId).expect(403);
          await b.call(root + "?professorId=" + base).expect(403);
          assert.deepEqual((await b.call(root).expect(200)).body.budgets, []);
          await a.call("/budgets").expect(403);
        });
        await t.test(
          "own attendance and ratings, other direct URLs forbidden",
          async () => {
            const { body } = await a.call(detail).expect(200);
            assert.deepEqual(
              body.participants.map((p) => [p.PARTICIPANT_TYPE, p.ATTENDANCE]),
              [
                ["STUDENT", "CONFIRMED"],
                ["GUEST", "ABSENT"],
              ],
            );
            assert.ok(body.participants.every((p) => !("CONTACT_INFO" in p)));
            assert.equal(body.ratings.length, 2);
            await b.call(detail).expect(403);
            await b.call("/lectures/" + a.lecture).expect(403);
            await b.call("/surveys/" + survey + "/questions").expect(403);
          },
        );
        await t.test("write and approval boundaries", async () => {
          for (const [method, path] of [
            ["patch", "/budgets/" + budget],
            ["post", "/expenses/1/approve"],
            ["patch", "/lectures/" + a.lecture],
            ["post", "/lectures/" + a.lecture + "/confirm-attendance"],
            ["post", "/lectures/" + a.lecture + "/create-mileage"],
            ["post", "/lectures/" + a.lecture + "/registrations"],
            ["patch", detail],
          ])
            await a.call(path, method).expect(403);
        });
        await t.test(
          "admin comparison, no multiplication across applications, scores or budgets",
          async () => {
            const { body } = await admin.call(root).expect(200);
            assert.ok(body.summary.some((p) => p.PROFESSOR_ID === base + 1));
            const p = body.summary.find((p) => p.PROFESSOR_ID === base);
            assert.deepEqual(
              [p.LECTURES, p.APPLICANTS, p.CONFIRMED, p.ABSENT, p.SATISFACTION],
              [1, 2, 1, 1, 4],
            );
            const total = await one(
              c,
              "select sum(current_amount) n from project_budget where deleted_at is null and project_id=:project",
              { project },
            );
            const spent = await one(
              c,
              "select nvl(sum(expense_amount),0) n from expense where status='APPROVED' and project_budget_id in (select project_budget_id from project_budget where deleted_at is null and project_id=:project)",
              { project },
            );
            assert.equal(p.ALLOCATED, total.N);
            assert.equal(p.APPROVED, spent.N);
            assert.equal(
              p.RATE,
              total.N ? Number(((100 * spent.N) / total.N).toFixed(2)) : null,
            );
            assert.deepEqual((await a.call(root).expect(200)).body.summary, [
              p,
            ]);
            assert.deepEqual(
              (await master.call(root + "?professorId=" + base).expect(200))
                .body.summary,
              [p],
            );
          },
        );
        await t.test("inclusive dates and invalid period", async () => {
          assert.equal(
            (await a.call(root + "?from=2025-04-01&to=2025-04-01").expect(200))
              .body.lectures.length,
            1,
          );
          assert.equal(
            (await a.call(root + "?from=2025-04-02").expect(200)).body.lectures
              .length,
            0,
          );
          await a.call(root + "?from=2025-04-02&to=2025-04-01").expect(400);
        });
      } finally {
        await c.rollback();
      }
    });
  } finally {
    await pool.close();
  }
});
