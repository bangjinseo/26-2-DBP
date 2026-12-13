import test from "node:test";
import assert from "node:assert/strict";
import supertest from "supertest";
import bcrypt from "bcryptjs";
import { createApp } from "../src/app.mjs";
import { transaction } from "../src/db.mjs";
import { score, password, date, loginPassword } from "../src/validation.mjs";
import { digest } from "../src/security.mjs";
import { budgetDecisionStatus } from "../src/modules/operations-common.mjs";
const origin = "https://localhost:5173";
const access = "a".repeat(43),
  refresh = "r".repeat(43);
const hash = await bcrypt.hash("Test-password-123!", 4);
function harness(
  user = {
    USER_ID: 101,
    LOGIN_ID: "student_demo_1",
    USER_TYPE: "STUDENT",
    STUDENT_ID: 1,
  },
  permissions = [
    "STUDENT_SELF_READ",
    "STUDENT_CHANGE_REQUEST",
    "TOPCIT_SELF_READ",
  ],
  handler = () => ({ rows: [] }),
) {
  const calls = [],
    events = [];
  const c = {
    execute: async (sql, binds = {}) => {
      calls.push({ sql, binds });
      if (sql.startsWith("SELECT user_id FROM auth_session WHERE token_hash"))
        return { rows: [{ USER_ID: user.USER_ID }] };
      if (sql.includes("SELECT u.user_id,u.login_id,u.user_type,s.student_id"))
        return { rows: [user] };
      if (sql.startsWith("SELECT p.function_code"))
        return {
          rows: permissions.map((FUNCTION_CODE) => ({ FUNCTION_CODE })),
        };
      return handler(sql, binds);
    },
    commit: async () => events.push("commit"),
    rollback: async () => events.push("rollback"),
    close: async () => events.push("close"),
  };
  const db = {
    transaction: (fn) => transaction({ getConnection: async () => c }, fn),
  };
  const app = createApp({ db, origin, rateLimits: false });
  return {
    app,
    calls,
    events,
    db,
    req: (method, path, body) => {
      let r = supertest(app)
        [method]("/api" + path)
        .set("Origin", origin)
        .set(
          "Cookie",
          `__Host-portal=${access}; __Host-portal-refresh=${refresh}`,
        );
      return body === undefined ? r : r.send(body);
    },
  };
}
for (const value of [0, 1, 999, 1000])
  test(`score accepts ${value}`, () => assert.equal(score(value), value));
for (const value of [-1, 1001, 680.1, null, "500", NaN])
  test(`score rejects ${value}`, () =>
    assert.throws(() => score(value), { status: 400 }));
