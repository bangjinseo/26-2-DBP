import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { createDb, one } from "../src/db.mjs";
import { issueSession } from "../src/security.mjs";
import { createApp } from "../src/app.mjs";

// Local teaching schema with two assigned demo professors. No fixture commits.
test("lecture requests on Oracle", async (t) => {
  const pool = await createDb();
  try {
    await pool.transaction(async (c) => {
      try {
        let failAudit = false;
        const db = {
          transaction: async (fn) => {
            await c.execute("SAVEPOINT request_test");
            try {
              return await fn({
                execute: (sql, ...args) => {
                  if (failAudit && sql.includes("INSERT INTO change_log"))
                    throw Object.assign(new Error("rollback test"), {
                      status: 409,
                    });
                  return c.execute(sql, ...args);
                },
              });
            } catch (e) {
              await c.execute("ROLLBACK TO request_test");
              throw e;
            }
          },
        };
        const app = createApp({ db, rateLimits: false });
        const sessions = new Map();
        async function client(role, loginId = null) {
          const u = await one(
            c,
            `select user_id from user_account where user_type=:kind and is_active='Y' and account_status='ACTIVE' and (:loginId is null or login_id=:loginId) fetch first 1 row only`,
            { kind: role, loginId },
          );
          assert.ok(u, role + " test account required");
          const { access } = await issueSession(c, u.USER_ID);
          if (!sessions.has(role)) sessions.set(role, access);
          return (path, method = "get", body = {}) => {
            const req = request(app)
              [method]("/api" + path)
              .set("Cookie", "__Host-portal=" + access);
            return method === "get"
              ? req
              : req.set("Origin", "https://localhost:5173").send(body);
          };
        }
        const a = await client("PROFESSOR", "professor_a"),
          b = await client("PROFESSOR", "professor_b"),
          admin = await client("ADMIN"),
          student = await client("STUDENT"),
          master = await client("MASTER");
        if (process.env.CHECK_BROWSER === "1") {
          const { browserCheck } =
            await import("./lecture-request-browser.mjs");
          await t.test("Chromium professor and admin approval flow", () =>
            browserCheck(db, sessions),
          );
        }
        const root = "/lecture-requests",
          review = "/admin" + root;
        const meta = (await a(root + "/my").expect(200)).body;
        const other = (await b(root + "/my").expect(200)).body;
        const budget = meta.budgets[0];
        const form = {
          title: "신청 검증",
          programId: meta.programs[0].PROGRAM_ID,
          lecturerName: "시연 강사",
          location: "실습실",
          description: "실습",
          startAt: "2026-12-20T13:00",
          endAt: "2026-12-20T15:00",
          capacity: 25,
          projectBudgetId: budget.PROJECT_BUDGET_ID,
          requestedAmount: 50000,
          budgetPurpose: "교재",
          professorId: other.professor.PROFESSOR_ID,
        };
        await t.test(
          "student and cross-budget denial, invalid period",
          async () => {
            await student(root + "/my").expect(403);
            await student(review).expect(403);
            await a(root, "post", {
              ...form,
              projectBudgetId: other.budgets[0].PROJECT_BUDGET_ID,
            }).expect(403);
            await a(root, "post", { ...form, endAt: form.startAt }).expect(400);
            await a(root, "post", { title: "불완전", submit: true }).expect(
              400,
            );
          },
        );
        const draft = (await a(root, "post", { title: "초안" }).expect(201))
          .body;
        const path = root + "/" + draft.requestId,
          manage = "/admin" + path;
        await t.test("private draft, edit and submit", async () => {
          await admin(manage).expect(403);
          await b(path).expect(403);
          await b(path, "patch", { ...form, revision: 1 }).expect(403);
          await a(path, "patch", { ...form, revision: 1 }).expect(200);
          await a(path + "/submit", "post", { revision: 2 }).expect(200);
          await a(manage + "/approve", "patch", { revision: 3 }).expect(403);
          await b(path + "/cancel", "post", { revision: 3 }).expect(403);
          await a(path, "patch", {
            ...form,
            revision: 3,
            notes: "변경",
          }).expect(200);
          await admin(manage + "/approve", "patch", { revision: 3 }).expect(
            409,
          );
        });
        await t.test(
          "search, required rejection reason and resubmit",
          async () => {
            const list = (
              await admin(
                review +
                  "?status=PENDING&programId=" +
                  form.programId +
                  "&q=" +
                  encodeURIComponent(form.title),
              ).expect(200)
            ).body;
            assert.ok(list.items.some((x) => x.REQUEST_ID === draft.requestId));
            await admin(manage + "/reject", "patch", {
              revision: 4,
              reason: " ",
            }).expect(400);
            await admin(manage + "/reject", "patch", {
              revision: 4,
              reason: "장소 변경",
            }).expect(200);
            assert.equal(
              (await a(path).expect(200)).body.item.REJECTION_REASON,
              "장소 변경",
            );
            await a(path, "patch", {
              ...form,
              location: "강당",
              revision: 5,
            }).expect(200);
            await a(path + "/resubmit", "post", { revision: 6 }).expect(200);
          },
        );
        const count = async () =>
          (await one(c, "select count(*) n from lecture_event")).N;
        const before = await count();
        await t.test(
          "audit failure rolls back creation and status",
          async () => {
            failAudit = true;
            try {
              await admin(manage + "/approve", "patch", { revision: 7 }).expect(
                409,
              );
            } finally {
              failAudit = false;
            }
            assert.equal(await count(), before);
            const detail = (await a(path).expect(200)).body;
            assert.equal(detail.item.STATUS, "PENDING");
            assert.equal(detail.events.length, 7);
          },
        );
        await t.test(
          "single approval, dashboard, audit and unchanged balance",
          async () => {
            const approved = (
              await admin(manage + "/approve", "patch", { revision: 7 }).expect(
                200,
              )
            ).body;
            await master(manage + "/approve", "patch", { revision: 8 }).expect(
              409,
            );
            assert.equal(await count(), before + 1);
            await a(path + "/cancel", "post", { revision: 8 }).expect(409);
            const detail = (await master(manage).expect(200)).body;
            assert.equal(detail.item.LECTURE_ID, approved.lectureId);
            assert.equal(detail.events.at(-1).NEW_STATUS, "APPROVED");
            const report = (await a("/professor-dashboard").expect(200)).body;
            const l = report.lectures.find(
              (x) => x.LECTURE_ID === approved.lectureId,
            );
            assert.equal(l.PROFESSOR_ID, meta.professor.PROFESSOR_ID);
            assert.equal(l.STATUS, "DRAFT");
            assert.equal(l.LOCATION, "강당");
            await b(
              "/professor-dashboard/lectures/" + approved.lectureId,
            ).expect(403);
            assert.equal(detail.item.AVAILABLE_AMOUNT, budget.AVAILABLE_AMOUNT);
            assert.equal(
              (
                await one(
                  c,
                  "select count(*) n from change_log where target_type='LECTURE_REQUEST' and target_id=:rid",
                  { rid: draft.requestId },
                )
              ).N,
              8,
            );
          },
        );
        await t.test("zero cost submission and cancel", async () => {
          const item = (
            await a(root, "post", {
              ...form,
              projectBudgetId: null,
              requestedAmount: 0,
              submit: true,
            }).expect(201)
          ).body;
          await a(root + "/" + item.requestId + "/cancel", "post", {
            revision: item.revision,
          }).expect(200);
          await admin(review + "/" + item.requestId + "/approve", "patch", {
            revision: item.revision + 1,
          }).expect(409);
        });
      } finally {
        await c.rollback();
      }
    });
  } finally {
    await pool.close();
  }
});
