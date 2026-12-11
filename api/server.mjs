import crypto from 'node:crypto';
import http from 'node:http';
import oracledb from 'oracledb';
import QRCode from 'qrcode';

const requiredEnv = ['DB_USER', 'DB_PASSWORD', 'DB_CONNECT_STRING'];
for (const key of requiredEnv) if (!process.env[key]) {
  console.error(`Missing required environment variable: ${key}`); process.exit(1);
}
const port = Number(process.env.PORT || 8787);
const host = process.env.API_HOST || '127.0.0.1';
const allowedOrigin = process.env.CORS_ORIGIN || 'http://127.0.0.1:43127';
const sessionSecret = process.env.AUTH_SESSION_SECRET || '';
const devActor = process.env.NODE_ENV === 'production' ? '' : process.env.DEV_ACTOR_USER_ID || '';
oracledb.outFormat = oracledb.OUT_FORMAT_OBJECT;
const pool = await oracledb.createPool({
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  connectString: process.env.DB_CONNECT_STRING,
  poolMin: 1,
  poolMax: 8,
  poolIncrement: 1
});

class ClientError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function send(res, status, payload, headers = {}) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': allowedOrigin,
    'access-control-allow-credentials': 'true',
    'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS',
    'access-control-allow-headers': 'content-type,authorization,x-actor-id',
    ...headers
  });
  res.end(payload === null || status === 204
    ? ''
    : headers['content-type']?.startsWith('text/csv') ? payload : JSON.stringify(payload));
}

function fail(message, status = 400) { throw new ClientError(status, message); }

function asNumber(value, name, { allowZero = false } = {}) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < (allowZero ? 0 : 1)) {
    throw new ClientError(400, `${name} must be ${allowZero ? 'a non-negative' : 'a positive'} integer`);
  }
  return parsed;
}

function asAmount(value, name) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) throw new ClientError(400, `${name} must be non-negative`);
  return parsed;
}

function requiredText(value, name, max = 500) {
  const text = String(value ?? '').trim();
  if (!text || text.length > max) {
    throw new ClientError(400, `${name} is required and must be at most ${max} characters`);
  }
  return text;
}

function optionalText(value, max = 500) {
  if (value === null || value === undefined || value === '') return null;
  const text = String(value).trim();
  if (text.length > max) throw new ClientError(400, `text must be at most ${max} characters`);
  return text || null;
}

function dateValue(value, name, optional = false) {
  if (!value && optional) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) {
    throw new ClientError(400, `${name} must be YYYY-MM-DD`);
  }
  return String(value);
}

function statusValue(value) {
  const status = String(value || '').trim().toUpperCase();
  if (!['DRAFT', 'OPEN', 'CONFIRMED', 'CLOSED'].includes(status)) {
    throw new ClientError(400, 'Invalid budget status');
  }
  return status === 'CONFIRMED' ? 'OPEN' : status;
}

function nullableString(value) {
  return { val: value ?? null, type: oracledb.STRING };
}

function actorFromSession(req) {
  if (devActor) return asNumber(devActor, 'DEV_ACTOR_USER_ID');
  if (!sessionSecret) throw new ClientError(503, 'Authentication session verifier is not configured');
  const authorization = req.headers.authorization || '';
  if (!authorization.startsWith('Bearer ')) throw new ClientError(401, 'Login session is required');
  const [payloadPart, signaturePart, extra] = authorization.slice(7).split('.');
  if (!payloadPart || !signaturePart || extra) throw new ClientError(401, 'Invalid login session');
  const expected = crypto.createHmac('sha256', sessionSecret).update(payloadPart).digest();
  let signature;
  try {
    signature = Buffer.from(signaturePart, 'base64url');
  } catch {
    throw new ClientError(401, 'Invalid login session');
  }
  if (signature.length !== expected.length || !crypto.timingSafeEqual(signature, expected)) {
    throw new ClientError(401, 'Invalid login session');
  }
  let payload;
  try {
    payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
  } catch {
    throw new ClientError(401, 'Invalid login session');
  }
  if (!payload.exp || payload.exp * 1000 <= Date.now()) throw new ClientError(401, 'Login session expired');
  return asNumber(payload.userId, 'session userId');
}

async function withConnection(work, { commit = false } = {}) {
  let connection;
  try {
    connection = await pool.getConnection();
    const result = await work(connection);
    if (commit) await connection.commit();
    return result;
  } catch (error) {
    if (connection && commit) await connection.rollback();
    throw error;
  } finally {
    if (connection) await connection.close();
  }
}

function positiveInt(value, name) { return asNumber(value, name); }
function timestamp(value, name) { const d = new Date(value); if (!value || Number.isNaN(d.getTime())) fail(`${name} must be a valid date/time`); return d; }
function actorId(req) {
  if (devActor) return asNumber(devActor, 'DEV_ACTOR_USER_ID');
  if (req.headers.authorization) return actorFromSession(req);
  if (process.env.NODE_ENV !== 'production' && req.headers['x-actor-id']) {
    return positiveInt(req.headers['x-actor-id'], 'x-actor-id');
  }
  if (!sessionSecret) fail('Authentication session verifier is not configured', 503);
  fail('Login session is required', 401);
}
async function assertAdmin(actor) {
  const rows = await query(`SELECT COUNT(*) allowed FROM user_account WHERE user_id=:actor AND is_active='Y'
    AND user_type IN ('ADMIN','MASTER')`, { actor });
  if (Number(rows[0]?.ALLOWED) !== 1) fail('Administrator access required', 403);
}
async function assertMaster(actor) {
  const rows = await query(`SELECT COUNT(*) allowed FROM user_account WHERE user_id=:actor AND is_active='Y' AND user_type='MASTER'`, { actor });
  if (Number(rows[0]?.ALLOWED) !== 1) fail('Master administrator access required', 403);
}
async function assertLectureReader(actor, lectureId) {
  const rows = await query(`SELECT COUNT(*) allowed FROM lecture_event e WHERE e.lecture_id=:lecture_id AND (
    EXISTS(SELECT 1 FROM user_account u WHERE u.user_id=:actor AND u.is_active='Y' AND u.user_type IN ('ADMIN','MASTER'))
    OR EXISTS(SELECT 1 FROM lecture_professor_user pu WHERE pu.user_id=:actor AND pu.professor_id=e.professor_id))`,
  { actor, lecture_id: lectureId });
  if (Number(rows[0]?.ALLOWED) !== 1) fail('Lecture is not assigned to this user', 403);
}
async function assertSurveyReader(actor, surveyId) {
  const rows = await query(`SELECT COUNT(*) allowed FROM satisfaction_survey s WHERE s.survey_id=:survey_id AND (
    EXISTS(SELECT 1 FROM user_account u WHERE u.user_id=:actor AND u.is_active='Y' AND u.user_type IN ('ADMIN','MASTER'))
    OR EXISTS(SELECT 1 FROM lecture_event e JOIN lecture_professor_user pu ON pu.professor_id=e.professor_id
      WHERE e.lecture_id=s.lecture_id AND pu.user_id=:actor))`, { actor, survey_id: surveyId });
  if (Number(rows[0]?.ALLOWED) !== 1) fail('Survey results are not assigned to this user', 403);
}
async function body(req) {
  const chunks = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > 5_000_000) fail('Request body is too large', 413); chunks.push(chunk); }
  if (!chunks.length) return {};
  const raw = Buffer.concat(chunks).toString('utf8');
  try { return JSON.parse(raw); } catch { fail('Request body must be valid JSON'); }
}
async function readBody(req) { return body(req); }
async function transaction(fn) {
  const conn = await pool.getConnection();
  try { const result = await fn(conn); await conn.commit(); return result; }
  catch (error) { await conn.rollback(); throw error; }
  finally { await conn.close(); }
}
async function call(conn, sql, binds) { return conn.execute(sql, binds, { autoCommit: false }); }
function outNumber(result, name) { return result.outBinds[name]; }
function csvRows(text) {
  const rows = []; let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted && c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
    else if (c === '"') quoted = !quoted;
    else if (c === ',' && !quoted) { row.push(cell); cell = ''; }
    else if ((c === '\n' || c === '\r') && !quoted) { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); if (row.some(v => v.trim())) rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  row.push(cell); if (row.some(v => v.trim())) rows.push(row);
  if (!rows.length) return [];
  const header = rows.shift().map(v => v.trim().toLowerCase());
  return rows.map(values => Object.fromEntries(header.map((key, i) => [key, (values[i] || '').trim()])));
}
function hashToken(token) { return crypto.createHash('sha256').update(token).digest('hex'); }
function parseDateFilter(value, name) { if (!value) return null; if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) fail(`${name} must be YYYY-MM-DD`); return value; }

