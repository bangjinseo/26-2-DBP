import { Router } from "express";
import bcrypt from "bcryptjs";
import { one, outNumber, audit } from "../db.mjs";
import {
  ensure,
  text,
  email,
  password,
  loginPassword,
  choice,
} from "../validation.mjs";
import {
  authenticated,
  digest,
  token,
  issueSession,
  setCookies,
  clearCookies,
  loadUser,
  revoke,
} from "../security.mjs";

// Equal-cost comparison for unknown users; never accept the dummy password.
const dummyHash = await bcrypt.hash("dummy-not-a-user-password", 12);
export function authRouter(db, sendReset) {
  const r = Router();
  r.post("/register", async (req, res) => {
    const b = req.body;
    const loginId = text(b.loginId, "아이디", 50);
    ensure(
      /^[a-zA-Z0-9_.-]{4,50}$/.test(loginId),
      400,
      "아이디는 영문·숫자·._- 4~50자로 입력하세요.",
    );
    const mail = email(b.email),
      role = choice(b.role, ["ADMIN", "PROFESSOR", "STUDENT"]),
      name = text(b.displayName, "이름", 50),
      studentNo = role === "STUDENT" ? text(b.studentNo, "학번", 20) : null,
      hash = await bcrypt.hash(password(b.password), 12);
    await db.transaction(async (c) => {
      let studentId = null;
      if (role === "STUDENT") {
        const s = await one(
          c,
          "SELECT student_id FROM student WHERE student_no=:no FOR UPDATE",
          { no: studentNo },
        );
        ensure(s, 400, "등록된 학번이 아닙니다. 학번을 확인하세요.");
        const pending = await one(
          c,
          `SELECT request_id FROM signup_request WHERE student_id=:sid AND request_status='PENDING'`,
          { sid: s.STUDENT_ID },
        );
        ensure(!pending, 409, "해당 학번으로 처리 대기 중인 가입 신청이 있습니다.");
        studentId = s.STUDENT_ID;
      }
      const result = await c.execute(
        `INSERT INTO user_account(user_id,role_id,login_id,password_info,user_type,email,account_status,password_changed_at) SELECT portal_user_seq.NEXTVAL,role_id,:loginId,:hash,role_code,:mail,'PENDING',SYS_EXTRACT_UTC(SYSTIMESTAMP) FROM role WHERE role_code=:role AND is_active='Y'`,
        { loginId, hash, mail, role },
      );
      ensure(result.rowsAffected === 1, 400, "신청 가능한 역할이 아닙니다.");
      const u = await one(
        c,
        "SELECT user_id FROM user_account WHERE login_id=:loginId",
        { loginId },
      );
      await c.execute(
        `INSERT INTO signup_request(user_id,requested_role,student_id,display_name) VALUES(:id,:role,:studentId,:name)`,
        { id: u.USER_ID, role, studentId, name },
      );
      await audit(
        c,
        u.USER_ID,
        "USER_ACCOUNT",
        u.USER_ID,
        "REGISTER",
        null,
        "PENDING",
        "공개 가입 신청",
      );
    });
    res.status(201).json({
      message:
        "가입 신청이 접수되었습니다. 마스터관리자 승인 후 로그인할 수 있습니다.",
    });
  });
  r.post("/login", async (req, res) => {
    const loginId = text(req.body.loginId, "아이디", 50);
    const secret = loginPassword(req.body.password);
    const result = await db.transaction(async (c) => {
      const u = await one(
        c,
        `SELECT u.*,r.is_active role_active,CASE WHEN u.locked_until>SYS_EXTRACT_UTC(SYSTIMESTAMP) THEN 1 ELSE 0 END is_locked FROM user_account u JOIN role r ON r.role_id=u.role_id WHERE login_id=:loginId FOR UPDATE OF u.failed_login_count`,
        { loginId },
      );
      const hasRealHash = !!u?.PASSWORD_INFO?.match(/^\$2[aby]\$\d\d\$.{53}$/);
      const comparison = await bcrypt.compare(
        secret,
        hasRealHash ? u.PASSWORD_INFO : dummyHash,
      );
      const valid = hasRealHash && comparison;
      const locked = u?.IS_LOCKED === 1;
      const allowed =
        u &&
        valid &&
        !locked &&
        u.ACCOUNT_STATUS === "ACTIVE" &&
        u.IS_ACTIVE === "Y" &&
        u.ROLE_ACTIVE === "Y";
      await c.execute(
        `INSERT INTO login_history(user_id,succeeded,reason) VALUES(:id,:ok,:reason)`,
        {
          id: u?.USER_ID ?? null,
          ok: allowed ? "Y" : "N",
          reason: allowed ? "SUCCESS" : locked ? "LOCKED" : "DENIED",
        },
      );
      if (!allowed) {
        if (u && !locked && !valid)
          await c.execute(
            `UPDATE user_account SET failed_login_count=CASE WHEN locked_until IS NOT NULL AND locked_until<=SYS_EXTRACT_UTC(SYSTIMESTAMP) THEN 1 ELSE failed_login_count+1 END,locked_until=CASE WHEN (CASE WHEN locked_until IS NOT NULL AND locked_until<=SYS_EXTRACT_UTC(SYSTIMESTAMP) THEN 1 ELSE failed_login_count+1 END)>=5 THEN SYS_EXTRACT_UTC(SYSTIMESTAMP)+INTERVAL '15' MINUTE ELSE NULL END WHERE user_id=:id`,
            { id: u.USER_ID },
          );
        return null; // Commit failed attempts; do not throw inside transaction.
      }
      await c.execute(
        `UPDATE user_account SET failed_login_count=0,locked_until=NULL,last_login_at=SYS_EXTRACT_UTC(SYSTIMESTAMP) WHERE user_id=:id`,
        { id: u.USER_ID },
      );
      return {
        tokens: await issueSession(c, u.USER_ID),
        user: await loadUser(c, u.USER_ID),
      };
    });
    ensure(
      result,
      401,
      "로그인할 수 없습니다. 입력 정보, 승인 상태 또는 잠금 여부를 확인하세요.",
    );
    setCookies(res, result.tokens);
    res.json({ user: result.user });
  });
  r.post("/logout", async (req, res) => {
    const access = req.cookies["__Host-portal"] || "",
      refresh = req.cookies["__Host-portal-refresh"] || "";
    await db.transaction((c) =>
      c.execute(
        `UPDATE auth_session SET revoked_at=SYS_EXTRACT_UTC(SYSTIMESTAMP) WHERE (token_hash=:accessHash OR refresh_hash=:refresh) AND revoked_at IS NULL`,
        { accessHash: digest(access), refresh: digest(refresh) },
      ),
    );
    clearCookies(res);
    res.json({ message: "로그아웃되었습니다." });
  });
  r.post("/refresh", async (req, res) => {
    const value = req.cookies["__Host-portal-refresh"];
    ensure(
      typeof value === "string" && value.length === 43,
      401,
      "다시 로그인하세요.",
    );
    const result = await db.transaction(async (c) => {
      // Lock account before session in every credential mutation to avoid reset/refresh deadlocks.
      const found = await one(
        c,
        "SELECT user_id FROM auth_session WHERE refresh_hash=:hash",
        { hash: digest(value) },
      );
      ensure(found, 401, "다시 로그인하세요.");
      await one(
        c,
        "SELECT user_id FROM user_account WHERE user_id=:id FOR UPDATE",
        { id: found.USER_ID },
      );
      const s = await one(
        c,
        `SELECT session_id,user_id FROM auth_session WHERE refresh_hash=:hash AND revoked_at IS NULL AND refresh_expires_at>SYS_EXTRACT_UTC(SYSTIMESTAMP) FOR UPDATE`,
        { hash: digest(value) },
      );
      ensure(s, 401, "다시 로그인하세요.");
      const user = await loadUser(c, s.USER_ID);
      const access = token(),
        refresh = token();
      await c.execute(
        `UPDATE auth_session SET token_hash=:accessHash,refresh_hash=:refresh,expires_at=LEAST(SYS_EXTRACT_UTC(SYSTIMESTAMP)+INTERVAL '15' MINUTE,refresh_expires_at) WHERE session_id=:id`,
        { accessHash: digest(access), refresh: digest(refresh), id: s.SESSION_ID },
      );
      return { user, tokens: { access, refresh } };
    });
    setCookies(res, result.tokens);
    res.json({ user: result.user });
  });
  r.get("/me", authenticated(db), (req, res) => res.json({ user: req.user }));
  r.post("/change-password", authenticated(db), async (req, res) => {
    const old = loginPassword(req.body.oldPassword),
      secret = password(req.body.newPassword);
    ensure(old !== secret, 400, "기존 비밀번호와 다른 값을 입력하세요.");
    const hash = await bcrypt.hash(secret, 12);
    await db.transaction(async (c) => {
      const u = await one(
        c,
        "SELECT password_info FROM user_account WHERE user_id=:id FOR UPDATE",
        { id: req.user.userId },
      );
      await loadUser(c, req.user.userId);
      ensure(
        await bcrypt.compare(old, u.PASSWORD_INFO),
        400,
        "현재 비밀번호가 일치하지 않습니다.",
      );
      await c.execute(
        `UPDATE user_account SET password_info=:hash,password_changed_at=SYS_EXTRACT_UTC(SYSTIMESTAMP) WHERE user_id=:id`,
        { id: req.user.userId, hash },
      );
      await revoke(c, req.user.userId);
      await c.execute(
        "UPDATE password_reset_token SET used_at=SYS_EXTRACT_UTC(SYSTIMESTAMP) WHERE user_id=:id AND used_at IS NULL",
        { id: req.user.userId },
      );
      await audit(
        c,
        req.user.userId,
        "USER_ACCOUNT",
        req.user.userId,
        "PASSWORD_CHANGE",
        null,
        null,
        "비밀번호 변경",
      );
    });
    clearCookies(res);
    res.json({ message: "비밀번호가 변경되었습니다. 다시 로그인하세요." });
  });
  r.post("/forgot-password", async (req, res) => {
    const mail = email(req.body.email);
    ensure(
      sendReset,
      503,
      "메일 발송 설정이 필요합니다. 관리자에게 문의하세요.",
    );
    const reset = token();
    const target = await db.transaction(async (c) => {
      const u = await one(
        c,
        `SELECT user_id,email FROM user_account WHERE LOWER(email)=:mail AND account_status='ACTIVE' AND is_active='Y' FOR UPDATE`,
        { mail },
      );
      if (!u) return null;
      await c.execute(
        "UPDATE password_reset_token SET used_at=SYS_EXTRACT_UTC(SYSTIMESTAMP) WHERE user_id=:id AND used_at IS NULL",
        { id: u.USER_ID },
      );
      await c.execute(
        `INSERT INTO password_reset_token(user_id,token_hash,expires_at) VALUES(:id,:hash,SYS_EXTRACT_UTC(SYSTIMESTAMP)+INTERVAL '30' MINUTE)`,
        { id: u.USER_ID, hash: digest(reset) },
      );
      return u.EMAIL;
    });
    if (target) {
      try {
        await sendReset(target, reset);
      } catch {
        await db.transaction((c) =>
          c.execute(
            "UPDATE password_reset_token SET used_at=SYS_EXTRACT_UTC(SYSTIMESTAMP) WHERE token_hash=:hash",
            { hash: digest(reset) },
          ),
        );
      }
    }
    res.json({ message: "가입된 활성 계정이면 재설정 안내를 발송합니다." });
  });
  r.post("/reset-password", async (req, res) => {
    const value = text(req.body.token, "재설정 토큰", 100),
      hash = await bcrypt.hash(password(req.body.newPassword), 12);
    await db.transaction(async (c) => {
      const found = await one(
        c,
        "SELECT user_id FROM password_reset_token WHERE token_hash=:hash",
        { hash: digest(value) },
      );
      ensure(found, 400, "유효하지 않거나 만료된 링크입니다.");
      await one(
        c,
        "SELECT user_id FROM user_account WHERE user_id=:id FOR UPDATE",
        { id: found.USER_ID },
      );
      const t = await one(
        c,
        `SELECT reset_id,user_id FROM password_reset_token WHERE token_hash=:hash AND used_at IS NULL AND expires_at>SYS_EXTRACT_UTC(SYSTIMESTAMP) FOR UPDATE`,
        { hash: digest(value) },
      );
      ensure(t, 400, "유효하지 않거나 만료된 링크입니다.");
      await loadUser(c, t.USER_ID);
      await c.execute(
        `UPDATE user_account SET password_info=:hash,password_changed_at=SYS_EXTRACT_UTC(SYSTIMESTAMP),failed_login_count=0,locked_until=NULL WHERE user_id=:id`,
        { hash, id: t.USER_ID },
      );
      await c.execute(
        "UPDATE password_reset_token SET used_at=SYS_EXTRACT_UTC(SYSTIMESTAMP) WHERE user_id=:id AND used_at IS NULL",
        { id: t.USER_ID },
      );
      await revoke(c, t.USER_ID);
      await audit(
        c,
        t.USER_ID,
        "USER_ACCOUNT",
        t.USER_ID,
        "PASSWORD_RESET",
        null,
        null,
        "이메일 재설정",
      );
    });
    clearCookies(res);
    res.json({ message: "비밀번호가 재설정되었습니다." });
  });
  return r;
}
