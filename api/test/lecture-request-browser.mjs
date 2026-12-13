import express from "express";
import { readFileSync } from "node:fs";
import { createServer } from "node:https";
import { createApp } from "../src/app.mjs";

// Optional Chromium pass on the same rollback-only connection as the API tests.
export async function browserCheck(db, sessions) {
  const { chromium } =
    await import("../../web/node_modules/playwright/index.mjs");
  const site = express();
  const cert = readFileSync("../web/node_modules/.vite/basic-ssl/_cert.pem");
  const server = createServer({ cert, key: cert }, site).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const origin = "https://127.0.0.1:" + server.address().port;
  site.use(express.static("../web/dist"));
  site.use(createApp({ db, origin, rateLimits: false }));
  let browser;
  try {
    browser = await chromium.launch();
    async function login(role, menu) {
      const context = await browser.newContext({ ignoreHTTPSErrors: true });
      await context.addCookies([
        {
          name: "__Host-portal",
          value: sessions.get(role),
          url: origin,
          secure: true,
          httpOnly: true,
          sameSite: "Strict",
        },
      ]);
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      await page.goto(origin);
      await page
        .getByRole("navigation")
        .getByText(menu, { exact: true })
        .click();
      return page;
    }
    const button = (page, name) =>
      page.getByRole("button", { name, exact: true }).click();
    const row = (page) =>
      page.getByRole("row").filter({ hasText: "브라우저 신청 확인" }).first();
    const open = async (page, state) => {
      await row(page).getByText(state, { exact: true }).waitFor();
      await button(row(page), "상세보기");
    };
    const prof = await login("PROFESSOR", "강연 개설 신청");
    await button(prof.locator("main"), "강연 개설 신청");
    const dialog = prof.getByRole("dialog");
    await dialog.locator('[name="title"]').fill("브라우저 신청 확인");
    await dialog.locator('[name="programId"]').selectOption({ index: 1 });
    for (const [field, value] of Object.entries({
      lecturerName: "시연 교수",
      description: "강연 개설 시연",
      location: "강의실",
      capacity: "20",
      startAt: "2026-12-22T10:00",
      endAt: "2026-12-22T11:00",
    }))
      await dialog.locator('[name="' + field + '"]').fill(value);
    await dialog.getByLabel("담당 사업 예산").selectOption({ index: 1 });
    await dialog.getByLabel("필요 예산").fill("999999999");
    await dialog.getByText(/요청액이 가용 예산/).waitFor();
    await dialog.getByLabel("예산 사용 목적").fill("실습");
    await button(dialog, "신청하기");
    await row(prof).getByText("승인 대기").waitFor();
    const admin = await login("ADMIN", "강연 개설 신청 관리");
    await open(admin, "승인 대기");
    await admin.getByText(/요청액이 가용 예산/).waitFor();
    await button(admin, "반려");
    await admin.getByLabel("반려 사유").fill("예산 수정");
    await button(admin, "확인");
    await row(admin).getByText("반려").waitFor();
    await button(prof, "새로고침");
    await open(prof, "반려");
    await button(prof, "수정");
    await dialog.getByLabel("필요 예산").fill("10000");
    await button(prof, "수정 후 재신청");
    await row(prof).getByText("승인 대기").waitFor();
    await button(admin, "새로고침");
    await open(admin, "승인 대기");
    await button(admin, "승인");
    await button(admin, "확인");
    await row(admin).getByText("승인 완료").waitFor();
    await button(prof, "새로고침");
    await open(prof, "승인 완료");
    await button(prof, "승인 강연 상세");
    await dialog
      .getByText("참가 신청 및 출석", { exact: true })
      .first()
      .waitFor();
  } finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
  }
}
