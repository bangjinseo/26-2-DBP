# 통합 운영 API

Oracle 26ai의 예산 수립·집행, 강연·출석·마일리지, 만족도 업무를 제공하는 통합 API임. DB 준비 전 `sql/run_demo.sql`을 실행함.

## 실행 순서

```bash
cd api
npm install
```

환경변수를 적용한 뒤 실행함.

```bash
DB_USER=계정 \
DB_PASSWORD=비밀번호 \
DB_CONNECT_STRING=localhost:1521/FREEPDB1 \
CORS_ORIGIN=http://127.0.0.1:43127 \
AUTH_SESSION_SECRET=32바이트이상의랜덤문자열 \
PUBLIC_APP_BASE=http://127.0.0.1:43127 \
PUBLIC_API_BASE=http://127.0.0.1:8787 \
npm start
```

비밀번호와 세션 비밀키는 Git에 저장하지 않음. 휴대전화에서 QR을 스캔하려면 HTTPS로 공개한 앱/API 주소를 `PUBLIC_APP_BASE`, `PUBLIC_API_BASE`, `CORS_ORIGIN`에 설정함.

## 인증 연동 계약

- 로그인 서버가 `{"userId":1,"exp":만료시각}` JSON을 Base64 URL로 인코딩함.
- 인코딩된 payload를 `AUTH_SESSION_SECRET`으로 HMAC-SHA256 서명함.
- 클라이언트는 `Authorization: Bearer payload.signature`를 전달함.
- API는 서명을 검증하고 세션의 `userId`를 업무 패키지 처리자로 사용함.
- 요청 본문의 처리자 ID는 신뢰하지 않음.
- 로컬 개발에서만 `DEV_ACTOR_USER_ID` 또는 `x-actor-id`를 사용할 수 있으며 production에서는 무시됨.
- 권한은 각 Oracle 업무 패키지에서 다시 검사함.

## 예산

```text
GET    /health
GET    /api/budget/meta
GET    /api/budgets
POST   /api/budgets
PATCH  /api/budgets/:id
DELETE /api/budgets/:id
POST   /api/budgets/:id/copy
POST   /api/budgets/bulk-status
POST   /api/budgets/transfer-item
POST   /api/budgets/transfer-department
GET    /api/budgets/history
GET    /api/budgets/:id/transactions
POST   /api/expenses
POST   /api/expenses/:id/approve
POST   /api/expenses/:id/reject
POST   /api/expenses/:id/pay
POST   /api/incomes
POST   /api/incomes/:id/receive
POST   /api/budget-simulations/confirm
```

기존 프로토타입 호환 조회 URL도 유지함.

```text
GET /api/budget/items?projectId=1
GET /api/budget/items/:projectBudgetId/transactions?type=ALL&status=ALL&from=2026-11-01&to=2026-11-30&q=강사
```

예산·지출·수입 변경과 `CHANGE_LOG`는 동일 연결과 트랜잭션으로 처리함. 패키지 내부에서는 COMMIT하지 않으며 API가 성공 시 COMMIT, 오류 시 ROLLBACK함.

## 강연

```text
GET    /api/lectures?q=&status=&from=YYYY-MM-DD&to=YYYY-MM-DD
GET    /api/lectures/summary?from=YYYY-MM-DD&to=YYYY-MM-DD
GET    /api/lectures/:id/summary
GET    /api/lectures/:id/logs
GET    /api/lectures/options
GET    /api/public/lectures/:id
GET    /api/admin/lecture-logs?lectureId=1
POST   /api/lectures
GET    /api/lectures/:id
PATCH  /api/lectures/:id
POST   /api/lectures/:id/professor
POST   /api/lectures/:id/open
POST   /api/lectures/:id/start-attendance
POST   /api/lectures/:id/cancel
POST   /api/lectures/:id/registrations/import
POST   /api/lectures/:id/registrations
GET    /api/lectures/:id/registrations
GET    /api/lectures/:id/registrations?format=csv
POST   /api/lectures/:id/qr
PATCH  /api/lectures/:id/qr/:tokenId
POST   /api/lectures/:id/check-in
GET    /api/lectures/:id/attendance
POST   /api/lectures/:id/attendance/:attendanceId/review
POST   /api/lectures/:lectureId/attendance/:attendanceId/correct
POST   /api/lectures/:lectureId/attendance/:attendanceId/reconfirm
POST   /api/lectures/:id/confirm-attendance
POST   /api/lectures/:id/create-mileage
GET    /api/lectures/:id/mileage
GET    /api/lectures/:id/mileage/history?studentId=1
POST   /api/mileage-applications/:id/revoke
```

월별 요약은 강연 시작일 범위의 강연 수, 신청 수, 확정 출석 수, 출석 검토 대기 수를 반환함. 출석 정정은 사유를 필수로 받으며 연결된 승인 마일리지 회수와 `CHANGE_LOG`를 같은 트랜잭션에서 처리함. 재확정은 기존 마일리지 신청과 적립 행을 재사용함. 강연·출석·마일리지 변경 패키지는 내부 COMMIT을 수행하지 않음.

참가·출석 명단 응답에는 학생/일반 구분, 미신청 현장 출석, 검토 상태, 처리 계정과 시각 및 신청·확정·대기·반려·미출석 집계가 포함됨. 신청 집계는 미신청 현장 출석을 제외하며, 명단은 화면과 CSV가 같은 API를 사용함. 담당 교수는 배정된 강연만 조회할 수 있음.

강연 생성 본문은 `programId`, `title`, `lecturerName`, `location`, `lectureStartAt`, `lectureEndAt`, `capacity`, 선택값 `mileageStandardId`를 받음. QR 원문은 발급 응답에서 한 번만 반환하며 DB에는 해시만 보관함. CSV는 UTF-8이며 `student_id` 또는 `participant_name,name`과 `contact_info,contact` 열을 사용함.

QR 발급 응답에는 QR 이미지와 체크인 링크가 포함됨. 일반 참가자는 QR 링크에서 이름과 신청 연락처를 입력함. 학생은 인증 세션의 사용자 ID와 학생 ID로 체크인함.

## 만족도

```text
GET    /api/surveys
POST   /api/surveys
PATCH  /api/surveys/:id
GET    /api/surveys/:id/questions
POST   /api/surveys/:id/questions
POST   /api/surveys/:id/status
POST   /api/surveys/:id/copy
GET    /api/surveys/:id/results
GET    /api/surveys/:id/results?format=csv
POST   /api/surveys/:id/responses
POST   /api/survey-responses/:id/answers
POST   /api/survey-responses/:id/complete
```

조사 생성·상태 변경·문항 관리·학생 응답은 `SATISFACTION_WORKFLOW`를 사용함. 작성 중인 조사만 문항을 변경할 수 있으며 공개 이후에는 보존함.
