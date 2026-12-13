-- 예산 수립·전용·이관·시뮬레이션 확정 운영 기능 확장.
-- 08_budget_cashflow_migration.sql 이후 스키마당 한 번 실행한다.
-- 기존 CONFIRMED 상태는 화면/API에서 OPEN으로 표시하여 PBL_WORKFLOW와 호환한다.

ALTER TABLE budget_item ADD (
 parent_budget_item_id NUMBER(19),
 CONSTRAINT fk_budget_item_parent FOREIGN KEY(parent_budget_item_id)
  REFERENCES budget_item(budget_item_id)
);

ALTER TABLE project_budget ADD (
 budget_code VARCHAR2(50 CHAR),
 budget_name VARCHAR2(150 CHAR),
 owner_department_id NUMBER(19),
 use_start_date DATE,
 use_end_date DATE,
 updated_by NUMBER(19),
 updated_at TIMESTAMP,
 deleted_by NUMBER(19),
 deleted_at TIMESTAMP,
 CONSTRAINT fk_project_budget_department FOREIGN KEY(owner_department_id)
  REFERENCES department(department_id),
 CONSTRAINT fk_project_budget_updated_by FOREIGN KEY(updated_by)
  REFERENCES user_account(user_id),
 CONSTRAINT fk_project_budget_deleted_by FOREIGN KEY(deleted_by)
  REFERENCES user_account(user_id),
 CONSTRAINT ck_project_budget_use_period CHECK(
  use_start_date IS NULL OR use_end_date IS NULL OR use_end_date>=use_start_date
 )
);

UPDATE project_budget pb
SET budget_code='BUD-'||TO_CHAR(pb.project_budget_id),
    budget_name=(SELECT bp.project_name||' - '||bi.item_name
                 FROM budget_project bp
                 JOIN budget_item bi ON bi.budget_item_id=pb.budget_item_id
                 WHERE bp.project_id=pb.project_id),
    owner_department_id=(SELECT MIN(department_id) FROM department),
    use_start_date=(SELECT start_date FROM budget_project WHERE project_id=pb.project_id),
    use_end_date=(SELECT end_date FROM budget_project WHERE project_id=pb.project_id);

ALTER TABLE project_budget MODIFY (
 budget_code NOT NULL,
 budget_name NOT NULL,
 owner_department_id NOT NULL,
 use_start_date NOT NULL,
 use_end_date NOT NULL
);

ALTER TABLE project_budget DROP CONSTRAINT uq_project_budget;
ALTER TABLE project_budget ADD CONSTRAINT uq_project_budget_code UNIQUE(budget_code);

ALTER TABLE budget_change_history ADD (
 change_type VARCHAR2(30 CHAR) DEFAULT 'AMOUNT_CHANGE' NOT NULL,
 source_project_budget_id NUMBER(19),
 target_project_budget_id NUMBER(19),
 old_value CLOB,
 new_value CLOB,
 CONSTRAINT fk_budget_history_source FOREIGN KEY(source_project_budget_id)
  REFERENCES project_budget(project_budget_id),
 CONSTRAINT fk_budget_history_target FOREIGN KEY(target_project_budget_id)
  REFERENCES project_budget(project_budget_id),
 CONSTRAINT ck_budget_history_type CHECK(change_type IN(
  'AMOUNT_CHANGE','CREATE','UPDATE','COPY','STATUS_CHANGE','DELETE',
  'ITEM_TRANSFER','DEPARTMENT_TRANSFER'
 ))
);

CREATE SEQUENCE seq_project_budget START WITH 1000000 INCREMENT BY 1 NOCACHE;
CREATE INDEX ix_project_budget_search
 ON project_budget(status,owner_department_id,use_start_date,use_end_date);
CREATE INDEX ix_budget_history_type
 ON budget_change_history(change_type,changed_at);

CREATE OR REPLACE VIEW v_budget_management AS
SELECT pb.project_budget_id,pb.budget_code,pb.budget_name,pb.project_id,
       bp.project_name,pb.budget_item_id,bi.item_code,bi.item_name,
       bi.parent_budget_item_id,pb.owner_department_id,d.department_name,
       pb.use_start_date,pb.use_end_date,pb.initial_amount,pb.current_amount,
       pb.spending_limit,pb.status,
       CASE pb.status WHEN 'CONFIRMED' THEN 'OPEN' ELSE pb.status END display_status,
       pb.input_user_id,iu.login_id input_user_name,pb.input_at,
       pb.updated_by,uu.login_id updated_by_name,pb.updated_at,
       NVL(ex.approved_expense,0) approved_expense,
       NVL(ex.pending_count,0) pending_count,
       pb.current_amount-NVL(ex.approved_expense,0) budget_balance,
       pb.spending_limit-NVL(ex.approved_expense,0) adjustable_balance,
       CASE WHEN pb.current_amount=0 THEN NULL
            ELSE ROUND(NVL(ex.approved_expense,0)/pb.current_amount*100,2)
       END execution_rate
