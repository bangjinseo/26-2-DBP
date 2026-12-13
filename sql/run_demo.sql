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
-- 공통 시드는 ACCOUNT_STATUS와 인증 마이그레이션의 기본 역할·권한을 사용한다.
@@10_portal_auth_migration.sql
@@02_seed.sql
-- 시드에 지정된 사용자 ID 다음부터 신규 가입 ID를 발급한다.
DECLARE v_next_user_id NUMBER;
BEGIN
 SELECT NVL(MAX(user_id),0)+1 INTO v_next_user_id FROM user_account;
 EXECUTE IMMEDIATE 'ALTER SEQUENCE portal_user_seq RESTART START WITH '
  ||TO_CHAR(v_next_user_id,'FM9999999999999999999');
END;
/
@@03_satisfaction_seed.sql
@@11_student_topcit_workflow_update.sql
-- 빈 스키마에서는 10번이 테이블 변경과 패키지 스펙을 설치한 뒤 14번 본문을 호출한다.
-- 10번이 이미 적용된 운영 스키마에는 run_demo.sql 대신 14번만 별도로 적용한다.
@@10_budget_operations.sql
@@10_lecture_workflow.sql
@@13_lecture_attendance_correction.sql
@@14_professor_reporting.sql
@@15_lecture_request.sql
@@16_program_management.sql
@@17_program_mileage_standard_sequence.sql
@@12_portal_operations_permissions.sql
DECLARE v NUMBER;
BEGIN
 SELECT COUNT(*) INTO v FROM user_errors;
 IF v>0 THEN RAISE_APPLICATION_ERROR(-20802,'Portal workflow compile errors: query USER_ERRORS'); END IF;
END;
/
SET DEFINE ON
@@03_queries.sql
@@06_satisfaction_queries.sql
@@04_tests.sql
@@07_satisfaction_tests.sql
@@09_budget_cashflow_tests.sql
@@11_budget_operations_tests.sql
@@11_lecture_workflow_tests.sql
@@13_lecture_attendance_correction_tests.sql
PROMPT DEMO COMPLETED