async function query(sql, binds = {}) {
  return withConnection(async connection => {
    const result = await connection.execute(sql, binds);
    return result.rows;
  });
}

async function budgetCall(sql, binds = {}) {
  return withConnection(async connection => {
    const result = await connection.execute(sql, binds);
    return result.outBinds || {};
  }, { commit: true });
}

function oracleError(error) {
  if (error instanceof ClientError) return error;
  const code = Math.abs(Number(error.errorNum || 0));
  if (code === 20001) return new ClientError(403, 'Required permission is missing');
  if ([20002, 20003, 20008, 20009, 20010].includes(code)) return new ClientError(409, error.message);
  if ([20004, 20007].includes(code)) return new ClientError(422, error.message);
  if ([1, 1400, 2290, 2291, 2292].includes(code)) return new ClientError(409, 'Database constraint was violated');
  return error;
}

function searchBinds(url) {
  const q = optionalText(url.searchParams.get('q'), 100);
  return {
    project_id: url.searchParams.get('projectId') ? asNumber(url.searchParams.get('projectId'), 'projectId') : null,
    budget_code: optionalText(url.searchParams.get('budgetCode'), 50),
    budget_name: optionalText(url.searchParams.get('budgetName'), 150),
    department_id: url.searchParams.get('departmentId') ? asNumber(url.searchParams.get('departmentId'), 'departmentId') : null,
    item_id: url.searchParams.get('itemId') ? asNumber(url.searchParams.get('itemId'), 'itemId') : null,
    status_filter: optionalText(url.searchParams.get('status'), 20)?.toUpperCase() || null,
    updater: optionalText(url.searchParams.get('updatedBy'), 50),
    from_date: dateValue(url.searchParams.get('from'), 'from', true),
    to_date: dateValue(url.searchParams.get('to'), 'to', true),
    search_text: q,
    search_like: `%${(q || '').toUpperCase()}%`
  };
}

async function listBudgets(url) {
  const binds = searchBinds(url);
  if (binds.status_filter === 'OPEN') binds.status_filter = 'CONFIRMED';
  return query(`
    SELECT project_budget_id,budget_code,budget_name,project_id,project_name,
           budget_item_id,item_code,item_name,parent_budget_item_id,
           owner_department_id,department_name,use_start_date,use_end_date,
           initial_amount,current_amount,spending_limit,status,display_status,
           input_user_id,input_user_name,input_at,updated_by,updated_by_name,updated_at,
           approved_expense,pending_count,budget_balance,adjustable_balance,execution_rate
    FROM v_budget_management
    WHERE (:project_id IS NULL OR project_id=:project_id)
      AND (:budget_code IS NULL OR UPPER(budget_code) LIKE '%'||UPPER(:budget_code)||'%')
      AND (:budget_name IS NULL OR UPPER(budget_name) LIKE '%'||UPPER(:budget_name)||'%')
      AND (:department_id IS NULL OR owner_department_id=:department_id)
      AND (:item_id IS NULL OR budget_item_id=:item_id)
      AND (:status_filter IS NULL OR status=:status_filter)
      AND (:updater IS NULL OR UPPER(NVL(updated_by_name,input_user_name)) LIKE '%'||UPPER(:updater)||'%')
      AND (:from_date IS NULL OR use_end_date>=TO_DATE(:from_date,'YYYY-MM-DD'))
      AND (:to_date IS NULL OR use_start_date<=TO_DATE(:to_date,'YYYY-MM-DD'))
      AND (:search_text IS NULL OR UPPER(budget_code||' '||budget_name||' '||project_name||' '||department_name||' '||item_name) LIKE :search_like)
    ORDER BY project_name,budget_code,project_budget_id
  `, binds);
}

async function listTransactions(projectBudgetId, url) {
  const type = (url.searchParams.get('type') || 'ALL').toUpperCase();
  const status = (url.searchParams.get('status') || 'ALL').toUpperCase();
  const fromDate = dateValue(url.searchParams.get('from'), 'from', true);
  const toDate = dateValue(url.searchParams.get('to'), 'to', true);
  const searchText = (url.searchParams.get('q') || '').trim().toUpperCase();
  if (!['ALL', 'INCOME', 'EXPENSE'].includes(type)) throw new ClientError(400, 'Invalid transaction type');
  if (!['ALL', 'APPROVED', 'PENDING', 'REJECTED', 'PAID', 'RECEIVED'].includes(status)) {
    throw new ClientError(400, 'Invalid transaction status');
  }
  return query(`
    SELECT transaction_id,project_budget_id,transaction_date,transaction_type,
           detail_item,manager_name,transaction_description,income_amount,
           expense_amount,approval_status,payment_status
    FROM v_budget_transaction
    WHERE project_budget_id=:project_budget_id
      AND (:transaction_type='ALL' OR transaction_type=:transaction_type)
      AND (:status_filter='ALL' OR approval_status=:status_filter OR payment_status=:status_filter)
      AND (:from_date IS NULL OR transaction_date>=TO_DATE(:from_date,'YYYY-MM-DD'))
      AND (:to_date IS NULL OR transaction_date<TO_DATE(:to_date,'YYYY-MM-DD')+1)
      AND (:search_text IS NULL OR UPPER(transaction_id) LIKE :search_like
           OR UPPER(detail_item) LIKE :search_like OR UPPER(manager_name) LIKE :search_like
           OR UPPER(transaction_description) LIKE :search_like)
    ORDER BY transaction_date DESC,transaction_id DESC
  `, {
    project_budget_id: projectBudgetId, transaction_type: type, status_filter: status,
    from_date: fromDate, to_date: toDate, search_text: searchText || null,
    search_like: `%${searchText}%`
  });
}