test("password rejects short and bcrypt truncation inputs", () => {
  assert.throws(() => password("short"));
  assert.throws(() => password("가".repeat(25)));
  assert.equal(loginPassword(" with spaces "), " with spaces ");
});
test("invalid calendar date rejected", () => {
  assert.throws(() => date("2026-02-30"));
  assert.equal(date("2026-12-16"), "2026-12-16");
});
test("budget decision thresholds distinguish normal, near, over and zero", () => {
  assert.equal(budgetDecisionStatus(1000, 799), "NORMAL");
  assert.equal(budgetDecisionStatus(1000, 800), "NEAR_LIMIT");
  assert.equal(budgetDecisionStatus(1000, 1000), "NEAR_LIMIT");
  assert.equal(budgetDecisionStatus(1000, 1001), "OVER_LIMIT");
  assert.equal(budgetDecisionStatus(0, 0), "CALCULATION_UNAVAILABLE");
});
test("transaction commits only success and closes connection", async () => {
  const h = harness();
  await h.db.transaction(async () => 42);
  assert.deepEqual(h.events, ["commit", "close"]);
});
test("audit failure rolls back business operation", async () => {
  const h = harness();
  await assert.rejects(
    h.db.transaction(async (c) => {
      await c.execute("business");
      throw new Error("audit failed");
    }),
  );
  assert.deepEqual(h.events, ["rollback", "close"]);
});
test("anonymous request cannot read students", async () => {
  const h = harness();
  await supertest(h.app).get("/api/students").expect(401);
  assert.equal(h.calls.length, 0);
});
test("forged Origin rejected before business query", async () => {
  const h = harness();
  await supertest(h.app)
    .post("/api/auth/logout")
    .set("Origin", "https://evil.invalid")
    .send({})
    .expect(403);
  assert.equal(h.calls.length, 0);
});
test("missing Origin rejected", async () => {
  const h = harness();
  await supertest(h.app).post("/api/auth/logout").send({}).expect(403);
});
test("malformed JSON is a client error", async () => {
  const h = harness();
  await supertest(h.app)
    .post("/api/auth/login")
    .set("Content-Type", "application/json")
    .send("{")
    .expect(400);
});
test("public registration rejects MASTER", async () => {
  const h = harness();
  await h
    .req("post", "/auth/register", {
      loginId: "attacker",
      email: "x@example.com",
      role: "MASTER",
      displayName: "A",
      password: "Test-password-123!",
    })
    .expect(400);
  assert.equal(h.calls.length, 0);
});
test("student cannot access administration", async () => {
  const h = harness();
  await h.req("get", "/admin/users").expect(403);
});
test("professor has no default student read access", async () => {
  const h = harness({ USER_ID: 4, USER_TYPE: "PROFESSOR" }, [
    "STUDENT_SELF_READ",
  ]);
  await h.req("get", "/students").expect(403);
});
test("admin self-read permission cannot become all-student access", async () => {
  const h = harness({ USER_ID: 2, USER_TYPE: "ADMIN" }, ["STUDENT_SELF_READ"]);
  await h.req("get", "/students").expect(403);
});
test("student list always binds session owner, ignores forged actor query", async () => {
  const h = harness(undefined, undefined, (sql, b) => {
    if (sql.includes("FROM v_student_profile")) {
      assert.equal(b.owner, 101);
      return { rows: [{ STUDENT_ID: 1 }] };
    }
    return { rows: [] };
  });
  const r = await h.req("get", "/students?userId=102&actor=2").expect(200);
  assert.equal(r.body.items[0].STUDENT_ID, 1);
});
test("other student detail is not exposed", async () => {
  const h = harness();
  await h.req("get", "/students/2").expect(404);
  assert.equal(h.calls.at(-1).binds.owner, 101);
});
test("student cannot submit changes for another student", async () => {
  const h = harness();
  await h
    .req("post", "/students/2/change-requests", {
      email: "x@example.com",
      actor: 2,
    })
    .expect(403);
});
test("student change actor comes from session and uses existing package", async () => {
  const h = harness(undefined, undefined, (sql, b) => {
    if (sql.endsWith("FOR UPDATE")) {
      assert.deepEqual(b, { student: 1, actor: 101 });
      return { rows: [{ STUDENT_ID: 1 }] };
    }
    if (sql.includes("AS request_count")) {
      assert.deepEqual(b, { student: 1 });
      return { rows: [{ REQUEST_COUNT: 1 }] };
    }
    assert.ok(sql.includes("student_topcit_workflow.request_student_change"));
    assert.equal(b.actor, 101);
    return { outBinds: { id: 40 } };
  });
  const r = await h
    .req("post", "/students/1/change-requests", {
      email: "x@example.com",
      actor: 2,
      userId: 2,
    })
    .expect(201);
  assert.equal(r.body.id, 40);
  assert.match(h.calls.at(-3).sql, /FOR UPDATE$/);
  assert.match(h.calls.at(-2).sql, /INTERVAL '14' DAY/);
});
test("student receives only the latest own change status and cannot open request details", async () => {
  const h = harness(undefined, undefined, (sql, b) => {
    assert.match(sql, /SELECT q\.request_status/);
    assert.match(sql, /s\.user_id=:owner/);
    assert.match(sql, /ORDER BY q\.requested_at DESC, q\.request_id DESC FETCH FIRST 1 ROW ONLY/);
    assert.deepEqual(b, { owner: 101 });
    return { rows: [{ REQUEST_STATUS: "PENDING" }] };
  });
  const r = await h.req("get", "/students/change-requests?status=APPROVED&page=3&userId=102").expect(200);
  assert.deepEqual(r.body, { items: [{ REQUEST_STATUS: "PENDING" }], hasNext: false });
  await h.req("get", "/students/change-requests/40").expect(403);
});
test("student progress keeps the latest request separate from the paginated own history", async () => {
  const latest = { REQUEST_ID: 50, REQUEST_STATUS: "REJECTED", REJECTION_REASON: "연락처 확인 필요" };
  const previous = { REQUEST_ID: 20, REQUEST_STATUS: "APPROVED", FIELD_NAMES: "mobile_phone" };
  const h = harness(undefined, undefined, (sql, b) => {
    assert.match(sql, /WHERE s\.user_id=:owner/);
    assert.deepEqual(b, { owner: 101, history_start: 27, history_end: 52 });
    return { rows: [latest, previous] };
  });
  const r = await h.req("get", "/students/change-requests?view=progress&page=2&userId=102").expect(200);
  assert.deepEqual(r.body, { latest, items: [previous], hasNext: false });
});
test("student submission quota returns the requested message without calling the package", async () => {
  const h = harness(undefined, undefined, (sql) => {
    if (sql.endsWith("FOR UPDATE")) return { rows: [{ STUDENT_ID: 1 }] };
    assert.match(sql, /AS request_count/);
    return { rows: [{ REQUEST_COUNT: 2 }] };
  });
  const r = await h.req("post", "/students/1/change-requests", { email: "x@example.com" }).expect(429);
  assert.equal(r.body.error, "최근 14일 동안 변경 요청을 2회 신청했습니다.");
  assert.deepEqual(h.events.slice(-2), ["rollback", "close"]);
});
test("student cannot write TOPCIT even with forged actor", async () => {
  const h = harness();
  await h
    .req("post", "/topcit/scores", {
      studentId: 1,
      roundId: 1,
      score: 1000,
      remark: "test",
      actor: 2,
    })
    .expect(403);
});
test("student cannot read aggregate results", async () => {
  const h = harness();
  await h.req("get", "/topcit/summary").expect(403);
});
test("student scores are restricted by session owner", async () => {
  const h = harness();
  await h.req("get", "/topcit/scores?studentId=2").expect(200);
  assert.equal(h.calls.at(-1).binds.owner, 101);
});
test("admin score writes bound values and session actor", async () => {
  const h = harness(
    { USER_ID: 2, USER_TYPE: "ADMIN" },
    ["TOPCIT_MANAGE"],
    (sql, b) => {
      assert.ok(sql.includes("student_topcit_workflow.register_topcit_score"));
      assert.equal(b.actor, 2);
      assert.equal(b.score, 1000);
      return { outBinds: { id: 90 } };
    },
  );
  await h
    .req("post", "/topcit/scores", {
      studentId: 1,
      roundId: 2,
      score: 1000,
      remark: "test",
      actor: 999,
    })
    .expect(201);
});
test("fractional score rejected before package execution", async () => {
  const h = harness({ USER_ID: 2, USER_TYPE: "ADMIN" }, ["TOPCIT_MANAGE"]);
  await h
    .req("post", "/topcit/scores", {
      studentId: 1,
      roundId: 2,
      score: 680.1,
      remark: "test",
    })
    .expect(400);
  assert.ok(!h.calls.some((x) => x.sql.startsWith("BEGIN")));
});
test("Oracle duplicate student/round maps to 409 and rolls back", async () => {
  const h = harness(
    { USER_ID: 2, USER_TYPE: "ADMIN" },
    ["TOPCIT_MANAGE"],
    () => {
      throw Object.assign(new Error("secret SQL binds"), { errorNum: 1 });
    },
  );
  const r = await h
    .req("post", "/topcit/scores", {
      studentId: 1,
      roundId: 1,
      score: 500,
      remark: "test",
    })
    .expect(409);
  assert.ok(!JSON.stringify(r.body).includes("secret"));
  assert.ok(h.events.includes("rollback"));
});
test("master cannot demote own account", async () => {
  const h = harness({ USER_ID: 1, USER_TYPE: "MASTER" }, ["USER_MANAGE"]);
  await h
    .req("patch", "/admin/users/1/role", { role: "ADMIN", reason: "test" })
    .expect(409);
});
test("pending account cannot be activated through status bypass", async () => {
  const h = harness(
    { USER_ID: 1, USER_TYPE: "MASTER" },
    ["USER_MANAGE"],
    () => ({ rows: [{ USER_TYPE: "ADMIN", ACCOUNT_STATUS: "PENDING" }] }),
  );
  await h
    .req("patch", "/admin/users/3/status", {
      status: "ACTIVE",
      reason: "bypass",
    })
    .expect(409);
});
test("approval executes account, request and audit in one transaction", async () => {
  const h = harness(
    { USER_ID: 1, USER_TYPE: "MASTER" },
    ["USER_MANAGE"],
    (sql) =>
      sql.startsWith("SELECT * FROM signup_request")
        ? { rows: [{ REQUEST_STATUS: "PENDING", USER_ID: 4 }] }
        : { rowsAffected: 1 },
  );
  await h
    .req("patch", "/admin/signup-requests/4/approve", { reason: "verified" })
    .expect(200);
  const writes = h.calls.filter((c) => /^(UPDATE|INSERT)/.test(c.sql));
  assert.equal(writes.length, 3);
  assert.ok(writes[2].sql.includes("change_log"));
  assert.deepEqual(h.events, ["commit", "close", "commit", "close"]);
});
test("repeated approval is rejected", async () => {
  const h = harness(
    { USER_ID: 1, USER_TYPE: "MASTER" },
    ["USER_MANAGE"],
    () => ({ rows: [{ REQUEST_STATUS: "APPROVED", USER_ID: 4 }] }),
  );
  await h
    .req("patch", "/admin/signup-requests/4/approve", { reason: "test" })
    .expect(409);
});
function loginHarness(extra = {}) {
  return harness(
    {
      USER_ID: 101,
      LOGIN_ID: "student_demo_1",
      USER_TYPE: "STUDENT",
      STUDENT_ID: 1,
    },
    undefined,
    (sql, b) => {
      if (sql.startsWith("SELECT u.*,r.is_active"))
        return {
          rows: [
            {
              USER_ID: 101,
              PASSWORD_INFO: hash,
              ACCOUNT_STATUS: "ACTIVE",
              IS_ACTIVE: "Y",
              ROLE_ACTIVE: "Y",
              ...extra,
            },
          ],
        };
      if (sql.includes("INSERT INTO auth_session")) {
        assert.match(b.accessHash, /^[a-f0-9]{64}$/);
        assert.equal(b.refresh.length, 64);
        assert.notEqual(b.accessHash, access);
      }
      return { rows: [], rowsAffected: 1 };
    },
  );
}
test("login sets HttpOnly Secure SameSite cookies and hashes tokens", async () => {
  const h = loginHarness();
  const r = await h
    .req("post", "/auth/login", {
      loginId: "student_demo_1",
      password: "Test-password-123!",
    })
    .expect(200);
  assert.equal(r.headers["set-cookie"].length, 2);
  for (const cookie of r.headers["set-cookie"]) {
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /Secure/);
    assert.match(cookie, /SameSite=Strict/);
  }
  assert.ok(!JSON.stringify(r.body).includes("token"));
});
for (const status of ["PENDING", "REJECTED", "SUSPENDED"])
  test(`${status} login denied`, async () => {
    const h = loginHarness({ ACCOUNT_STATUS: status });
    await h
      .req("post", "/auth/login", {
        loginId: "student_demo_1",
        password: "Test-password-123!",
      })
      .expect(401);
    assert.ok(!h.calls.some((x) => x.sql.includes("INSERT INTO auth_session")));
  });
