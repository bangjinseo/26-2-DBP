import { createDb, rows } from "../src/db.mjs";
const db = await createDb();
try {
  await db.transaction(async (c) => {
    const objects = await rows(
      c,
      `SELECT object_name,object_type,status FROM user_objects WHERE object_name IN ('USER_ACCOUNT','ROLE','PERMISSION','ROLE_PERMISSION','STUDENT','STUDENT_CHANGE_REQUEST','TOPCIT_ROUND','TOPCIT_SCORE','STUDENT_TOPCIT_WORKFLOW','SIGNUP_REQUEST','AUTH_SESSION','PASSWORD_RESET_TOKEN','LOGIN_HISTORY','TRG_ACCOUNT_STATUS_SYNC') ORDER BY object_name,object_type`,
    );
    const columns = await rows(
      c,
      `SELECT column_name FROM user_tab_columns WHERE table_name='USER_ACCOUNT' ORDER BY column_id`,
    );
    const errors = await rows(
      c,
      `SELECT name,type,line,position FROM user_errors WHERE name IN ('STUDENT_TOPCIT_WORKFLOW','TRG_ACCOUNT_STATUS_SYNC') ORDER BY name,sequence`,
    );
    console.log(
      JSON.stringify(
        {
          objects,
          accountColumns: columns.map((r) => r.COLUMN_NAME),
          compileErrors: errors,
        },
        null,
        2,
      ),
    );
  });
} finally {
  await db.close();
}
