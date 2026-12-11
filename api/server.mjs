import crypto from 'node:crypto';
import http from 'node:http';
import oracledb from 'oracledb';

const requiredEnv = ['DB_USER', 'DB_PASSWORD', 'DB_CONNECT_STRING'];
for (const key of requiredEnv) {
  if (!process.env[key]) {
    console.error(`Missing required environment variable: ${key}`);
    process.exit(1);
  }
}

const port = Number(process.env.PORT || 8787);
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

function send(res, status, payload) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': allowedOrigin,
    'access-control-allow-credentials': 'true',
    'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS',
    'access-control-allow-headers': 'content-type,authorization'
  });
  res.end(status === 204 ? '' : JSON.stringify(payload));
}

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

async function readBody(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 1_000_000) throw new ClientError(413, 'Request body is too large');
  }
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new ClientError(400, 'Request body must be valid JSON');
  }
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

async function query(sql, binds = {}) {
  return withConnection(async connection => {
    const result = await connection.execute(sql, binds);
    return result.rows;
  });
}

async function call(sql, binds = {}) {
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
  const actor = actorFromSession(req);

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
    const out = await call(`BEGIN budget_cashflow_workflow.create_budget(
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
    await call(`BEGIN budget_cashflow_workflow.update_budget(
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
    await call(`BEGIN budget_cashflow_workflow.delete_budget(:actor,:id,:reason); END;`, {
      actor, id: asNumber(match[1], 'budgetId'), reason: requiredText(body.reason, 'reason')
    });
    return send(res, 200, { deleted: true });
  }

  match = url.pathname.match(/^\/api\/budgets\/(\d+)\/copy$/);
  if (req.method === 'POST' && match) {
    const body = await readBody(req);
    const out = await call(`BEGIN budget_cashflow_workflow.copy_budget(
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
    await call(`BEGIN budget_cashflow_workflow.transfer_item(
      :actor,:source,:target,:amount,:reason); END;`, {
      actor, source: asNumber(body.sourceBudgetId, 'sourceBudgetId'),
      target: asNumber(body.targetBudgetId, 'targetBudgetId'), amount: asAmount(body.amount, 'amount'),
      reason: requiredText(body.reason, 'reason')
    });
    return send(res, 200, { transferred: true });
  }

  if (req.method === 'POST' && url.pathname === '/api/budgets/transfer-department') {
    const body = await readBody(req);
    const out = await call(`BEGIN budget_cashflow_workflow.transfer_department(
      :actor,:source,:department_id,:amount,:reason,:target); END;`, {
      actor, source: asNumber(body.sourceBudgetId, 'sourceBudgetId'),
      department_id: asNumber(body.departmentId, 'departmentId'), amount: asAmount(body.amount, 'amount'),
      reason: requiredText(body.reason, 'reason'), target: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER }
    });
    return send(res, 201, { targetProjectBudgetId: out.target });
  }

  if (req.method === 'POST' && url.pathname === '/api/expenses') {
    const body = await readBody(req);
    const out = await call(`BEGIN pbl_workflow.submit_expense(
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
    await call(`BEGIN pbl_workflow.process_expense(:actor,:id,:action,:reason); END;`, {
      actor, id: asNumber(match[1], 'expenseId'), action: match[2] === 'approve' ? 'APPROVED' : 'REJECTED',
      reason: requiredText(body.reason, 'reason')
    });
    return send(res, 200, { processed: true });
  }

  match = url.pathname.match(/^\/api\/expenses\/(\d+)\/pay$/);
  if (req.method === 'POST' && match) {
    const body = await readBody(req);
    await call(`BEGIN budget_cashflow_workflow.update_expense_payment(
      :actor,:id,'PAID',:reference,:reason); END;`, {
      actor, id: asNumber(match[1], 'expenseId'), reference: nullableString(optionalText(body.reference, 100)),
      reason: requiredText(body.reason, 'reason')
    });
    return send(res, 200, { paid: true });
  }

  if (req.method === 'POST' && url.pathname === '/api/incomes') {
    const body = await readBody(req);
    const out = await call(`BEGIN budget_cashflow_workflow.register_income(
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
    await call(`BEGIN budget_cashflow_workflow.process_income(
      :actor,:id,'RECEIVED',:reason); END;`, {
      actor, id: asNumber(match[1], 'incomeId'), reason: requiredText(body.reason, 'reason')
    });
    return send(res, 200, { received: true });
  }

  if (req.method === 'POST' && url.pathname === '/api/budget-simulations/confirm') {
    const body = await readBody(req);
    const out = await call(`BEGIN budget_cashflow_workflow.confirm_simulation(
      :actor,:budget,:professor,:subject,TO_DATE(:expense_date,'YYYY-MM-DD'),
      :detail,:amount,:id); END;`, {
      actor, budget: asNumber(body.projectBudgetId, 'projectBudgetId'),
      professor: asNumber(body.professorId, 'professorId'), subject: asNumber(body.subjectId, 'subjectId'),
      expense_date: dateValue(body.expenseDate, 'expenseDate'), detail: requiredText(body.detail, 'detail', 200),
      amount: asAmount(body.amount, 'amount'), id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER }
    });
    return send(res, 201, { expenseId: out.id, status: 'PENDING' });
  }

  return send(res, 404, { error: 'Not found' });
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return send(res, 204, {});
  try {
    await route(req, res);
  } catch (rawError) {
    const error = oracleError(rawError);
    console.error(rawError);
    return send(res, error.status || 500, {
      error: error.status ? error.message : 'Database operation failed'
    });
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Budget API listening on http://127.0.0.1:${port}`);
});

async function shutdown() {
  server.close();
  await pool.close(10);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
