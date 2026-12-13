# SW중심대학 통합 운영 포털 — PBL4 지선 담당

작업 브랜치: **`jiseon`**. React + TypeScript + Vite 화면과 모듈형 Express API를 추가했다. 기존 USER_ACCOUNT/ROLE/PERMISSION/ROLE_PERMISSION/STUDENT/STUDENT_CHANGE_REQUEST/TOPCIT_ROUND/TOPCIT_SCORE 및 `STUDENT_TOPCIT_WORKFLOW`를 재사용한다. 예산·강연·마일리지·만족도 업무 코드와 기존 SQL·패키지는 수정하지 않았다.

## 구현 내용과 검증 상태

- 공통 UI 16종, 로그인·로그아웃·가입 신청·마스터 승인, 사용자 상태·역할 관리, 비밀번호 변경·재설정, 세션 갱신.
- 학생 목록·상세·본인 조회 제한, 변경 요청·승인·반려, 학적 변경·이력.
- TOPCIT 회차·점수 등록/수정, 본인 점수 조회, 회차·학과·학년별 집계.
- 목록 중심 화면: 검색 → 작업 도구 → 표 → 상세 Drawer. 권한에 따른 메뉴·작업 표시 및 서버 권한 검사.
- 현재 로컬 빌드·자동 테스트 결과와 실제 Oracle 검증 여부는 아래 테스트 절에 구분한다. 실제 DB와 SMTP 설정이 없으면 정상 업무·메일 발송을 시연할 수 없다.

## 변경 파일 목록

| 파일 | 내용 |
|---|---|
| `.gitignore` | 의존성·빌드·테스트 생성물 제외 |
| `sql/10_portal_auth_migration.sql` | 계정 확장, 교수 역할, 가입/세션/로그인/재설정 테이블, 시퀀스, 상태 동기화 트리거 |
| `api/package.json`, `api/package-lock.json`, `api/.env.example` | API 의존성·명령·설정 예시 |
| `api/src/app.mjs`, `server.mjs` | Express 조립, 보안 헤더·Origin 검사·요청 제한·오류 응답, SMTP |
| `api/src/db.mjs`, `security.mjs`, `validation.mjs` | Oracle 트랜잭션·인증/권한·입력 검증 |
| `api/src/modules/auth.mjs`, `admin.mjs`, `students.mjs`, `topcit.mjs` | 도메인별 라우터 |
| `api/scripts/provision.mjs`, `check-db.mjs` | 운영자 계정 설정 및 읽기 전용 스키마 검사 |
| `api/test/portal.test.mjs`, `oracle.integration.mjs` | API 대역 테스트 및 실제 Oracle 통합 테스트 |
| `web/package.json`, `package-lock.json`, `tsconfig.json`, `vite.config.ts`, `index.html` | React/TypeScript/Vite HTTPS 개발 환경 |
| `web/src/components/index.tsx`, `styles.css` | 공통 UI와 관리자 화면 스타일 |
| `web/src/main.tsx`, `App.tsx`, `api.ts` | 앱 진입·인증 상태·권한 메뉴·API 클라이언트 |
| `web/src/pages/Auth.tsx`, `Forms.tsx`, `PortalPage.tsx` | 인증·입력·목록/상세 업무 화면 |
| `web/playwright.config.ts`, `web/tests/portal.spec.ts` | 브라우저 화면 테스트 |
| `docs/common-components.md`, `docs/portal-api.md`, `verification/pbl4-local-tests.txt` | 팀원 계약·명세·검증 기록 |
| `README.md` | 실행·DB·계정·테스트와 인수인계 |

## DB 마이그레이션

