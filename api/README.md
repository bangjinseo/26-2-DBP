# 통합 운영 API

Oracle 26ai의 예산 조회와 강연·만족도 운영 API. DB 준비 전 `sql/run_demo.sql` 또는 아래 순서로 마이그레이션을 적용한다.

## 실행

```bash
cd api
npm install
DB_USER=계정 DB_PASSWORD=비밀번호 DB_CONNECT_STRING=localhost:1521/FREEPDB1 \
CORS_ORIGIN=http://127.0.0.1:43127 \
PUBLIC_APP_BASE=http://127.0.0.1:43127 \
PUBLIC_API_BASE=http://127.0.0.1:8787 npm start
```

휴대전화에서 QR을 스캔하려면 HTTPS로 공개한 앱/API 주소를 `PUBLIC_APP_BASE`, `PUBLIC_API_BASE`, `CORS_ORIGIN`에 설정한다. 로컬 QR은 개발 컴퓨터의 브라우저에서 확인하는 주소다.

업무 API는 공통 인증이 연결될 때 `x-actor-id` 헤더를 인증 세션의 사용자 ID로 설정해야 한다. 현재 저장소에는 실제 인증 미들웨어가 없으므로, 이 헤더를 신뢰하는 실행 방식은 로컬 데모용이다. 권한은 DB 패키지의 기능 권한을 통과한다.

## 강연

```text
GET    /api/lectures?q=&status=&from=YYYY-MM-DD&to=YYYY-MM-DD
GET    /api/lectures/options                      프로그램·마일리지 기준 목록
GET    /api/public/lectures/:id                   공개 모집 정보 (로그인 불필요)
GET    /api/admin/lecture-logs?lectureId=1        마스터관리자 전용 변경 로그
POST   /api/lectures
GET    /api/lectures/:id
PATCH  /api/lectures/:id
POST   /api/lectures/:id/professor                 {"professorId":1,"userId":123}
POST   /api/lectures/:id/open
POST   /api/lectures/:id/start-attendance
POST   /api/lectures/:id/cancel
POST   /api/lectures/:id/registrations/import       {"csv":"student_id\n1"}
POST   /api/lectures/:id/registrations              일반 참가자는 이름·연락처, 학생은 인증 사용자 ID 필요
GET    /api/lectures/:id/registrations
GET    /api/lectures/:id/registrations?format=csv
POST   /api/lectures/:id/qr                         {"ttlMinutes":15}
PATCH  /api/lectures/:id/qr/:tokenId                {"active":false}
POST   /api/lectures/:id/check-in                   {"token":"...","participantName":"이름","contactInfo":"연락처"} (일반 참가자)
POST   /api/lectures/:id/check-in                   {"token":"...","studentId":42} (x-actor-id 인증, 미신청 학생은 검토 대기)
GET    /api/lectures/:id/attendance
POST   /api/lectures/:id/attendance/:attendanceId/review {"action":"CONFIRMED","reason":"확인"}
POST   /api/lectures/:id/confirm-attendance
POST   /api/lectures/:id/create-mileage             {"studentId":1} (생략 시 일괄)
GET    /api/lectures/:id/mileage                    확정 출석 학생의 적립 처리 목록
GET    /api/lectures/:id/mileage/history?studentId=1
POST   /api/mileage-applications/:id/revoke         {"reason":"정정 사유"}
```

강연 생성 본문은 `programId`, `title`, `lecturerName`, `location`, `lectureStartAt`, `lectureEndAt`, `capacity`, 선택값 `mileageStandardId`를 받는다. QR 원문은 발급 응답에서 한 번만 반환하며 DB에는 해시만 보관한다. CSV는 UTF-8이며 `student_id` 또는 `participant_name,name`과 `contact_info,contact` 열을 사용한다.
QR 발급 응답에는 실제 스캔 가능한 QR 이미지와 체크인 링크가 포함된다. 일반 참가자는 QR 링크에서 이름과 신청 연락처를 입력한다. 학생은 학교 인증을 통해 얻은 actor ID와 학생 ID로 체크인 API를 호출해야 한다.

## 만족도

```text
GET    /api/surveys
POST   /api/surveys                                {"programId":1,"lectureId":1,"name":"강연 만족도","startDate":"2026-12-01","endDate":"2026-12-31"}
POST   /api/surveys/:id/status                     {"status":"OPEN|CLOSED","reason":"..."}
POST   /api/surveys/:id/copy                      {"name":"복사본"}
GET    /api/surveys/:id/results
GET    /api/surveys/:id/results?format=csv
```

조사 생성·상태 변경·문항 관리·학생 응답은 기존 `SATISFACTION_WORKFLOW`를 사용한다. 일반 참가자는 `prototype/lecture-registration.html` 공개 폼에서 신청하고, 학생 신청·출석은 공통 인증 사용자 ID를 API 헤더에 연결해야 한다.

## 예산 조회

```text
GET /api/budget/items?projectId=1
GET /api/budget/items/:projectBudgetId/transactions?type=ALL&status=ALL&from=2026-11-01&to=2026-11-30&q=강사
```