async function route(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname === '/health') {
    await query('SELECT 1 AS ok FROM dual');
    return send(res, 200, { status: 'ok' });
  }
  if (!/^\/api\/(budget|budgets|expenses|incomes)/.test(url.pathname)) return false;
  const actor = actorId(req);

  if (req.method === 'GET' && url.pathname === '/api/budget/meta') {
    const [projects, items, departments, professors, subjects] = await Promise.all([
      query(`SELECT project_id,project_name,start_date,end_date,status FROM budget_project ORDER BY business_year DESC,project_name`),
      query(`SELECT budget_item_id,item_code,item_name,parent_budget_item_id FROM budget_item WHERE is_active='Y' ORDER BY item_code`),
      query(`SELECT department_id,department_name FROM department WHERE is_active='Y' ORDER BY department_name`),
      query(`SELECT professor_id,name,affiliation FROM professor WHERE is_active='Y' ORDER BY name`),
      query(`SELECT expense_subject_id,subject_name FROM expense_subject WHERE is_active='Y' ORDER BY subject_name`)
    ]);
    return send(res, 200, { projects, items, departments, professors, subjects });
  }

  if (req.method === 'GET' && url.pathname === '/api/budgets') {
    return send(res, 200, { items: await listBudgets(url), actorUserId: actor });
  }

  if (req.method === 'GET' && url.pathname === '/api/budget/items') {
    const projectId = url.searchParams.get('projectId');
    const rows = await query(`
      SELECT project_id,project_budget_id,item_code,item_name,current_amount,
             approved_expense,budget_balance,pending_expense_count,execution_rate,
             total_income,actual_paid,actual_cash_balance,income_data_count,payment_data_count
      FROM v_budget_cash_summary
      WHERE (:project_id IS NULL OR project_id=:project_id)
      ORDER BY project_id,project_budget_id
    `, { project_id: projectId ? asNumber(projectId, 'projectId') : null });
    return send(res, 200, { items: rows, actorUserId: actor });
  }

  if (req.method === 'GET' && url.pathname === '/api/budgets/history') {
    const budgetId = url.searchParams.get('budgetId') ? asNumber(url.searchParams.get('budgetId'), 'budgetId') : null;
    const rows = await query(`
      SELECT h.change_history_id,h.project_budget_id,pb.budget_code,pb.budget_name,
             h.change_type,h.source_project_budget_id,h.target_project_budget_id,
             h.old_amount,h.new_amount,h.old_limit,h.new_limit,h.old_value,h.new_value,
             h.reason,h.changed_at,h.changer_id,u.login_id changer_name
      FROM budget_change_history h
      JOIN project_budget pb ON pb.project_budget_id=h.project_budget_id
      JOIN user_account u ON u.user_id=h.changer_id
      WHERE (:budget_id IS NULL OR h.project_budget_id=:budget_id
             OR h.source_project_budget_id=:budget_id OR h.target_project_budget_id=:budget_id)
      ORDER BY h.changed_at DESC,h.change_history_id DESC
    `, { budget_id: budgetId });
    return send(res, 200, { history: rows });
  }

  let match = url.pathname.match(/^\/api\/budgets\/(\d+)\/transactions$/)
    || url.pathname.match(/^\/api\/budget\/items\/(\d+)\/transactions$/);
  if (req.method === 'GET' && match) {
    return send(res, 200, { transactions: await listTransactions(asNumber(match[1], 'projectBudgetId'), url) });
  }

  if (req.method === 'POST' && url.pathname === '/api/budgets') {
    const body = await readBody(req);
    const out = await budgetCall(`BEGIN budget_cashflow_workflow.create_budget(
      :actor,:project_id,:item_id,:code,:name,:department_id,
      TO_DATE(:start_date,'YYYY-MM-DD'),TO_DATE(:end_date,'YYYY-MM-DD'),
      :amount,:spending_limit,:status,:id); END;`, {
      actor, project_id: asNumber(body.projectId, 'projectId'), item_id: asNumber(body.itemId, 'itemId'),
      code: requiredText(body.budgetCode, 'budgetCode', 50), name: requiredText(body.budgetName, 'budgetName', 150),
      department_id: asNumber(body.departmentId, 'departmentId'),
      start_date: dateValue(body.useStartDate, 'useStartDate'), end_date: dateValue(body.useEndDate, 'useEndDate'),
      amount: asAmount(body.amount, 'amount'), spending_limit: asAmount(body.spendingLimit, 'spendingLimit'),
      status: statusValue(body.status || 'DRAFT'), id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER }
    });
    return send(res, 201, { projectBudgetId: out.id });
  }

  match = url.pathname.match(/^\/api\/budgets\/(\d+)$/);
  if (req.method === 'PATCH' && match) {
    const body = await readBody(req);
    await budgetCall(`BEGIN budget_cashflow_workflow.update_budget(
      :actor,:id,:name,:department_id,TO_DATE(:start_date,'YYYY-MM-DD'),
      TO_DATE(:end_date,'YYYY-MM-DD'),:amount,:spending_limit,:status,:reason); END;`, {
      actor, id: asNumber(match[1], 'budgetId'), name: requiredText(body.budgetName, 'budgetName', 150),
      department_id: asNumber(body.departmentId, 'departmentId'),
      start_date: dateValue(body.useStartDate, 'useStartDate'), end_date: dateValue(body.useEndDate, 'useEndDate'),
      amount: asAmount(body.amount, 'amount'), spending_limit: asAmount(body.spendingLimit, 'spendingLimit'),
      status: statusValue(body.status), reason: requiredText(body.reason, 'reason')
    });
    return send(res, 200, { updated: true });
  }

  if (req.method === 'DELETE' && match) {
    const body = await readBody(req);
    await budgetCall(`BEGIN budget_cashflow_workflow.delete_budget(:actor,:id,:reason); END;`, {
      actor, id: asNumber(match[1], 'budgetId'), reason: requiredText(body.reason, 'reason')
    });
    return send(res, 200, { deleted: true });
  }

  match = url.pathname.match(/^\/api\/budgets\/(\d+)\/copy$/);
  if (req.method === 'POST' && match) {
    const body = await readBody(req);
    const out = await budgetCall(`BEGIN budget_cashflow_workflow.copy_budget(
      :actor,:source,:code,:name,:department_id,TO_DATE(:start_date,'YYYY-MM-DD'),
      TO_DATE(:end_date,'YYYY-MM-DD'),:reason,:id); END;`, {
      actor, source: asNumber(match[1], 'budgetId'), code: requiredText(body.budgetCode, 'budgetCode', 50),
      name: requiredText(body.budgetName, 'budgetName', 150), department_id: asNumber(body.departmentId, 'departmentId'),
      start_date: dateValue(body.useStartDate, 'useStartDate'), end_date: dateValue(body.useEndDate, 'useEndDate'),
      reason: requiredText(body.reason, 'reason'), id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER }
    });
    return send(res, 201, { projectBudgetId: out.id });
  }

  if (req.method === 'POST' && url.pathname === '/api/budgets/bulk-status') {
    const body = await readBody(req);
    if (!Array.isArray(body.ids) || body.ids.length < 1 || body.ids.length > 100) {
      throw new ClientError(400, 'ids must contain 1 to 100 budget IDs');
    }
    const ids = body.ids.map(id => asNumber(id, 'budgetId'));
    const status = statusValue(body.status);
    const reason = requiredText(body.reason, 'reason');
    await withConnection(async connection => {
      for (const id of ids) {
        await connection.execute(
          `BEGIN budget_cashflow_workflow.set_budget_status(:actor,:id,:status,:reason); END;`,
          { actor, id, status, reason }
        );
      }
    }, { commit: true });
    return send(res, 200, { updated: ids.length });
  }

  if (req.method === 'POST' && url.pathname === '/api/budgets/transfer-item') {
    const body = await readBody(req);
    await budgetCall(`BEGIN budget_cashflow_workflow.transfer_item(
      :actor,:source,:target,:amount,:reason); END;`, {
      actor, source: asNumber(body.sourceBudgetId, 'sourceBudgetId'),
      target: asNumber(body.targetBudgetId, 'targetBudgetId'), amount: asAmount(body.amount, 'amount'),
      reason: requiredText(body.reason, 'reason')
    });
    return send(res, 200, { transferred: true });
  }

  if (req.method === 'POST' && url.pathname === '/api/budgets/transfer-department') {
    const body = await readBody(req);
    const out = await budgetCall(`BEGIN budget_cashflow_workflow.transfer_department(
      :actor,:source,:department_id,:amount,:reason,:target); END;`, {
      actor, source: asNumber(body.sourceBudgetId, 'sourceBudgetId'),
      department_id: asNumber(body.departmentId, 'departmentId'), amount: asAmount(body.amount, 'amount'),
      reason: requiredText(body.reason, 'reason'), target: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER }
    });
    return send(res, 201, { targetProjectBudgetId: out.target });
  }

  if (req.method === 'POST' && url.pathname === '/api/expenses') {
    const body = await readBody(req);
    const out = await budgetCall(`BEGIN pbl_workflow.submit_expense(
      :actor,:budget,:professor,:subject,TO_DATE(:expense_date,'YYYY-MM-DD'),
      :detail,:amount,:id); END;`, {
      actor, budget: asNumber(body.projectBudgetId, 'projectBudgetId'),
      professor: asNumber(body.professorId, 'professorId'), subject: asNumber(body.subjectId, 'subjectId'),
      expense_date: dateValue(body.expenseDate, 'expenseDate'), detail: requiredText(body.detail, 'detail', 200),
      amount: asAmount(body.amount, 'amount'), id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER }
    });
    return send(res, 201, { expenseId: out.id });
  }

  match = url.pathname.match(/^\/api\/expenses\/(\d+)\/(approve|reject)$/);
  if (req.method === 'POST' && match) {
    const body = await readBody(req);
    await budgetCall(`BEGIN pbl_workflow.process_expense(:actor,:id,:action,:reason); END;`, {
      actor, id: asNumber(match[1], 'expenseId'), action: match[2] === 'approve' ? 'APPROVED' : 'REJECTED',
      reason: requiredText(body.reason, 'reason')
    });
    return send(res, 200, { processed: true });
  }

  match = url.pathname.match(/^\/api\/expenses\/(\d+)\/pay$/);
  if (req.method === 'POST' && match) {
    const body = await readBody(req);
    await budgetCall(`BEGIN budget_cashflow_workflow.update_expense_payment(
      :actor,:id,'PAID',:reference,:reason); END;`, {
      actor, id: asNumber(match[1], 'expenseId'), reference: nullableString(optionalText(body.reference, 100)),
      reason: requiredText(body.reason, 'reason')
    });
    return send(res, 200, { paid: true });
  }

  if (req.method === 'POST' && url.pathname === '/api/incomes') {
    const body = await readBody(req);
    const out = await budgetCall(`BEGIN budget_cashflow_workflow.register_income(
      :actor,:budget,TO_DATE(:income_date,'YYYY-MM-DD'),:amount,:type,:description,:id); END;`, {
      actor, budget: asNumber(body.projectBudgetId, 'projectBudgetId'),
      income_date: dateValue(body.incomeDate, 'incomeDate'), amount: asAmount(body.amount, 'amount'),
      type: requiredText(body.type, 'type', 50), description: requiredText(body.description, 'description'),
      id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER }
    });
    return send(res, 201, { incomeId: out.id });
  }

  match = url.pathname.match(/^\/api\/incomes\/(\d+)\/receive$/);
  if (req.method === 'POST' && match) {
    const body = await readBody(req);
    await budgetCall(`BEGIN budget_cashflow_workflow.process_income(
      :actor,:id,'RECEIVED',:reason); END;`, {
      actor, id: asNumber(match[1], 'incomeId'), reason: requiredText(body.reason, 'reason')
    });
    return send(res, 200, { received: true });
  }

  if (req.method === 'POST' && url.pathname === '/api/budget-simulations/confirm') {
    const body = await readBody(req);
    const out = await budgetCall(`BEGIN budget_cashflow_workflow.confirm_simulation(
      :actor,:budget,:professor,:subject,TO_DATE(:expense_date,'YYYY-MM-DD'),
      :detail,:amount,:id); END;`, {
      actor, budget: asNumber(body.projectBudgetId, 'projectBudgetId'),
      professor: asNumber(body.professorId, 'professorId'), subject: asNumber(body.subjectId, 'subjectId'),
      expense_date: dateValue(body.expenseDate, 'expenseDate'), detail: requiredText(body.detail, 'detail', 200),
      amount: asAmount(body.amount, 'amount'), id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER }
    });
    return send(res, 201, { expenseId: out.id, status: 'PENDING' });
  }

  return false;
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return send(res, 204, null);
  try {
    if (await route(req, res)) return;
    const url = new URL(req.url, `http://${req.headers.host}`); const path = url.pathname;
    if (req.method === 'GET' && path === '/health') { await query('SELECT 1 AS ok FROM dual'); return send(res, 200, { status: 'ok' }); }

    if (req.method === 'GET' && path === '/api/budget/items') {
      const projectId = url.searchParams.get('projectId');
      const items = await query(`SELECT project_id,project_budget_id,item_code,item_name,current_amount,
        approved_expense,budget_balance,pending_expense_count,execution_rate,total_income,actual_paid,
        actual_cash_balance,income_data_count,payment_data_count FROM v_budget_cash_summary
        WHERE (:project_id IS NULL OR project_id=:project_id) ORDER BY project_id,project_budget_id`,
      { project_id: projectId ? positiveInt(projectId, 'projectId') : null });
      return send(res, 200, { items });
    }
    let budgetMatch = path.match(/^\/api\/budget\/items\/(\d+)\/transactions$/);
    if (req.method === 'GET' && budgetMatch) {
      const projectBudgetId = positiveInt(budgetMatch[1], 'projectBudgetId');
      const type = (url.searchParams.get('type') || 'ALL').toUpperCase();
      const status = (url.searchParams.get('status') || 'ALL').toUpperCase();
      const fromDate = parseDateFilter(url.searchParams.get('from'), 'from');
      const toDate = parseDateFilter(url.searchParams.get('to'), 'to');
      const searchText = (url.searchParams.get('q') || '').trim().toUpperCase();
      if (!['ALL','INCOME','EXPENSE'].includes(type)) fail('Invalid type');
      if (!['ALL','APPROVED','PENDING','REJECTED','PAID'].includes(status)) fail('Invalid status');
      const transactions = await query(`SELECT transaction_id,project_budget_id,transaction_date,transaction_type,
        detail_item,manager_name,transaction_description,income_amount,expense_amount,approval_status,payment_status
        FROM v_budget_transaction WHERE project_budget_id=:project_budget_id
        AND (:transaction_type='ALL' OR transaction_type=:transaction_type)
        AND (:status_filter='ALL' OR approval_status=:status_filter OR payment_status=:status_filter)
        AND (:from_date IS NULL OR transaction_date>=TO_DATE(:from_date,'YYYY-MM-DD'))
        AND (:to_date IS NULL OR transaction_date<TO_DATE(:to_date,'YYYY-MM-DD')+1)
        AND (:search_text IS NULL OR UPPER(transaction_id) LIKE :search_like OR UPPER(detail_item) LIKE :search_like
          OR UPPER(manager_name) LIKE :search_like OR UPPER(transaction_description) LIKE :search_like)
        ORDER BY transaction_date DESC,transaction_id DESC`, { project_budget_id: projectBudgetId,
        transaction_type: type, status_filter: status, from_date: fromDate, to_date: toDate,
        search_text: searchText || null, search_like: `%${searchText}%` });
      return send(res, 200, { transactions });
    }

    if (req.method === 'GET' && path === '/api/lectures') {
      const q = (url.searchParams.get('q') || '').trim(); const status = url.searchParams.get('status');
      const from = parseDateFilter(url.searchParams.get('from'), 'from'); const to = parseDateFilter(url.searchParams.get('to'), 'to');
      const actor = actorId(req);
      const rows = await query(`SELECT v.* FROM v_lecture_admin v WHERE (:status IS NULL OR v.status=:status)
        AND (:from_date IS NULL OR v.lecture_start_at>=TO_TIMESTAMP(:from_date,'YYYY-MM-DD'))
        AND (:to_date IS NULL OR v.lecture_start_at<TO_TIMESTAMP(:to_date,'YYYY-MM-DD')+INTERVAL '1' DAY)
        AND (:q IS NULL OR UPPER(v.title) LIKE :like_q OR UPPER(v.lecturer_name) LIKE :like_q OR UPPER(v.location) LIKE :like_q)
        AND (EXISTS (SELECT 1 FROM user_account u WHERE u.user_id=:actor AND u.is_active='Y' AND u.user_type IN ('ADMIN','MASTER'))
          OR EXISTS(SELECT 1 FROM lecture_event e JOIN lecture_professor_user pu ON pu.professor_id=e.professor_id
            WHERE e.lecture_id=v.lecture_id AND pu.user_id=:actor))
        ORDER BY v.lecture_start_at`, { status, from_date: from, to_date: to, q: q || null, like_q: `%${q.toUpperCase()}%`, actor });
      return send(res, 200, { lectures: rows });
    }
    if (req.method === 'GET' && path === '/api/lectures/options') {
      await assertAdmin(actorId(req));
      const programs = await query(`SELECT program_id,detail_program_name program_name,program_date FROM program ORDER BY program_date DESC`);
      const mileageStandards = await query(`SELECT m.standard_id,m.program_id,m.participation_award_type,m.grant_mileage,
        p.detail_program_name program_name FROM mileage_standard m JOIN program p ON p.program_id=m.program_id
        ORDER BY m.program_id,m.standard_id`);
      const professors = await query(`SELECT p.professor_id,p.name,p.affiliation,MAX(pu.user_id) user_id FROM professor p
        LEFT JOIN lecture_professor_user pu ON pu.professor_id=p.professor_id WHERE p.is_active='Y'
        GROUP BY p.professor_id,p.name,p.affiliation ORDER BY p.name`);
      return send(res, 200, { programs, mileageStandards, professors });
    }
    let publicMatch = path.match(/^\/api\/public\/lectures\/(\d+)$/);
    if (req.method === 'GET' && publicMatch) {
      const id = positiveInt(publicMatch[1], 'lectureId');
      const rows = await query(`SELECT lecture_id,title,lecturer_name,location,lecture_start_at,lecture_end_at,capacity,
        p.detail_program_name program_name FROM lecture_event e JOIN program p ON p.program_id=e.program_id
        WHERE e.lecture_id=:id AND e.status='RECRUITING'`, { id });
      if (!rows.length) fail('Registration is not open', 404); return send(res, 200, { lecture: rows[0] });
    }
    if (req.method === 'POST' && path === '/api/lectures') {
      const b = await body(req); const actor = actorId(req);
      const id = await transaction(async conn => {
        const r = await call(conn, `BEGIN lecture_workflow.create_lecture(:actor,:program,:title,:lecturer,:location,
          :start_at,:end_at,:capacity,:standard,:id); END;`, {
          actor, program: positiveInt(b.programId, 'programId'), title: requiredText(b.title, 'title', 150),
          lecturer: requiredText(b.lecturerName, 'lecturerName', 100), location: requiredText(b.location, 'location'),
          start_at: timestamp(b.lectureStartAt, 'lectureStartAt'), end_at: timestamp(b.lectureEndAt, 'lectureEndAt'),
          capacity: positiveInt(b.capacity, 'capacity'), standard: b.mileageStandardId ? positiveInt(b.mileageStandardId, 'mileageStandardId') : null,
          id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER }
        }); return outNumber(r, 'id');
      }); return send(res, 201, { lectureId: id });
    }
    let match = path.match(/^\/api\/lectures\/(\d+)$/);
    if (req.method === 'GET' && match) {
      const id = positiveInt(match[1], 'lectureId'); const actor = actorId(req);
      await assertLectureReader(actor, id);
      const rows = await query(`SELECT * FROM v_lecture_admin WHERE lecture_id=:id`, { id });
      if (!rows.length) fail('Lecture not found or access denied', 404); return send(res, 200, { lecture: rows[0] });
    }
    if (req.method === 'PATCH' && match) {
      const id = positiveInt(match[1], 'lectureId'), b = await body(req), actor = actorId(req);
      await transaction(conn => call(conn, `BEGIN lecture_workflow.update_lecture(:actor,:id,:title,:lecturer,:location,
        :start_at,:end_at,:capacity,:standard); END;`, { actor, id,
        title: requiredText(b.title, 'title', 150), lecturer: requiredText(b.lecturerName, 'lecturerName', 100),
        location: requiredText(b.location, 'location'), start_at: timestamp(b.lectureStartAt, 'lectureStartAt'),
        end_at: timestamp(b.lectureEndAt, 'lectureEndAt'), capacity: positiveInt(b.capacity, 'capacity'),
        standard: b.mileageStandardId ? positiveInt(b.mileageStandardId, 'mileageStandardId') : null }));
      return send(res, 200, { ok: true });
    }
    match = path.match(/^\/api\/lectures\/(\d+)\/professor$/);
    if (req.method === 'POST' && match) {
      const lecture = positiveInt(match[1], 'lectureId'), actor = actorId(req), b = await body(req);
      await transaction(conn => call(conn, `BEGIN lecture_workflow.assign_professor(:actor,:lecture,:professor,:user_id); END;`, {
        actor, lecture, professor: b.professorId ? positiveInt(b.professorId, 'professorId') : null,
        user_id: b.userId ? positiveInt(b.userId, 'userId') : null }));
      return send(res, 200, { ok: true });
    }
    match = path.match(/^\/api\/lectures\/(\d+)\/(open|start-attendance|cancel)$/);
    if (req.method === 'POST' && match) {
      const id = positiveInt(match[1], 'lectureId'), actor = actorId(req), b = await body(req);
      await transaction(conn => call(conn, `BEGIN lecture_workflow.set_lecture_status(:actor,:id,:status,:reason); END;`, {
        actor, id, status: match[2] === 'open' ? 'RECRUITING' : match[2] === 'start-attendance' ? 'ATTENDANCE' : 'CANCELLED',
        reason: String(b.reason || `Lecture ${match[2]}`).slice(0, 500) }));
      return send(res, 200, { ok: true });
    }
    match = path.match(/^\/api\/lectures\/(\d+)\/registrations$/);
    if (req.method === 'GET' && match) {
      const id = positiveInt(match[1], 'lectureId'); await assertAdmin(actorId(req));
      const rows = await query(`SELECT r.registration_id,r.lecture_id,r.student_id,r.participant_name,r.participant_type,
        r.contact_info,r.registered_at,r.status,a.attendance_id,a.checked_at,a.attendance_type,a.confirmation_status,a.is_unregistered,
        a.confirmed_by,a.confirmed_at FROM lecture_registration r LEFT JOIN lecture_attendance a
        ON a.lecture_id=r.lecture_id AND a.registration_id=r.registration_id WHERE r.lecture_id=:id ORDER BY r.registered_at`, { id });
      if ((url.searchParams.get('format') || '').toLowerCase() === 'csv') {
        await assertAdmin(actorId(req));
        const cols = ['REGISTRATION_ID','STUDENT_ID','PARTICIPANT_NAME','PARTICIPANT_TYPE','CONTACT_INFO','REGISTERED_AT','STATUS','CHECKED_AT','CONFIRMATION_STATUS'];
        const csv = [cols.join(','), ...rows.map(row => cols.map(col => `"${String(row[col] ?? '').replaceAll('"','""')}"`).join(','))].join('\r\n');
        return send(res, 200, csv, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="lecture-${id}-registrations.csv"` });
      }
      return send(res, 200, { registrations: rows });
    }
    if (req.method === 'POST' && match) {
      const id = positiveInt(match[1], 'lectureId'), b = await body(req), kind = b.participantType || 'GUEST';
      const registrationId = await transaction(async conn => {
        let r;
        if (kind === 'STUDENT') {
          r = await call(conn, `BEGIN lecture_workflow.register_student(:lecture,:student,:actor,:id); END;`, {
            lecture: id, student: positiveInt(b.studentId, 'studentId'), actor: actorId(req),
            id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER } });
        } else if (kind === 'GUEST') {
          r = await call(conn, `BEGIN lecture_workflow.register_guest(:lecture,:name,:contact,:id); END;`, {
            lecture: id, name: requiredText(b.participantName, 'participantName', 100),
            contact: requiredText(b.contactInfo, 'contactInfo'), id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER } });
        } else fail('participantType must be STUDENT or GUEST');
        return outNumber(r, 'id');
      }); return send(res, 201, { registrationId });
    }
    match = path.match(/^\/api\/lectures\/(\d+)\/registrations\/import$/);
    if (req.method === 'POST' && match) {
      const id = positiveInt(match[1], 'lectureId'); await assertAdmin(actorId(req)); const b = await body(req);
      const entries = csvRows(String(b.csv || '')); if (!entries.length) fail('CSV must include a header and rows');
      const results = await transaction(async conn => {
        const out = [];
        for (const row of entries) {
          try {
            let result;
            if (row.student_id) result = await call(conn, `BEGIN lecture_workflow.register_student(:lecture,:student,:actor,:id); END;`, {
              lecture: id, student: positiveInt(row.student_id, 'student_id'), actor: actorId(req), id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER } });
            else result = await call(conn, `BEGIN lecture_workflow.register_guest(:lecture,:name,:contact,:id); END;`, {
              lecture: id, name: requiredText(row.participant_name || row.name, 'participant_name', 100),
              contact: requiredText(row.contact_info || row.contact, 'contact_info'), id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER } });
            out.push({ registrationId: outNumber(result, 'id'), status: 'IMPORTED' });
          } catch (error) { out.push({ row: out.length + 2, status: 'REJECTED', error: error.message }); }
        }
        return out;
      }); return send(res, 200, { results });
    }
    match = path.match(/^\/api\/lectures\/(\d+)\/qr$/);
    if (req.method === 'POST' && match) {
      const id = positiveInt(match[1], 'lectureId'), actor = actorId(req), b = await body(req);
      const ttlMinutes = Math.min(120, Math.max(1, Number(b.ttlMinutes || 15)));
      const token = crypto.randomBytes(32).toString('base64url');
      const appBase = process.env.PUBLIC_APP_BASE || allowedOrigin;
      const apiBase = process.env.PUBLIC_API_BASE || `http://127.0.0.1:${port}`;
      const checkInUrl = new URL(`/lecture-check-in.html?api=${encodeURIComponent(apiBase)}&lectureId=${id}&token=${encodeURIComponent(token)}`, appBase).toString();
      const qrDataUrl = await QRCode.toDataURL(checkInUrl, { errorCorrectionLevel: 'M', margin: 2, width: 280 });
      const tokenId = await transaction(async conn => {
        const r = await call(conn, `BEGIN lecture_workflow.issue_qr(:actor,:lecture,:hash,:expires,:id); END;`, {
          actor, lecture: id, hash: hashToken(token), expires: new Date(Date.now() + ttlMinutes * 60_000), id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER } });
        return outNumber(r, 'id');
      }); return send(res, 201, { tokenId, token, checkInUrl, qrDataUrl, expiresInMinutes: ttlMinutes });
    }
    match = path.match(/^\/api\/lectures\/(\d+)\/qr\/(\d+)$/);
    if (req.method === 'PATCH' && match) {
      const lecture = positiveInt(match[1], 'lectureId'), token = positiveInt(match[2], 'tokenId');
      const actor = actorId(req), b = await body(req);
      if (typeof b.active !== 'boolean') fail('active must be a boolean');
      await transaction(conn => call(conn, `BEGIN lecture_workflow.set_qr_active(:actor,:lecture,:token,:active); END;`, {
        actor, lecture, token, active: b.active ? 'Y' : 'N' }));
      return send(res, 200, { ok: true });
    }
    match = path.match(/^\/api\/lectures\/(\d+)\/check-in$/);
    if (req.method === 'POST' && match) {
      const id = positiveInt(match[1], 'lectureId'), b = await body(req);
      const attendanceId = await transaction(async conn => {
        const r = await call(conn, `BEGIN lecture_workflow.check_in(:actor,:lecture,:hash,:registration,:student,:name,:contact,:id); END;`, {
          actor: b.studentId ? actorId(req) : null, lecture: id, hash: hashToken(requiredText(b.token, 'token', 100)),
          registration: b.registrationId ? positiveInt(b.registrationId, 'registrationId') : null,
          student: b.studentId ? positiveInt(b.studentId, 'studentId') : null,
          name: b.participantName || null, contact: b.contactInfo || null,
          id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER } }); return outNumber(r, 'id');
      }); return send(res, 201, { attendanceId, confirmationStatus: 'PENDING' });
    }
    match = path.match(/^\/api\/lectures\/(\d+)\/attendance$/);
    if (req.method === 'GET' && match) {
      const id = positiveInt(match[1], 'lectureId'); await assertAdmin(actorId(req));
      const rows = await query(`SELECT a.attendance_id,a.lecture_id,a.registration_id,a.student_id,a.is_unregistered,
        r.participant_name,r.participant_type,r.contact_info,a.checked_at,a.attendance_type,
        a.confirmation_status,a.confirmed_by,a.confirmed_at FROM lecture_attendance a
        JOIN lecture_registration r ON r.registration_id=a.registration_id WHERE a.lecture_id=:id ORDER BY a.checked_at`, { id });
      return send(res, 200, { attendance: rows });
    }
    match = path.match(/^\/api\/lectures\/(\d+)\/attendance\/(\d+)\/review$/);
    if (req.method === 'POST' && match) {
      const lectureId = positiveInt(match[1], 'lectureId'), attendanceId = positiveInt(match[2], 'attendanceId');
      const actor = actorId(req), b = await body(req);
      if (!['CONFIRMED','REJECTED'].includes(b.action)) fail('action must be CONFIRMED or REJECTED');
      await transaction(conn => call(conn, `BEGIN lecture_workflow.review_attendance(:actor,:attendance,:action,:reason); END;`, {
        actor, attendance: attendanceId,
        action: b.action === 'CONFIRMED' ? 'CONFIRMED' : b.action === 'REJECTED' ? 'REJECTED' : null,
        reason: requiredText(b.reason, 'reason', 500) }));
      return send(res, 200, { ok: true, lectureId });
    }
    match = path.match(/^\/api\/lectures\/(\d+)\/confirm-attendance$/);
    if (req.method === 'POST' && match) {
      const id = positiveInt(match[1], 'lectureId'), actor = actorId(req);
      await transaction(conn => call(conn, `BEGIN lecture_workflow.confirm_attendance(:actor,:lecture); END;`, { actor, lecture: id }));
      return send(res, 200, { ok: true });
    }
    match = path.match(/^\/api\/lectures\/(\d+)\/create-mileage$/);
    if (req.method === 'POST' && match) {
      const id = positiveInt(match[1], 'lectureId'), actor = actorId(req), b = await body(req);
      await transaction(conn => call(conn, `BEGIN lecture_workflow.create_mileage(:actor,:lecture,:student); END;`, {
        actor, lecture: id, student: b.studentId ? positiveInt(b.studentId, 'studentId') : null }));
      return send(res, 200, { ok: true });
    }
    match = path.match(/^\/api\/lectures\/(\d+)\/mileage$/);
    if (req.method === 'GET' && match) {
      await assertAdmin(actorId(req)); const id = positiveInt(match[1], 'lectureId');
      const items = await query(`SELECT e.lecture_id,e.title,a.attendance_id,a.student_id,s.student_no,s.student_name,
        ms.grant_mileage,m.application_id,m.status application_status,m.applied_mileage,m.applied_at,
        c.accrual_id,c.earned_mileage,c.earned_at,c.status accrual_status
        FROM lecture_attendance a JOIN lecture_event e ON e.lecture_id=a.lecture_id
        JOIN student s ON s.student_id=a.student_id LEFT JOIN mileage_standard ms ON ms.standard_id=e.mileage_standard_id
        LEFT JOIN mileage_application m ON m.lecture_id=e.lecture_id AND m.student_id=a.student_id
        LEFT JOIN mileage_accrual c ON c.application_id=m.application_id
        WHERE a.lecture_id=:id AND a.student_id IS NOT NULL AND a.confirmation_status='CONFIRMED'
        ORDER BY s.department_id,s.grade,s.student_no`, { id });
      return send(res, 200, { mileageItems: items });
    }
    match = path.match(/^\/api\/mileage-applications\/(\d+)\/revoke$/);
    if (req.method === 'POST' && match) {
      const id = positiveInt(match[1], 'applicationId'), actor = actorId(req), b = await body(req);
      await transaction(conn => call(conn, `BEGIN pbl_workflow.process_mileage(:actor,:application,'REVOKED',:reason); END;`, {
        actor, application: id, reason: requiredText(b.reason, 'reason', 500) }));
      return send(res, 200, { ok: true });
    }
    match = path.match(/^\/api\/lectures\/(\d+)\/mileage\/history$/);
    if (req.method === 'GET' && match) {
      await assertAdmin(actorId(req)); const id = positiveInt(match[1], 'lectureId');
      const studentId = positiveInt(url.searchParams.get('studentId'), 'studentId');
      const history = await query(`SELECT h.process_history_id,h.application_id,h.old_status,h.process_status,
        h.processor_id,h.processed_at,h.process_comment,m.applied_mileage,m.lecture_id
        FROM mileage_process_history h JOIN mileage_application m ON m.application_id=h.application_id
        WHERE m.lecture_id=:lecture AND m.student_id=:student ORDER BY h.processed_at DESC`, { lecture: id, student: studentId });
      return send(res, 200, { history });
    }

    if (req.method === 'GET' && path === '/api/surveys') {
      const actor = actorId(req); await assertAdmin(actor); const rows = await query(`SELECT s.survey_id,s.program_id,s.lecture_id,s.survey_name,
        s.start_date,s.end_date,s.survey_status,s.created_by,p.detail_program_name program_name,
        COUNT(DISTINCT r.response_id) response_count FROM satisfaction_survey s JOIN program p ON p.program_id=s.program_id
        LEFT JOIN survey_response r ON r.survey_id=s.survey_id AND r.response_status='COMPLETED'
        WHERE EXISTS(SELECT 1 FROM user_account u WHERE u.user_id=:actor AND u.is_active='Y' AND u.user_type IN ('ADMIN','MASTER'))
          OR EXISTS(SELECT 1 FROM lecture_event e JOIN lecture_professor_user pu ON pu.professor_id=e.professor_id
            WHERE e.lecture_id=s.lecture_id AND pu.user_id=:actor)
        GROUP BY s.survey_id,s.program_id,s.lecture_id,s.survey_name,s.start_date,s.end_date,s.survey_status,s.created_by,p.detail_program_name
        ORDER BY s.start_date DESC`, { actor }); return send(res, 200, { surveys: rows });
    }
    if (req.method === 'GET' && path === '/api/admin/lecture-logs') {
      const actor = actorId(req); await assertMaster(actor);
      const lectureId = url.searchParams.get('lectureId') ? positiveInt(url.searchParams.get('lectureId'), 'lectureId') : null;
      const logs = await query(`SELECT l.log_id,l.actor_user_id,l.target_type,l.target_id,l.action_type,
        DBMS_LOB.SUBSTR(l.old_value,1000,1) old_value,DBMS_LOB.SUBSTR(l.new_value,1000,1) new_value,
        l.processed_at,l.reason FROM change_log l WHERE
        (l.target_type='LECTURE' AND (:lecture_id IS NULL OR l.target_id=:lecture_id)) OR
        (l.target_type='LECTURE_MILEAGE' AND (:lecture_id IS NULL OR l.target_id=:lecture_id)) OR
        (l.target_type='LECTURE_QR' AND (:lecture_id IS NULL OR l.target_id IN
          (SELECT token_id FROM lecture_qr_token WHERE lecture_id=:lecture_id))) OR
        (l.target_type='LECTURE_ATTENDANCE' AND (:lecture_id IS NULL OR l.target_id IN
          (SELECT attendance_id FROM lecture_attendance WHERE lecture_id=:lecture_id))) OR
        (l.target_type='MILEAGE' AND (:lecture_id IS NULL OR l.target_id IN
          (SELECT application_id FROM mileage_application WHERE lecture_id=:lecture_id)))
        ORDER BY l.processed_at DESC,l.log_id DESC`, { lecture_id: lectureId });
      return send(res, 200, { logs });
    }
    if (req.method === 'POST' && path === '/api/surveys') {
      const actor = actorId(req), b = await body(req);
      const id = await transaction(async conn => {
        const r = await call(conn, `BEGIN satisfaction_workflow.create_survey(:actor,:program,:name,:start_date,:end_date,:id); END;`, {
          actor, program: positiveInt(b.programId, 'programId'), name: requiredText(b.name, 'name', 150),
          start_date: timestamp(b.startDate, 'startDate'), end_date: timestamp(b.endDate, 'endDate'),
          id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER } });
        if (b.lectureId) {
          const linked = await conn.execute(`UPDATE satisfaction_survey SET lecture_id=:lecture WHERE survey_id=:id AND program_id=:program`,
            { lecture: positiveInt(b.lectureId, 'lectureId'), id: outNumber(r, 'id'), program: positiveInt(b.programId, 'programId') });
          if (linked.rowsAffected !== 1) fail('Lecture must belong to the selected program');
        }
        return outNumber(r, 'id');
      }); return send(res, 201, { surveyId: id });
    }
    match = path.match(/^\/api\/surveys\/(\d+)$/);
    if (req.method === 'PATCH' && match) {
      const id = positiveInt(match[1], 'surveyId'), actor = actorId(req), b = await body(req);
      await transaction(conn => call(conn, `BEGIN lecture_survey_workflow.update_draft(:actor,:survey,:program,:lecture,:name,:start_date,:end_date); END;`, {
        actor, survey: id, program: positiveInt(b.programId, 'programId'),
        lecture: b.lectureId ? positiveInt(b.lectureId, 'lectureId') : null, name: requiredText(b.name, 'name', 150),
        start_date: timestamp(b.startDate, 'startDate'), end_date: timestamp(b.endDate, 'endDate') }));
      return send(res, 200, { ok: true, surveyId: id });
    }
    match = path.match(/^\/api\/surveys\/(\d+)\/questions$/);
    if (req.method === 'GET' && match) {
      await assertAdmin(actorId(req)); const id = positiveInt(match[1], 'surveyId');
      const questions = await query(`SELECT question_id,survey_id,question_order,question_text,question_type,is_required,is_active
        FROM survey_question WHERE survey_id=:id ORDER BY question_order`, { id });
      return send(res, 200, { questions });
    }
    if (req.method === 'POST' && match) {
      const id = positiveInt(match[1], 'surveyId'), actor = actorId(req), b = await body(req);
      const questionId = await transaction(async conn => {
        const r = await call(conn, `BEGIN satisfaction_workflow.add_question(:actor,:survey,:order_no,:question_text,:type,:required,:id); END;`, {
          actor, survey: id, order_no: positiveInt(b.questionOrder, 'questionOrder'),
          question_text: requiredText(b.questionText, 'questionText', 500), type: b.questionType,
          required: b.isRequired === false ? 'N' : 'Y', id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER } });
        return outNumber(r, 'id');
      }); return send(res, 201, { questionId });
    }
    match = path.match(/^\/api\/surveys\/(\d+)\/(copy|status|results)$/);
    if (req.method === 'POST' && match && match[2] === 'status') {
      const id = positiveInt(match[1], 'surveyId'), actor = actorId(req), b = await body(req);
      await transaction(conn => call(conn, `BEGIN satisfaction_workflow.set_survey_status(:actor,:survey,:status,:reason); END;`, {
        actor, survey: id, status: b.status, reason: String(b.reason || 'Survey status updated').slice(0, 500) })); return send(res, 200, { ok: true });
    }
    if (req.method === 'POST' && match && match[2] === 'copy') {
      const id = positiveInt(match[1], 'surveyId'), actor = actorId(req), b = await body(req);
      const survey = (await query('SELECT program_id,lecture_id,start_date,end_date FROM satisfaction_survey WHERE survey_id=:id', { id }))[0];
      if (!survey) fail('Survey not found', 404);
      const newId = await transaction(async conn => {
        const r = await call(conn, `BEGIN satisfaction_workflow.create_survey(:actor,:program,:name,:start_date,:end_date,:id); END;`, {
          actor, program: survey.PROGRAM_ID, name: requiredText(b.name || '사본 설문', 'name', 150),
          start_date: survey.START_DATE, end_date: survey.END_DATE, id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER } });
        const copied = outNumber(r, 'id');
        await conn.execute(`UPDATE satisfaction_survey SET lecture_id=:lecture WHERE survey_id=:id`, { lecture: survey.LECTURE_ID, id: copied });
        const questions = (await conn.execute(`SELECT question_order,question_text,question_type,is_required
          FROM survey_question WHERE survey_id=:old_id AND is_active='Y' ORDER BY question_order`, { old_id: id })).rows;
        for (const q of questions) await call(conn, `BEGIN satisfaction_workflow.add_question(:actor,:survey,:order_no,:question_text,:type,:required,:id); END;`, {
          actor, survey: copied, order_no: q.QUESTION_ORDER, question_text: q.QUESTION_TEXT,
          type: q.QUESTION_TYPE, required: q.IS_REQUIRED, id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER } });
        return copied;
      }); return send(res, 201, { surveyId: newId });
    }
    if (req.method === 'GET' && match && match[2] === 'results') {
      const id = positiveInt(match[1], 'surveyId'); await assertSurveyReader(actorId(req), id);
      const rows = await query(`SELECT * FROM v_satisfaction_summary WHERE survey_id=:id ORDER BY question_order`, { id });
      if ((url.searchParams.get('format') || '').toLowerCase() === 'csv') {
        const headers = ['SURVEY_ID','SURVEY_NAME','PROGRAM_ID','DETAIL_PROGRAM_NAME','QUESTION_ID','QUESTION_ORDER','QUESTION_TEXT','QUESTION_TYPE','AVERAGE_SCORE','RESPONSE_COUNT'];
        const csv = [headers.join(','), ...rows.map(row => headers.map(h => `"${String(row[h] ?? '').replaceAll('"','""')}"`).join(','))].join('\r\n');
        return send(res, 200, csv, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="survey-${id}-results.csv"` });
      }
      return send(res, 200, { results: rows });
    }
    match = path.match(/^\/api\/surveys\/(\d+)\/responses$/);
    if (req.method === 'POST' && match) {
      const survey = positiveInt(match[1], 'surveyId'), b = await body(req), actor = actorId(req);
      const responseId = await transaction(async conn => {
        const r = await call(conn, `BEGIN satisfaction_workflow.start_response(:actor,:student,:survey,:id); END;`, {
          actor, student: positiveInt(b.studentId, 'studentId'), survey, id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER } });
        return outNumber(r, 'id');
      }); return send(res, 201, { responseId });
    }
    match = path.match(/^\/api\/survey-responses\/(\d+)\/(answers|complete)$/);
    if (req.method === 'POST' && match && match[2] === 'answers') {
      const response = positiveInt(match[1], 'responseId'), b = await body(req), actor = actorId(req);
      await transaction(conn => call(conn, `BEGIN satisfaction_workflow.answer_question(:actor,:response,:question,:score,:answer); END;`, {
        actor, response, question: positiveInt(b.questionId, 'questionId'),
        score: b.score === undefined || b.score === null || b.score === '' ? null : positiveInt(b.score, 'score'),
        answer: b.answerText || null })); return send(res, 200, { ok: true });
    }
    if (req.method === 'POST' && match && match[2] === 'complete') {
      const response = positiveInt(match[1], 'responseId'), actor = actorId(req);
      await transaction(conn => call(conn, `BEGIN satisfaction_workflow.complete_response(:actor,:response); END;`, { actor, response }));
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: 'Not found' });
  } catch (error) {
    const status = error.status || (error.errorNum === 1 ? 409 : error.errorNum === 20001 ? 403 :
      (error.errorNum >= 20000 && error.errorNum <= 20999) ? 409 : 500);
    console.error(error); return send(res, status, { error: status === 500 ? (error.message || 'Database operation failed') : error.message });
  }
});
server.listen(port, host, () => console.log(`Operations API listening on http://${host}:${port}`));
async function shutdown() { server.close(); await pool.close(10); }
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
