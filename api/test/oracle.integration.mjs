// Requires an already migrated dedicated fixture schema. ALL test changes are rolled back.
import test from "node:test";
import assert from "node:assert/strict";
import oracledb from "oracledb";
import bcrypt from "bcryptjs";
import supertest from "supertest";
import { createApp } from "../src/app.mjs";
import { one, rows } from "../src/db.mjs";
const enabled =
  process.env.ALLOW_ORACLE_TEST === "YES" &&
  ["DB_USER", "DB_PASSWORD", "DB_CONNECT_STRING"].every((k) => process.env[k]);
test(
  "Oracle API integration (dedicated migrated fixture schema; rollback all)",
  { skip: !enabled },
  async (t) => {
    const c = await oracledb.getConnection({
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      connectString: process.env.DB_CONNECT_STRING,
    });
    const origin = "https://localhost:5173",
      password = "Ephemeral-test-only-123!";
    const db = {
      transaction: async (fn) => {
        await c.execute("SAVEPOINT portal_api_call");
        try {
          return await fn(c);
        } catch (e) {
          await c.execute("ROLLBACK TO portal_api_call");
          throw e;
        }
      },
    };
    let deliveredToken;
    const app = createApp({
      db,
      origin,
      rateLimits: false,
      sendReset: async (mail, token) => {
        deliveredToken = token;
      },
    });
    function call(method, path, body, cookie) {
      let r = supertest(app)
        [method]("/api" + path)
        .set("Origin", origin);
      if (cookie) r = r.set("Cookie", cookie);
      return body === undefined ? r : r.send(body);
    }
    function cookies(r) {
      return r.headers["set-cookie"].map((v) => v.split(";")[0]).join("; ");
    }
    async function login(loginId) {
      return cookies(
        await call("post", "/auth/login", { loginId, password }).expect(200),
      );
    }
    try {
      const master = await one(
        c,
        "SELECT user_id,login_id FROM user_account WHERE login_id='master_demo' AND user_type='MASTER'",
      );
      const admin = await one(
        c,
        "SELECT user_id,login_id FROM user_account WHERE login_id='admin_demo' AND user_type='ADMIN'",
      );
      const student = await one(
        c,
        "SELECT u.user_id,u.login_id,s.student_id,s.status_code FROM user_account u JOIN student s ON s.user_id=u.user_id WHERE login_id='student_demo_1'",
      );
      assert.ok(
        master && admin && student,
        "run existing fixture/seed first in a dedicated schema",
      );
      const hash = await bcrypt.hash(password, 4);
      for (const u of [master, admin, student])
        await c.execute(
          "UPDATE user_account SET password_info=:hash,account_status='ACTIVE',failed_login_count=0,locked_until=NULL WHERE user_id=:id",
          { hash, id: u.USER_ID },
        );
      let masterCookie = await login(master.LOGIN_ID),
        adminCookie = await login(admin.LOGIN_ID),
        studentCookie = await login(student.LOGIN_ID);
      await t.test(
        "student list is own record; other detail and aggregate denied",
        async () => {
          const r = await call(
            "get",
            "/students",
            undefined,
            studentCookie,
          ).expect(200);
          assert.equal(r.body.items.length, 1);
          assert.equal(r.body.items[0].STUDENT_ID, student.STUDENT_ID);
          await call(
            "get",
            `/students/${student.STUDENT_ID + 1}`,
            undefined,
            studentCookie,
          ).expect(404);
          await call("get", "/topcit/summary", undefined, studentCookie).expect(
            403,
          );
        },
      );
      let roundId, scoreId;
      await t.test(
        "round + 0/1000 score, duplicate and decimal failures, audit",
        async () => {
          const round = await call(
            "post",
            "/topcit/rounds",
            { name: `Integration ${Date.now()}`, examDate: "2026-12-16" },
            adminCookie,
          ).expect(201);
          roundId = round.body.id;
          const score = await call(
            "post",
            "/topcit/scores",
            {
              studentId: student.STUDENT_ID,
              roundId,
              score: 0,
              remark: "integration",
            },
            adminCookie,
          ).expect(201);
          scoreId = score.body.id;
          await call(
            "post",
            "/topcit/scores",
            {
              studentId: student.STUDENT_ID,
              roundId,
              score: 1,
              remark: "duplicate",
            },
            adminCookie,
          ).expect(409);
          await call(
            "patch",
            `/topcit/scores/${scoreId}`,
            { score: 1000, remark: "boundary" },
            adminCookie,
          ).expect(200);
          await call(
            "patch",
            `/topcit/scores/${scoreId}`,
            { score: 680.1, remark: "invalid" },
            adminCookie,
          ).expect(400);
          const log = await one(
            c,
            "SELECT COUNT(*) n FROM change_log WHERE target_type='TOPCIT_SCORE' AND target_id=:id",
            { id: scoreId },
          );
          assert.equal(log.N, 2);
          const summary = await call(
            "get",
            `/topcit/summary?roundId=${roundId}`,
            undefined,
            adminCookie,
          ).expect(200);
          assert.equal(summary.body.items[0].AVERAGE_SCORE, 1000);
        },
      );
      await t.test(
        "students see their latest status and admins retain review; 14-day quota follows submission time",
        async () => {
          await c.execute(
            `UPDATE student_change_request
                SET requested_at=CAST(SYSTIMESTAMP AS TIMESTAMP)-INTERVAL '15' DAY
              WHERE student_id=:id`,
            { id: student.STUDENT_ID },
          );
          const path = `/students/${student.STUDENT_ID}/change-requests`;
          const requests = "/students/change-requests";
          const mail = `integration-${Date.now()}@example.invalid`;
          const first = await call("post", path, { email: mail }, studentCookie).expect(201);
          const submitted = await call("get", requests, undefined, studentCookie).expect(200);
          assert.deepEqual(submitted.body, { items: [{ REQUEST_STATUS: "PENDING" }], hasNext: false });
          await call(
            "patch",
            `${requests}/${first.body.id}`,
            { action: "APPROVED", reason: "verified" },
            adminCookie,
          ).expect(200);
          assert.equal(
            (
              await one(c, "SELECT email FROM student WHERE student_id=:id", {
                id: student.STUDENT_ID,
              })
            ).EMAIL,
            mail,
          );
          const approved = await call("get", requests, undefined, studentCookie).expect(200);
          assert.deepEqual(approved.body, { items: [{ REQUEST_STATUS: "APPROVED" }], hasNext: false });
          await call(
            "patch",
            `${requests}/${first.body.id}`,
            { action: "APPROVED", reason: "again" },
            adminCookie,
          ).expect(409);
          const second = await call("post", path, { email: "rejected@example.invalid" }, studentCookie).expect(201);
          await call(
            "patch",
            `${requests}/${second.body.id}`,
            { action: "REJECTED", reason: "not verified" },
            adminCookie,
          ).expect(200);
          assert.equal(
            (
              await one(c, "SELECT email FROM student WHERE student_id=:id", {
                id: student.STUDENT_ID,
              })
            ).EMAIL,
            mail,
          );

          const latest = await call("get", `${requests}?status=APPROVED&page=2`, undefined, studentCookie).expect(200);
          assert.deepEqual(latest.body, { items: [{ REQUEST_STATUS: "REJECTED" }], hasNext: false });
          const { body: progress } = await call("get", `${requests}?view=progress`, undefined, studentCookie).expect(200);
          assert.equal(progress.latest.REQUEST_ID, second.body.id);
          assert.ok(progress.latest.REQUESTED_AT);
          assert.equal(progress.latest.FIELD_NAMES, "email");
          assert.equal(progress.latest.REQUEST_STATUS, "REJECTED");
          assert.equal(progress.latest.REJECTION_REASON, "not verified");
          assert.equal(progress.items[0].REQUEST_ID, first.body.id);
          assert.equal(progress.items[0].REJECTION_REASON, null);
          const ownRequests = await rows(c, "SELECT request_id FROM student_change_request WHERE student_id=:id", { id: student.STUDENT_ID });
          assert.deepEqual(
            [progress.latest, ...progress.items].map((item) => item.REQUEST_ID).sort(),
            ownRequests.map((item) => item.REQUEST_ID).sort(),
          );
          const { body: secondPage } = await call("get", `${requests}?view=progress&page=2`, undefined, studentCookie).expect(200);
          assert.deepEqual(secondPage, { latest: progress.latest, items: [], hasNext: false });
          await call("get", `${requests}/${first.body.id}`, undefined, studentCookie).expect(403);
          const list = await call("get", `${requests}?status=APPROVED`, undefined, adminCookie).expect(200);
          assert.ok(list.body.items.some((r) => r.REQUEST_ID === first.body.id));
          assert.ok(list.body.items.every((r) => r.REQUEST_STATUS === "APPROVED"));
          const detail = await call("get", `${requests}/${second.body.id}`, undefined, adminCookie).expect(200);
          assert.equal(detail.body.request.REQUEST_STATUS, "REJECTED");
          assert.equal(detail.body.items[0].NEW_VALUE, "rejected@example.invalid");

          const retry = { email: "after-window@example.invalid" };
          const limited = await call("post", path, retry, studentCookie).expect(429);
          assert.equal(limited.body.error, "최근 14일 동안 변경 요청을 2회 신청했습니다.");
          await c.execute(
            `UPDATE student_change_request
                SET requested_at=CAST(SYSTIMESTAMP AS TIMESTAMP)-INTERVAL '14' DAY-INTERVAL '1' SECOND
              WHERE request_id=:id`,
            { id: first.body.id },
          );
          await call("post", path, retry, studentCookie).expect(201);
        },
      );
      await t.test("status changes write history and audit", async () => {
        const next = await one(
          c,
          "SELECT status_code FROM student_status_code WHERE status_code<>:old AND is_active='Y' FETCH FIRST 1 ROW ONLY",
          { old: student.STATUS_CODE },
        );
        assert.ok(next);
        await call(
          "patch",
          `/students/${student.STUDENT_ID}/status`,
          { status: next.STATUS_CODE, reason: "integration" },
          adminCookie,
        ).expect(200);
        const r = await call(
          "get",
          `/students/${student.STUDENT_ID}`,
          undefined,
          studentCookie,
        ).expect(200);
        assert.equal(r.body.student.STATUS_CODE, next.STATUS_CODE);
        assert.ok(r.body.history.length > 0);
      });
      let newLogin = `itest_${Date.now()}`,
        newCookie,
        userId,
        requestId;
      await t.test(
        "register pending; master approval; session login",
        async () => {
          await call("post", "/auth/register", {
            loginId: newLogin,
            password,
            email: `${newLogin}@example.invalid`,
            displayName: "Integration",
            role: "ADMIN",
          }).expect(201);
          await call("post", "/auth/login", {
            loginId: newLogin,
            password,
          }).expect(401);
          const q = await one(
            c,
            "SELECT q.request_id,q.user_id FROM signup_request q JOIN user_account u ON u.user_id=q.user_id WHERE u.login_id=:login",
            { login: newLogin },
          );
          requestId = q.REQUEST_ID;
          userId = q.USER_ID;
          await call(
            "patch",
            `/admin/signup-requests/${requestId}/approve`,
            { reason: "integration" },
            masterCookie,
          ).expect(200);
          newCookie = await login(newLogin);
          await call(
            "patch",
            `/admin/signup-requests/${requestId}/approve`,
            { reason: "again" },
            masterCookie,
          ).expect(409);
        },
      );
      await t.test("failed login counter locks at five", async () => {
        for (let i = 0; i < 5; i++)
          await call("post", "/auth/login", {
            loginId: newLogin,
            password: "bad-password",
          }).expect(401);
        await call("post", "/auth/login", {
          loginId: newLogin,
          password,
        }).expect(401);
        const u = await one(
          c,
          "SELECT failed_login_count,locked_until FROM user_account WHERE user_id=:id",
          { id: userId },
        );
        assert.equal(u.FAILED_LOGIN_COUNT, 5);
        assert.ok(u.LOCKED_UNTIL);
        await c.execute(
          "UPDATE user_account SET locked_until=SYSTIMESTAMP-INTERVAL '1' MINUTE WHERE user_id=:id",
          { id: userId },
        );
        newCookie = await login(newLogin);
      });
      await t.test(
        "refresh invalidates prior access and refresh tokens",
        async () => {
          const r = await call("post", "/auth/refresh", {}, newCookie).expect(
            200,
          );
          const old = newCookie;
          newCookie = cookies(r);
          await call("get", "/auth/me", undefined, old).expect(401);
          await call("post", "/auth/refresh", {}, old).expect(401);
          await call("get", "/auth/me", undefined, newCookie).expect(200);
        },
      );
      await t.test(
        "suspension revokes sessions; reset single use; password change logout",
        async () => {
          await call(
            "patch",
            `/admin/users/${userId}/status`,
            { status: "SUSPENDED", reason: "test" },
            masterCookie,
          ).expect(200);
          await call("get", "/auth/me", undefined, newCookie).expect(401);
          await call(
            "patch",
            `/admin/users/${userId}/status`,
            { status: "ACTIVE", reason: "test" },
            masterCookie,
          ).expect(200);
          await call("post", "/auth/forgot-password", {
            email: `${newLogin}@example.invalid`,
          }).expect(200);
          assert.ok(deliveredToken);
          const next = "Changed-password-123!";
          await call("post", "/auth/reset-password", {
            token: deliveredToken,
            newPassword: next,
          }).expect(200);
          await call("post", "/auth/reset-password", {
            token: deliveredToken,
            newPassword: next,
          }).expect(400);
          const cookie = cookies(
            await call("post", "/auth/login", {
              loginId: newLogin,
              password: next,
            }).expect(200),
          );
          await call(
            "post",
            "/auth/change-password",
            { oldPassword: next, newPassword: password },
            cookie,
          ).expect(200);
          await call("get", "/auth/me", undefined, cookie).expect(401);
        },
      );
      await t.test("logout invalidates access and refresh", async () => {
        await call("post", "/auth/logout", {}, studentCookie).expect(200);
        await call("get", "/auth/me", undefined, studentCookie).expect(401);
        await call("post", "/auth/refresh", {}, studentCookie).expect(401);
      });
    } finally {
      await c.rollback();
      await c.close();
    }
  },
);