FROM project_budget pb
JOIN budget_project bp ON bp.project_id=pb.project_id
JOIN budget_item bi ON bi.budget_item_id=pb.budget_item_id
JOIN department d ON d.department_id=pb.owner_department_id
JOIN user_account iu ON iu.user_id=pb.input_user_id
LEFT JOIN user_account uu ON uu.user_id=pb.updated_by
LEFT JOIN (
 SELECT project_budget_id,
        SUM(CASE WHEN status='APPROVED' THEN expense_amount ELSE 0 END) approved_expense,
        SUM(CASE WHEN status='PENDING' THEN 1 ELSE 0 END) pending_count
 FROM expense GROUP BY project_budget_id
) ex ON ex.project_budget_id=pb.project_budget_id
WHERE pb.deleted_at IS NULL;

CREATE OR REPLACE PACKAGE budget_cashflow_workflow AS
 PROCEDURE register_income(
  p_actor NUMBER,p_budget NUMBER,p_date DATE,p_amount NUMBER,
  p_type VARCHAR2,p_description VARCHAR2,p_id OUT NUMBER);
 PROCEDURE process_income(
  p_actor NUMBER,p_id NUMBER,p_action VARCHAR2,p_reason VARCHAR2);
 PROCEDURE update_expense_payment(
  p_actor NUMBER,p_expense NUMBER,p_payment_status VARCHAR2,
  p_reference VARCHAR2,p_reason VARCHAR2);
 PROCEDURE create_budget(
  p_actor NUMBER,p_project NUMBER,p_item NUMBER,p_code VARCHAR2,p_name VARCHAR2,
  p_department NUMBER,p_start DATE,p_end DATE,p_amount NUMBER,p_limit NUMBER,
  p_status VARCHAR2,p_id OUT NUMBER);
 PROCEDURE update_budget(
  p_actor NUMBER,p_id NUMBER,p_name VARCHAR2,p_department NUMBER,
  p_start DATE,p_end DATE,p_amount NUMBER,p_limit NUMBER,p_status VARCHAR2,
  p_reason VARCHAR2);
 PROCEDURE delete_budget(p_actor NUMBER,p_id NUMBER,p_reason VARCHAR2);
 PROCEDURE copy_budget(
  p_actor NUMBER,p_source NUMBER,p_code VARCHAR2,p_name VARCHAR2,
  p_department NUMBER,p_start DATE,p_end DATE,p_reason VARCHAR2,p_id OUT NUMBER);
 PROCEDURE set_budget_status(
  p_actor NUMBER,p_id NUMBER,p_status VARCHAR2,p_reason VARCHAR2);
 PROCEDURE transfer_item(
  p_actor NUMBER,p_source NUMBER,p_target NUMBER,p_amount NUMBER,p_reason VARCHAR2);
 PROCEDURE transfer_department(
  p_actor NUMBER,p_source NUMBER,p_department NUMBER,p_amount NUMBER,
  p_reason VARCHAR2,p_target OUT NUMBER);
 PROCEDURE confirm_simulation(
  p_actor NUMBER,p_budget NUMBER,p_professor NUMBER,p_subject NUMBER,
  p_date DATE,p_detail VARCHAR2,p_amount NUMBER,p_id OUT NUMBER);
END budget_cashflow_workflow;
/

