import { Router } from "express";
import { rows, outNumber } from "../db.mjs";
import { authenticated, permit } from "../security.mjs";
import { paging, pageResult } from "../validation.mjs";
import { id, text, date, choice, ensure, optionalText, amount, budgetStatus, budgetDecisionStatus } from "./operations-common.mjs";

const readPermissions = ["BUDGET_READ", "BUDGET_MANAGE", "EXPENSE_SUBMIT", "EXPENSE_PROCESS"];
const bindDate = (value, name) => value ? date(value) : null;
const budgetFilterSql = `
  (:project IS NULL OR project_id=:project)
  AND (:code IS NULL OR UPPER(budget_code) LIKE '%'||UPPER(:code)||'%')
  AND (:name IS NULL OR UPPER(budget_name) LIKE '%'||UPPER(:name)||'%')
  AND (:department IS NULL OR owner_department_id=:department)
  AND (:item IS NULL OR budget_item_id=:item)
  AND (:status IS NULL OR status=:status)
  AND (:updater IS NULL OR UPPER(NVL(updated_by_name,input_user_name)) LIKE '%'||UPPER(:updater)||'%')
  AND (:from_date IS NULL OR use_end_date>=TO_DATE(:from_date,'YYYY-MM-DD'))
  AND (:to_date IS NULL OR use_start_date<=TO_DATE(:to_date,'YYYY-MM-DD'))
  AND (:q IS NULL OR UPPER(budget_code||' '||budget_name||' '||project_name||' '||department_name||' '||item_name) LIKE :like_q)`;

function budgetFilters(query, { filtered = true } = {}) {
  if (!filtered) return {
    project: null, code: null, name: null, department: null, item: null, status: null,
    updater: null, from_date: null, to_date: null, q: null, like_q: "%",
  };
  const q = optionalText(query.q, 100);
  return {
    project: query.projectId ? id(query.projectId) : null,
    code: optionalText(query.budgetCode, 50),
    name: optionalText(query.budgetName, 150),
    department: query.departmentId ? id(query.departmentId) : null,
    item: query.itemId ? id(query.itemId) : null,
    status: query.status ? budgetStatus(query.status) : null,
    updater: optionalText(query.updatedBy, 50),
    from_date: bindDate(query.from, "시작일"),
    to_date: bindDate(query.to, "종료일"),
    q,
    like_q: `%${(q || "").toUpperCase()}%`,
  };
}

const budgetSummarySql = `
  SELECT COUNT(*) budget_count,
         NVL(SUM(m.current_amount),0) current_amount,
         NVL(SUM(m.approved_expense),0) approved_expense,
         NVL(SUM(m.budget_balance),0) budget_balance,
         NVL(SUM(m.pending_count),0) pending_count,
         NVL(SUM(NVL(pe.pending_amount,0)),0) pending_amount,
         CASE WHEN NVL(SUM(m.current_amount),0)=0 THEN NULL
              ELSE ROUND(SUM(m.approved_expense)/SUM(m.current_amount)*100,2)
         END execution_rate
    FROM v_budget_management m
    LEFT JOIN (
      SELECT project_budget_id,SUM(expense_amount) pending_amount
        FROM expense WHERE status='PENDING' GROUP BY project_budget_id
    ) pe ON pe.project_budget_id=m.project_budget_id
   WHERE ${budgetFilterSql}`;

async function readBudgetSummary(c, filters) {
  const summary = (await rows(c, budgetSummarySql, filters))[0];
  return { ...summary, DECISION_STATUS: budgetDecisionStatus(summary.CURRENT_AMOUNT, summary.APPROVED_EXPENSE) };
}

// These endpoints expose global data. Professors use the scoped report only.
function globalBudgetAccess(req, res, next) {
  ensure(req.user.role !== "PROFESSOR", 403, "담당 사업 예산만 조회할 수 있습니다.");
  next();
}

