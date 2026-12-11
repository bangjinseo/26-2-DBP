// Offline operator CLI. Secrets come only from environment, never arguments or logs.
import bcrypt from "bcryptjs";
import { createDb, one, audit } from "../src/db.mjs";
import { text, password, email, ensure, choice } from "../src/validation.mjs";
import { revoke } from "../src/security.mjs";
const loginId = text(process.env.PROVISION_LOGIN, "PROVISION_LOGIN", 50);
const hash = await bcrypt.hash(password(process.env.PROVISION_PASSWORD), 12);
const mail = email(process.env.PROVISION_EMAIL);
const db = await createDb();
try {
  await db.transaction(async (c) => {
    let u = await one(
      c,
      "SELECT user_id,user_type FROM user_account WHERE login_id=:loginId FOR UPDATE",
      { loginId },
    );
    if (!u) {
      const role = choice(process.env.PROVISION_ROLE, [
        "MASTER",
        "ADMIN",
        "PROFESSOR",
      ]);
      const result = await c.execute(
        `INSERT INTO user_account(user_id,role_id,login_id,password_info,user_type,email,account_status,password_changed_at) SELECT portal_user_seq.NEXTVAL,role_id,:loginId,:hash,role_code,:mail,'ACTIVE',SYSTIMESTAMP FROM role WHERE role_code=:role AND is_active='Y'`,
        { loginId, hash, mail, role },
      );
      ensure(result.rowsAffected === 1, 400, "Role missing");
      u = await one(
        c,
        "SELECT user_id,user_type FROM user_account WHERE login_id=:loginId",
        { loginId },
      );
    } else {
      ensure(
        process.env.PROVISION_EXISTING === "YES",
        400,
        "Existing account: set PROVISION_EXISTING=YES explicitly",
      );
      await c.execute(
        `UPDATE user_account SET password_info=:hash,email=:mail,account_status='ACTIVE',password_changed_at=SYSTIMESTAMP,failed_login_count=0,locked_until=NULL WHERE user_id=:id`,
        { hash, mail, id: u.USER_ID },
      );
    }
    await revoke(c, u.USER_ID);
    await c.execute(
      "UPDATE password_reset_token SET used_at=SYSTIMESTAMP WHERE user_id=:id AND used_at IS NULL",
      { id: u.USER_ID },
    );
    await audit(
      c,
      u.USER_ID,
      "USER_ACCOUNT",
      u.USER_ID,
      "PROVISION",
      null,
      u.USER_TYPE,
      "운영자 CLI 자격 증명 설정",
    );
  });
  console.log("Account provisioned. Password is not printed.");
} finally {
  await db.close();
}
