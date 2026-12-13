import { test, expect, type Page } from "@playwright/test";

const sizes = [
  [1920, 1080],
  [1536, 864],
  [1440, 900],
  [1366, 768],
  [1280, 720],
  [1024, 768],
  [390, 844],
];
async function fit(page: Page) {
  const overflow = await page.evaluate(async () => {
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
    return [
      ...document.querySelectorAll(
        "html,body,main,.table-scroll,.tabs,.action-toolbar,.budget-totals,.search-panel,dialog[open],.budget-dialog,.tx-tools,.cell-content",
      ),
    ]
      .filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 1)
      .map((e) => [e.className, e.scrollWidth, e.clientWidth]);
  });
  expect(overflow).toEqual([]);
}
test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    const values = [0, 80, 100, 110, null];
    const items = values.map((v, i) => ({
      PROJECT_BUDGET_ID: i + 1,
      BUDGET_NAME: "예산" + i + " · " + "산학협력실습비".repeat(4),
      PROJECT_NAME: "통합교육지원사업".repeat(3),
      DEPARTMENT_NAME: "실습지원팀",
      ITEM_NAME: "학생인건비",
      BUDGET_CODE: "TEST-" + i,
      DISPLAY_STATUS: "OPEN",
      CURRENT_AMOUNT: v == null ? 0 : 10000000,
      APPROVED_EXPENSE: (v ?? 0) * 100000,
      BUDGET_BALANCE: v === null ? 0 : (100 - v) * 100000,
      EXECUTION_RATE: v,
      DECISION_STATUS:
        v === null
          ? "CALCULATION_UNAVAILABLE"
          : v > 100
            ? "OVER_LIMIT"
            : v >= 80
              ? "NEAR_LIMIT"
              : "NORMAL",
    }));
    const overall = {
      CURRENT_AMOUNT: 40000000,
      APPROVED_EXPENSE: 29000000,
      BUDGET_BALANCE: 11000000,
      EXECUTION_RATE: 72.5,
      BUDGET_COUNT: 5,
      PENDING_COUNT: 1,
      PENDING_AMOUNT: 20000,
    };
    const filtered = url.searchParams.has("q");
    const responses: Record<string, unknown> = {
      "/api/auth/me": {
        user: {
          userId: 1,
          role: "MASTER",
          loginId: "test",
          permissions: ["BUDGET_READ", "BUDGET_MANAGE"],
        },
      },
      "/api/budgets/meta": {
        items: [],
        projects: [],
        departments: [],
        subjects: [],
        professors: [],
      },
      "/api/budgets/summary": {
        overall,
        filtered: filtered
          ? {
              ...items[1],
              BUDGET_COUNT: 1,
              PENDING_COUNT: 0,
              PENDING_AMOUNT: 0,
            }
          : overall,
      },
      "/api/budgets": { items: filtered ? [items[1]] : items, hasNext: false },
      "/api/budgets/items": {
        items: items.map((r) => ({
          ...r,
          TOTAL_INCOME: 9999999999999,
          ACTUAL_PAID: null,
          ACTUAL_CASH_BALANCE: null,
        })),
      },
      "/api/budgets/1/transactions": {
        transactions: [],
        summary: {},
        budget: items[0],
      },
    };
    return route.fulfill({ json: responses[url.pathname] ?? {} });
  });
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "상세 보기" }).first(),
  ).toBeVisible();
});

test("예산 범위, 검색 합계, 설명, 선택", async ({ page }) => {
  const all = page.getByRole("region", { name: "전체 예산 합계" });
  const filtered = page.getByRole("region", { name: "검색 결과 합계" });
  await expect(filtered).toHaveCount(0);
  await expect(all).toContainText("40,000,000원");
  for (const text of [
    "0%",
    "80%",
    "한도 임박",
    "100%",
    "110%",
    "한도 초과",
    "배정 예산 없음",
    "사용 가능",
  ])
    await expect(page.locator("tbody")).toContainText(text);
  await expect(page.locator("tbody")).not.toContainText("정상");
  await expect(page.locator("tbody .budget-warning")).toHaveText([
    "한도 임박",
    "한도 임박",
    "한도 초과",
  ]);
  await expect(page.locator("tbody")).not.toContainText("OPEN");
  const help = all.getByRole("button", { name: "예산 집행률 설명" });
  await help.hover();
  await expect(page.getByRole("tooltip")).toContainText("30%");
  await page.mouse.move(0, 0);
  await help.focus();
  await expect(page.getByRole("tooltip")).toBeVisible();
  await help.press("Escape");
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await page.getByLabel("현재 목록 전체 선택").check();
  await expect(page.getByText(/선택 5건/)).toBeVisible();
  await page.getByRole("searchbox").fill("예산1");
  await page.getByRole("searchbox").press("Enter");
  await expect(filtered).toContainText("8,000,000원");
  await expect(all).toContainText("40,000,000원");
  await page.getByText("조건 초기화").click();
  await expect(filtered).toHaveCount(0);
  await expect(page.locator("tbody tr")).toHaveCount(5);
});
test("열 조절, 저장, 키보드, 자동 맞춤, 초기화", async ({ page }) => {
  const grip = page.getByRole("separator").first();
  const width = () => grip.getAttribute("aria-valuenow");
  const initial = await width();
  const box = (await grip.boundingBox())!;
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 30, y, { steps: 5 });
  await page.mouse.up();
  const custom = await width();
  expect(Number(custom)).toBeGreaterThan(Number(initial));
  await page.reload();
  await expect(grip).toHaveAttribute("aria-valuenow", custom!);
  await grip.press("ArrowLeft");
  expect(await width()).not.toEqual(custom);
  await grip.dblclick();
  await fit(page);
  await page.getByText("열 너비 초기화").click();
  await expect(grip).toHaveAttribute("aria-valuenow", initial!);
});
test("7개 해상도와 125% 환산 폭에서 가로 넘침 없음", async ({ page }) => {
  await page.getByRole("button", { name: "상세 보기" }).first().click();
  await expect(page.locator(".budget-dialog")).toBeVisible();
  for (const section of ["예산 수립", "예산 현황"]) {
    if (section === "예산 현황") {
      await page.keyboard.press("Escape");
      await page.getByRole("tab", { name: section }).click();
      await expect(page.getByText("9,999,999,999,999원").first()).toBeVisible();
      await page.getByRole("button",{name:"거래 보기"}).first().click();
    }
    for (const [w, h] of sizes)
      for (const zoom of [1, 1.25]) {
        await page.setViewportSize({
          width: Math.floor(w / zoom),
          height: Math.floor(h / zoom),
        });
        await fit(page);
        await expect(
          page
            .getByRole("button", {
              name: "닫기", exact:true,
            })
            .first(),
        ).toBeVisible();
      }
  }
});
