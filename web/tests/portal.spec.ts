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
  await expect(page.getByLabel("신청 역할").locator("option")).toHaveCount(2);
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
