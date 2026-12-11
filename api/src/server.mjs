import nodemailer from "nodemailer";
import { createDb } from "./db.mjs";
import { createApp } from "./app.mjs";
const origin = process.env.APP_ORIGIN || "https://localhost:5173";
if (new URL(origin).protocol !== "https:")
  throw new Error("APP_ORIGIN must use HTTPS");
const db = await createDb();
const mailer = process.env.SMTP_HOST
  ? nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_PORT === "465",
      requireTLS: true,
      auth: process.env.SMTP_USER
        ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD }
        : undefined,
      logger: false,
      debug: false,
    })
  : null;
const sendReset = mailer
  ? async (to, token) => {
      await mailer.sendMail({
        from: process.env.SMTP_FROM,
        to,
        subject: "SW 포털 비밀번호 재설정",
        text: `30분 이내에 다음 주소에서 비밀번호를 변경하세요.\n${origin}/#reset=${token}\n요청하지 않았다면 무시하세요.`,
      });
    }
  : null;
const server = createApp({ db, origin, sendReset }).listen(
  Number(process.env.PORT || 8788),
  "127.0.0.1",
  () => console.log("Portal API ready on loopback. Use HTTPS frontend/proxy."),
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () =>
    server.close(async () => {
      await db.close();
      process.exit(0);
    }),
  );