1. 전용 Oracle 실습 스키마를 준비한다. 기존 팀 DB가 있다면 객체와 백업 상태를 먼저 확인한다. 기존 자료를 다시 생성하거나 삭제하지 않는다.
2. **빈 스키마에서만** `sql/run_demo.sql`을 SQL Developer F5로 실행해 인증 구조를 포함한 공통 구조·패키지·시드를 만든다.
3. 기존 구축 스키마에는 아직 적용하지 않은 마이그레이션만 적용한다. 예산 운영 구조가 이미 설치됐으면 [운영 배포 안내](docs/production-deployment.md#예산-시뮬레이션-예약-한도-적용)에 따라 14번만 실행한다.
4. `npm run check:db --prefix api`로 필요한 테이블·컬럼과 패키지/트리거 VALID 상태, 컴파일 오류 여부를 읽기 전용으로 확인한다.

추가 계정 컬럼: email, account_status, last_login_at, failed_login_count, locked_until, password_changed_at. 상태는 PENDING/ACTIVE/REJECTED/SUSPENDED이며 기존 is_active를 트리거로 동기화한다. 기존 활성 계정은 ACTIVE로 이관하지만 **가상 해시는 사용할 수 없고 운영자 설정이 필요**하다. 교수 역할은 기존 role_id/user_type 복합 FK를 유지해 추가한다. USER_MANAGE는 MASTER에만 부여하고 교수에게 학생·TOPCIT 권한을 임의 부여하지 않는다.

Oracle DDL은 자동 커밋되므로 이 스크립트는 전체 롤백·재실행 가능한 마이그레이션이 아니다. 중간 실패 시 상태를 먼저 확인하고 스키마 백업에서 복구하거나 남은 문장을 검토해 적용한다. 자동 DROP·초기화 스크립트는 없다. 번호 충돌을 피하기 위해 새 사용자 시퀀스는 현재 MAX(user_id)+1에서 시작하며, 역할·권한 ID도 기존 최대값 다음으로 추가한다. 팀원은 이후 사용자 ID를 임의 MAX+1로 생성하지 말고 이 시퀀스를 사용해야 한다.

## 실행 방법

Windows PowerShell에서 `node`가 인식되지 않으면 저장소 루트에서 아래 실행기를 사용한다. PATH의 Node 또는 설치된 Codex 런타임의 Node를 자동으로 찾는다. 실행 정책은 해당 프로세스에만 적용한다.

```powershell
powershell.exe -NoExit -ExecutionPolicy Bypass -File .\start-portal.ps1 api
# 별도 창
powershell.exe -NoExit -ExecutionPolicy Bypass -File .\start-portal.ps1 web
```

Node.js 22.12 이상과 npm, Oracle 접속 환경이 필요하다. node-oracledb Thin 모드이므로 별도 Oracle Client는 필요 없다.

```powershell
# 저장소 루트
npm ci --prefix api
npm ci --prefix web
Copy-Item api/.env.example api/.env
# api/.env에 DB_USER, DB_PASSWORD, DB_CONNECT_STRING 입력
# APP_ORIGIN=https://localhost:5173 유지 (접속 주소도 동일하게 사용)
npm run check:db --prefix api
npm start --prefix api
```

다른 터미널:

```powershell
npm run dev --prefix web
```

브라우저에서 `https://localhost:5173`을 연다. 개발용 self-signed 인증서이므로 로컬 인증서 신뢰 설정이 필요할 수 있다. Vite가 `/api`를 loopback `127.0.0.1:8788`로 전달한다. 쿠키의 Secure 설정을 해제하지 않는다. `http://` 또는 `https://127.0.0.1` 등 다른 Origin으로 열면 인증 쿠키/Origin 검사가 일치하지 않는다.

`npm run build --prefix web`의 `web/dist`를 운영 HTTPS 서버에 배치하고 같은 Origin의 `/api`를 포털 API에 reverse proxy한다. `vite preview`만으로 API를 연결하는 운영 배포를 대신하지 않는다. HTTPS·SMTP·운영 DB 배포는 별도 환경 설정이다. 개발에서는 Vite HTTPS 프록시만 사용한다.

비밀번호 찾기는 `.env.example`의 SMTP_HOST/SMTP_PORT/SMTP_USER/SMTP_PASSWORD/SMTP_FROM 설정이 필요하다. 토큰은 메일 링크의 fragment로 전달하며 화면이 읽은 뒤 주소에서 제거한다. API는 토큰 해시만 저장한다. SMTP 미설정 시 API는 503으로 알린다.

## 테스트 계정 설정

| 기존 시드 아이디 | 역할 | 연결 |
|---|---|---|
| master_demo | MASTER | 가입 승인·사용자 관리 |
| admin_demo | ADMIN | 학생·TOPCIT 처리 |
| student_demo_1 ~ student_demo_10 | STUDENT | 기존 학생 1~10 본인 정보 |

공용 평문 비밀번호를 Git에 넣지 않는다. 운영자 CLI로 각 테스트 계정의 비밀번호와 복구 이메일을 설정한다. 기존 학생 연결은 바꾸지 않는다.

```powershell
# api/.env의 DB 접속 정보가 설정된 상태. 기존 계정 한 명마다 실행.
$env:PROVISION_LOGIN='master_demo'
$env:PROVISION_EMAIL='master@example.invalid'
$env:PROVISION_EXISTING='YES'
# PowerShell 7: 비밀번호를 명령 기록에 남기지 않고 환경변수로 전달
$env:PROVISION_PASSWORD=Read-Host '테스트 계정 비밀번호 (12자 이상)' -MaskInput
npm run provision --prefix api
Remove-Item Env:PROVISION_PASSWORD
```

admin_demo, student_demo_1에도 위 절차를 반복한다. 새 MASTER가 필요하면 존재하지 않는 PROVISION_LOGIN과 PROVISION_ROLE=MASTER를 운영자 환경에서 지정한다. 공개 회원가입에서는 MASTER를 생성할 수 없다. 일반관리자·담당 교수는 화면에서 가입 신청 후 master_demo의 가입 승인 화면에서 처리한다. 기존 학생 계정의 복구용 이메일은 각자 다른 주소를 사용한다. `example.invalid`는 실제 메일 수신이 되지 않으므로 SMTP 시연에는 본인 수신 가능한 테스트 주소를 사용한다.

## API 명세와 권한

전체 body/query/응답·오류 계약: [포털 API 명세](docs/portal-api.md).

- 인증: POST `/api/auth/register`, `/login`, `/logout`, `/refresh`, `/change-password`, `/forgot-password`, `/reset-password`; GET `/api/auth/me`.
- 관리: GET `/api/admin/signup-requests`, `/users`; PATCH `/api/admin/signup-requests/:id/approve`, `/:id/reject`, `/api/admin/users/:id/status`, `/:id/role`.
- 학생: GET `/api/students`, `/:id`, `/codes`, `/change-requests`, `/change-requests/:id`; POST `/:id/change-requests`; PATCH `/change-requests/:id`, `/:id/status`.
- TOPCIT: GET `/api/topcit/rounds`, `/scores`, `/summary`; POST `/rounds`, `/scores`; PATCH `/scores/:id`.

actor는 요청 body가 아닌 세션의 req.user.userId를 사용한다. 학생의 소유 범위와 관리자 기능권한을 함께 검사한다. 토큰은 HttpOnly/Secure/SameSite 쿠키로만 전달하고 localStorage에 넣지 않는다. 변경과 CHANGE_LOG는 동일 Oracle 연결·트랜잭션으로 처리하며 패키지 자체 COMMIT은 추가하지 않았다.

## 공통 컴포넌트와 팀원 사용법

[공통 UI 사용 계약과 예제](docs/common-components.md). `web/src/components`에서 AppLayout, Sidebar, PageHeader, SearchPanel, ActionToolbar, DataTable, Tabs, Drawer, Modal, ConfirmDialog, Pagination, Toast, EmptyState, LoadingState, ErrorState, PermissionGuard를 가져온다.

공통 UI를 먼저 구현하고 위 사용 문서를 작성했다. 다른 팀원은 화면에 고유 업무만 추가하고 동일 레이아웃·표·상세 패널을 사용한다. `UserContext`는 `/auth/me` 결과를 공급한다. `PermissionGuard`는 화면 표시용이며 실제 통제는 서버에서도 수행한다. API 요청은 `web/src/api.ts`의 request/mutate를 사용한다. 계정 또는 DB 비밀번호를 프런트엔드 환경변수에 넣지 않는다.

## 정상·실패 테스트

```powershell
npm test --prefix api
npm run build --prefix web
# 최초 한 번 브라우저 설치
cd web
npx playwright install chromium
cd ..
npm test --prefix web

# 실제 Oracle: migration 완료된 전용 fixture 스키마에서만
$env:ALLOW_ORACLE_TEST='YES'
npm run test:oracle --prefix api
Remove-Item Env:ALLOW_ORACLE_TEST
```

실제 Oracle 통합 테스트는 임시 비밀번호·신청·점수·학적 데이터를 같은 연결에서 만들고 종료 시 전부 ROLLBACK한다. 시퀀스/identity 번호는 롤백되지 않아 테스트 후 번호에 공백이 생길 수 있다. 업무 API별 성공 커밋을 검증하는 대역 테스트와, 실제 Oracle 제약·패키지를 검증하는 통합 테스트를 분리했다. 통합 테스트를 공유 운영 스키마에 실행하지 않는다.

| 검사 | 로컬 결과 (2026-12-11) | 검증 범위 |
|---|---|---|
| TypeScript + Vite | 통과 | 타입·프로덕션 번들 |
| API 자동 테스트 | 47개 통과 | 정상 로그인·쿠키·승인·세션 actor, 미인증·위조 Origin·권한 우회·점수 경계·중복 오류·롤백·가상 해시 차단 |
| 브라우저 테스트 | 6개 통과 | API 응답 대역을 사용한 화면/권한 메뉴/상세/입력/모바일/재설정 링크 |
| npm audit (api/web) | 취약점 0개 | 설치 lockfile 기준 |
| Oracle 통합 테스트 | **미실행: DB 접속 설정 대기** | 실제 DB 성공으로 보고하지 않음 |
| SMTP 실발송 | **미실행: SMTP 설정 필요** | 메일 전달/수신은 별도 검증 |

상세 실행 기록: [PBL4 로컬 테스트](verification/pbl4-local-tests.txt). 이전 PBL2 Oracle 검증 결과는 아래에 보존하며, 이번 인증 마이그레이션의 Oracle 실행 성공을 뜻하지 않는다.

구현 시 참고: [Express 5 오류 처리](https://expressjs.com/en/guide/error-handling/), [node-oracledb 트랜잭션](https://node-oracledb.readthedocs.io/en/latest/user_guide/txn_management.html), [Vite 시작 안내](https://vite.dev/guide/).

---

# 기존 PBL 미션 2 Oracle 데이터베이스 구현 기록

아래는 이전 DB 과제 범위와 검증 이력이다. ‘실제 로그인 제외’ 등은 당시 범위이며 PBL4 추가 구현은 위 절을 따른다.

Oracle AI Database 26ai Free와 SQL Developer의 스크립트 실행(F5)을 기준으로 한 팀 통합 실습 저장소다.
현재 통합본은 마일리지·예산, 학생 인적사항·TOPCIT, 프로그램 만족도 구현을 포함한다.

## 공유 문서용 보고서

- [공유 문서에 옮길 담당 보고서](docs/공유문서_지선담당_보고서.md): 본문, 검증 결과, 담당 컬럼 정의와 SQL 부록.
- [통합 검증 및 보완 요청](docs/통합검증및보완요청.md): main 통합본 실행 결과, 팀원별 수정 요청과 재검증 기준.

## 구현 범위

- 학생·일반관리자·마스터관리자의 역할과 기능별 권한 데이터
- 학생 기본정보, 학적·입학 기준정보, 학생정보 수정 요청과 승인·반려, 관리자 학적 변경 이력
- TOPCIT 시험 회차, 학생별 회차 점수, 점수 수정 이력
- 프로그램 만족도 조사·문항·학생 응답 및 프로그램/학과/학년별 결과
- 공통 변경로그와 처리자 추적
- 학생 본인 조회 범위를 검사하는 패키지 기반 조회
- Q01~Q12
- 마일리지 신청·적립과 예산·지출 기능
- 예산항목별 실제 수입, 승인 지출, 실제 지급 및 통합 거래 조회
- 예산항목별 수입·지출 상세, 예산 잔액·실제 자금 잔액, 복합 필터를 보여 주는 웹 프로토타입

실제 로그인, 실제 개인정보, 파일 업로드 및 운영 배포는 범위에서 제외한다.

## 환경과 접속 전제

- DBMS: Oracle AI Database 26ai Free
- 클라이언트: Oracle SQL Developer 또는 SQLcl/SQL*Plus
- 문자 인코딩: UTF-8
- 세션 시간대: `+09:00`
- 업무 객체는 SYS/SYSTEM이 아닌 빈 테스트용 사용자에 생성
- 필요한 권한: `CREATE SESSION`, `CREATE TABLE`, `CREATE VIEW`, `CREATE PROCEDURE`, `CREATE TRIGGER`, `CREATE SEQUENCE` 및 테이블스페이스 할당량

접속 호스트, 포트, 서비스명, 사용자명은 로컬 접속 설정으로 관리한다. 비밀번호와 접속 문자열은 Git에 저장하지 않는다.

## 파일과 실행 순서

| 순서 | 파일 | 내용 |
|---:|---|---|
| 1 | `sql/fixtures/00_common_fixture.sql` | 단독 검증용 공통·학생·TOPCIT DDL 17개 |
| 2 | `sql/01_schema.sql` | 마일리지·예산 DDL과 전체 업무 패키지·뷰 |
| 3 | `sql/08_budget_cashflow_migration.sql` | 수입·실제 지급 구조, 통합 거래 뷰와 업무 패키지 |
| 4 | `sql/03_satisfaction_schema.sql` | 만족도 테이블·결과 뷰·권한 확인/업무 처리 패키지 |
| 5 | `sql/02_seed.sql` | 공통 역할·학생·TOPCIT 및 마일리지·예산 가상 데이터 |
| 6 | `sql/03_satisfaction_seed.sql` | 만족도 권한 부여와 가상 조사·응답 데이터 |
| 7 | `sql/10_budget_operations.sql` | 예산 수립·복사·상태변경·전용·부서이관·시뮬레이션 확정 패키지 |
| 8 | `sql/10_lecture_workflow.sql` | 강연 등록·신청·QR 출석·출석 확정·마일리지·만족도 연결 |
| 9 | `sql/13_lecture_attendance_correction.sql` | 출석 정정 이력·마일리지 회수와 재확정 패키지, 신청 집계 뷰 보정 |
| 10 | `sql/03_queries.sql` | Q01~Q09와 Q12, 입력조건·예상값 |
| 11 | `sql/06_satisfaction_queries.sql` | Q10/Q11과 만족도 공통로그 조회 |
| 12 | `sql/04_tests.sql` | 학생·TOPCIT·마일리지·예산 오류·경계·권한·로그·롤백 자동 검증 |
| 13 | `sql/07_satisfaction_tests.sql` | 만족도 집계·권한·마감·빈 답변·답변 변경이력 검증 |
| 14 | `sql/09_budget_cashflow_tests.sql` | 수입·지급·현금잔액·통합거래 조회와 롤백 검증 |
| 15 | `sql/11_budget_operations_tests.sql` | 예산 생성·삭제차단·전용·이관·한도·시뮬레이션·로그 롤백 검증 |
| 16 | `sql/11_lecture_workflow_tests.sql` | 강연 신청·QR·중복·권한·마일리지·롤백 검증 |
| 17 | `sql/13_lecture_attendance_correction_tests.sql` | 출석 정정·마일리지 회수·재확정·로그 실패 롤백 검증 |
| 선택 | `sql/05_workflow_examples.sql` | 기존 마일리지·지출 승인 전후 시연 |

학생·TOPCIT 수작업 예상값과 필수 검증 대응은 [`docs/학생_TOPCIT_구현및검증.md`](docs/%ED%95%99%EC%83%9D_TOPCIT_%EA%B5%AC%ED%98%84%EB%B0%8F%EA%B2%80%EC%A6%9D.md)에 정리했다.
종료 사업의 기존 대기 지출 처리와 기능권한 기준은 [`docs/정책결정검토.md`](docs/%EC%A0%95%EC%B1%85%EA%B2%B0%EC%A0%95%EA%B2%80%ED%86%A0.md)에 구현 기준을 정리했다.

빈 테스트 스키마에서는 `sql/run_demo.sql`을 파일로 열고 F5로 실행한다. 이 파일이 위 순서를 자동으로 호출한다.
`@@` 상대경로를 사용하므로 파일 내용을 새 탭에 복사하지 않는다.

```sql
SET SERVEROUTPUT ON
ALTER SESSION SET TIME_ZONE = '+09:00';
@sql/run_demo.sql
```

SQLcl/SQL*Plus에서는 저장소의 `sql` 디렉터리에서 `@run_demo.sql`로 실행한다.
DDL은 암묵적으로 커밋되므로 전체 생성 스크립트는 빈 전용 스키마에서 한 번만 실행한다.
재실행이 필요하면 본인 소유의 테스트 스키마를 재생성하거나 새 빈 사용자를 사용한다. 공동 스키마를 자동 삭제하는 스크립트는 제공하지 않는다.

## 학생정보 정책

- `STUDENT`에는 승인된 현재 기본정보만 저장한다.
- 학생이 직접 요청할 수 있는 필드는 `mobile_phone`, `email`, `sms_yn`이다.
- 학과와 입학구분은 학생 요청 패키지에서 변경하지 않는다.
- 학적상태는 `CHANGE_STUDENT_STATUS`로만 변경하며 현재 상태·변경일시, `STUDENT_STATUS_HISTORY`, `CHANGE_LOG`를 같은 트랜잭션에서 갱신한다.
- 동일 상태 변경, 존재하지 않는 학생·비활성 또는 미등록 학적코드, 학생 계정의 변경 시도는 거부한다.
- 요청은 `PENDING`, `APPROVED`, `REJECTED` 상태만 허용한다.
- 승인 전과 반려 후에는 `STUDENT` 기본정보를 변경하지 않는다.
- 승인 시 요청 상세의 기존값이 현재 학생정보와 같은지 확인하여 오래된 요청의 덮어쓰기를 차단한다.
- 이미 승인·반려된 요청은 다시 처리할 수 없다.
- 패키지는 COMMIT하지 않으며 호출자가 성공 시 COMMIT, 실패 시 ROLLBACK한다.

## TOPCIT 정책

- 점수는 학생 테이블에 저장하지 않고 `TOPCIT_SCORE`에 회차별로 저장한다.
- 동일 학생·동일 회차는 `UNIQUE(student_id, round_id)`로 한 건만 허용한다.
- 점수는 0~1000 범위의 정수만 허용한다. 패키지는 DML 전에 정수·범위를 검사하고, 테이블도 범위와 정수 CHECK를 적용한다.
- `680.1`과 같은 소수는 반올림·절삭하지 않고 오류 `-20016`으로 거부한다.
- 동일 값으로 수정하는 요청은 오류 `-20014`로 차단하고 불필요한 로그를 생성하지 않는다.
- 공식 점수 등록·수정은 `STUDENT_TOPCIT_WORKFLOW` 패키지를 사용하며, 수정 전후 점수를 `CHANGE_LOG`에 기록한다.
- 회차별·학과별·학년별 평균은 저장하지 않고 원천 점수에서 조회 시 계산한다.

## 접근통제와 트랜잭션

`OPEN_STUDENT_PROFILE`과 `OPEN_TOPCIT_HISTORY`는 전달받은 사용자 ID의 활성 계정과 역할을 검사한다.
학생은 자신의 `USER_ACCOUNT.user_id`와 연결된 학생만 조회할 수 있고, 일반관리자·마스터관리자는 지정 학생을 조회할 수 있다.

이 방식은 실습용 패키지 경로의 접근 범위를 검증한다. 같은 스키마에 직접 테이블 `SELECT`·DML 권한이 있으면 우회할 수 있으므로 운영 환경에서는 역할별 DB 사용자, 제한 뷰, 프로시저 실행 권한만 부여하는 구성이 추가로 필요하다. 실제 로그인 신원과 `p_actor` 값의 연결은 이번 범위에 포함하지 않는다.

학생 승인·반려·학적 변경과 TOPCIT 등록·수정은 업무 데이터와 `CHANGE_LOG`를 하나의 트랜잭션에서 처리한다. 로그 기록 실패 시 패키지 내부 SAVEPOINT로 해당 호출의 변경을 되돌리며, 최종 COMMIT/ROLLBACK은 호출자가 결정한다.

## 예산 수입·실제 지급 정책

- 기존 `EXPENSE.status`는 지출 승인 상태로 유지한다.
- `EXPENSE.payment_status`는 실제 지급 추적 여부와 지급 완료 여부를 별도로 관리한다.
- 기존 지출 행은 마이그레이션 시 `UNTRACKED`가 되며 실제 지급액을 임의로 0원 처리하지 않는다.
- 실제 수입은 `INCOME`에 저장하고 `RECEIVED` 상태만 총수입에 포함한다.
- 예산 잔액은 현재 예산에서 승인 지출을 차감하며, 실제 자금 잔액은 실제 입금액에서 지급 완료액을 차감한다.
- 수입 데이터 또는 지급 추적 데이터가 없으면 실제 자금 잔액은 `NULL`이며 화면에서 `미집계`로 표시한다.
- `V_BUDGET_TRANSACTION`은 수입과 지출을 통합 조회하되 원본 테이블을 변경하지 않는다.
- 수입 처리와 지급상태 변경은 `BUDGET_CASHFLOW_WORKFLOW`에서 기능권한과 로그를 검사하고 동일 트랜잭션으로 처리한다.
- 읽기 전용 API의 실행 방법은 [`api/README.md`](api/README.md)에 정리한다.

## 웹 프로토타입 공유

- 통합 진입점: [`prototype/portal.html`](prototype/portal.html)
- 파일: [`prototype/lecture-admin-service.html`](prototype/lecture-admin-service.html)
- 일반 참가 신청: [`prototype/lecture-registration.html`](prototype/lecture-registration.html)
- 일반 참가 QR 체크인: [`prototype/lecture-check-in.html`](prototype/lecture-check-in.html)
- `portal.html`은 예산 운영 화면과 기존 업무 화면을 하나의 사이드바에서 전환하며, 공통 셸은 `prototype/assets`, 업무 모듈은 `prototype/modules`에 분리한다.
- Oracle API를 연결하려면 `api/server.mjs`를 HTTPS 환경에서 실행한 뒤 `?budgetApi=https://API주소`를 프로토타입 URL에 추가한다.
- API를 연결하지 않으면 기존 지출 예시만 표시하고, 실제 수입·지급 금액은 임의로 0원 처리하지 않고 `미집계`로 표시한다.

## 예산 운영 화면

- 파일: [`prototype/budget-operations.html`](prototype/budget-operations.html)
- 검색 패널, 선택 작업 도구 모음, 고밀도 예산 표, 오른쪽 상세 Drawer를 사용한다.
- 예산 생성·수정·삭제·복사·전용·부서이관·상태변경과 CSV 다운로드를 제공한다.
- 지출 승인·반려·지급, 수입 등록·입금, 집행 시뮬레이션 확정을 API와 연결한다.
- 카드형 요약 대신 검색 결과·예산총액·승인지출·승인대기를 한 줄로 표시한다.
- 로그인 팀이 발급한 서명 세션 토큰은 `pbl_session_token` 이름으로 브라우저 저장소에 전달한다.

## 테스트 데이터 규모

| 대상 | 규모 |
|---|---|
| 역할 | 학생·일반관리자·마스터관리자 3개 |
| 사용자·학생 | 학생 10명, 관리자 2명 |
| 소속 | 대학 1개, 학과 2개, 학년 2개 |
| 학생정보 수정 요청 | 5건: 승인 2, 반려 2, 대기 1 |
| TOPCIT | 회차 2개, 점수 15건 |
| 점수 변화 | 상승·하락·동일·한 회차만 응시 사례 포함 |
| 공통 로그 | 학생 요청 제출·승인·반려, 회차·점수 등록, 점수 수정 포함 |

모든 데이터는 가상 데이터이며 비밀번호 정보는 실제 인증에 사용할 수 없는 가상 해시 문자열이다.

## 주요 예상값

- Q01: 학생1의 승인된 휴대전화번호는 `010-1111-0001`
- Q02: 수정 요청 5건은 승인 2, 반려 2, 대기 1
- Q03: 학생1은 600점에서 650점으로 50점 상승, 학생2는 700점에서 680점으로 20점 하락
- Q04: 제1회 컴퓨터학과 1학년은 3명, 평균 766.67점
- Q12: 학생 요청 로그 9건, TOPCIT 회차 로그 2건, TOPCIT 점수 로그 16건
- 기존 마일리지·예산 예상값은 `docs/검증보고서.md`에 유지

## DB 제약과 패키지 검증의 구분

- PK/FK/UNIQUE/NOT NULL/CHECK는 잘못된 단일 행 입력을 DB가 직접 차단한다.
- 본인 조회, 요청 상태 전이, 기존값 일치, 승인·로그 원자성, TOPCIT 동일값 수정 차단은 패키지가 검증한다.
- 여러 행을 합산하는 예산 한도는 기존 `PBL_WORKFLOW`가 행 잠금과 승인 합계로 검증한다.
- 검증 SQL로 확인한 조건과 DB가 자동 강제하는 조건을 동일한 것으로 설명하지 않는다.

모든 업무 FK는 `ON DELETE CASCADE`를 사용하지 않는다. 참조 중인 부모 삭제는 Oracle FK가 거부하며 이력은 물리 삭제 대신 상태와 로그로 보존한다.

## 1차 설계 대비 보완

| 대상 | 구현 보완 | 이유 |
|---|---|---|
| 사용자 유형 | ROLE·PERMISSION·ROLE_PERMISSION과 USER_ACCOUNT 연결 | 역할별 권한 확장 |
| 사용자 유형 중복 | `(role_id,user_type)` 복합 FK | 기존 마일리지·예산 호환 컬럼과 역할 코드 불일치 차단 |
| 학생 수정 요청 | 요청 헤더·상세 분리, 기존값 재검증 | 승인 전 데이터 분리와 갱신 충돌 방지 |
| 수정 가능 항목 | 연락처·이메일·SMS로 제한 | 학생 직접 변경 범위 명확화 |
| 학생 학적 변경 | 현재 상태·변경일시, 전후 이력, 공통로그를 원자적으로 처리 | 이력 테이블만 있고 처리 경로가 없던 문제 보완 |
| TOPCIT 범위 | 0~1000 정수 사전검증과 CHECK | 소수 입력의 저장값·로그값 불일치 방지 |
| TOPCIT 변경 | 등록·수정 패키지와 전후 로그 | 점수 이력과 처리자 추적 |
| 접근 범위 | 패키지 기반 본인/관리자 조회 | 사용자 테이블 존재만으로 접근통제를 주장하지 않음 |

## 팀 통합 시 주의사항

- `fixtures`는 단독 실습용이다. 팀 공통 DDL을 사용하는 경우 중복 실행하지 않는다.
- 공통 `USER_ACCOUNT`, `STUDENT`, `PROGRAM`, `PROFESSOR`, `CHANGE_LOG`는 하나만 유지한다.
- 마일리지·예산 코드는 `student.student_name`, `user_account.user_type`을 사용하므로 통합 정의에서 해당 계약을 보존했다.
- 만족도 구현은 `sql/03_satisfaction_schema.sql`에서 조사·문항·응답·답변 및 답변 변경이력 테이블, 두 결과 뷰와 `SATISFACTION_WORKFLOW`를 생성한다. 시드는 실행 월에 맞춘 조사 2개와 응답 10건을 만든다.
- 만족도 구현은 공통 사용자·역할·권한·로그 테이블을 재사용한다. `SATISFACTION_RESPOND`, `SATISFACTION_RESULT_READ`, `SATISFACTION_MANAGE` 기능권한을 역할에 연결하고, 업무 패키지에서 활성 계정과 권한을 검사한다.
- 강연 구현은 `sql/10_lecture_workflow.sql`을 만족도 시드 이후 적용해 관리자 권한을 기존 역할에 연결한다. 공통 학생·프로그램·마일리지·로그와 기존 만족도 구조를 재사용한다. QR 평문은 발급 시에만 반환하고 SHA-256 해시만 저장한다. 출석 확정, 마일리지 신청·적립, 로그는 기존 `PBL_WORKFLOW.PROCESS_MILEAGE`를 호출해 한 트랜잭션으로 처리한다.
- 만족도는 조사 종료 후 기존 진행 중 응답도 수정·제출할 수 없고, 한 학생은 조사당 하나의 응답만 가진다. 문항 추가·수정·삭제는 초안 조사에서만 허용하며 공개 후 보존한다. 답변은 점수 1~5 또는 공백이 아닌 내용이어야 하며, 수정 전후 값은 상세 이력과 `CHANGE_LOG`에 기록된다.
- 만족도 조사 생성·공개/종료·문항 생성·수정·삭제·응답 완료를 `CHANGE_LOG`에 기록한다. 업무 패키지는 자체 COMMIT을 하지 않고 로그 실패 시 SAVEPOINT까지 되돌린다. 직접 테이블 접근 권한을 가진 동일 스키마 사용자는 패키지 검증을 우회할 수 있다.
- 학생·TOPCIT와 만족도 통합 후 별도 빈 Oracle 스키마에서 전체 테스트를 다시 실행한다. 공통 테이블이 바뀌면 같은 절차로 재검증한다.

## 현재 검증 상태

- 검증일: 2026-10-27, 한국 시간 기준
- 환경: Apple Silicon macOS, Podman Desktop, Oracle AI Database 26ai Free 23.26.3.0.0 ARM64
- 실행: 기존 스키마와 분리한 빈 검증 사용자에서 통합 `run_demo.sql` 전체 실행함
- 문자셋: `NLS_LANG=KOREAN_KOREA.AL32UTF8`로 한국어 시드를 검증함
- 결과: PASS 155개, `ALL TESTS PASSED`, `STUDENT/TOPCIT TESTS PASSED`, `SATISFACTION TESTS PASSED`, `DEMO COMPLETED` 확인함
- 객체: 테이블 33개, 뷰 6개, 패키지 3개와 본문 3개 모두 VALID, `USER_ERRORS=0`임
- 통합 실행 원문: `verification/integrated-oracle-validation-2026-10-27.txt`에 저장함
- 2026-11-20에 추가한 수입·실제 지급 마이그레이션과 API는 정적 검사를 통과함. 로컬 Podman `gvproxy` 시작 오류로 인해 `sql/09_budget_cashflow_tests.sql`의 Oracle 실행 결과는 아직 확정하지 않음.
- 2026-12-11 예산 운영 패키지·쓰기 API·운영 화면은 정적 검사를 통과함. Podman VM 미연결로 `sql/11_budget_operations_tests.sql`의 Oracle 실행 결과는 아직 확정하지 않음.

## 교수 성과·예산

기존 인증·강연·예산·만족도 스키마에 `sql/14_professor_reporting.sql`을 스크립트로 실행한 뒤 API와 웹을 다시 시작한다. **프로그램 운영 → 교수 성과·예산**에서 조회한다.

- 교수는 `PROFESSOR_REPORT_SELF`와 `lecture_professor_user`의 본인 계정 연결이 필요하다. 강연은 해당 교수의 강연만 보인다. 계정 연결이 없으면 빈 목록을 반환한다.
- 사업 담당자는 지출 이력에서 추론하지 않는다. 관리자가 확인한 교수와 사업만 아래 바인드에 넣어 등록하고 확인 후 커밋한다. 사업 안의 삭제되지 않은 예산 전체가 조회 범위다.
- 일반관리자와 마스터는 `PROFESSOR_REPORT_COMPARE`로 교수별 비교가 가능하다. 교수에게 기존 전체 예산 권한이나 출석 처리 권한을 부여하지 않는다.

```sql
INSERT INTO professor_project (professor_id, project_id)
VALUES (:professor_id, :project_id);
```

| GET 경로 | 결과 |
| --- | --- |
| `/api/professor-dashboard` | summary, lectures, budgets. 선택 조건은 professorId, from, to (YYYY-MM-DD, 양 끝 포함) |
| `/api/professor-dashboard/lectures/:id` | 강연, 유효 신청자의 구분·출석 상태와 문항별 점수 평균. 연락처는 제외 |
| `/api/professor-dashboard/budgets/:id` | 단일 예산과 전체 기간 승인 지출 |

다른 교수의 범위를 지정하면 403을 반환한다. 강연 시작일로 필터링하고 취소 강연은 요약에서 제외한다. 미출석은 반려 또는 종료 후 출석 기록이 없는 신청자다. 만족도는 완료 응답의 활성 점수 문항 전체 평균이다. 예산은 기간이 겹치는 현재 배정액, 지출은 기간 내 승인 건의 지출일 기준이다. 집행률은 승인 지출 ÷ 배정액 × 100이며 분모가 0이면 표시하지 않는다. 공동 담당 사업은 담당자별로 전액을 표시하므로 교수별 금액을 합산하지 않는다.

테스트용 Oracle에 기존 예제 사업·예산, 프로그램, 학생과 14번 마이그레이션이 필요하다. `api`에서 `node --env-file=.env --test test/professor.integration.mjs`로 실행한다. 임시 계정·세션·담당 관계·강연은 같은 연결에서 테스트 후 롤백한다. Oracle 시퀀스는 증가한다.

## 강연 개설 신청

### 설치와 시연

Oracle SQL Developer에서 14번까지 적용한 실습 스키마로 접속해 `sql/15_lecture_request.sql`을 F5로 실행한다. 기존 강연 패키지와 `v_budget_management`가 필요하다. 15번은 기존 데이터를 삭제하지 않으며 재실행할 수 있다. API를 재시작하고 기존 세션은 새로고침해 메뉴 권한을 갱신한다.

1. 교수 계정으로 **프로그램 운영 → 강연 개설 신청**에 들어가 상단의 강연 개설 신청 버튼을 누른다. 활성 교수 한 명과 연결된 계정이 필요하다. 제목만 입력해도 임시저장할 수 있다.
2. 프로그램, 강연명, 강연자, 목적 및 내용, 일시, 장소, 정원을 입력한다. 필요 예산이 양수이면 담당 사업 예산과 사용 목적을 입력한다. 예산이 필요 없으면 0원으로 신청한다.
3. 일반관리자나 마스터로 **프로그램 운영 → 강연 개설 신청 관리**에서 상세보기를 연다. 가용액은 기존 예산 뷰의 집행 한도에서 승인 지출을 뺀 금액이다. 초과 시 경고만 표시하며 예약이나 차감은 하지 않는다.
4. 반려 사유를 입력해 반려하면 교수가 상세보기에서 수정 후 재신청할 수 있다. 승인하면 준비 상태 강연이 생성된다. 교수는 승인 강연 상세와 교수 성과·예산에서 확인하고 관리자는 기존 강연 메뉴에서 모집을 시작한다. 다른 창에서 처리한 내용은 목록의 새로고침으로 반영한다.

### 상태와 권한

- 교수는 LECTURE_REQUEST_SELF_READ로 본인 계정과 연결된 신청만 조회하고 LECTURE_REQUEST_CREATE로 작성·수정·제출·취소한다. 제출 전 초안은 관리자 목록에서도 제외된다. 교수 ID와 계정 ID는 본문에서 받지 않는다.
- DRAFT → PENDING → APPROVED 또는 REJECTED로 진행한다. REJECTED는 수정 후 PENDING으로 다시 제출할 수 있다. 초안, 대기, 반려 건은 CANCELLED로 취소할 수 있다. 승인과 취소는 최종 상태다.
- ADMIN과 MASTER는 LECTURE_REQUEST_REVIEW로 검토한다. 승인에는 기존 LECTURE_MANAGE도 필요하다. 행 잠금과 revision 검사로 중복 처리와 검토 중 변경을 차단한다. 강연 생성·담당 연결·상태·처리 이력·CHANGE_LOG는 같은 트랜잭션이다. 학생은 접근할 수 없다.

### API

| 메서드 | 경로 | 용도 |
| --- | --- | --- |
| GET | /api/lecture-requests/my | 내 신청 목록, 교수 정보, 프로그램 및 담당 예산 선택지 |
| GET | /api/lecture-requests/:id | 본인 상세 및 처리 이력 |
| POST | /api/lecture-requests | 초안 작성 또는 즉시 신청 |
| PATCH | /api/lecture-requests/:id | 신청서 전체 수정 또는 수정 후 제출 |
| POST | /api/lecture-requests/:id/submit | 초안 제출 |
| POST | /api/lecture-requests/:id/resubmit | 반려 건 재신청 |
| POST | /api/lecture-requests/:id/cancel | 취소 |
| GET | /api/admin/lecture-requests | 관리자 목록과 전체 승인 대기 수 |
| GET | /api/admin/lecture-requests/:id | 관리자 상세 및 처리 이력 |
| PATCH | /api/admin/lecture-requests/:id/approve | 승인 및 강연 생성 |
| PATCH | /api/admin/lecture-requests/:id/reject | 반려, reason 필수 |

목록은 q, department, programId, status, from, to로 검색한다. 날짜는 YYYY-MM-DD이고 양 끝을 포함한다. 신청서 필드는 title, programId, lecturerName, description, startAt, endAt, location, capacity, projectBudgetId, requestedAmount, budgetPurpose, notes이다. 일시는 YYYY-MM-DDTHH:mm 형식의 현지 시각, 금액은 정수 원 단위다. submit을 true로 보내면 작성 또는 수정과 동시에 제출한다. 기존 건 변경 시 상세의 REVISION 값을 revision으로 보낸다. 409 응답 시 최신 상세를 다시 확인한다.

### 변경 파일과 검증

- DB는 sql/15_lecture_request.sql, API는 api/src/app.mjs 및 api/src/modules/lecture-requests.mjs에서 처리한다.
- 웹은 web/src/App.tsx와 pages 아래 LectureRequestPage.tsx, LectureRequestAdminPage.tsx, ProfessorDashboardPage.tsx를 사용한다. 승인 강연 상세는 기존 컴포넌트를 재사용한다.
- api/test/lecture-requests.integration.mjs와 api/test/lecture-request-browser.mjs에서 실제 Oracle에 연결해 테스트한다. 별도 담당 예산이 있는 professor_a, professor_b 및 활성 ADMIN, MASTER, STUDENT 계정이 있는 로컬 실습 DB가 필요하다. 테스트 세션과 업무 데이터는 롤백하고 시퀀스는 증가한다.

저장소 루트에서 PowerShell로 실행한다. 각 프로젝트의 의존성, api/.env와 Playwright Chromium이 필요하다.

```powershell
npm.cmd run build --prefix web
npm.cmd test --prefix api
Push-Location api
$env:CHECK_BROWSER='1'
node --env-file=.env --test test/lecture-requests.integration.mjs
Remove-Item Env:CHECK_BROWSER
Pop-Location
```

로컬 검증에서 TypeScript와 Vite 빌드, 기존 API 53개, 교수 보고서 Oracle 테스트 6개, 강연 신청 Oracle 및 Chromium 테스트 8개가 통과했다. 신청 수정, 기간 오류, 타인 접근, 예산 선택 범위, 금액 초과 경고, 반려 및 재신청, 중복 승인 방지, 승인 후 상세 이동, 잔액 유지, 이력 기록 오류 시 롤백을 확인했다.
기존 포털 Playwright 회귀 테스트도 9개 모두 통과했다.