test("inactive and locked users cannot log in", async () => {
  for (const extra of [{ IS_ACTIVE: "N" }, { IS_LOCKED: 1 }]) {
    const h = loginHarness(extra);
    await h
      .req("post", "/auth/login", {
        loginId: "student_demo_1",
        password: "Test-password-123!",
      })
      .expect(401);
  }
});
test("failed login persists counter and history", async () => {
  const h = loginHarness();
  await h
    .req("post", "/auth/login", {
      loginId: "student_demo_1",
      password: "incorrect",
    })
    .expect(401);
  assert.ok(h.calls.some((x) => x.sql.includes("failed_login_count=CASE")));
  assert.ok(
    h.calls.some(
      (x) => x.sql.includes("INSERT INTO login_history") && x.binds.ok === "N",
    ),
  );
  assert.deepEqual(h.events, ["commit", "close"]);
});
test("logout revokes hashed cookies and clears browser cookies", async () => {
  const h = harness();
  const r = await h.req("post", "/auth/logout", {}).expect(200);
  assert.equal(h.calls[0].binds.accessHash, digest(access));
  assert.ok(
    r.headers["set-cookie"].every((c) =>
      c.includes("Expires=Thu, 01 Jan 1970"),
    ),
  );
});
test("refresh rotates both token hashes under lock", async () => {
  const h = harness(undefined, undefined, (sql, b) => {
    if (sql.startsWith("SELECT user_id FROM auth_session"))
      return { rows: [{ USER_ID: 101 }] };
    if (sql.startsWith("SELECT user_id FROM user_account"))
      return { rows: [{ USER_ID: 101 }] };
    if (sql.startsWith("SELECT session_id,user_id"))
      return { rows: [{ SESSION_ID: 5, USER_ID: 101 }] };
    return { rowsAffected: 1 };
  });
  await h.req("post", "/auth/refresh", {}).expect(200);
  const change = h.calls.find((x) =>
    x.sql.startsWith("UPDATE auth_session SET token_hash"),
  );
  assert.ok(change);
  assert.notEqual(change.binds.refresh, digest(refresh));
});
test("reset token reuse/expiration rejected", async () => {
  const h = harness();
  await h
    .req("post", "/auth/reset-password", {
      token: "expired",
      newPassword: "Test-password-123!",
    })
    .expect(400);
});
test("missing mail configuration returns 503 without pretending delivery", async () => {
  const h = harness();
  await h
    .req("post", "/auth/forgot-password", { email: "x@example.com" })
    .expect(503);
});

