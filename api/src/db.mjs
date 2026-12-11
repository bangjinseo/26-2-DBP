import oracledb from "oracledb";
oracledb.outFormat = oracledb.OUT_FORMAT_OBJECT;
oracledb.fetchAsString = [oracledb.CLOB];
export async function createDb() {
  for (const k of ["DB_USER", "DB_PASSWORD", "DB_CONNECT_STRING"])
    if (!process.env[k]) throw new Error(`Missing ${k}`);
  const pool = await oracledb.createPool({
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    connectString: process.env.DB_CONNECT_STRING,
    poolMin: 1,
    poolMax: 6,
  });
  return {
    transaction: (fn) => transaction(pool, fn),
    close: () => pool.close(10),
  };
}
export async function transaction(pool, fn) {
  const c = await pool.getConnection();
  try {
    const result = await fn(c);
    await c.commit();
    return result;
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    await c.close();
  }
}
export async function rows(c, sql, binds = {}) {
  return (await c.execute(sql, binds)).rows;
}
export async function one(c, sql, binds = {}) {
  return (await rows(c, sql, binds))[0];
}
export const outNumber = () => ({
  dir: oracledb.BIND_OUT,
  type: oracledb.NUMBER,
});
export async function audit(
  c,
  actor,
  type,
  id,
  action,
  oldValue,
  newValue,
  reason,
) {
  await c.execute(
    `INSERT INTO change_log(actor_user_id,target_type,target_id,action_type,old_value,new_value,reason) VALUES(:actor,:type,:id,:action,:oldValue,:newValue,:reason)`,
    {
      actor,
      type,
      id,
      action,
      oldValue: oldValue ?? null,
      newValue: newValue ?? null,
      reason: reason ?? null,
    },
  );
}
