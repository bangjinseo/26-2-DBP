-- sql/10_lecture_workflow.sql 및 demo seed 적용 후 실행. 모든 DML은 마지막에 되돌린다.
SET SERVEROUTPUT ON
DECLARE
 v_lecture NUMBER;v_student_reg NUMBER;v_guest_reg NUMBER;v_attendance NUMBER;
 v_qr NUMBER;v_rows NUMBER;v_before NUMBER;v_after NUMBER;v_permission NUMBER;v_app NUMBER;
 PROCEDURE eq(p_name VARCHAR2,p_actual NUMBER,p_expected NUMBER) IS
 BEGIN
  IF NVL(p_actual,-999999)<>p_expected THEN
   RAISE_APPLICATION_ERROR(-20810,p_name||' expected '||p_expected||' got '||NVL(p_actual,-999999));
  END IF;
  DBMS_OUTPUT.PUT_LINE('PASS '||p_name);
 END;
 PROCEDURE error_is(p_name VARCHAR2,p_sql VARCHAR2,p_expected NUMBER) IS
 BEGIN
  EXECUTE IMMEDIATE p_sql;
  RAISE_APPLICATION_ERROR(-20811,p_name||' expected error '||p_expected);
 EXCEPTION WHEN OTHERS THEN
  IF SQLCODE<>p_expected THEN RAISE; END IF;
  DBMS_OUTPUT.PUT_LINE('PASS '||p_name);
 END;