test("legacy fake hash cannot authenticate against timing dummy", async () => {
  const h = loginHarness({ PASSWORD_INFO: "$2b$12$virtual.student.hash" });
  await h
    .req("post", "/auth/login", {
      loginId: "student_demo_1",
      password: "dummy-not-a-user-password",
    })
    .expect(401);
  assert.ok(!h.calls.some((x) => x.sql.includes("INSERT INTO auth_session")));
});

test("budget mutation uses authenticated actor and ignores forged actor fields", async () => {
  const h = harness(
    { USER_ID: 2, USER_TYPE: "ADMIN" },
    ["BUDGET_READ", "BUDGET_MANAGE"],
    (sql, binds) => {
      if (sql.includes("budget_cashflow_workflow.create_budget")) {
        assert.equal(binds.actor, 2);
        assert.notEqual(binds.actor, 999);
        return { outBinds: { out_id: 71 } };
      }
      return { rows: [] };
    },
  );
  const response = await h.req("post", "/budgets", {
    actor: 999,
    projectId: 1,
    itemId: 1,
    budgetCode: "B-NEW",
    budgetName: "신규 예산",
    departmentId: 1,
    useStartDate: "2026-01-01",
    useEndDate: "2026-12-31",
    amount: 1000000,
    spendingLimit: 1000000,
    status: "DRAFT",
  }).expect(201);
  assert.equal(response.body.projectBudgetId, 71);
});

