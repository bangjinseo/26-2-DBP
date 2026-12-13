-- 빈 전용 실습 스키마에서 SQL Developer F5 또는 SQL*Plus @run_demo.sql.
-- 오류 발생 시 중단, 이미 존재하는 테이블은 삭제하지 않는다.
WHENEVER OSERROR EXIT FAILURE ROLLBACK
WHENEVER SQLERROR EXIT SQL.SQLCODE ROLLBACK
SET DEFINE ON
SET SERVEROUTPUT ON
ALTER SESSION SET TIME_ZONE = '+09:00';
@@fixtures/00_common_fixture.sql
@@01_schema.sql
@@08_budget_cashflow_migration.sql
@@03_satisfaction_schema.sql
DECLARE v NUMBER;
BEGIN
 SELECT COUNT(*) INTO v FROM user_errors;
 IF v>0 THEN RAISE_APPLICATION_ERROR(-20801,'Compile errors: query USER_ERRORS'); END IF;
END;
/
@@02_seed.sql
@@03_satisfaction_seed.sql
@@10_portal_auth_migration.sql
@@11_student_topcit_workflow_update.sql
@@10_budget_operations.sql
@@10_lecture_workflow.sql
@@13_lecture_attendance_correction.sql
@@12_portal_operations_permissions.sql
DECLARE v NUMBER;
BEGIN
 SELECT COUNT(*) INTO v FROM user_errors;
 IF v>0 THEN RAISE_APPLICATION_ERROR(-20802,'Portal workflow compile errors: query USER_ERRORS'); END IF;
END;
/
@@03_queries.sql
@@06_satisfaction_queries.sql
@@04_tests.sql
@@07_satisfaction_tests.sql
@@09_budget_cashflow_tests.sql
@@11_budget_operations_tests.sql
@@11_lecture_workflow_tests.sql
@@13_lecture_attendance_correction_tests.sql
PROMPT DEMO COMPLETED
