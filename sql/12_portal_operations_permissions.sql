-- PBL4 통합 포털 메뉴/조회 권한. 기존 업무 권한은 변경하지 않고 조회 권한만 추가한다.
-- 운영 스키마에서는 10_portal_auth_migration.sql과 10_lecture_workflow.sql 적용 후 한 번 실행한다.
SET DEFINE OFF

DECLARE
 v_next NUMBER;
BEGIN
 SELECT NVL(MAX(permission_id),0)+1 INTO v_next FROM permission;
 FOR p IN (
  SELECT '예산 조회' permission_name,'BUDGET_READ' function_code,'READ' access_level FROM dual
  UNION ALL SELECT '프로그램 조회','PROGRAM_READ','READ' FROM dual
  UNION ALL SELECT '강연 조회','LECTURE_READ','READ' FROM dual
  UNION ALL SELECT '마일리지 조회','MILEAGE_READ','READ' FROM dual
 ) LOOP
  INSERT INTO permission(permission_id,permission_name,function_code,access_level)
   SELECT v_next,p.permission_name,p.function_code,p.access_level FROM dual
    WHERE NOT EXISTS(SELECT 1 FROM permission WHERE function_code=p.function_code);
  IF SQL%ROWCOUNT=1 THEN v_next:=v_next+1; END IF;
 END LOOP;
END;
/

INSERT INTO role_permission(role_id,permission_id)
SELECT r.role_id,p.permission_id
  FROM role r CROSS JOIN permission p
 WHERE r.role_code IN ('ADMIN','MASTER')
   AND p.function_code IN ('BUDGET_READ','PROGRAM_READ','LECTURE_READ','MILEAGE_READ')
   AND NOT EXISTS(
    SELECT 1 FROM role_permission rp
     WHERE rp.role_id=r.role_id AND rp.permission_id=p.permission_id
   );

INSERT INTO role_permission(role_id,permission_id)
SELECT r.role_id,p.permission_id
  FROM role r CROSS JOIN permission p
 WHERE r.role_code='PROFESSOR'
   AND p.function_code IN ('PROGRAM_READ','LECTURE_READ','SATISFACTION_RESULT_READ')
   AND NOT EXISTS(
    SELECT 1 FROM role_permission rp
     WHERE rp.role_id=r.role_id AND rp.permission_id=p.permission_id
   );

COMMIT;