test("budget write is denied without function permission", async () => {
  const h = harness({ USER_ID: 2, USER_TYPE: "ADMIN" }, ["BUDGET_READ"]);
  await h.req("post", "/budgets", {}).expect(403);
  assert.ok(!h.calls.some((call) => call.sql.includes("create_budget")));
});
test("budget summary separates overall and filtered totals", async () => {
  const h = harness(
    { USER_ID: 2, USER_TYPE: "ADMIN" },
    ["BUDGET_READ"],
    (sql, binds) => {
      if (sql.includes("COUNT(*) budget_count")) {
        assert.ok(sql.includes("status='PENDING'"));
        return { rows: [binds.q === null
          ? { BUDGET_COUNT: 3, CURRENT_AMOUNT: 1000, APPROVED_EXPENSE: 800, BUDGET_BALANCE: 200, PENDING_COUNT: 2, PENDING_AMOUNT: 90, EXECUTION_RATE: 80 }
          : { BUDGET_COUNT: 1, CURRENT_AMOUNT: 500, APPROVED_EXPENSE: 100, BUDGET_BALANCE: 400, PENDING_COUNT: 1, PENDING_AMOUNT: 40, EXECUTION_RATE: 20 }] };
      }
      return { rows: [] };
    },
  );
  const response = await h.req("get", "/budgets/summary?q=연구").expect(200);
  assert.equal(response.body.overall.CURRENT_AMOUNT, 1000);
  assert.equal(response.body.overall.DECISION_STATUS, "NEAR_LIMIT");
  assert.equal(response.body.filtered.CURRENT_AMOUNT, 500);
  assert.equal(response.body.filtered.PENDING_AMOUNT, 40);
  assert.equal(response.body.filtered.DECISION_STATUS, "NORMAL");
});
test("budget transaction filters combine and totals do not duplicate rows", async () => {
  const h = harness(
    { USER_ID: 2, USER_TYPE: "ADMIN" },
    ["BUDGET_READ"],
    (sql, binds) => {
      if (sql.includes("FROM v_budget_transaction")) {
        assert.equal(binds.type, "ALL");
        assert.equal(binds.approval_status, "APPROVED");
        assert.equal(binds.payment_status, "PAID");
        assert.equal(binds.from_date, "2026-01-01");
        assert.equal(binds.to_date, "2026-12-31");
        assert.equal(binds.q, "강사");
        return { rows: [
          { TRANSACTION_ID: "INC-1", INCOME_AMOUNT: 1000, EXPENSE_AMOUNT: null },
          { TRANSACTION_ID: "EXP-1", INCOME_AMOUNT: null, EXPENSE_AMOUNT: 300 },
          { TRANSACTION_ID: "EXP-2", INCOME_AMOUNT: null, EXPENSE_AMOUNT: 200 },
        ] };
      }
      if (sql.includes("FROM v_budget_cash_summary")) return { rows: [{ PROJECT_BUDGET_ID: 5 }] };
      return { rows: [] };
    },
  );
  const response = await h.req("get", "/budgets/5/transactions?approvalStatus=APPROVED&paymentStatus=PAID&from=2026-01-01&to=2026-12-31&q=강사").expect(200);
  assert.equal(response.body.summary.TRANSACTION_COUNT, 3);
  assert.equal(response.body.summary.INCOME_TOTAL, 1000);
  assert.equal(response.body.summary.EXPENSE_TOTAL, 500);
  assert.equal(response.body.summary.DIFFERENCE, 500);
});

