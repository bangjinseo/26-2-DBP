-- 10_portal_auth_migration, 10_lecture_workflow, 10_budget_operations 이후 실행.
-- 담당 관계는 관리자가 확인한 사업만 별도 등록한다. 지출 이력에서 생성하지 않는다.
DECLARE
  n NUMBER;
  next_id NUMBER;
BEGIN
  SELECT COUNT(*) INTO n FROM user_tables WHERE table_name='PROFESSOR_PROJECT';
  IF n=0 THEN
    EXECUTE IMMEDIATE 'CREATE TABLE professor_project (
      professor_id NUMBER(19) NOT NULL REFERENCES professor(professor_id),
      project_id NUMBER(19) NOT NULL REFERENCES budget_project(project_id),
      CONSTRAINT pk_professor_project PRIMARY KEY(professor_id,project_id))';
  END IF;
  SELECT NVL(MAX(permission_id),0)+1 INTO next_id FROM permission;
  FOR p IN (
    SELECT 'PROFESSOR_REPORT_SELF' code,'담당 강연 및 사업 예산 조회' title FROM dual
    UNION ALL SELECT 'PROFESSOR_REPORT_COMPARE','교수별 성과 및 예산 비교' FROM dual
  ) LOOP
    INSERT INTO permission(permission_id,permission_name,function_code,access_level)
      SELECT next_id,p.title,p.code,'READ' FROM dual
      WHERE NOT EXISTS (SELECT 1 FROM permission WHERE function_code=p.code);
    next_id:=next_id+SQL%ROWCOUNT;
    INSERT INTO role_permission(role_id,permission_id)
      SELECT r.role_id,f.permission_id FROM role r CROSS JOIN permission f
      WHERE f.function_code=p.code
        AND ((p.code='PROFESSOR_REPORT_SELF' AND r.role_code='PROFESSOR')
          OR (p.code='PROFESSOR_REPORT_COMPARE' AND r.role_code IN ('ADMIN','MASTER')))
        AND NOT EXISTS (SELECT 1 FROM role_permission rp WHERE rp.role_id=r.role_id AND rp.permission_id=f.permission_id);
  END LOOP;
END;
/
COMMIT;
