# 통합 운영 API

Oracle 26ai의 예산 조회와 강연·만족도 운영 API. DB 준비 전 `sql/run_demo.sql` 또는 아래 순서로 마이그레이션을 적용한다.

## 실행

```bash
cd api
npm install
DB_USER=계정 DB_PASSWORD=비밀번호 DB_CONNECT_STRING=localhost:1521/FREEPDB1 \
CORS_ORIGIN=http://127.0.0.1:43127 npm start
```

업무 API는 공통 인증이 연결될 때 `x-actor-id` 헤더를 인증 세션의 사용자 ID로 설정해야 한다. 현재 저장소에는 실제 인증 미들웨어가 없으므로, 이 헤더를 신뢰하는 실행 방식은 로컬 데모용이다. 권한은 DB 패키지의 기능 권한을 통과한다.

## 강연

```text
GET    /api/lectures?q=&status=&from=YYYY-MM-DD&to=YYYY-MM-DD
GET    /api/lectures/options                      프로그램·마일리지 기준 목록
POST   /api/lectures
GET    /api/lectures/:id
PATCH  /api/lectures/:id
POST   /api/lectures/:id/open
POST   /api/lectures/:id/start-attendance
POST   /api/lectures/:id/cancel
POST   /api/lectures/:id/registrations/import       {"csv":"student_id\n1"}
GET    /api/lectures/:id/registrations
GET    /api/lectures/:id/registrations?format=csv
POST   /api/lectures/:id/qr                         {"ttlMinutes":15}
PATCH  /api/lectures/:id/qr/:tokenId                {"active":false}
POST   /api/lectures/:id/check-in                   {"token":"...","registrationId":1}
POST   /api/lectures/:id/check-in                   {"token":"...","studentId":42} (미신청 학생 검토 대기)
GET    /api/lectures/:id/attendance
POST   /api/lectures/:id/attendance/:attendanceId/review {"action":"CONFIRMED","reason":"확인"}
POST   /api/lectures/:id/confirm-attendance
POST   /api/lectures/:id/create-mileage             {"studentId":1} (생략 시 일괄)
```

강연 생성 본문은 `programId`, `title`, `lecturerName`, `location`, `lectureStartAt`, `lectureEndAt`, `capacity`, 선택값 `mileageStandardId`를 받는다. QR 원문은 발급 응답에서 한 번만 반환하며 DB에는 해시만 보관한다. CSV는 UTF-8이며 `student_id` 또는 `participant_name,name`과 `contact_info,contact` 열을 사용한다.

## 만족도

```text
GET    /api/surveys
POST   /api/surveys                                {"programId":1,"lectureId":1,"name":"강연 만족도","startDate":"2026-12-01","endDate":"2026-12-31"}
POST   /api/surveys/:id/status                     {"status":"OPEN|CLOSED","reason":"..."}
POST   /api/surveys/:id/copy                      {"name":"복사본"}
GET    /api/surveys/:id/results
GET    /api/surveys/:id/results?format=csv
```

조사 생성·상태 변경·문항 관리·학생 응답은 기존 `SATISFACTION_WORKFLOW`를 사용한다. 강연 출석은 참가 신청 CSV를 관리자가 올리는 흐름이며 일반 참가자용 공개 신청 폼은 별도 인증·UI 담당 범위다.

## 예산 조회

```text
GET /api/budget/items?projectId=1
GET /api/budget/items/:projectBudgetId/transactions?type=ALL&status=ALL&from=2026-11-01&to=2026-11-30&q=강사
```
