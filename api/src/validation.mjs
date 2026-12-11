export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export function ensure(ok, status, message) {
  if (!ok) throw new HttpError(status, message);
}
export function text(value, name, max = 500) {
  ensure(
    typeof value === "string" && value.trim().length > 0 && value.length <= max,
    400,
    `${name} 값을 확인하세요.`,
  );
  return value.trim();
}
export function id(value) {
  const n = Number(value);
  ensure(Number.isSafeInteger(n) && n > 0, 400, "ID 값을 확인하세요.");
  return n;
}
export function password(value) {
  ensure(
    typeof value === "string" &&
      value.length >= 12 &&
      Buffer.byteLength(value, "utf8") <= 72,
    400,
    "비밀번호는 12자 이상, UTF-8 72바이트 이하로 입력하세요.",
  );
  return value;
}
export function loginPassword(value) {
  ensure(
    typeof value === "string" &&
      value.length > 0 &&
      Buffer.byteLength(value, "utf8") <= 72,
    400,
    "비밀번호를 확인하세요.",
  );
  return value;
}
export function email(value) {
  const e = text(value, "이메일", 254).toLowerCase();
  ensure(
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e),
    400,
    "이메일 형식을 확인하세요.",
  );
  return e;
}
export function choice(v, allowed) {
  ensure(allowed.includes(v), 400, "허용되지 않은 값입니다.");
  return v;
}
export function score(v) {
  ensure(
    typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 1000,
    400,
    "점수는 0~1000 범위의 정수여야 합니다.",
  );
  return v;
}
export function date(v) {
  ensure(
    typeof v === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(v) &&
      !Number.isNaN(Date.parse(v)) &&
      new Date(v).toISOString().slice(0, 10) === v,
    400,
    "날짜를 확인하세요.",
  );
  return v;
}
export function paging(q) {
  const page = q.page === undefined ? 1 : id(q.page);
  ensure(page <= 100000, 400, "페이지 범위를 초과했습니다.");
  return { offset: (page - 1) * 25, limit: 26 };
}
export function pageResult(items) {
  return { items: items.slice(0, 25), hasNext: items.length > 25 };
}