CREATE OR REPLACE PACKAGE BODY budget_cashflow_workflow AS
 PROCEDURE require_permission(p_actor NUMBER,p_code VARCHAR2) IS v_count NUMBER;
 BEGIN
  SELECT COUNT(*) INTO v_count
  FROM user_account u
  JOIN role r ON r.role_id=u.role_id AND r.is_active='Y'
  JOIN role_permission rp ON rp.role_id=u.role_id
  JOIN permission p ON p.permission_id=rp.permission_id AND p.function_code=p_code
  WHERE u.user_id=p_actor AND u.is_active='Y';
  IF v_count=0 THEN
   RAISE_APPLICATION_ERROR(-20001,'Active user lacks required permission');
  END IF;
 END;

 PROCEDURE require_reason(p_reason VARCHAR2) IS
 BEGIN
  IF TRIM(p_reason) IS NULL THEN RAISE_APPLICATION_ERROR(-20004,'Reason is required'); END IF;
 END;

 PROCEDURE log_change(
  p_actor NUMBER,p_type VARCHAR2,p_id NUMBER,p_action VARCHAR2,
  p_old VARCHAR2,p_new VARCHAR2,p_reason VARCHAR2) IS
 BEGIN
  INSERT INTO change_log(
   actor_user_id,target_type,target_id,action_type,old_value,new_value,reason
  ) VALUES(p_actor,p_type,p_id,p_action,p_old,p_new,p_reason);
 END;

 PROCEDURE log_budget_history(
  p_actor NUMBER,p_budget NUMBER,p_type VARCHAR2,
  p_old_amount NUMBER,p_new_amount NUMBER,p_old_limit NUMBER,p_new_limit NUMBER,
  p_source NUMBER,p_target NUMBER,p_old VARCHAR2,p_new VARCHAR2,p_reason VARCHAR2) IS
 BEGIN
  INSERT INTO budget_change_history(
   project_budget_id,changer_id,old_amount,new_amount,old_limit,new_limit,reason,
   change_type,source_project_budget_id,target_project_budget_id,old_value,new_value
  ) VALUES(
   p_budget,p_actor,p_old_amount,p_new_amount,p_old_limit,p_new_limit,p_reason,
   p_type,p_source,p_target,p_old,p_new
  );
 END;

 FUNCTION normalized_status(p_status VARCHAR2) RETURN VARCHAR2 IS
  v_status VARCHAR2(20):=UPPER(TRIM(p_status));
 BEGIN
  IF v_status='OPEN' THEN v_status:='CONFIRMED'; END IF;
  IF v_status NOT IN ('DRAFT','CONFIRMED','CLOSED') THEN
   RAISE_APPLICATION_ERROR(-20002,'Invalid budget status');
  END IF;
  RETURN v_status;
 END;

 PROCEDURE validate_budget_values(
  p_start DATE,p_end DATE,p_amount NUMBER,p_limit NUMBER) IS
 BEGIN
  IF p_start IS NULL OR p_end IS NULL OR p_end<p_start
     OR p_amount IS NULL OR p_limit IS NULL
     OR p_amount<0 OR p_limit<0 OR p_limit>p_amount THEN
   RAISE_APPLICATION_ERROR(-20007,'Invalid budget values');
  END IF;
 END;

 FUNCTION approved_total(p_budget NUMBER) RETURN NUMBER IS v_total NUMBER;
 BEGIN
  SELECT NVL(SUM(expense_amount),0) INTO v_total
  FROM expense WHERE project_budget_id=p_budget AND status='APPROVED';
  RETURN v_total;
 END;

 FUNCTION reserved_total(p_budget NUMBER) RETURN NUMBER IS v_total NUMBER;
 BEGIN
  SELECT NVL(SUM(expense_amount),0) INTO v_total
  FROM expense WHERE project_budget_id=p_budget AND status IN ('PENDING','APPROVED');
  RETURN v_total;
 END;

 PROCEDURE register_income(
  p_actor NUMBER,p_budget NUMBER,p_date DATE,p_amount NUMBER,
  p_type VARCHAR2,p_description VARCHAR2,p_id OUT NUMBER) IS v_budget NUMBER;
 BEGIN
  SAVEPOINT income_register; require_permission(p_actor,'BUDGET_MANAGE');
  SELECT pb.project_budget_id INTO v_budget
  FROM project_budget pb JOIN budget_project bp ON bp.project_id=pb.project_id
  WHERE pb.project_budget_id=p_budget AND pb.status='CONFIRMED'
    AND pb.deleted_at IS NULL AND bp.status='ACTIVE';
  IF p_date IS NULL OR p_amount IS NULL OR p_amount<=0
     OR TRIM(p_type) IS NULL OR TRIM(p_description) IS NULL THEN
   RAISE_APPLICATION_ERROR(-20007,'Invalid income data');
  END IF;
  INSERT INTO income(
   project_budget_id,income_date,income_amount,income_type,income_description,manager_id
  ) VALUES(p_budget,p_date,p_amount,TRIM(p_type),TRIM(p_description),p_actor)
  RETURNING income_id INTO p_id;
  log_change(p_actor,'INCOME',p_id,'SUBMIT',NULL,'PENDING','Income registration');
 EXCEPTION WHEN OTHERS THEN ROLLBACK TO income_register; RAISE;
 END;

 PROCEDURE process_income(
  p_actor NUMBER,p_id NUMBER,p_action VARCHAR2,p_reason VARCHAR2) IS
  v_old income.status%TYPE;
 BEGIN
  SAVEPOINT income_process; require_permission(p_actor,'BUDGET_MANAGE'); require_reason(p_reason);
  SELECT status INTO v_old FROM income WHERE income_id=p_id FOR UPDATE;
  IF v_old<>'PENDING' OR p_action IS NULL
     OR p_action NOT IN ('RECEIVED','REJECTED','CANCELLED') THEN
   RAISE_APPLICATION_ERROR(-20002,'Invalid income state transition');
  END IF;
  UPDATE income SET status=p_action,processor_id=p_actor,processed_at=LOCALTIMESTAMP
   WHERE income_id=p_id;
  log_change(p_actor,'INCOME',p_id,p_action,v_old,p_action,p_reason);
 EXCEPTION WHEN OTHERS THEN ROLLBACK TO income_process; RAISE;
 END;

 PROCEDURE update_expense_payment(
  p_actor NUMBER,p_expense NUMBER,p_payment_status VARCHAR2,
  p_reference VARCHAR2,p_reason VARCHAR2) IS
  v_old expense.payment_status%TYPE; v_approval expense.status%TYPE;
 BEGIN
  SAVEPOINT expense_payment; require_permission(p_actor,'EXPENSE_PROCESS'); require_reason(p_reason);
  SELECT payment_status,status INTO v_old,v_approval
   FROM expense WHERE expense_id=p_expense FOR UPDATE;
  IF v_approval<>'APPROVED' THEN
   RAISE_APPLICATION_ERROR(-20002,'Only approved expense can be paid');
  END IF;
  IF p_payment_status IS NULL OR p_payment_status NOT IN ('UNPAID','PAID')
     OR (v_old='PAID' AND p_payment_status<>v_old) OR v_old=p_payment_status THEN
   RAISE_APPLICATION_ERROR(-20002,'Invalid payment state transition');
  END IF;
  UPDATE expense SET payment_status=p_payment_status,
   paid_at=CASE WHEN p_payment_status='PAID' THEN LOCALTIMESTAMP END,
   paid_by=CASE WHEN p_payment_status='PAID' THEN p_actor END,
   payment_reference=CASE WHEN p_payment_status='PAID' THEN NULLIF(TRIM(p_reference),'') END
   WHERE expense_id=p_expense;
  log_change(p_actor,'EXPENSE_PAYMENT',p_expense,p_payment_status,v_old,p_payment_status,p_reason);
 EXCEPTION WHEN OTHERS THEN ROLLBACK TO expense_payment; RAISE;
 END;

 PROCEDURE create_budget(
  p_actor NUMBER,p_project NUMBER,p_item NUMBER,p_code VARCHAR2,p_name VARCHAR2,
  p_department NUMBER,p_start DATE,p_end DATE,p_amount NUMBER,p_limit NUMBER,
  p_status VARCHAR2,p_id OUT NUMBER) IS
  v_status VARCHAR2(20); v_count NUMBER;
 BEGIN
  SAVEPOINT budget_create; require_permission(p_actor,'BUDGET_MANAGE');
  validate_budget_values(p_start,p_end,p_amount,p_limit);
  IF TRIM(p_code) IS NULL OR TRIM(p_name) IS NULL THEN
   RAISE_APPLICATION_ERROR(-20007,'Budget code and name are required');
  END IF;
  v_status:=normalized_status(p_status);
  SELECT COUNT(*) INTO v_count FROM budget_project
   WHERE project_id=p_project AND p_start>=start_date AND p_end<=end_date;
  IF v_count=0 THEN RAISE_APPLICATION_ERROR(-20007,'Budget period is outside project period'); END IF;
  SELECT seq_project_budget.NEXTVAL INTO p_id FROM dual;
  INSERT INTO project_budget(
   project_budget_id,project_id,budget_item_id,initial_amount,current_amount,
   spending_limit,status,input_user_id,budget_code,budget_name,owner_department_id,
   use_start_date,use_end_date
  ) VALUES(
   p_id,p_project,p_item,p_amount,p_amount,p_limit,v_status,p_actor,
   TRIM(p_code),TRIM(p_name),p_department,p_start,p_end
  );
  log_budget_history(p_actor,p_id,'CREATE',0,p_amount,0,p_limit,NULL,p_id,
   NULL,'status='||v_status||';code='||TRIM(p_code),'Budget creation');
  log_change(p_actor,'BUDGET',p_id,'CREATE',NULL,
   'status='||v_status||';amount='||p_amount||';limit='||p_limit,'Budget creation');
 EXCEPTION WHEN OTHERS THEN ROLLBACK TO budget_create; RAISE;
 END;

 PROCEDURE update_budget(
  p_actor NUMBER,p_id NUMBER,p_name VARCHAR2,p_department NUMBER,
  p_start DATE,p_end DATE,p_amount NUMBER,p_limit NUMBER,p_status VARCHAR2,
  p_reason VARCHAR2) IS
  v_old project_budget%ROWTYPE; v_status VARCHAR2(20); v_used NUMBER; v_approved NUMBER;
 BEGIN
  SAVEPOINT budget_update; require_permission(p_actor,'BUDGET_MANAGE'); require_reason(p_reason);
  validate_budget_values(p_start,p_end,p_amount,p_limit);
  IF TRIM(p_name) IS NULL THEN RAISE_APPLICATION_ERROR(-20007,'Budget name is required'); END IF;
  v_status:=normalized_status(p_status);
  SELECT * INTO v_old FROM project_budget
   WHERE project_budget_id=p_id AND deleted_at IS NULL FOR UPDATE;
  SELECT COUNT(*) INTO v_used FROM expense WHERE project_budget_id=p_id;
  SELECT v_used+COUNT(*) INTO v_used FROM budget_change_history
   WHERE (source_project_budget_id=p_id OR target_project_budget_id=p_id)
     AND change_type IN ('ITEM_TRANSFER','DEPARTMENT_TRANSFER');
  IF v_used>0 AND (
      v_old.budget_name<>TRIM(p_name) OR v_old.owner_department_id<>p_department
      OR v_old.use_start_date<>p_start OR v_old.use_end_date<>p_end
      OR v_old.current_amount<>p_amount OR v_old.spending_limit<>p_limit) THEN
   RAISE_APPLICATION_ERROR(-20008,'Used budget core data cannot be changed directly');
  END IF;
  v_approved:=approved_total(p_id);
  IF p_limit<v_approved OR p_amount<v_approved THEN
   RAISE_APPLICATION_ERROR(-20003,'Budget cannot be below approved expense');
  END IF;
  UPDATE project_budget SET budget_name=TRIM(p_name),owner_department_id=p_department,
   use_start_date=p_start,use_end_date=p_end,current_amount=p_amount,
   spending_limit=p_limit,status=v_status,updated_by=p_actor,updated_at=LOCALTIMESTAMP
   WHERE project_budget_id=p_id;
  log_budget_history(p_actor,p_id,'UPDATE',v_old.current_amount,p_amount,
   v_old.spending_limit,p_limit,p_id,p_id,
   'name='||v_old.budget_name||';department='||v_old.owner_department_id||';status='||v_old.status,
   'name='||TRIM(p_name)||';department='||p_department||';status='||v_status,p_reason);
  log_change(p_actor,'BUDGET',p_id,'UPDATE',v_old.status,v_status,p_reason);
 EXCEPTION WHEN OTHERS THEN ROLLBACK TO budget_update; RAISE;
 END;

 PROCEDURE delete_budget(p_actor NUMBER,p_id NUMBER,p_reason VARCHAR2) IS
  v_old project_budget%ROWTYPE; v_used NUMBER;
 BEGIN
  SAVEPOINT budget_delete; require_permission(p_actor,'BUDGET_MANAGE'); require_reason(p_reason);
  SELECT * INTO v_old FROM project_budget
   WHERE project_budget_id=p_id AND deleted_at IS NULL FOR UPDATE;
  SELECT COUNT(*) INTO v_used FROM expense WHERE project_budget_id=p_id;
  SELECT v_used+COUNT(*) INTO v_used FROM budget_change_history
   WHERE (source_project_budget_id=p_id OR target_project_budget_id=p_id)
     AND change_type IN ('ITEM_TRANSFER','DEPARTMENT_TRANSFER');
  IF v_used>0 THEN RAISE_APPLICATION_ERROR(-20008,'Used or allocated budget cannot be deleted'); END IF;
  UPDATE project_budget SET status='CLOSED',deleted_by=p_actor,deleted_at=LOCALTIMESTAMP,
   updated_by=p_actor,updated_at=LOCALTIMESTAMP WHERE project_budget_id=p_id;
  log_budget_history(p_actor,p_id,'DELETE',v_old.current_amount,v_old.current_amount,
   v_old.spending_limit,v_old.spending_limit,p_id,NULL,v_old.status,'DELETED',p_reason);
  log_change(p_actor,'BUDGET',p_id,'DELETE',v_old.status,'DELETED',p_reason);
 EXCEPTION WHEN OTHERS THEN ROLLBACK TO budget_delete; RAISE;
 END;

 PROCEDURE copy_budget(
  p_actor NUMBER,p_source NUMBER,p_code VARCHAR2,p_name VARCHAR2,
  p_department NUMBER,p_start DATE,p_end DATE,p_reason VARCHAR2,p_id OUT NUMBER) IS
  v_old project_budget%ROWTYPE;
 BEGIN
  SAVEPOINT budget_copy; require_permission(p_actor,'BUDGET_MANAGE'); require_reason(p_reason);
  SELECT * INTO v_old FROM project_budget
   WHERE project_budget_id=p_source AND deleted_at IS NULL FOR UPDATE;
  validate_budget_values(p_start,p_end,v_old.initial_amount,v_old.spending_limit);
  IF TRIM(p_code) IS NULL OR TRIM(p_name) IS NULL THEN
   RAISE_APPLICATION_ERROR(-20007,'Budget code and name are required');
  END IF;
  SELECT seq_project_budget.NEXTVAL INTO p_id FROM dual;
  INSERT INTO project_budget(
   project_budget_id,project_id,budget_item_id,initial_amount,current_amount,
   spending_limit,status,input_user_id,budget_code,budget_name,owner_department_id,
   use_start_date,use_end_date
  ) VALUES(
   p_id,v_old.project_id,v_old.budget_item_id,v_old.initial_amount,v_old.initial_amount,
   v_old.spending_limit,'DRAFT',p_actor,TRIM(p_code),TRIM(p_name),p_department,p_start,p_end
  );
  log_budget_history(p_actor,p_id,'COPY',0,v_old.initial_amount,0,v_old.spending_limit,
   p_source,p_id,NULL,'copied_from='||p_source,p_reason);
  log_change(p_actor,'BUDGET',p_id,'COPY',TO_CHAR(p_source),TO_CHAR(p_id),p_reason);
 EXCEPTION WHEN OTHERS THEN ROLLBACK TO budget_copy; RAISE;
 END;

 PROCEDURE set_budget_status(
  p_actor NUMBER,p_id NUMBER,p_status VARCHAR2,p_reason VARCHAR2) IS
  v_old project_budget%ROWTYPE; v_status VARCHAR2(20);
 BEGIN
  SAVEPOINT budget_status; require_permission(p_actor,'BUDGET_MANAGE'); require_reason(p_reason);
  v_status:=normalized_status(p_status);
  SELECT * INTO v_old FROM project_budget
   WHERE project_budget_id=p_id AND deleted_at IS NULL FOR UPDATE;
  IF v_old.status=v_status THEN RAISE_APPLICATION_ERROR(-20002,'Budget status is unchanged'); END IF;
  IF NOT ((v_old.status='DRAFT' AND v_status IN ('CONFIRMED','CLOSED'))
       OR (v_old.status='CONFIRMED' AND v_status IN ('DRAFT','CLOSED'))
       OR (v_old.status='CLOSED' AND v_status='DRAFT')) THEN
   RAISE_APPLICATION_ERROR(-20002,'Invalid budget status transition');
  END IF;
  UPDATE project_budget SET status=v_status,updated_by=p_actor,updated_at=LOCALTIMESTAMP
   WHERE project_budget_id=p_id;
  log_budget_history(p_actor,p_id,'STATUS_CHANGE',v_old.current_amount,v_old.current_amount,
   v_old.spending_limit,v_old.spending_limit,p_id,p_id,v_old.status,v_status,p_reason);
  log_change(p_actor,'BUDGET',p_id,'STATUS_CHANGE',v_old.status,v_status,p_reason);
 EXCEPTION WHEN OTHERS THEN ROLLBACK TO budget_status; RAISE;
 END;

 PROCEDURE lock_pair(p_first NUMBER,p_second NUMBER) IS v_id NUMBER;
 BEGIN
  IF p_first<p_second THEN
   SELECT project_budget_id INTO v_id FROM project_budget WHERE project_budget_id=p_first FOR UPDATE;
   SELECT project_budget_id INTO v_id FROM project_budget WHERE project_budget_id=p_second FOR UPDATE;
  ELSE
   SELECT project_budget_id INTO v_id FROM project_budget WHERE project_budget_id=p_second FOR UPDATE;
   SELECT project_budget_id INTO v_id FROM project_budget WHERE project_budget_id=p_first FOR UPDATE;
  END IF;
 END;

 PROCEDURE transfer_item(
  p_actor NUMBER,p_source NUMBER,p_target NUMBER,p_amount NUMBER,p_reason VARCHAR2) IS
  v_source project_budget%ROWTYPE; v_target project_budget%ROWTYPE;
  v_source_parent NUMBER; v_target_parent NUMBER; v_approved NUMBER; v_available NUMBER;
 BEGIN
  SAVEPOINT item_transfer; require_permission(p_actor,'BUDGET_MANAGE'); require_reason(p_reason);
  IF p_source=p_target OR p_amount IS NULL OR p_amount<=0 THEN
   RAISE_APPLICATION_ERROR(-20007,'Invalid transfer request');
  END IF;
  lock_pair(p_source,p_target);
  SELECT * INTO v_source FROM project_budget WHERE project_budget_id=p_source AND deleted_at IS NULL;
  SELECT * INTO v_target FROM project_budget WHERE project_budget_id=p_target AND deleted_at IS NULL;
  IF v_source.project_id<>v_target.project_id OR v_source.status<>'CONFIRMED'
     OR v_target.status<>'CONFIRMED' THEN
   RAISE_APPLICATION_ERROR(-20002,'Transfer budgets must be open in the same project');
  END IF;
  SELECT NVL(parent_budget_item_id,0) INTO v_source_parent
   FROM budget_item WHERE budget_item_id=v_source.budget_item_id;
  SELECT NVL(parent_budget_item_id,0) INTO v_target_parent
   FROM budget_item WHERE budget_item_id=v_target.budget_item_id;
  IF v_source_parent<>v_target_parent THEN
   RAISE_APPLICATION_ERROR(-20009,'Budget items must share the same parent');
  END IF;
  v_approved:=approved_total(p_source);
  v_available:=LEAST(v_source.current_amount-v_approved,v_source.spending_limit-v_approved);
  IF p_amount>v_available THEN RAISE_APPLICATION_ERROR(-20003,'Transfer exceeds adjustable balance'); END IF;
  UPDATE project_budget SET current_amount=current_amount-p_amount,
   spending_limit=spending_limit-p_amount,updated_by=p_actor,updated_at=LOCALTIMESTAMP
   WHERE project_budget_id=p_source;
  UPDATE project_budget SET current_amount=current_amount+p_amount,
   spending_limit=spending_limit+p_amount,updated_by=p_actor,updated_at=LOCALTIMESTAMP
   WHERE project_budget_id=p_target;
  log_budget_history(p_actor,p_source,'ITEM_TRANSFER',v_source.current_amount,
   v_source.current_amount-p_amount,v_source.spending_limit,v_source.spending_limit-p_amount,
   p_source,p_target,'amount='||p_amount,'amount=-'||p_amount,p_reason);
  log_budget_history(p_actor,p_target,'ITEM_TRANSFER',v_target.current_amount,
   v_target.current_amount+p_amount,v_target.spending_limit,v_target.spending_limit+p_amount,
   p_source,p_target,'amount=0','amount='||p_amount,p_reason);
  log_change(p_actor,'BUDGET_TRANSFER',p_source,'ITEM_TRANSFER',TO_CHAR(p_source),TO_CHAR(p_target),p_reason);
 EXCEPTION WHEN OTHERS THEN ROLLBACK TO item_transfer; RAISE;
 END;

 PROCEDURE transfer_department(
  p_actor NUMBER,p_source NUMBER,p_department NUMBER,p_amount NUMBER,
  p_reason VARCHAR2,p_target OUT NUMBER) IS
  v_source project_budget%ROWTYPE; v_approved NUMBER; v_available NUMBER; v_code VARCHAR2(50);
 BEGIN
  SAVEPOINT department_transfer; require_permission(p_actor,'BUDGET_MANAGE'); require_reason(p_reason);
  SELECT * INTO v_source FROM project_budget
   WHERE project_budget_id=p_source AND deleted_at IS NULL FOR UPDATE;
  IF v_source.owner_department_id=p_department THEN
   RAISE_APPLICATION_ERROR(-20010,'Target department must differ from source');
  END IF;
  IF v_source.status<>'CONFIRMED' OR p_amount IS NULL OR p_amount<=0 THEN
   RAISE_APPLICATION_ERROR(-20007,'Invalid department transfer request');
  END IF;
  v_approved:=approved_total(p_source);
  v_available:=LEAST(v_source.current_amount-v_approved,v_source.spending_limit-v_approved);
  IF p_amount>v_available THEN RAISE_APPLICATION_ERROR(-20003,'Transfer exceeds adjustable balance'); END IF;
  SELECT seq_project_budget.NEXTVAL INTO p_target FROM dual;
  v_code:=SUBSTR(v_source.budget_code,1,30)||'-D'||p_department||'-'||p_target;
  INSERT INTO project_budget(
   project_budget_id,project_id,budget_item_id,initial_amount,current_amount,
   spending_limit,status,input_user_id,budget_code,budget_name,owner_department_id,
   use_start_date,use_end_date
  ) VALUES(
   p_target,v_source.project_id,v_source.budget_item_id,p_amount,p_amount,p_amount,
   v_source.status,p_actor,v_code,v_source.budget_name||' 부서이관',p_department,
   v_source.use_start_date,v_source.use_end_date
  );
  UPDATE project_budget SET current_amount=current_amount-p_amount,
   spending_limit=spending_limit-p_amount,updated_by=p_actor,updated_at=LOCALTIMESTAMP
   WHERE project_budget_id=p_source;
  log_budget_history(p_actor,p_source,'DEPARTMENT_TRANSFER',v_source.current_amount,
   v_source.current_amount-p_amount,v_source.spending_limit,v_source.spending_limit-p_amount,
   p_source,p_target,'department='||v_source.owner_department_id,'department='||p_department,p_reason);
  log_budget_history(p_actor,p_target,'DEPARTMENT_TRANSFER',0,p_amount,0,p_amount,
   p_source,p_target,NULL,'department='||p_department,p_reason);
  log_change(p_actor,'BUDGET_TRANSFER',p_source,'DEPARTMENT_TRANSFER',
   TO_CHAR(v_source.owner_department_id),TO_CHAR(p_department),p_reason);
 EXCEPTION WHEN OTHERS THEN ROLLBACK TO department_transfer; RAISE;
 END;

 PROCEDURE confirm_simulation(
  p_actor NUMBER,p_budget NUMBER,p_professor NUMBER,p_subject NUMBER,
  p_date DATE,p_detail VARCHAR2,p_amount NUMBER,p_id OUT NUMBER) IS
  v_amount NUMBER; v_limit NUMBER; v_total NUMBER; v_status VARCHAR2(20);
 BEGIN
  SAVEPOINT simulation_confirm; require_permission(p_actor,'EXPENSE_SUBMIT');
  SELECT current_amount,spending_limit,status INTO v_amount,v_limit,v_status
   FROM project_budget WHERE project_budget_id=p_budget AND deleted_at IS NULL FOR UPDATE;
  IF v_status<>'CONFIRMED' OR p_amount IS NULL OR p_amount<=0 THEN
   RAISE_APPLICATION_ERROR(-20007,'Only open budget accepts a positive expense');
  END IF;
  -- The budget row lock serializes confirmations. Pending requests reserve capacity
  -- so concurrent simulation confirmations cannot overbook the same budget.
  v_total:=reserved_total(p_budget);
  IF v_total+p_amount>v_amount OR v_total+p_amount>v_limit THEN
   RAISE_APPLICATION_ERROR(-20003,'Simulation exceeds budget or spending limit');
  END IF;
  pbl_workflow.submit_expense(
   p_actor,p_budget,p_professor,p_subject,p_date,p_detail,p_amount,p_id
  );
 EXCEPTION WHEN OTHERS THEN ROLLBACK TO simulation_confirm; RAISE;
 END;
END budget_cashflow_workflow;
/

COMMENT ON VIEW v_budget_management IS '예산 수립 검색·목록·집행 요약 운영 화면용 뷰';
COMMENT ON COLUMN project_budget.budget_code IS '사용자가 관리하는 고유 예산 코드';
COMMENT ON COLUMN project_budget.owner_department_id IS '예산 귀속 부서';
COMMENT ON COLUMN budget_item.parent_budget_item_id IS '예산 전용 가능 범위를 판정하는 상위 항목';
