-- run_demo.sql 시드를 갖춘 전용 검증 스키마에서 실행한다.
SET SERVEROUTPUT ON
WHENEVER SQLERROR EXIT SQL.SQLCODE ROLLBACK

DECLARE
 v_created NUMBER;
 v_expense1 NUMBER;
 v_expense2 NUMBER;
 v_simulated NUMBER;
 v_before NUMBER;
 v_after NUMBER;
 v_source_amount NUMBER;
 v_source_limit NUMBER;
 v_failed BOOLEAN;

 PROCEDURE assert_number(p_name VARCHAR2,p_actual NUMBER,p_expected NUMBER) IS
 BEGIN
  IF NVL(p_actual,-999999999)<>NVL(p_expected,-999999999) THEN
   RAISE_APPLICATION_ERROR(-20850,p_name||': expected='||p_expected||', actual='||p_actual);
  END IF;
  DBMS_OUTPUT.PUT_LINE('PASS | '||p_name||' | expected='||p_expected||' actual='||p_actual);
 END;

 PROCEDURE expect_error(p_name VARCHAR2,p_failed BOOLEAN) IS
 BEGIN
  IF NOT p_failed THEN RAISE_APPLICATION_ERROR(-20851,p_name||': error was not raised'); END IF;
  DBMS_OUTPUT.PUT_LINE('PASS | '||p_name||' | blocked');
 END;
BEGIN
 SAVEPOINT budget_operations_test;

 -- 정상 예산 생성과 이중 이력 기록.
 budget_cashflow_workflow.create_budget(
  1,1,1,'TEST-OPS-CREATE','운영 예산 생성 테스트',10,
  DATE '2026-02-01',DATE '2026-11-30',300000,250000,'DRAFT',v_created
 );
 SELECT COUNT(*) INTO v_after FROM project_budget
  WHERE project_budget_id=v_created AND input_user_id=1 AND status='DRAFT';
 assert_number('budget creation',v_after,1);
 SELECT COUNT(*) INTO v_after FROM budget_change_history
  WHERE project_budget_id=v_created AND change_type='CREATE';
 assert_number('budget creation history',v_after,1);
 SELECT COUNT(*) INTO v_after FROM change_log
  WHERE target_type='BUDGET' AND target_id=v_created AND action_type='CREATE';
 assert_number('budget creation common log',v_after,1);

 -- 지출에 사용된 예산 삭제 차단.
 v_failed:=FALSE;
 BEGIN
  budget_cashflow_workflow.delete_budget(1,1,'used budget delete test');
 EXCEPTION WHEN OTHERS THEN v_failed:=TRUE;
 END;
 expect_error('used budget deletion',v_failed);

 -- 조정 가능 잔액을 넘는 전용 차단.
 SELECT current_amount,spending_limit INTO v_source_amount,v_source_limit
  FROM project_budget WHERE project_budget_id=5;
 v_failed:=FALSE;
 BEGIN
  budget_cashflow_workflow.transfer_item(
   1,5,6,LEAST(v_source_amount,v_source_limit)+1,'over transfer test'
  );
 EXCEPTION WHEN OTHERS THEN v_failed:=TRUE;
 END;
 expect_error('item transfer over adjustable balance',v_failed);

 -- 상위 예산항목이 다른 전용 차단.
 UPDATE budget_item SET parent_budget_item_id=5 WHERE budget_item_id=5;
 UPDATE budget_item SET parent_budget_item_id=6 WHERE budget_item_id=6;
 v_failed:=FALSE;
 BEGIN
  budget_cashflow_workflow.transfer_item(1,5,6,1000,'different parent test');
 EXCEPTION WHEN OTHERS THEN v_failed:=TRUE;
 END;
 expect_error('item transfer across different parent',v_failed);

 -- 동일 부서 이관 차단.
 v_failed:=FALSE;
 BEGIN
  budget_cashflow_workflow.transfer_department(1,5,10,1000,'same department test',v_after);
 EXCEPTION WHEN OTHERS THEN v_failed:=TRUE;
 END;
 expect_error('same department transfer',v_failed);

 -- 한도 25만원에서 승인 4만원과 대기 6만원을 함께 빼면 15만원이 남는다.
 budget_cashflow_workflow.set_budget_status(1,v_created,'OPEN','reservation test');
 pbl_workflow.submit_expense(
  1,v_created,1,1,DATE '2026-11-20','기존 승인 테스트',40000,v_expense1
 );
 pbl_workflow.process_expense(1,v_expense1,'APPROVED','reservation test');
 pbl_workflow.submit_expense(
  1,v_created,1,1,DATE '2026-11-20','기존 대기 테스트',60000,v_expense2
 );
 SELECT COUNT(*) INTO v_before FROM expense WHERE project_budget_id=v_created;
 assert_number('existing expenses before confirmation',v_before,2);

 -- 둘 중 하나라도 예약 합계에서 빠지면 이 1원 초과 요청이 허용된다.
 v_failed:=FALSE;
 BEGIN
  budget_cashflow_workflow.confirm_simulation(
   1,v_created,1,1,DATE '2026-11-20','예약 한도 초과 테스트',150001,v_simulated
  );
 EXCEPTION WHEN OTHERS THEN
  IF SQLCODE<>-20003 THEN RAISE; END IF;
  v_failed:=TRUE;
 END;
 expect_error('simulation blocks 1 won over approved and pending reservations',v_failed);
 SELECT COUNT(*) INTO v_after FROM expense WHERE project_budget_id=v_created;
 assert_number('failed simulation creates no expense',v_after,v_before);

 budget_cashflow_workflow.confirm_simulation(
  1,v_created,1,1,DATE '2026-11-20','시뮬레이션 확정 테스트',150000,v_simulated
 );
 SELECT COUNT(*) INTO v_after FROM expense
  WHERE expense_id=v_simulated AND project_budget_id=v_created
    AND status='PENDING' AND expense_amount=150000;
 assert_number('simulation confirmation creates one pending expense at capacity',v_after,1);
 SELECT COUNT(*) INTO v_after FROM expense WHERE project_budget_id=v_created;
 assert_number('simulation total expense increase',v_after,v_before+1);

 -- 승인 합계와 예산행 잠금을 이용해 두 번째 한도 초과 승인을 차단함.
 pbl_workflow.submit_expense(
  1,5,1,1,DATE '2026-11-21','승인 경합 테스트 1',400000,v_expense1
 );
 pbl_workflow.submit_expense(
  1,5,1,1,DATE '2026-11-21','승인 경합 테스트 2',200000,v_expense2
 );
 pbl_workflow.process_expense(1,v_expense1,'APPROVED','first approval');
 v_failed:=FALSE;
 BEGIN
  pbl_workflow.process_expense(1,v_expense2,'APPROVED','second approval');
 EXCEPTION WHEN OTHERS THEN v_failed:=TRUE;
 END;
 expect_error('second approval exceeding locked limit',v_failed);
 SELECT COUNT(*) INTO v_after FROM expense
  WHERE expense_id=v_expense2 AND status='PENDING';
 assert_number('failed approval keeps pending expense',v_after,1);

 ROLLBACK TO budget_operations_test;
