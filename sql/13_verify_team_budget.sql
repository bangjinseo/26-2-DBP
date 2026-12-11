-- 조회 전용: DB 접속 대상, 예산 권한, 객체 및 확장 컬럼 검증.
SELECT USER AS db_user,
       SYS_CONTEXT('USERENV', 'SERVER_HOST') AS server_host,
       SYS_CONTEXT('USERENV', 'SERVICE_NAME') AS service_name
FROM dual;

SELECT permission_id, permission_name, function_code
FROM permission
WHERE function_code IN ('BUDGET_READ', 'BUDGET_MANAGE', 'EXPENSE_SUBMIT', 'EXPENSE_PROCESS')
ORDER BY function_code;

SELECT r.role_code, p.function_code
FROM role r
JOIN role_permission rp ON rp.role_id = r.role_id
JOIN permission p ON p.permission_id = rp.permission_id
WHERE r.role_code = 'MASTER'
  AND p.function_code IN ('BUDGET_READ', 'BUDGET_MANAGE', 'EXPENSE_SUBMIT', 'EXPENSE_PROCESS')
ORDER BY p.function_code;

SELECT object_name, object_type, status
FROM user_objects
WHERE object_name IN (
    'BUDGET_PROJECT', 'BUDGET_ITEM', 'PROJECT_BUDGET', 'EXPENSE', 'INCOME',
    'V_BUDGET_MANAGEMENT', 'V_BUDGET_CASH_SUMMARY', 'V_BUDGET_TRANSACTION',
    'BUDGET_CASHFLOW_WORKFLOW'
)
ORDER BY object_name, object_type;

SELECT table_name, column_name
FROM user_tab_columns
WHERE table_name IN ('EXPENSE', 'PROJECT_BUDGET', 'BUDGET_ITEM')
  AND column_name IN (
    'PAYMENT_STATUS', 'PAID_AT', 'PAID_BY', 'PAYMENT_REFERENCE', 'BUDGET_CODE',
    'BUDGET_NAME', 'OWNER_DEPARTMENT_ID', 'PARENT_BUDGET_ITEM_ID'
  )
ORDER BY table_name, column_name;
