-- 기존 PBL4 팀 스키마에서 누락된 예산 권한 복구 (MASTER 역할).
-- 공유 DB에서는 팀원과 협의하여 한 사람만 실행한다.
-- 계정/비밀번호/예산 데이터는 변경하지 않는다.
-- 기존 권한은 유지하며 누락된 권한 및 역할 매핑만 추가한다.
SET DEFINE OFF
SET SERVEROUTPUT ON

DECLARE
    v_next NUMBER;
    v_master_count NUMBER;
BEGIN
    SELECT COUNT(*) INTO v_master_count
    FROM role WHERE role_code = 'MASTER' AND is_active = 'Y';

    IF v_master_count <> 1 THEN
        RAISE_APPLICATION_ERROR(-20001, 'Active MASTER role is missing or ambiguous');
    END IF;

    SELECT NVL(MAX(permission_id), 0) + 1
    INTO v_next FROM permission;

    FOR p IN (
        SELECT '예산 조회' permission_name, 'BUDGET_READ' function_code,
               'READ' access_level FROM dual
        UNION ALL SELECT '예산 관리', 'BUDGET_MANAGE', 'WRITE' FROM dual
        UNION ALL SELECT '지출 신청', 'EXPENSE_SUBMIT', 'WRITE' FROM dual
        UNION ALL SELECT '지출 처리', 'EXPENSE_PROCESS', 'APPROVE' FROM dual
    ) LOOP
        INSERT INTO permission (permission_id, permission_name, function_code, access_level)
        SELECT v_next, p.permission_name, p.function_code, p.access_level
        FROM dual
        WHERE NOT EXISTS (
            SELECT 1 FROM permission WHERE function_code = p.function_code
        );
        IF SQL%ROWCOUNT = 1 THEN
            v_next := v_next + 1;
        END IF;
    END LOOP;

    INSERT INTO role_permission (role_id, permission_id)
    SELECT r.role_id, p.permission_id
    FROM role r CROSS JOIN permission p
    WHERE r.role_code = 'MASTER'
      AND p.function_code IN ('BUDGET_READ', 'BUDGET_MANAGE', 'EXPENSE_SUBMIT', 'EXPENSE_PROCESS')
      AND NOT EXISTS (
          SELECT 1 FROM role_permission rp
          WHERE rp.role_id = r.role_id AND rp.permission_id = p.permission_id
      );

    COMMIT;
    DBMS_OUTPUT.PUT_LINE('MASTER budget permissions ready.');
EXCEPTION
    WHEN OTHERS THEN
        ROLLBACK;
        RAISE;
END;
/
