import { createHash, randomBytes } from "node:crypto";
import { one, rows } from "./db.mjs";
import { ensure } from "./validation.mjs";
export const digest = (v) => createHash("sha256").update(v).digest("hex");
export const token = () => randomBytes(32).toString("base64url");
export const cookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "strict",
  path: "/",
};
export function setCookies(res, tokens) {
  res.cookie("__Host-portal", tokens.access, {
    ...cookieOptions,
    maxAge: 15 * 60 * 1000,
  });
  res.cookie("__Host-portal-refresh", tokens.refresh, {
    ...cookieOptions,
    maxAge: 7 * 86400000,
  });
}
export function clearCookies(res) {
  res.clearCookie("__Host-portal", cookieOptions);
  res.clearCookie("__Host-portal-refresh", cookieOptions);
}
export function originGuard(origin) {
  return (req, res, next) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method))
      ensure(
        req.get("origin") === origin,
        403,
        "허용되지 않은 요청 출처입니다.",
      );
    next();
  };
}
export async function loadUser(c, userId) {
  const u = await one(
    c,
    `SELECT u.user_id,u.login_id,u.user_type,s.student_id FROM user_account u JOIN role r ON r.role_id=u.role_id LEFT JOIN student s ON s.user_id=u.user_id WHERE u.user_id=:id AND u.is_active='Y' AND u.account_status='ACTIVE' AND r.is_active='Y'`,
    { id: userId },
  );
  ensure(u, 401, "로그인이 필요합니다.");
  const permissions = await rows(
    c,
    `SELECT p.function_code FROM user_account u JOIN role_permission rp ON rp.role_id=u.role_id JOIN permission p ON p.permission_id=rp.permission_id WHERE u.user_id=:id`,
    { id: userId },
  );
  return {
    userId: u.USER_ID,
    loginId: u.LOGIN_ID,
    role: u.USER_TYPE,
    studentId: u.STUDENT_ID ?? null,
    permissions: permissions.map((p) => p.FUNCTION_CODE),
  };
}
async function userFromAccessCookie(db, value) {
  ensure(
    typeof value === "string" && value.length === 43,
    401,
    "로그인이 필요합니다.",
  );
  return db.transaction(async (c) => {
    const s = await one(
      c,
      `SELECT user_id FROM auth_session WHERE token_hash=:hash AND revoked_at IS NULL AND expires_at>SYS_EXTRACT_UTC(SYSTIMESTAMP) AND refresh_expires_at>SYS_EXTRACT_UTC(SYSTIMESTAMP)`,
      { hash: digest(value) },
    );
    ensure(s, 401, "세션이 만료되었습니다.");
    return loadUser(c, s.USER_ID);
  });
}
export function authenticated(db) {
  return async (req, res, next) => {
    req.user = await userFromAccessCookie(db, req.cookies["__Host-portal"]);
    next();
  };
}
// Public lecture registration/check-in accepts guests, but validates a supplied
// portal cookie exactly like an authenticated route. Invalid cookies never fall
// back to guest access.
export function optionalAuthenticated(db) {
  return async (req, res, next) => {
    const value = req.cookies["__Host-portal"];
    req.user = value ? await userFromAccessCookie(db, value) : null;
    next();
  };
}
export function permit(...codes) {
  return (req, res, next) => {
    ensure(
      req.user && codes.some((p) => req.user.permissions.includes(p)),
      403,
      "기능 접근 권한이 없습니다.",
    );
    next();
  };
}
export function master(req, res, next) {
  ensure(
    req.user?.role === "MASTER",
    403,
    "마스터관리자만 처리할 수 있습니다.",
  );
  next();
}
export function staff(req, res, next) {
  ensure(
    ["ADMIN", "MASTER"].includes(req.user?.role),
    403,
    "관리자만 처리할 수 있습니다.",
  );
  next();
}
export async function issueSession(c, userId) {
  const access = token(),
    refresh = token();
  await c.execute(
    `INSERT INTO auth_session(user_id,token_hash,refresh_hash,expires_at,refresh_expires_at) VALUES(:id,:accessHash,:refresh,SYS_EXTRACT_UTC(SYSTIMESTAMP)+INTERVAL '15' MINUTE,SYS_EXTRACT_UTC(SYSTIMESTAMP)+INTERVAL '7' DAY)`,
    { id: userId, accessHash: digest(access), refresh: digest(refresh) },
  );
  return { access, refresh };
}
export async function revoke(c, userId) {
  await c.execute(
    `UPDATE auth_session SET revoked_at=SYS_EXTRACT_UTC(SYSTIMESTAMP) WHERE user_id=:id AND revoked_at IS NULL`,
    { id: userId },
  );
}
