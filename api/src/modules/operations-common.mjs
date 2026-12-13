import { createHash, randomBytes } from "node:crypto";
import { ensure, text, id, choice, date } from "../validation.mjs";

export { ensure, text, id, choice, date };
export const optionalText = (value, max = 500) => {
  if (value === null || value === undefined || value === "") return null;
  ensure(typeof value === "string" && value.trim().length <= max, 400, "입력값을 확인하세요.");
  return value.trim() || null;
};
export const amount = (value, name = "금액") => {
  const n = Number(value);
  ensure(Number.isFinite(n) && n >= 0, 400, `${name} 값을 확인하세요.`);
  return n;
};
export const timestamp = (value, name = "일시") => {
  const d = new Date(value);
  ensure(value && !Number.isNaN(d.getTime()), 400, `${name} 값을 확인하세요.`);
  return d;
};
export const budgetStatus = (value) => {
  const status = choice(String(value || "").toUpperCase(), ["DRAFT", "OPEN", "CONFIRMED", "CLOSED"]);
  return status === "OPEN" ? "CONFIRMED" : status;
};
export const budgetDecisionStatus = (currentAmount, approvedExpense) => {
  const current = Number(currentAmount);
  const approved = Number(approvedExpense);
  if (!Number.isFinite(current) || !Number.isFinite(approved) || current === 0) return "CALCULATION_UNAVAILABLE";
  if (approved > current) return "OVER_LIMIT";
  if ((approved / current) * 100 >= 80) return "NEAR_LIMIT";
  return "NORMAL";
};
export const token = () => randomBytes(32).toString("base64url");
export const tokenHash = (value) => createHash("sha256").update(value).digest("hex");
export function csv(textValue) {
  const parsed = [], row = [];
  let cell = "", quoted = false;
  const finishCell = () => { row.push(cell); cell = ""; };
  const finishRow = () => { if (row.some((v) => v.trim())) parsed.push(row.splice(0)); else row.splice(0); };
  for (let i = 0; i < textValue.length; i += 1) {
    const c = textValue[i];
    if (quoted && c === '"' && textValue[i + 1] === '"') { cell += '"'; i += 1; }
    else if (c === '"') quoted = !quoted;
    else if (c === "," && !quoted) finishCell();
    else if ((c === "\n" || c === "\r") && !quoted) {
      if (c === "\r" && textValue[i + 1] === "\n") i += 1;
      finishCell(); finishRow();
    } else cell += c;
  }
  finishCell(); finishRow();
  ensure(parsed.length > 1, 400, "CSV 헤더와 데이터가 필요합니다.");
  const headers = parsed.shift().map((v) => v.trim().toLowerCase());
  return parsed.map((values) => Object.fromEntries(headers.map((key, i) => [key, (values[i] || "").trim()])));
}
export const csvText = (headers, records) =>
  [headers.join(","), ...records.map((record) => headers.map((header) => `"${String(record[header] ?? "").replaceAll('"', '""')}"`).join(","))].join("\r\n");
