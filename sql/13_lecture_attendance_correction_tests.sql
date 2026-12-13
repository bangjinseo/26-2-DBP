-- 전용 데모 스키마에서 출석 정정·마일리지 재활성화·로그 실패 롤백을 검증한다.
SET SERVEROUTPUT ON
CREATE OR REPLACE TRIGGER test_fail_lecture_mileage_recall
BEFORE INSERT ON change_log FOR EACH ROW
BEGIN
 IF :NEW.target_type='MILEAGE' AND :NEW.action_type='REVOKED' AND :NEW.reason='FORCED_CORRECTION_LOG_FAILURE' THEN
  RAISE_APPLICATION_ERROR(-20999,'Injected correction log failure');
 END IF;
END;
/
DECLARE
 v_lecture NUMBER;v_registration NUMBER;v_qr NUMBER;v_attendance NUMBER;v_application NUMBER;v_rows NUMBER;
 PROCEDURE eq(p_name VARCHAR2,p_actual NUMBER,p_expected NUMBER) IS
 BEGIN
  IF NVL(p_actual,-999999)<>p_expected THEN
   RAISE_APPLICATION_ERROR(-20830,p_name||' expected '||p_expected||' got '||NVL(p_actual,-999999));
  END IF;
  DBMS_OUTPUT.PUT_LINE('PASS '||p_name);
 END;
 PROCEDURE error_is(p_name VARCHAR2,p_sql VARCHAR2,p_expected NUMBER) IS
 BEGIN
  EXECUTE IMMEDIATE p_sql;
  RAISE_APPLICATION_ERROR(-20831,p_name||' expected error '||p_expected);
 EXCEPTION WHEN OTHERS THEN
  IF SQLCODE<>p_expected THEN RAISE; END IF;
  DBMS_OUTPUT.PUT_LINE('PASS '||p_name);
 END;
BEGIN
 SAVEPOINT lecture_correction_test;
 lecture_workflow.create_lecture(2,1,'출석 정정 테스트','가상 강사','테스트 강의실',
  LOCALTIMESTAMP+INTERVAL '1' DAY,LOCALTIMESTAMP+INTERVAL '1' DAY+INTERVAL '2' HOUR,20,1,v_lecture);
 lecture_workflow.set_lecture_status(2,v_lecture,'RECRUITING','test open');
 lecture_workflow.register_student(v_lecture,1,2,v_registration);
 lecture_workflow.issue_qr(2,v_lecture,RPAD('C',64,'C'),LOCALTIMESTAMP+INTERVAL '30' MINUTE,v_qr);
 lecture_workflow.check_in(101,v_lecture,RPAD('C',64,'C'),v_registration,1,NULL,NULL,v_attendance);
 lecture_workflow.set_lecture_status(2,v_lecture,'ATTENDANCE','test attendance');
 lecture_workflow.confirm_attendance(2,v_lecture);
 SELECT application_id INTO v_application FROM mileage_application WHERE lecture_id=v_lecture AND student_id=1;

 error_is('log failure rolls back attendance and mileage correction',
  'BEGIN lecture_correction_workflow.correct_attendance(2,'||v_lecture||','||v_attendance||',''FORCED_CORRECTION_LOG_FAILURE''); END;',-20999);
 SELECT COUNT(*) INTO v_rows FROM lecture_attendance WHERE attendance_id=v_attendance AND confirmation_status='CONFIRMED';
 eq('failed correction leaves attendance confirmed',v_rows,1);
 SELECT COUNT(*) INTO v_rows FROM mileage_application WHERE application_id=v_application AND status='APPROVED';
 eq('failed correction leaves mileage approved',v_rows,1);
 SELECT COUNT(*) INTO v_rows FROM mileage_accrual WHERE application_id=v_application AND status='ACTIVE';
 eq('failed correction leaves accrual active',v_rows,1);
 SELECT COUNT(*) INTO v_rows FROM lecture_attendance_correction WHERE attendance_id=v_attendance;
 eq('failed correction leaves no correction record',v_rows,0);

 lecture_correction_workflow.correct_attendance(2,v_lecture,v_attendance,'출석 오확인 정정');
 SELECT COUNT(*) INTO v_rows FROM lecture_attendance WHERE attendance_id=v_attendance AND confirmation_status='REJECTED';
 eq('correction rejects attendance',v_rows,1);
 SELECT COUNT(*) INTO v_rows FROM mileage_application WHERE application_id=v_application AND status='REVOKED';
 eq('correction revokes linked mileage application',v_rows,1);
 SELECT COUNT(*) INTO v_rows FROM mileage_accrual WHERE application_id=v_application AND status='REVOKED';
 eq('correction revokes linked accrual',v_rows,1);
 lecture_correction_workflow.reconfirm_attendance(2,v_lecture,v_attendance,'출석 재확인 완료');
 SELECT COUNT(*) INTO v_rows FROM lecture_attendance WHERE attendance_id=v_attendance AND confirmation_status='CONFIRMED';
 eq('reconfirmation restores attendance',v_rows,1);
 SELECT COUNT(*) INTO v_rows FROM mileage_application WHERE lecture_id=v_lecture AND student_id=1;
 eq('reconfirmation reuses one mileage application',v_rows,1);
 SELECT COUNT(*) INTO v_rows FROM mileage_application WHERE application_id=v_application AND status='APPROVED';
 eq('reconfirmation reapproves same mileage application',v_rows,1);
 SELECT COUNT(*) INTO v_rows FROM mileage_accrual WHERE application_id=v_application AND status='ACTIVE';
 eq('reconfirmation reactivates same accrual',v_rows,1);
 SELECT COUNT(*) INTO v_rows FROM change_log WHERE target_type='LECTURE_ATTENDANCE' AND target_id=v_attendance
  AND action_type IN ('CORRECTED','RECONFIRMED');
 eq('correction and reconfirmation are logged',v_rows,2);

 error_is('student without attendance permission cannot correct attendance',
  'BEGIN lecture_correction_workflow.correct_attendance(101,'||v_lecture||','||v_attendance||',''unauthorized''); END;',-20001);
 ROLLBACK TO lecture_correction_test;
 DBMS_OUTPUT.PUT_LINE('LECTURE ATTENDANCE CORRECTION TESTS PASSED');
END;
/
DROP TRIGGER test_fail_lecture_mileage_recall;
