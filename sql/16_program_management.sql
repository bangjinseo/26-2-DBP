-- Additive program structure for unified program operations.
-- Apply after sql/15_lecture_request.sql. Existing program and lecture rows remain intact.
WHENEVER SQLERROR EXIT SQL.SQLCODE ROLLBACK

DECLARE
  n NUMBER;
  next_program NUMBER;

  PROCEDURE add_column(p_name VARCHAR2,p_stmt VARCHAR2) IS
    n NUMBER;
  BEGIN
    SELECT COUNT(*) INTO n FROM user_tab_columns WHERE table_name='PROGRAM' AND column_name=p_name;
    IF n=0 THEN EXECUTE IMMEDIATE p_stmt; END IF;
  END;
  PROCEDURE add_constraint(p_name VARCHAR2,p_stmt VARCHAR2) IS
    n NUMBER;
  BEGIN
    SELECT COUNT(*) INTO n FROM user_constraints WHERE constraint_name=p_name;
    IF n=0 THEN EXECUTE IMMEDIATE p_stmt; END IF;
  END;
BEGIN
  add_column('PROGRAM_CATEGORY_CODE','ALTER TABLE program ADD program_category_code VARCHAR2(30 CHAR)');
  add_column('OPERATING_FORM','ALTER TABLE program ADD operating_form VARCHAR2(12 CHAR) DEFAULT ''SINGLE''');
  add_column('OPERATING_START_DATE','ALTER TABLE program ADD operating_start_date DATE');
  add_column('OPERATING_END_DATE','ALTER TABLE program ADD operating_end_date DATE');
  add_column('MANAGER_NAME','ALTER TABLE program ADD manager_name VARCHAR2(100 CHAR)');
  add_column('DESCRIPTION','ALTER TABLE program ADD description VARCHAR2(2000 CHAR)');
  add_column('PROGRAM_STATUS','ALTER TABLE program ADD program_status VARCHAR2(20 CHAR)');
  add_column('PARENT_PROGRAM_ID','ALTER TABLE program ADD parent_program_id NUMBER(19)');

  add_constraint('CK_PROGRAM_OPERATING_FORM',q'~ALTER TABLE program ADD CONSTRAINT ck_program_operating_form CHECK(operating_form IN ('SINGLE','COMPOSITE'))~');
  add_constraint('CK_PROGRAM_STATUS',q'~ALTER TABLE program ADD CONSTRAINT ck_program_status CHECK(program_status IS NULL OR program_status IN ('PLANNED','ONGOING','COMPLETED','CANCELLED'))~');
  add_constraint('CK_PROGRAM_DATES',q'~ALTER TABLE program ADD CONSTRAINT ck_program_dates CHECK(operating_end_date IS NULL OR operating_start_date IS NULL OR operating_end_date>=operating_start_date)~');
  add_constraint('FK_PROGRAM_PARENT',q'~ALTER TABLE program ADD CONSTRAINT fk_program_parent FOREIGN KEY(parent_program_id) REFERENCES program(program_id)~');

  SELECT COUNT(*) INTO n FROM user_tables WHERE table_name='PROGRAM_TYPE';
  IF n=0 THEN
    EXECUTE IMMEDIATE q'~CREATE TABLE program_type(
      category_code VARCHAR2(30 CHAR) PRIMARY KEY,
      category_name VARCHAR2(80 CHAR) NOT NULL UNIQUE,
      is_active CHAR(1) DEFAULT 'Y' NOT NULL CHECK(is_active IN ('Y','N')),
      sort_order NUMBER(4) DEFAULT 0 NOT NULL
    )~';
  END IF;
  add_constraint('FK_PROGRAM_CATEGORY',q'~ALTER TABLE program ADD CONSTRAINT fk_program_category FOREIGN KEY(program_category_code) REFERENCES program_type(category_code)~');

  -- PROGRAM_TYPE may have been created by this block.
  EXECUTE IMMEDIATE q'~MERGE INTO program_type t USING (
    SELECT 'CAPSTONE' category_code,'캡스톤디자인' category_name,10 sort_order FROM dual UNION ALL
    SELECT 'LECTURE_EDU','강연·교육',20 FROM dual UNION ALL
    SELECT 'CONTEST','경진대회·공모전',30 FROM dual UNION ALL
    SELECT 'STARTUP','창업',40 FROM dual UNION ALL
    SELECT 'ASSESSMENT','자격·역량 평가',50 FROM dual UNION ALL
    SELECT 'OVERSEAS','해외연수',60 FROM dual UNION ALL
    SELECT 'OTHER','기타',70 FROM dual
  ) s ON (t.category_code=s.category_code)
  WHEN NOT MATCHED THEN INSERT(category_code,category_name,sort_order) VALUES(s.category_code,s.category_name,s.sort_order)~';

  SELECT COUNT(*) INTO n FROM user_sequences WHERE sequence_name='PROGRAM_SEQ';
  IF n=0 THEN
    SELECT NVL(MAX(program_id),0)+1 INTO next_program FROM program;
    EXECUTE IMMEDIATE 'CREATE SEQUENCE program_seq START WITH '||TO_CHAR(next_program)||' INCREMENT BY 1 NOCACHE';
  END IF;

  SELECT COUNT(*) INTO n FROM user_tab_columns WHERE table_name='LECTURE_REQUEST' AND column_name='OPERATING_MODE';
  IF n=0 THEN
    EXECUTE IMMEDIATE 'ALTER TABLE lecture_request ADD operating_mode VARCHAR2(12 CHAR) DEFAULT ''EXISTING'' NOT NULL';
  END IF;
  SELECT COUNT(*) INTO n FROM user_tab_columns WHERE table_name='LECTURE_REQUEST' AND column_name='PROGRAM_CATEGORY_CODE';
  IF n=0 THEN
    EXECUTE IMMEDIATE 'ALTER TABLE lecture_request ADD program_category_code VARCHAR2(30 CHAR)';
  END IF;
  SELECT COUNT(*) INTO n FROM user_constraints WHERE constraint_name='CK_LR_OPERATING_MODE';
  IF n=0 THEN EXECUTE IMMEDIATE q'~ALTER TABLE lecture_request ADD CONSTRAINT ck_lr_operating_mode CHECK(operating_mode IN ('EXISTING','INDEPENDENT'))~'; END IF;
  SELECT COUNT(*) INTO n FROM user_constraints WHERE constraint_name='FK_LR_PROGRAM_CATEGORY';
  IF n=0 THEN EXECUTE IMMEDIATE 'ALTER TABLE lecture_request ADD CONSTRAINT fk_lr_program_category FOREIGN KEY(program_category_code) REFERENCES program_type(category_code)'; END IF;
  SELECT COUNT(*) INTO n FROM user_constraints WHERE constraint_name='CK_LR_SUBMITTED_FIELDS';
  IF n=0 THEN
    EXECUTE IMMEDIATE q'~ALTER TABLE lecture_request ADD CONSTRAINT ck_lr_submitted_fields CHECK (
      (
        (operating_mode='EXISTING' AND program_category_code IS NULL
          AND (program_id IS NOT NULL OR status IN ('DRAFT','CANCELLED')))
        OR (operating_mode='INDEPENDENT' AND program_category_code IS NOT NULL
          AND ((status='APPROVED' AND program_id IS NOT NULL)
            OR (status<>'APPROVED' AND program_id IS NULL)))
      )
      AND (
        status IN ('DRAFT','CANCELLED')
        OR (lecturer_name IS NOT NULL AND description IS NOT NULL AND start_at IS NOT NULL AND end_at IS NOT NULL
          AND location IS NOT NULL AND capacity IS NOT NULL AND submitted_at IS NOT NULL
          AND (requested_amount=0 OR (project_budget_id IS NOT NULL AND budget_purpose IS NOT NULL)))
      )
    )~';
  END IF;

  -- Replace the 15.sql submission check only after its replacement is enabled.
  FOR c IN (SELECT constraint_name FROM user_constraints
             WHERE table_name='LECTURE_REQUEST' AND constraint_type='C'
               AND constraint_name<>'CK_LR_SUBMITTED_FIELDS'
               AND INSTR(UPPER(search_condition_vc),'PROGRAM_ID IS NOT NULL')>0
               AND INSTR(UPPER(search_condition_vc),'LECTURER_NAME IS NOT NULL')>0) LOOP
    EXECUTE IMMEDIATE 'ALTER TABLE lecture_request DROP CONSTRAINT '||DBMS_ASSERT.SIMPLE_SQL_NAME(c.constraint_name);
  END LOOP;
END;
/
COMMIT;
