-- PBL4 additive migration. Run ONCE after existing schema + seeds, in a backed-up test schema.
-- SQLcl/SQL*Plus: fail fast. DDL commits implicitly; do not rerun a partially applied script.
WHENEVER SQLERROR EXIT SQL.SQLCODE ROLLBACK
SET DEFINE OFF
ALTER TABLE user_account ADD (
 email VARCHAR2(254 CHAR),
 account_status VARCHAR2(20 CHAR) DEFAULT 'PENDING' NOT NULL,
 last_login_at TIMESTAMP,
 failed_login_count NUMBER DEFAULT 0 NOT NULL,
 locked_until TIMESTAMP,
 password_changed_at TIMESTAMP,
 CONSTRAINT ck_account_status CHECK(account_status IN ('PENDING','ACTIVE','REJECTED','SUSPENDED')),
 CONSTRAINT ck_login_failures CHECK(failed_login_count>=0)
);
-- Existing fake hashes remain unusable until explicitly provisioned with a real bcrypt hash.
UPDATE user_account SET account_status=CASE WHEN is_active='Y' THEN 'ACTIVE' ELSE 'SUSPENDED' END;
CREATE UNIQUE INDEX uq_account_email ON user_account(LOWER(email));
ALTER TABLE user_account DROP CONSTRAINT ck_user_account_type;
ALTER TABLE user_account ADD CONSTRAINT ck_user_account_type CHECK(user_type IN ('STUDENT','ADMIN','MASTER','PROFESSOR'));
DECLARE v_id NUMBER;
BEGIN
 SELECT NVL(MAX(role_id),0)+1 INTO v_id FROM role;
 INSERT INTO role(role_id,role_code,role_name,description) VALUES(v_id,'PROFESSOR','담당 교수','가입 승인 후 담당 업무 권한 부여');
END;
/
-- Match legacy is_active contract so existing packages reject pending/suspended users.
CREATE OR REPLACE TRIGGER trg_account_status_sync
BEFORE INSERT OR UPDATE OF account_status,is_active ON user_account FOR EACH ROW
BEGIN
 IF INSERTING OR UPDATING('ACCOUNT_STATUS') THEN
  :NEW.is_active:=CASE WHEN :NEW.account_status='ACTIVE' THEN 'Y' ELSE 'N' END;
 ELSIF :NEW.is_active='N' THEN :NEW.account_status:='SUSPENDED';
 ELSIF :OLD.account_status<>'ACTIVE' THEN
  RAISE_APPLICATION_ERROR(-20100,'Set account_status explicitly to activate account');
 END IF;
END;
/
DECLARE v_start NUMBER;
BEGIN
 SELECT NVL(MAX(user_id),0)+1 INTO v_start FROM user_account;
 EXECUTE IMMEDIATE 'CREATE SEQUENCE portal_user_seq START WITH '||TO_CHAR(v_start,'FM9999999999999999999')||' INCREMENT BY 1 NOCYCLE';
END;
/
CREATE TABLE signup_request (
 request_id NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 user_id NUMBER(19) NOT NULL UNIQUE REFERENCES user_account(user_id),
 requested_role VARCHAR2(20 CHAR) NOT NULL CHECK(requested_role IN ('ADMIN','PROFESSOR','STUDENT')),
 student_id NUMBER(19) REFERENCES student(student_id),
 display_name VARCHAR2(50 CHAR) NOT NULL,
 request_status VARCHAR2(20 CHAR) DEFAULT 'PENDING' NOT NULL CHECK(request_status IN ('PENDING','APPROVED','REJECTED')),
 requested_at TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL,
 processor_id NUMBER(19) REFERENCES user_account(user_id),
 processed_at TIMESTAMP,
 process_comment VARCHAR2(500 CHAR),
 CONSTRAINT ck_signup_student CHECK((requested_role='STUDENT' AND student_id IS NOT NULL) OR (requested_role<>'STUDENT' AND student_id IS NULL)),
 CONSTRAINT ck_signup_processing CHECK(
 (request_status='PENDING' AND processor_id IS NULL AND processed_at IS NULL) OR
 (request_status IN ('APPROVED','REJECTED') AND processor_id IS NOT NULL AND processed_at IS NOT NULL AND process_comment IS NOT NULL))
);
CREATE TABLE auth_session (
 session_id NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 user_id NUMBER(19) NOT NULL REFERENCES user_account(user_id),
 token_hash VARCHAR2(64 CHAR) NOT NULL UNIQUE,
 refresh_hash VARCHAR2(64 CHAR) NOT NULL UNIQUE,
 expires_at TIMESTAMP NOT NULL,
 refresh_expires_at TIMESTAMP NOT NULL,
 created_at TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL,
 revoked_at TIMESTAMP
);
CREATE INDEX ix_auth_session_user ON auth_session(user_id,revoked_at);
CREATE TABLE login_history (
 history_id NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 user_id NUMBER(19) REFERENCES user_account(user_id),
 succeeded CHAR(1) NOT NULL CHECK(succeeded IN ('Y','N')),
 reason VARCHAR2(30 CHAR) NOT NULL,
 attempted_at TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL
);
CREATE TABLE password_reset_token (
 reset_id NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 user_id NUMBER(19) NOT NULL REFERENCES user_account(user_id),
 token_hash VARCHAR2(64 CHAR) NOT NULL UNIQUE,
 expires_at TIMESTAMP NOT NULL,
 used_at TIMESTAMP,
 created_at TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL
);
CREATE INDEX ix_reset_user ON password_reset_token(user_id);
DECLARE v_id NUMBER;
BEGIN
 SELECT NVL(MAX(permission_id),0)+1 INTO v_id FROM permission;
 INSERT INTO permission(permission_id,permission_name,function_code,access_level) VALUES(v_id,'가입 및 계정 관리','USER_MANAGE','MASTER');
 INSERT INTO role_permission(role_id,permission_id) SELECT role_id,v_id FROM role WHERE role_code='MASTER';
END;
/
COMMIT;
-- PROFESSOR is intentionally least-privileged. Other domain owners grant their own permissions.