export function budgetsRouter(db) {
  const r = Router();
  r.use(authenticated(db), globalBudgetAccess);
  r.use(permit(...readPermissions));

  r.get("/meta", async (req, res) => res.json(await db.transaction(async (c) => ({
    projects: await rows(c, "SELECT project_id,project_name,start_date,end_date,status FROM budget_project ORDER BY business_year DESC,project_name"),
    items: await rows(c, "SELECT budget_item_id,item_code,item_name,parent_budget_item_id FROM budget_item WHERE is_active='Y' ORDER BY item_code"),
    departments: await rows(c, "SELECT department_id,department_name FROM department WHERE is_active='Y' ORDER BY department_name"),
    professors: await rows(c, "SELECT professor_id,name,affiliation FROM professor WHERE is_active='Y' ORDER BY name"),
    subjects: await rows(c, "SELECT expense_subject_id,subject_name FROM expense_subject WHERE is_active='Y' ORDER BY subject_name"),
  }))));

  r.get("/items", async (req, res) => res.json({ items: await db.transaction((c) => rows(c,
    `SELECT project_id,project_budget_id,item_code,item_name,current_amount,approved_expense,budget_balance,
            pending_expense_count,execution_rate,total_income,actual_paid,actual_cash_balance,
            income_data_count,payment_data_count,
            CASE WHEN current_amount=0 THEN 'CALCULATION_UNAVAILABLE'
                 WHEN approved_expense>current_amount THEN 'OVER_LIMIT'
                 WHEN execution_rate>=80 THEN 'NEAR_LIMIT'
                 ELSE 'NORMAL' END decision_status
       FROM v_budget_cash_summary
      WHERE (:project IS NULL OR project_id=:project)
        AND (:q IS NULL OR UPPER(item_code||' '||item_name) LIKE :like_q)
      ORDER BY project_id,project_budget_id`,
    { project: req.query.projectId ? id(req.query.projectId) : null,
      q: optionalText(req.query.q, 100), like_q: `%${String(req.query.q || "").trim().toUpperCase()}%` },
  )) }));

  r.get("/summary", async (req, res) => res.json(await db.transaction(async (c) => ({
    overall: await readBudgetSummary(c, budgetFilters(req.query, { filtered: false })),
    filtered: await readBudgetSummary(c, budgetFilters(req.query)),
  }))));

  r.get("/history", async (req, res) => res.json(await db.transaction(async (c) => pageResult(await rows(c,
    `SELECT h.change_history_id,h.project_budget_id,pb.budget_code,pb.budget_name,h.change_type,
            h.source_project_budget_id,h.target_project_budget_id,h.old_amount,h.new_amount,
            h.old_limit,h.new_limit,h.old_value,h.new_value,h.reason,h.changed_at,
            h.changer_id,u.login_id changer_name
       FROM budget_change_history h
       JOIN project_budget pb ON pb.project_budget_id=h.project_budget_id
       JOIN user_account u ON u.user_id=h.changer_id
      WHERE (:budget IS NULL OR h.project_budget_id=:budget OR h.source_project_budget_id=:budget OR h.target_project_budget_id=:budget)
      ORDER BY h.changed_at DESC,h.change_history_id DESC
      OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY`,
    { budget: req.query.budgetId ? id(req.query.budgetId) : null, ...paging(req.query) },
  )))));

  r.get("/", async (req, res) => {
    const filters = budgetFilters(req.query);
    res.json(await db.transaction(async (c) => pageResult(await rows(c,
      `SELECT project_budget_id,budget_code,budget_name,project_id,project_name,budget_item_id,item_code,item_name,
              parent_budget_item_id,owner_department_id,department_name,use_start_date,use_end_date,
              initial_amount,current_amount,spending_limit,status,display_status,input_user_id,input_user_name,
              input_at,updated_by,updated_by_name,updated_at,approved_expense,pending_count,budget_balance,
              adjustable_balance,execution_rate,
              CASE WHEN current_amount=0 THEN 'CALCULATION_UNAVAILABLE'
                   WHEN approved_expense>current_amount THEN 'OVER_LIMIT'
                   WHEN execution_rate>=80 THEN 'NEAR_LIMIT'
                   ELSE 'NORMAL' END decision_status
         FROM v_budget_management
        WHERE ${budgetFilterSql}
        ORDER BY project_name,budget_code,project_budget_id
        OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY`, { ...filters, ...paging(req.query) },
    ))));
  });

  r.get("/:id/transactions/:tx/history", async (req, res) => {
    const match = /^(EXP|INC)-(\d+)$/.exec(req.params.tx);
    ensure(match, 400, "거래 번호를 확인하세요.");
    const binds = { budget: id(req.params.id), tx: id(match[2]) };
    // Workflow records are authoritative. Expense dates are not submission timestamps.
    const events = match[1] === "EXP" ? `
      WITH target AS (SELECT * FROM expense WHERE expense_id=:tx AND project_budget_id=:budget)
      SELECT 'SUBMIT' action_type, e.input_user_id actor,
             (SELECT MIN(processed_at) FROM change_log WHERE target_type='EXPENSE'
               AND target_id=e.expense_id AND action_type='SUBMIT') event_time, NULL reason
        FROM target e
      UNION ALL
      SELECT h.process_status,h.processor_id,h.processed_at,h.reason
        FROM expense_process_history h JOIN target e ON h.expense_id=e.expense_id
      UNION ALL
      SELECT 'PAID',paid_by,paid_at,NULL FROM target WHERE payment_status='PAID'` : `
      WITH target AS (SELECT * FROM income WHERE income_id=:tx AND project_budget_id=:budget)
      SELECT 'SUBMIT' action_type,manager_id actor,created_at event_time,NULL reason FROM target
      UNION ALL
      SELECT i.status,i.processor_id,i.processed_at,
             (SELECT MAX(l.reason) KEEP (DENSE_RANK LAST ORDER BY l.log_id)
              FROM change_log l WHERE l.target_type='INCOME' AND l.target_id=i.income_id AND l.action_type=i.status)
        FROM target i WHERE i.processed_at IS NOT NULL`;
    const items = await db.transaction(c => rows(c,
      `SELECT ev.action_type,ev.event_time,ev.reason,u.login_id actor_name
         FROM (${events}) ev LEFT JOIN user_account u ON u.user_id=ev.actor
        ORDER BY ev.event_time NULLS FIRST, CASE ev.action_type WHEN 'SUBMIT' THEN 0 WHEN 'PAID' THEN 2 ELSE 1 END`, binds));
    ensure(items.length,404,"해당 예산의 거래를 찾을 수 없습니다.");
    res.json({ items });
  });

  r.get("/:id/transactions", async (req, res) => {
    const type = choice(String(req.query.type || "ALL").toUpperCase(), ["ALL", "INCOME", "EXPENSE"]);
    const status = choice(String(req.query.status || "ALL").toUpperCase(), ["ALL", "APPROVED", "PENDING", "REJECTED", "CANCELLED", "UNTRACKED", "UNPAID", "PAID", "RECEIVED"]);
    const approvalStatus = choice(String(req.query.approvalStatus || "ALL").toUpperCase(), ["ALL", "PENDING", "APPROVED", "REJECTED", "CANCELLED", "RECEIVED"]);
    const paymentStatus = choice(String(req.query.paymentStatus || "ALL").toUpperCase(), ["ALL", "UNTRACKED", "UNPAID", "PAID", "RECEIVED"]);
    const q = optionalText(req.query.q, 100)?.toUpperCase() || null;
    const budget = id(req.params.id);
    const result = await db.transaction(async (c) => ({
      transactions: await rows(c,
        `SELECT transaction_id,project_budget_id,transaction_date,transaction_type,detail_item,manager_name,
                transaction_description,income_amount,expense_amount,approval_status,payment_status
           FROM v_budget_transaction
          WHERE project_budget_id=:budget AND (:type='ALL' OR transaction_type=:type)
            AND (:status='ALL' OR approval_status=:status OR payment_status=:status)
            AND (:approval_status='ALL' OR approval_status=:approval_status)
            AND (:payment_status='ALL' OR payment_status=:payment_status)
            AND (:from_date IS NULL OR transaction_date>=TO_DATE(:from_date,'YYYY-MM-DD'))
            AND (:to_date IS NULL OR transaction_date<TO_DATE(:to_date,'YYYY-MM-DD')+1)
            AND (:q IS NULL OR UPPER(transaction_id) LIKE :like_q OR UPPER(detail_item) LIKE :like_q
                 OR UPPER(manager_name) LIKE :like_q OR UPPER(transaction_description) LIKE :like_q)
          ORDER BY transaction_date DESC,transaction_id DESC`, {
          budget, type, status, approval_status: approvalStatus, payment_status: paymentStatus,
          from_date: bindDate(req.query.from, "시작일"), to_date: bindDate(req.query.to, "종료일"),
          q, like_q: `%${q || ""}%`,
        }),
      budget: (await rows(c,
        `SELECT cash.*,m.budget_name,m.budget_code,m.project_name,m.department_name,m.item_name,m.display_status,m.spending_limit,
                GREATEST(0,LEAST(m.current_amount,m.spending_limit)-m.approved_expense-
                  (SELECT NVL(SUM(e.expense_amount),0) FROM expense e WHERE e.project_budget_id=m.project_budget_id AND e.status='PENDING')) available_limit
           FROM (SELECT project_budget_id,current_amount,approved_expense,budget_balance,total_income,actual_paid,
                actual_cash_balance,execution_rate,income_data_count,payment_data_count,
                CASE WHEN current_amount=0 THEN 'CALCULATION_UNAVAILABLE'
                     WHEN approved_expense>current_amount THEN 'OVER_LIMIT'
                     WHEN execution_rate>=80 THEN 'NEAR_LIMIT'
                     ELSE 'NORMAL' END decision_status
           FROM v_budget_cash_summary WHERE project_budget_id=:budget) cash
           LEFT JOIN v_budget_management m ON m.project_budget_id=cash.project_budget_id`, { budget }))[0],
    }));
    const { transactions } = result;
    const income = transactions.filter((row) => row.INCOME_AMOUNT !== null && row.INCOME_AMOUNT !== undefined);
    const expense = transactions.filter((row) => row.EXPENSE_AMOUNT !== null && row.EXPENSE_AMOUNT !== undefined);
    const incomeTotal = income.length ? income.reduce((sum, row) => sum + Number(row.INCOME_AMOUNT), 0) : null;
    const expenseTotal = expense.length ? expense.reduce((sum, row) => sum + Number(row.EXPENSE_AMOUNT), 0) : null;
    res.json({
      transactions,
      budget: result.budget,
      summary: {
        TRANSACTION_COUNT: transactions.length,
        INCOME_TOTAL: incomeTotal,
        EXPENSE_TOTAL: expenseTotal,
        DIFFERENCE: incomeTotal === null || expenseTotal === null ? null : incomeTotal - expenseTotal,
      },
    });
  });

  r.post("/", permit("BUDGET_MANAGE"), async (req, res) => {
    const result = await db.transaction((c) => c.execute(
      `BEGIN budget_cashflow_workflow.create_budget(:actor,:project,:item,:code,:name,:department,
         TO_DATE(:start_date,'YYYY-MM-DD'),TO_DATE(:end_date,'YYYY-MM-DD'),:amount,:limit,:status,:out_id); END;`, {
        actor: req.user.userId, project: id(req.body.projectId), item: id(req.body.itemId),
        code: text(req.body.budgetCode, "예산 코드", 50), name: text(req.body.budgetName, "예산명", 150),
        department: id(req.body.departmentId), start_date: date(req.body.useStartDate), end_date: date(req.body.useEndDate),
        amount: amount(req.body.amount), limit: amount(req.body.spendingLimit, "지출 한도"),
        status: budgetStatus(req.body.status || "DRAFT"), out_id: outNumber(),
      },
    ));
    res.status(201).json({ projectBudgetId: result.outBinds.out_id });
  });

  r.patch("/:id", permit("BUDGET_MANAGE"), async (req, res) => {
    await db.transaction((c) => c.execute(
      `BEGIN budget_cashflow_workflow.update_budget(:actor,:budget,:name,:department,
         TO_DATE(:start_date,'YYYY-MM-DD'),TO_DATE(:end_date,'YYYY-MM-DD'),:amount,:limit,:status,:reason); END;`, {
        actor: req.user.userId, budget: id(req.params.id), name: text(req.body.budgetName, "예산명", 150),
        department: id(req.body.departmentId), start_date: date(req.body.useStartDate), end_date: date(req.body.useEndDate),
        amount: amount(req.body.amount), limit: amount(req.body.spendingLimit, "지출 한도"),
        status: budgetStatus(req.body.status), reason: text(req.body.reason, "변경 사유"),
      },
    ));
    res.json({ message: "예산이 수정되었습니다." });
  });

  r.delete("/:id", permit("BUDGET_MANAGE"), async (req, res) => {
    await db.transaction((c) => c.execute("BEGIN budget_cashflow_workflow.delete_budget(:actor,:budget,:reason); END;", {
      actor: req.user.userId, budget: id(req.params.id), reason: text(req.body.reason, "삭제 사유"),
    }));
    res.json({ message: "예산이 삭제되었습니다." });
  });

  r.post("/:id/copy", permit("BUDGET_MANAGE"), async (req, res) => {
    const result = await db.transaction((c) => c.execute(
      `BEGIN budget_cashflow_workflow.copy_budget(:actor,:source,:code,:name,:department,
         TO_DATE(:start_date,'YYYY-MM-DD'),TO_DATE(:end_date,'YYYY-MM-DD'),:reason,:out_id); END;`, {
        actor: req.user.userId, source: id(req.params.id), code: text(req.body.budgetCode, "예산 코드", 50),
        name: text(req.body.budgetName, "예산명", 150), department: id(req.body.departmentId),
        start_date: date(req.body.useStartDate), end_date: date(req.body.useEndDate),
        reason: text(req.body.reason, "복사 사유"), out_id: outNumber(),
      },
    ));
    res.status(201).json({ projectBudgetId: result.outBinds.out_id });
  });

  r.post("/bulk-status", permit("BUDGET_MANAGE"), async (req, res) => {
    ensure(Array.isArray(req.body.ids) && req.body.ids.length > 0 && req.body.ids.length <= 100, 400, "예산을 1~100건 선택하세요.");
    const ids = req.body.ids.map(id);
    await db.transaction(async (c) => {
      for (const budget of ids) await c.execute(
        "BEGIN budget_cashflow_workflow.set_budget_status(:actor,:budget,:status,:reason); END;",
        { actor: req.user.userId, budget, status: budgetStatus(req.body.status), reason: text(req.body.reason, "상태 변경 사유") },
      );
    });
    res.json({ updated: ids.length });
  });

  r.post("/transfer-item", permit("BUDGET_MANAGE"), async (req, res) => {
    await db.transaction((c) => c.execute(
      "BEGIN budget_cashflow_workflow.transfer_item(:actor,:source,:target,:amount,:reason); END;",
      { actor: req.user.userId, source: id(req.body.sourceBudgetId), target: id(req.body.targetBudgetId), amount: amount(req.body.amount), reason: text(req.body.reason, "전용 사유") },
    ));
    res.json({ message: "예산이 전용되었습니다." });
  });

  r.post("/transfer-department", permit("BUDGET_MANAGE"), async (req, res) => {
    const result = await db.transaction((c) => c.execute(
      "BEGIN budget_cashflow_workflow.transfer_department(:actor,:source,:department,:amount,:reason,:target); END;",
      { actor: req.user.userId, source: id(req.body.sourceBudgetId), department: id(req.body.departmentId), amount: amount(req.body.amount), reason: text(req.body.reason, "이관 사유"), target: outNumber() },
    ));
    res.status(201).json({ targetProjectBudgetId: result.outBinds.target });
  });

  return r;
}