test("anonymous guest lecture registration remains public and has no actor override", async () => {
  const h = harness(undefined, undefined, (sql, binds) => {
    if (sql.includes("lecture_workflow.register_guest")) {
      assert.equal("actor" in binds, false);
      return { outBinds: { out_id: 81 } };
    }
    return { rows: [] };
  });
  const response = await supertest(h.app)
    .post("/api/lectures/1/registrations")
    .set("Origin", origin)
    .send({ participantType: "GUEST", participantName: "일반 참가자", contactInfo: "010-0000-0000", actor: 999 })
    .expect(201);
  assert.equal(response.body.registrationId, 81);
});

test("student lecture registration uses session-owned student id", async () => {
  const h = harness(undefined, ["LECTURE_READ"], (sql, binds) => {
    if (sql.includes("lecture_workflow.register_student")) {
      assert.equal(binds.actor, 101);
      assert.equal(binds.student, 1);
      return { outBinds: { out_id: 82 } };
    }
    return { rows: [] };
  });
  await h.req("post", "/lectures/1/registrations", {
    participantType: "STUDENT",
    studentId: 999,
    actor: 999,
  }).expect(201);
});

test("simulation confirmation creates one package call with session actor", async () => {
  const h = harness(
    { USER_ID: 2, USER_TYPE: "ADMIN" },
    ["EXPENSE_SUBMIT"],
    (sql, binds) => {
      if (sql.includes("budget_cashflow_workflow.confirm_simulation")) {
        assert.equal(binds.actor, 2);
        return { outBinds: { out_id: 91 } };
      }
      return { rows: [] };
    },
  );
  const response = await h.req("post", "/budget-simulations/confirm", {
    projectBudgetId: 1,
    professorId: 1,
    subjectId: 1,
    expenseDate: "2026-12-12",
    detail: "강연 운영비",
    amount: 100000,
    actor: 999,
  }).expect(201);
  assert.equal(response.body.status, "PENDING");
  assert.equal(h.calls.filter((call) => call.sql.includes("confirm_simulation")).length, 1);
});

