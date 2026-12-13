-- Apply after 16_program_management.sql to an existing schema before deploying the API.
-- The sequence supplies IDs for new participation standards. Existing rows are retained.
WHENEVER SQLERROR EXIT SQL.SQLCODE ROLLBACK
DECLARE
  v_start NUMBER;
  v_exists NUMBER;
BEGIN
  SELECT COUNT(*) INTO v_exists FROM user_sequences
    WHERE sequence_name='PROGRAM_MILEAGE_STANDARD_SEQ';
  IF v_exists=0 THEN
    SELECT NVL(MAX(standard_id),0)+1 INTO v_start FROM mileage_standard;
    EXECUTE IMMEDIATE 'CREATE SEQUENCE program_mileage_standard_seq START WITH '
      ||TO_CHAR(v_start,'FM9999999999999999999')||' INCREMENT BY 1 NOCYCLE';
  END IF;
END;
/
