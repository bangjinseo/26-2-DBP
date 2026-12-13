-- 예산 수립·전용·이관·시뮬레이션 확정 운영 기능 확장.
-- 08_budget_cashflow_migration.sql 이후 스키마당 한 번 실행한다.
-- 10번 적용이 끝난 운영 스키마에는 14번 패키지 본문 마이그레이션만 실행한다.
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

@@14_budget_simulation_reservation_migration.sql

COMMENT ON TABLE v_budget_management IS '예산 수립 검색·목록·집행 요약 운영 화면용 뷰';
COMMENT ON COLUMN project_budget.budget_code IS '사용자가 관리하는 고유 예산 코드';
COMMENT ON COLUMN project_budget.owner_department_id IS '예산 귀속 부서';
COMMENT ON COLUMN budget_item.parent_budget_item_id IS '예산 전용 가능 범위를 판정하는 상위 항목';