BEGIN
 SAVEPOINT lecture_test;
 lecture_workflow.create_lecture(2,1,'테스트 강연','가상 강사','테스트 강의실',
  LOCALTIMESTAMP+INTERVAL '1' DAY,LOCALTIMESTAMP+INTERVAL '1' DAY+INTERVAL '2' HOUR,
  20,1,v_lecture);
 lecture_workflow.set_lecture_status(2,v_lecture,'RECRUITING','test open');
 lecture_workflow.register_student(v_lecture,1,2,v_student_reg);
 error_is('duplicate lecture student registration',
  'DECLARE v NUMBER; BEGIN lecture_workflow.register_student('||v_lecture||',1,2,v); END;',-1);
 lecture_workflow.register_guest(v_lecture,'가상 일반 참가자','guest@example.invalid',v_guest_reg);
 error_is('duplicate guest registration',
  'DECLARE v NUMBER; BEGIN lecture_workflow.register_guest('||v_lecture||',''가상 일반 참가자'',''guest@example.invalid'',v); END;',-1);

 lecture_workflow.issue_qr(2,v_lecture,RPAD('A',64,'A'),LOCALTIMESTAMP+INTERVAL '30' MINUTE,v_qr);
 error_is('another user cannot check in a student',
  'DECLARE v NUMBER; BEGIN lecture_workflow.check_in(2,'||v_lecture||','''||RPAD('A',64,'A')||''','||v_student_reg||',1,NULL,NULL,v); END;',-20001);
 lecture_workflow.check_in(101,v_lecture,RPAD('A',64,'A'),v_student_reg,1,NULL,NULL,v_attendance);
 error_is('duplicate lecture attendance',
  'DECLARE v NUMBER; BEGIN lecture_workflow.check_in(101,'||v_lecture||','''||RPAD('A',64,'A')||''','||v_student_reg||',1,NULL,NULL,v); END;',-1);
 lecture_workflow.check_in(NULL,v_lecture,RPAD('A',64,'A'),v_guest_reg,NULL,'가상 일반 참가자','guest@example.invalid',v_attendance);
 lecture_workflow.check_in(NULL,v_lecture,RPAD('A',64,'A'),NULL,NULL,'현장 일반 참가자','walkin@example.invalid',v_attendance);
 lecture_workflow.check_in(102,v_lecture,RPAD('A',64,'A'),NULL,2,NULL,NULL,v_attendance);
 SELECT COUNT(*) INTO v_rows FROM lecture_attendance WHERE lecture_id=v_lecture AND student_id IS NULL
  AND is_unregistered='N' AND confirmation_status='PENDING';
 eq('registered guest check-in awaits confirmation',v_rows,1);
 SELECT COUNT(*) INTO v_rows FROM lecture_attendance WHERE lecture_id=v_lecture AND student_id=1
  AND is_unregistered='N' AND confirmation_status='PENDING';
 eq('registered student check-in awaits confirmation',v_rows,1);
 SELECT COUNT(*) INTO v_rows FROM lecture_attendance WHERE lecture_id=v_lecture AND is_unregistered='Y'
  AND confirmation_status='PENDING';
 eq('unregistered student and guest remain pending for review',v_rows,2);
 SELECT registration_count INTO v_rows FROM v_lecture_admin WHERE lecture_id=v_lecture;
 eq('unregistered onsite arrivals are not counted as applications',v_rows,2);

 lecture_workflow.issue_qr(2,v_lecture,RPAD('B',64,'B'),LOCALTIMESTAMP+INTERVAL '30' MINUTE,v_qr);
 UPDATE lecture_qr_token SET issued_at=LOCALTIMESTAMP-INTERVAL '2' HOUR,
  expires_at=LOCALTIMESTAMP-INTERVAL '1' HOUR WHERE token_id=v_qr;
 error_is('expired QR rejected',
  'DECLARE v NUMBER; BEGIN lecture_workflow.check_in(101,'||v_lecture||','''||RPAD('B',64,'B')||''','||v_student_reg||',1,NULL,NULL,v); END;',-20037);
 UPDATE lecture_qr_token SET is_active='N' WHERE token_id=v_qr;
 error_is('inactive QR rejected',
  'DECLARE v NUMBER; BEGIN lecture_workflow.check_in(101,'||v_lecture||','''||RPAD('B',64,'B')||''','||v_student_reg||',1,NULL,NULL,v); END;',-20037);

 error_is('student cannot confirm attendance',
  'BEGIN lecture_workflow.confirm_attendance(101,'||v_lecture||'); END;',-20001);
 lecture_workflow.set_lecture_status(2,v_lecture,'ATTENDANCE','test attendance open');
 SELECT permission_id INTO v_permission FROM permission WHERE function_code='MILEAGE_PROCESS';
 SELECT COUNT(*) INTO v_before FROM change_log WHERE target_type='LECTURE' AND target_id=v_lecture;
 DELETE FROM role_permission WHERE role_id=2 AND permission_id=v_permission;
 error_is('mileage processing error rolls back attendance confirmation',
  'BEGIN lecture_workflow.confirm_attendance(2,'||v_lecture||'); END;',-20001);
 INSERT INTO role_permission(role_id,permission_id) VALUES(2,v_permission);
 SELECT COUNT(*) INTO v_rows FROM lecture_attendance WHERE lecture_id=v_lecture AND confirmation_status='PENDING';
 eq('rollback leaves attendance pending',v_rows,4);
 SELECT COUNT(*) INTO v_rows FROM lecture_event WHERE lecture_id=v_lecture AND status='ATTENDANCE';
 eq('rollback leaves lecture open for attendance',v_rows,1);
 SELECT COUNT(*) INTO v_rows FROM mileage_application WHERE lecture_id=v_lecture;
 eq('rollback leaves no mileage applications',v_rows,0);
 SELECT COUNT(*) INTO v_after FROM change_log WHERE target_type='LECTURE' AND target_id=v_lecture;
 eq('rollback removes confirmation log',v_after,v_before);

 lecture_workflow.confirm_attendance(2,v_lecture);
 SELECT COUNT(*) INTO v_rows FROM lecture_attendance WHERE lecture_id=v_lecture AND confirmation_status='CONFIRMED';
 eq('administrator confirms registered student and guest',v_rows,2);
 SELECT COUNT(*) INTO v_rows FROM lecture_attendance WHERE lecture_id=v_lecture AND is_unregistered='Y'
  AND confirmation_status='PENDING';
 eq('unregistered attendance is not auto-approved',v_rows,2);
 SELECT COUNT(*) INTO v_rows FROM mileage_application WHERE lecture_id=v_lecture AND student_id=1 AND status='APPROVED';
 eq('confirmed student receives approved mileage application',v_rows,1);
 SELECT COUNT(*) INTO v_rows FROM mileage_accrual c JOIN mileage_application a ON a.application_id=c.application_id
  WHERE a.lecture_id=v_lecture AND a.student_id=1 AND c.status='ACTIVE';
 eq('confirmed student receives active accrual',v_rows,1);
 SELECT COUNT(*) INTO v_rows FROM mileage_application WHERE lecture_id=v_lecture AND student_id IS NULL;
 eq('general participants do not receive mileage applications',v_rows,0);
 lecture_workflow.create_mileage(2,v_lecture,NULL);
 SELECT COUNT(*) INTO v_rows FROM mileage_application WHERE lecture_id=v_lecture;
 eq('duplicate mileage generation is idempotent',v_rows,1);
 SELECT attendance_id INTO v_attendance FROM lecture_attendance WHERE lecture_id=v_lecture AND student_id=2;
 lecture_workflow.review_attendance(2,v_attendance,'CONFIRMED','Verified unregistered student identity');
 SELECT COUNT(*) INTO v_rows FROM mileage_application WHERE lecture_id=v_lecture AND student_id=2 AND status='APPROVED';
 eq('reviewed unregistered student can earn mileage',v_rows,1);
 SELECT COUNT(*) INTO v_rows FROM change_log WHERE target_type='MILEAGE' AND target_id IN
  (SELECT application_id FROM mileage_application WHERE lecture_id=v_lecture) AND action_type='APPROVED';
 eq('existing mileage workflow logs approval',v_rows,2);
 SELECT application_id INTO v_app FROM mileage_application WHERE lecture_id=v_lecture AND student_id=1;
 pbl_workflow.process_mileage(2,v_app,'REVOKED','test mileage recall');
 SELECT COUNT(*) INTO v_rows FROM mileage_application WHERE application_id=v_app AND status='REVOKED';
 eq('mileage recall changes application status',v_rows,1);
 SELECT COUNT(*) INTO v_rows FROM mileage_accrual WHERE application_id=v_app AND status='REVOKED';
 eq('mileage recall deactivates accrual',v_rows,1);
 SELECT COUNT(*) INTO v_rows FROM change_log WHERE target_type='MILEAGE' AND target_id=v_app AND action_type='REVOKED';
 eq('mileage recall is logged',v_rows,1);
 ROLLBACK TO lecture_test;
 DBMS_OUTPUT.PUT_LINE('LECTURE WORKFLOW TESTS PASSED');
END;
/