END;
/

-- 공통로그 실패가 예산 상태·전용 이력과 시뮬레이션 지출을 롤백하는지 검증한다.
CREATE OR REPLACE TRIGGER trg_test_budget_log_failure
AFTER INSERT ON change_log
FOR EACH ROW
WHEN (NEW.reason='FORCE_LOG_FAILURE' OR (NEW.target_type='EXPENSE' AND NEW.action_type='SUBMIT'))
DECLARE
 v_test_expense NUMBER;
BEGIN
 IF :NEW.reason='FORCE_LOG_FAILURE' THEN
  RAISE_APPLICATION_ERROR(-20999,'Forced log failure');
 END IF;
 SELECT COUNT(*) INTO v_test_expense FROM expense
  WHERE expense_id=:NEW.target_id AND detail_item='FORCE_SIMULATION_LOG_FAILURE';
 IF v_test_expense=1 THEN
  RAISE_APPLICATION_ERROR(-20999,'Forced simulation log failure');
 END IF;
END;
/

DECLARE
 v_old_status project_budget.status%TYPE;
 v_new_status project_budget.status%TYPE;
 v_before NUMBER;
 v_after NUMBER;
 v_failed BOOLEAN:=FALSE;
BEGIN
 SELECT status INTO v_old_status FROM project_budget WHERE project_budget_id=5;
 SELECT COUNT(*) INTO v_before FROM budget_change_history WHERE project_budget_id=5;
 BEGIN
  budget_cashflow_workflow.set_budget_status(
   1,5,CASE WHEN v_old_status='CONFIRMED' THEN 'DRAFT' ELSE 'OPEN' END,
   'FORCE_LOG_FAILURE'
  );
 EXCEPTION WHEN OTHERS THEN v_failed:=TRUE;
 END;
 IF NOT v_failed THEN RAISE_APPLICATION_ERROR(-20852,'Forced log failure was not raised'); END IF;
 SELECT status INTO v_new_status FROM project_budget WHERE project_budget_id=5;
 SELECT COUNT(*) INTO v_after FROM budget_change_history WHERE project_budget_id=5;
 IF v_new_status<>v_old_status OR v_after<>v_before THEN
  RAISE_APPLICATION_ERROR(-20853,'Business data or budget history was not rolled back');
 END IF;
 DBMS_OUTPUT.PUT_LINE('PASS | log failure rollback | status and history unchanged');
END;
/

DECLARE
 v_before_expenses NUMBER;
 v_before_logs NUMBER;
 v_after_expenses NUMBER;
 v_after_logs NUMBER;
 v_id NUMBER;
 v_failed BOOLEAN:=FALSE;
BEGIN
 SELECT COUNT(*) INTO v_before_expenses FROM expense WHERE project_budget_id=5;
 SELECT COUNT(*) INTO v_before_logs FROM change_log;
 BEGIN
  budget_cashflow_workflow.confirm_simulation(
   1,5,1,1,DATE '2026-11-20','FORCE_SIMULATION_LOG_FAILURE',10000,v_id
  );
 EXCEPTION WHEN OTHERS THEN
  IF SQLCODE<>-20999 THEN RAISE; END IF;
  v_failed:=TRUE;
 END;
 IF NOT v_failed THEN
  RAISE_APPLICATION_ERROR(-20854,'Forced simulation log failure was not raised');
 END IF;
 SELECT COUNT(*) INTO v_after_expenses FROM expense WHERE project_budget_id=5;
 SELECT COUNT(*) INTO v_after_logs FROM change_log;
 IF v_after_expenses<>v_before_expenses OR v_after_logs<>v_before_logs THEN
  RAISE_APPLICATION_ERROR(-20855,'Simulation expense or change log was not rolled back');
 END IF;
 DBMS_OUTPUT.PUT_LINE('PASS | simulation log failure rolls back expense and change log');
END;
/

DROP TRIGGER trg_test_budget_log_failure;
PROMPT ALL BUDGET OPERATIONS TESTS PASSED
