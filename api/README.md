# 예산 운영 API

Oracle의 `V_BUDGET_MANAGEMENT`, `V_BUDGET_CASH_SUMMARY`,
`V_BUDGET_TRANSACTION`, `BUDGET_CASHFLOW_WORKFLOW`를 사용하는 예산 전용 API임.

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
npm start
```

비밀번호와 세션 비밀키는 Git에 저장하지 않음.

## 인증 연동 계약

- 쓰기 요청의 처리자 ID를 요청 본문에서 받지 않음.
- 로그인 담당 서버가 `{"userId":1,"exp":만료시각}` JSON을 Base64 URL로 인코딩함.
- 인코딩된 payload를 `AUTH_SESSION_SECRET`으로 HMAC-SHA256 서명함.
- 클라이언트는 `Authorization: Bearer payload.signature`를 전달함.
- 예산 API는 서명을 검증하고 `userId`를 패키지의 `p_actor`로 사용함.
- 로컬 개발에서만 `DEV_ACTOR_USER_ID`를 사용할 수 있으며 production에서는 무시됨.

## 주요 엔드포인트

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

기존 프로토타입 호환을 위해 다음 조회 URL도 유지함.

```text
GET /api/budget/items?projectId=1
GET /api/budget/items/1/transactions?type=ALL&status=ALL
```

업무 데이터 변경과 `CHANGE_LOG`는 동일 연결과 트랜잭션으로 처리함.
패키지 내부에서는 COMMIT하지 않으며 API가 성공 시 COMMIT, 오류 시 ROLLBACK함.