test("survey response always uses logged-in student ownership", async () => {
  const h = harness(undefined, ["SATISFACTION_RESPOND"], (sql, binds) => {
    if (sql.includes("satisfaction_workflow.start_response")) {
      assert.equal(binds.actor, 101);
      assert.equal(binds.student, 1);
      return { outBinds: { out_id: 101 } };
    }
    return { rows: [] };
  });
  await h.req("post", "/surveys/2/responses", { studentId: 999, actor: 999 }).expect(201);
});

test("transaction history scopes records to the budget and excludes professors", async () => {
  const path="/budgets/5/transactions/EXP-42/history";
  const user={USER_ID: 101,USER_TYPE:"ADMIN"};
  const h=harness(user,["BUDGET_READ"],(sql, binds)=>{
    if(sql.includes("expense_process_history")){
      assert.deepEqual(binds,{budget:5,tx:42});
      assert.match(sql,/project_budget_id=:budget/);
      return {rows:[{ACTION_TYPE:"REJECTED",REASON:"사유"}]};
    }
    return {rows:[]};
  });
  const response=await h.req("get",path).expect(200);
  assert.equal(response.body.items[0].REASON,"사유");
  await harness(user,["BUDGET_READ"]).req("get",path).expect(404);
  await harness({...user,USER_TYPE:"PROFESSOR"},["BUDGET_READ"]).req("get",path).expect(403);
  await harness(user,["BUDGET_READ"]).req("post","/expenses/42/approve",{reason:"검토"}).expect(403);
});
test("approval records unpaid status in the same workflow call as the session actor", async () => {
  const h=harness({USER_ID:101,USER_TYPE:"ADMIN"},["EXPENSE_PROCESS"]);
  await h.req("post","/expenses/42/approve",{actor:4,reason:"확인"}).expect(200);
  const workflow=h.calls.filter(c=>c.sql.includes("process_expense"));
  assert.equal(workflow.length,1);
  assert.equal(workflow[0].binds.actor,101);
  assert.match(workflow[0].sql,/IF :action='APPROVED'[\s\S]*update_expense_payment\(:actor,:expense,'UNPAID'/);
  await h.req("post","/expenses/42/reject",{reason:" "}).expect(400);
});