export function budgetActionsRouter(db) {
  const r = Router();
  r.use(["/expenses", "/incomes", "/budget-simulations"], authenticated(db), globalBudgetAccess);
  r.post("/expenses", permit("EXPENSE_SUBMIT"), async (req, res) => {
    const result = await db.transaction((c) => c.execute(
      `BEGIN pbl_workflow.submit_expense(:actor,:budget,:professor,:subject,TO_DATE(:expense_date,'YYYY-MM-DD'),:detail,:amount,:out_id); END;`,
      { actor: req.user.userId, budget: id(req.body.projectBudgetId), professor: id(req.body.professorId), subject: id(req.body.subjectId), expense_date: date(req.body.expenseDate), detail: text(req.body.detail, "지출 내용", 200), amount: amount(req.body.amount), out_id: outNumber() },
    ));
    res.status(201).json({ expenseId: result.outBinds.out_id });
  });
  r.post("/expenses/:id/:action", permit("EXPENSE_PROCESS"), async (req, res, next) => {
    if (!["approve", "reject"].includes(req.params.action)) return next();
    await db.transaction((c) => c.execute(`BEGIN
         pbl_workflow.process_expense(:actor,:expense,:action,:reason);
         IF :action='APPROVED' THEN
           budget_cashflow_workflow.update_expense_payment(:actor,:expense,'UNPAID',NULL,'승인 후 지급 대기');
         END IF;
       END;`, {
      actor: req.user.userId, expense: id(req.params.id), action: req.params.action === "approve" ? "APPROVED" : "REJECTED", reason: text(req.body.reason, "처리 사유"),
    }));
    res.json({ message: "지출이 처리되었습니다." });
  });
  r.post("/expenses/:id/pay", permit("EXPENSE_PROCESS"), async (req, res) => {
    await db.transaction((c) => c.execute("BEGIN budget_cashflow_workflow.update_expense_payment(:actor,:expense,'PAID',:reference,:reason); END;", {
      actor: req.user.userId, expense: id(req.params.id), reference: optionalText(req.body.reference, 100), reason: text(req.body.reason, "지급 사유"),
    }));
    res.json({ message: "지급 완료로 처리되었습니다." });
  });
  r.post("/incomes", permit("BUDGET_MANAGE"), async (req, res) => {
    const result = await db.transaction((c) => c.execute(
      `BEGIN budget_cashflow_workflow.register_income(:actor,:budget,TO_DATE(:income_date,'YYYY-MM-DD'),:amount,:type,:description,:out_id); END;`,
      { actor: req.user.userId, budget: id(req.body.projectBudgetId), income_date: date(req.body.incomeDate), amount: amount(req.body.amount), type: text(req.body.type, "수입 유형", 50), description: text(req.body.description, "수입 내용"), out_id: outNumber() },
    ));
    res.status(201).json({ incomeId: result.outBinds.out_id });
  });
  r.post("/incomes/:id/receive", permit("BUDGET_MANAGE"), async (req, res) => {
    await db.transaction((c) => c.execute("BEGIN budget_cashflow_workflow.process_income(:actor,:income,'RECEIVED',:reason); END;", {
      actor: req.user.userId, income: id(req.params.id), reason: text(req.body.reason, "수입 처리 사유"),
    }));
    res.json({ message: "입금 완료로 처리되었습니다." });
  });
  r.post("/budget-simulations/confirm", permit("EXPENSE_SUBMIT"), async (req, res) => {
    const result = await db.transaction((c) => c.execute(
      `BEGIN budget_cashflow_workflow.confirm_simulation(:actor,:budget,:professor,:subject,TO_DATE(:expense_date,'YYYY-MM-DD'),:detail,:amount,:out_id); END;`,
      { actor: req.user.userId, budget: id(req.body.projectBudgetId), professor: id(req.body.professorId), subject: id(req.body.subjectId), expense_date: date(req.body.expenseDate), detail: text(req.body.detail, "지출 내용", 200), amount: amount(req.body.amount), out_id: outNumber() },
    ));
    res.status(201).json({ expenseId: result.outBinds.out_id, status: "PENDING" });
  });
  return r;
}
