import { test, expect, type Page } from "@playwright/test";
const student = {
  userId: 101,
  loginId: "student_demo_1",
  role: "STUDENT",
  studentId: 1,
  permissions: [
    "STUDENT_SELF_READ",
    "STUDENT_CHANGE_REQUEST",
    "TOPCIT_SELF_READ",
  ],
};
const master = {
  userId: 1,
  loginId: "master_demo",
  role: "MASTER",
  studentId: null,
  permissions: [
    "STUDENT_MANAGE_READ",
    "STUDENT_MANAGE",
    "TOPCIT_MANAGE_READ",
    "TOPCIT_MANAGE",
    "USER_MANAGE",
    "BUDGET_READ",
    "BUDGET_MANAGE",
    "EXPENSE_SUBMIT",
    "EXPENSE_PROCESS",
    "PROGRAM_READ",
    "LECTURE_READ",
    "LECTURE_MANAGE",
    "LECTURE_ATTENDANCE_CONFIRM",
    "MILEAGE_READ",
    "MILEAGE_PROCESS",
    "SATISFACTION_RESULT_READ",
    "SATISFACTION_MANAGE",
  ],
};
const row = {
  STUDENT_ID: 1,
  STUDENT_NO: "DEMO2026001",
  STUDENT_NAME: "가상학생1",
  DEPARTMENT_NAME: "컴퓨터학과",
  GRADE: 1,
  STATUS_NAME: "재학",
  MOBILE_PHONE: "010-0000-0001",
  EMAIL: "student1@example.invalid",
  SMS_YN: "N",
};
async function mock(page: Page, user: unknown = student) {
  await page.route("**/api/**", async (route) => {
    const u = new URL(route.request().url());
    let body: unknown = { items: [], hasNext: false };
    let status = 200;
    if (u.pathname === "/api/auth/me") {
      body = user ? { user } : { error: "로그인 필요" };
      status = user ? 200 : 401;
    } else if (u.pathname === "/api/auth/refresh") {
      status = 401;
      body = { error: "로그인 필요" };
    } else if (u.pathname === "/api/auth/login") {
      body = { user: student };
    } else if (u.pathname === "/api/students") {
      body = { items: [row], hasNext: false };
    } else if (u.pathname === "/api/students/1") {
      body = { student: row, history: [] };
    } else if (u.pathname === "/api/students/codes") {
      body = {
        statuses: [{ STATUS_CODE: "LEAVE", STATUS_NAME: "휴학" }],
        departments: [{ DEPARTMENT_ID: 10, DEPARTMENT_NAME: "컴퓨터학과" }],
      };
    } else if (u.pathname === "/api/topcit/scores") {
      body = {
        items: [
          {
            SCORE_ID: 1,
            ...row,
            ROUND_ID: 1,
            ROUND_NAME: "2026년 제1회",
            TOTAL_SCORE: 650,
            SCORE_CHANGE: 50,
          },
        ],
        hasNext: false,
      };
    } else if (u.pathname === "/api/topcit/summary") {
      body = {
        items: [
          {
            ROUND_ID: 1,
            ROUND_NAME: "2026년 제1회",
            DEPARTMENT_ID: 10,
            DEPARTMENT_NAME: "컴퓨터학과",
            GRADE: 1,
            STUDENT_COUNT: 3,
            AVERAGE_SCORE: 766.67,
            MIN_SCORE: 600,
            MAX_SCORE: 900,
          },
        ],
        hasNext: false,
      };
    } else if (u.pathname === "/api/budgets/meta") {
      body = { projects: [], items: [], departments: [], professors: [], subjects: [] };
    } else if (u.pathname === "/api/budgets/summary") {
      const summary = { CURRENT_AMOUNT: 10000000, APPROVED_EXPENSE: 8000000, BUDGET_BALANCE: 2000000, EXECUTION_RATE: 80, PENDING_COUNT: 2, PENDING_AMOUNT: 500000, DECISION_STATUS: "NEAR_LIMIT" };
      body = { overall: summary, filtered: summary };
    } else if (u.pathname === "/api/budgets") {
      body = {
        items: [{ PROJECT_BUDGET_ID: 1, BUDGET_CODE: "B-001", BUDGET_NAME: "강연 운영 예산", PROJECT_NAME: "SW중심대학", DEPARTMENT_NAME: "사업단", ITEM_NAME: "학생인건비", CURRENT_AMOUNT: 10000000, SPENDING_LIMIT: 9000000, APPROVED_EXPENSE: 8000000, ADJUSTABLE_BALANCE: 1000000, BUDGET_BALANCE: 2000000, EXECUTION_RATE: 80, DECISION_STATUS: "NEAR_LIMIT", DISPLAY_STATUS: "OPEN" }],
        hasNext: false,
      };
    } else if (u.pathname === "/api/budgets/1/transactions") {
      body = {
        budget: { PROJECT_BUDGET_ID: 1, CURRENT_AMOUNT: 10000000, APPROVED_EXPENSE: 8000000, BUDGET_BALANCE: 2000000, TOTAL_INCOME: 12000000, ACTUAL_PAID: 5000000, ACTUAL_CASH_BALANCE: 7000000, EXECUTION_RATE: 80, DECISION_STATUS: "NEAR_LIMIT" },
        transactions: [{ TRANSACTION_ID: "EXP-1", TRANSACTION_DATE: "2026-12-01", TRANSACTION_TYPE: "EXPENSE", DETAIL_ITEM: "강사료", MANAGER_NAME: "교수", TRANSACTION_DESCRIPTION: "특강 강사료", INCOME_AMOUNT: null, EXPENSE_AMOUNT: 3000000, APPROVAL_STATUS: "APPROVED", PAYMENT_STATUS: "PAID" }],
        summary: { TRANSACTION_COUNT: 1, INCOME_TOTAL: null, EXPENSE_TOTAL: 3000000, DIFFERENCE: null },
      };
    } else if (u.pathname === "/api/lectures") {
      body = {
        items: [{ LECTURE_ID: 1, PROGRAM_NAME: "SQL 특강", TITLE: "Oracle 실무 특강", LECTURER_NAME: "가상강사", LOCATION: "강당", LECTURE_START_AT: "2026-12-20T10:00:00", STATUS: "RECRUITING", REGISTRATION_COUNT: 120 }],
        hasNext: false,
      };
    } else if (u.pathname === "/api/lectures/options") {
      body = { programs: [], mileageStandards: [], professors: [] };
    } else if (route.request().method() !== "GET") {
      body = { message: "처리되었습니다." };
    }
    await route.fulfill({ status, json: body });
  });
}
test("student list, own detail, change request, no admin navigation", async ({
  page,
}) => {
  await mock(page);
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "학생 인적사항", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "사용자 관리", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "상세", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "학생 인적사항 상세" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "변경 요청", exact: true }).click();
  await page.getByLabel("이메일", { exact: true }).fill("new@example.invalid");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(
    page.getByText("처리되었습니다.", { exact: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => localStorage.length)).toBe(0);
  await page.screenshot({
    path: "test-results/student-list.png",
    fullPage: true,
  });
});
test("master TOPCIT summary and score edit modal", async ({ page }) => {
  await mock(page, master);
  await page.goto("/");
  await page.getByRole("button", { name: "TOPCIT", exact: true }).click();
  await page.getByRole("button", { name: "상세", exact: true }).click();
  await page.getByRole("button", { name: "점수 수정", exact: true }).click();
  await expect(page.getByLabel("점수 (0~1000)")).toHaveValue("650");
  await page.getByRole("button", { name: "취소", exact: true }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "학과·학년별 집계" }).click();
  await expect(
    page.getByRole("cell", { name: "766.67", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: "test-results/topcit-summary.png",
    fullPage: true,
  });
});
test("login and signup role choices", async ({ page }) => {
  await mock(page, null);
  await page.goto("/");
  await page.getByRole("button", { name: "가입 신청", exact: true }).click();
  await expect(page.getByLabel("신청 역할").locator("option")).toHaveCount(3);
  await expect(
    page.getByLabel("신청 역할").locator("option[value=MASTER]"),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  await page.getByLabel("아이디", { exact: true }).fill("student_demo_1");
  await page.getByLabel("비밀번호", { exact: true }).fill("Test-password-123!");
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "학생 인적사항", exact: true }),
  ).toBeVisible();
});
test("reset link survives StrictMode and removes token from address bar", async ({
  page,
}) => {
  await mock(page, null);
  await page.goto("/#reset=example-reset-token");
  await expect(
    page.getByRole("heading", { name: "비밀번호 재설정", exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL("https://localhost:5173/");
  await page
    .getByLabel("새 비밀번호 (12자 이상, 72바이트 이하)")
    .fill("New-password-123!");
  const sent = page.waitForRequest((r) =>
    r.url().endsWith("/api/auth/reset-password"),
  );
  await page
    .getByRole("button", { name: "비밀번호 재설정", exact: true })
    .click();
  expect((await sent).postDataJSON().token).toBe("example-reset-token");
});
test("API failure and empty state are visible", async ({ page }) => {
  await mock(page);
  await page.route("**/api/students?**", (route) =>
    route.fulfill({ status: 503, json: { error: "DB 연결을 확인하세요." } }),
  );
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("DB 연결");
  await page.route("**/api/students?**", (route) =>
    route.fulfill({ json: { items: [], hasNext: false } }),
  );
  await page.getByRole("button", { name: "다시 시도" }).click();
  await expect(page.getByText("조회 결과가 없습니다.")).toBeVisible();
});
test("mobile list does not overflow document and drawer closes with Escape", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mock(page);
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "학생 인적사항", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "상세", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await page.screenshot({
    path: "test-results/mobile-list.png",
    fullPage: true,
  });
});

test("sidebar accordion collapses, keeps state across navigation, and hides empty groups", async ({ page }) => {
  await mock(page, master);
  await page.goto("/");
  const studentGroup = page.getByRole("button", { name: "학생 관리", exact: true });
  await expect(studentGroup).toHaveAttribute("aria-expanded", "true");
  await studentGroup.click();
  await expect(studentGroup).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("button", { name: "TOPCIT", exact: true })).toBeHidden();
  await page.getByRole("button", { name: "프로그램 만족도 조사", exact: true }).click();
  await expect(page.getByRole("heading", { name: "프로그램 만족도 조사", exact: true })).toBeVisible();
  await expect(studentGroup).toHaveAttribute("aria-expanded", "false");
  await studentGroup.click();
  await expect(page.getByRole("button", { name: "TOPCIT", exact: true })).toBeVisible();
  await page.screenshot({ path: "test-results/sidebar-accordion.png", fullPage: true });
});
test("student sees only groups with permitted menus", async ({ page }) => {
  await mock(page);
  await page.goto("/");
  await expect(page.getByRole("button", { name: "학생 관리", exact: true })).toBeVisible();
  for (const hidden of ["사업비 관리", "프로그램 운영", "시스템 관리"])
    await expect(page.getByRole("button", { name: hidden, exact: true })).toHaveCount(0);
  await page.screenshot({ path: "test-results/sidebar-student.png", fullPage: true });
});
test("integrated budget and lecture workspaces use the common portal shell", async ({ page }) => {
  await mock(page, master);
  await page.goto("/");
  await page.getByRole("button", { name: "예산 수립 및 집행", exact: true }).click();
  await expect(page.getByRole("heading", { name: "예산 수립 및 집행 관리" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "B-001" })).toBeVisible();
  await expect(page.getByRole("region",{name:"전체 예산 합계"})).toContainText(/승인 대기.*2건/);
  await page.getByRole("button", { name: "상세 보기" }).click();
  await expect(page.getByRole("region", { name: "강연 운영 예산 거래 상세" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "특강 강사료" })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "닫기" }).click();
  await expect(page.getByRole("button", { name: "상세 보기" })).toBeFocused();
  await expect(page.getByRole("region", { name: "강연 운영 예산 거래 상세" })).toHaveCount(0);
  await page.getByRole("tab", { name: "집행 시뮬레이션" }).click();
  await page.getByRole("combobox", { name: "예산", exact: true }).selectOption({ label: "강연 운영 예산" });
  await page.getByRole("spinbutton",{name:"예상 지출",exact:true}).fill("500000");
  await page.getByRole("button", { name: "비교안 추가" }).click();
  await expect(page.getByRole("cell", { name: "500,000원" }).first()).toBeVisible();
  await expect(page.getByRole("cell", { name: "한도 임박" })).toBeVisible();
  await page.getByRole("tab", { name: "예산 수립" }).click();
  await page.getByRole("tab", { name: "집행 시뮬레이션" }).click();
  await expect(page.getByRole("cell", { name: "500,000원" }).first()).toBeVisible();
  await page.getByRole("button", { name: "강연", exact: true }).click();
  await expect(page.getByRole("heading", { name: "강연 관리" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Oracle 실무 특강" })).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0);
});
test("mobile budget table and modal detail stay inside the viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mock(page, master);
  await page.goto("/");
  await page.getByRole("button", { name: "예산 수립 및 집행", exact: true }).click();
  await page.getByRole("button", { name: "상세 보기" }).click();
  await expect(page.getByRole("region", { name: "강연 운영 예산 거래 상세" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("simulation compares without writes and registers only the confirmed row", async ({ page }) => {
  await mock(page, master);
  await page.route("**/api/budgets/meta", (route) => route.fulfill({
    json: {
      projects: [], items: [], departments: [],
      professors: [{ PROFESSOR_ID: 1, NAME: "가상교수" }],
      subjects: [{ EXPENSE_SUBJECT_ID: 1, SUBJECT_NAME: "산학협력" }],
    },
  }));
  await page.route("**/api/budget-simulations/confirm", (route) =>
    route.fulfill({ status: 201, json: { id: 99 } }),
  );
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname.startsWith("/api/")) {
      writes.push(new URL(request.url()).pathname);
    }
  });

  await page.goto("/");
  await page.getByRole("button", { name: "예산 수립 및 집행", exact: true }).click();
  await page.getByRole("tab", { name: "집행 시뮬레이션" }).click();
  await page.getByRole("combobox", { name: "예산", exact: true }).selectOption("1");
  for (const amount of ["300000", "500000"]) {
    await page.getByRole("spinbutton",{name:"예상 지출",exact:true}).fill(amount);
    await page.getByRole("button", { name: "비교안 추가" }).click();
  }
  await expect(page.getByRole("cell", { name: "비교 중" })).toHaveCount(2);
  expect(writes).toEqual([]);

  const selected = page.getByRole("row").filter({ has: page.getByRole("cell", { name: "300,000원", exact: true }) });
  await selected.getByRole("button", { name: "지출 신청 등록" }).click();
  const dialog = page.getByRole("dialog", { name: "비교안 지출 신청 확정" });
  await dialog.getByLabel("확정 지출 내용").fill("시뮬레이션 확인");
  expect(writes).toEqual([]);

  const sent = page.waitForRequest("**/api/budget-simulations/confirm");
  await dialog.getByRole("button", { name: "저장", exact: true }).click();
  expect((await sent).postDataJSON()).toMatchObject({ projectBudgetId: 1, amount: 300000 });
  await expect(selected.getByRole("cell", { name: "등록 완료" })).toBeVisible();
  await expect(selected.getByRole("button", { name: "지출 신청 등록" })).toBeDisabled();
  await expect(page.getByRole("cell", { name: "비교 중" })).toHaveCount(1);
  expect(writes).toEqual(["/api/budget-simulations/confirm"]);
});

test("budget modal filters, locked registration, history and action confirmation", async ({page})=>{
  await mock(page,master);
  const tx={TRANSACTION_ID:"EXP-1",TRANSACTION_TYPE:"EXPENSE",TRANSACTION_DESCRIPTION:"교재",EXPENSE_AMOUNT:30000,APPROVAL_STATUS:"PENDING",PAYMENT_STATUS:"UNTRACKED"};
  const post:string[]=[];
  await page.route("**/api/budgets/meta",route=>route.fulfill({json:{professors:[{PROFESSOR_ID:2,NAME:"교수"}],subjects:[{EXPENSE_SUBJECT_ID:1,SUBJECT_NAME:"재료"}]}}));
  await page.route("**/api/budgets/1/transactions",route=>route.fulfill({json:{budget:{AVAILABLE_LIMIT:100000},transactions:[tx]}}));
  await page.route("**/api/budgets/1/transactions/EXP-1/history",route=>route.fulfill({json:{items:[{ACTION_TYPE:"SUBMIT",ACTOR_NAME:"신청인"}]}}));
  await page.route("**/api/expenses/1/reject",route=>{
    post.push(route.request().postDataJSON().reason);tx.APPROVAL_STATUS="REJECTED";
    return route.fulfill({json:{}});
  });
  await page.route(/\/api\/(expenses|incomes)$/,route=>{
    const body=route.request().postDataJSON();
    expect(body.projectBudgetId).toBe(1);expect(body.amount).toBe(12000);
    post.push(body.type||body.detail);return route.fulfill({json:{expenseId:8,incomeId:9}});
  });
  await page.goto("/");
  await page.getByRole("button",{name:"예산 수립 및 집행",exact:true}).click();
  const open=page.getByRole("button",{name:"상세 보기"});
  await open.click();
  const dialog=page.getByRole("dialog");
  const click=(name:string)=>dialog.getByRole("button",{name,exact:true}).click();
  await dialog.getByLabel("거래 유형").selectOption("지출");
  await expect(dialog.getByLabel("처리 상태",{exact:true}).locator("option")).not.toContainText(["입금 완료"]);
  await dialog.getByLabel("시작일").fill("2026-12-15");
  await dialog.getByLabel("종료일").fill("2026-12-14");
  await expect(dialog.getByRole("alert")).toBeVisible();
  await click("초기화");
  await click("승인 대기 1");
  await click("보기");
  await expect(dialog.getByText("신청인")).toBeVisible();
  await click("반려");
  await expect(dialog.getByText("반려 확인")).toBeDisabled();
  await dialog.getByLabel("반려 사유").fill("증빙 필요");
  await click("반려 확인");
  await click("반려 1");
  for(const name of ["수입 등록","지출 신청"]){
    await click(name);
    await expect(dialog.locator('[name=projectBudgetId]')).toHaveCount(0);
    await click("취소");
    await click(name);
    if(name==="수입 등록"){
      await dialog.getByLabel("수입 유형").fill("지원금");
      await dialog.getByLabel("수입 내용").fill("수입");
    }else await dialog.getByLabel("지출 내용").fill("교재비");
    await dialog.getByLabel(/금액 \(원\)/).fill("12000");
    await expect(dialog.getByLabel(/금액 \(원\)/)).toHaveValue("12,000");
    await click("저장");
    await expect(dialog.getByText("전체 거래 보기")).toBeVisible();
  }
  expect(post).toEqual(["증빙 필요","지원금","교재비"]);
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
});
