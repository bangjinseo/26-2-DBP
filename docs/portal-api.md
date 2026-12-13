# PBL4 포털 API 명세

기본 경로 `/api`. JSON 요청·응답, 날짜는 ISO 문자열, Oracle 조회 결과의 필드는 기존 DB와 같은 대문자다. 사용자 객체만 `{userId, loginId, role, studentId, permissions}` 형태다. 비밀번호·토큰은 응답 사용자 객체에 포함하지 않는다.

변경 요청은 `Content-Type: application/json`, `Origin: APP_ORIGIN`이 필수다. 쿠키는 `__Host-portal`(15분), `__Host-portal-refresh`(최대 7일)를 사용하며 항상 HttpOnly, Secure, SameSite=Strict, Path=/다. refresh는 두 토큰을 교체하지만 DB의 7일 절대 만료는 연장하지 않는다. 로그아웃, 비밀번호 변경·재설정, 상태·역할 변경 시 세션을 폐기한다.

목록: `page`는 1부터, 페이지당 25건, 응답 `{items:[],hasNext:boolean}`. 전체 건수와 현재 페이지 건수를 혼동하지 않는다. 기타 생성 성공은 201 `{id}` 또는 `{message}`, 수정 성공은 200 `{message}`. 실패는 `{error:string}`. 400 입력 오류, 401 미인증/로그인 불가, 403 권한·Origin 불일치, 404 대상 없음, 409 중복/상태 충돌, 429 요청 제한, 503 메일 설정 없음. 내부 SQL·바인드·스택은 응답하지 않는다.

## 인증

| Method / 경로 | 요청 body | 응답 / 규칙 |
|---|---|---|
| POST /auth/register | loginId, password, email, displayName, role, studentNo(STUDENT만) | role은 ADMIN/PROFESSOR/STUDENT. STUDENT는 기존 학번 필수, 승인 시 해당 STUDENT.user_id를 새 계정으로 교체. USER_ACCOUNT PENDING + SIGNUP_REQUEST 생성. MASTER 공개 생성 금지 |
| POST /auth/login | loginId, password | `{user}`, 쿠키 발급. ACTIVE/is_active=Y/활성 역할 필요. 실패 5회면 15분 잠금 |
| POST /auth/logout | `{}` | 해당 세션 폐기, 쿠키 삭제. 만료된 access도 refresh로 세션 폐기 가능 |
| POST /auth/refresh | `{}` | refresh 쿠키 필요, `{user}` 및 새 쿠키 |
| GET /auth/me | 없음 | `{user}` 및 DB에서 최신 기능권한 조회 |
| POST /auth/change-password | oldPassword, newPassword | 인증 필요. 모든 기존 세션·reset token 폐기, 다시 로그인 |
| POST /auth/forgot-password | email | 존재 여부를 드러내지 않는 동일 응답. SMTP 없으면 503. 30분 단일 사용 링크 발송 |
| POST /auth/reset-password | token, newPassword | token의 SHA-256 해시로 검증. 단일 사용·만료·활성 상태 검사 |

비밀번호는 bcrypt cost 12, 최소 12자/UTF-8 최대 72바이트. 기존 가상 해시는 인증 불가. 원문 비밀번호의 앞뒤 공백을 임의로 제거하지 않는다. 로그인 실패 횟수·이력은 인증 실패에도 커밋한다. 인증 시도는 IP당 15분 30회, 전체 API는 IP당 분당 180회 제한한다. 기본 배포는 단일 API 프로세스다. 다중 인스턴스에서는 공유 rate-limit 저장소를 연결해야 한다.

학생은 기존 STUDENT.user_id 연결 계정을 운영자 CLI로 활성화한다. 공개 가입에서 학번만으로 기존 학생 계정을 가져갈 수 있는 경로를 제공하지 않는다. PROFESSOR에는 초기 학생/TOPCIT 권한을 주지 않는다. 다른 도메인의 담당자가 합의한 권한을 별도 마이그레이션으로 부여한다.

## 계정 관리

모두 MASTER 역할 + USER_MANAGE 기능권한 필요.

| Method / 경로 | query 또는 body | 처리 |
|---|---|---|
| GET /admin/signup-requests | page, status? (PENDING/APPROVED/REJECTED) | 가입 신청 목록 |
| PATCH /admin/signup-requests/:id/approve | reason | PENDING만 승인, 계정 ACTIVE, 공통로그 |
| PATCH /admin/signup-requests/:id/reject | reason | PENDING만 반려, 계정 REJECTED, 공통로그 |
| GET /admin/users | page, q? | 아이디·이메일 검색, 해시와 토큰 제외 |
| PATCH /admin/users/:id/status | status (ACTIVE/SUSPENDED), reason | 승인 대기·반려 계정 우회 활성화 금지, 세션 폐기 |
| PATCH /admin/users/:id/role | role (ADMIN/PROFESSOR), reason | role_id/user_type 함께 갱신, 세션 폐기 |

본인과 모든 MASTER 계정은 이 관리 API로 정지·강등할 수 없다. MASTER 생성은 운영자 CLI만 사용한다. STUDENT 역할 전환은 학생 연결 보호를 위해 제공하지 않는다. 계정·가입요청·CHANGE_LOG는 동일 트랜잭션이다.

## 학생

학생 읽기: STUDENT + STUDENT_SELF_READ + 본인 소유. 관리자 읽기: ADMIN/MASTER + STUDENT_MANAGE. 본인 권한을 가진 관리자가 전체 학생을 조회하는 것으로 확대하지 않는다.

| Method / 경로 | query 또는 body | 권한 / 응답 |
|---|---|---|
| GET /students | page, q? (이름/학번) | 본인/관리 범위 목록 |
| GET /students/codes | 없음 | `{statuses,departments}` 활성 기준정보 |
| GET /students/:id | 없음 | `{student,history}`; 다른 학생 조회는 404 |
| POST /students/:id/change-requests | mobilePhone?, email?, smsYn? (Y/N) | STUDENT_CHANGE_REQUEST + 본인. 직전 14일 동안 접수한 요청이 2건이면 429 |
| GET /students/change-requests | 학생은 `view=progress&page=1` 선택 가능. 관리자는 page, status? | 학생 기본 조회는 최신 본인 요청의 `REQUEST_STATUS`만 반환. 진행 화면은 `{latest,items,hasNext}`로 최신 요청과 본인의 이전 이력을 반환. 관리자는 이력 목록 조회 |
| GET /students/change-requests/:id | 없음 | ADMIN/MASTER + STUDENT_MANAGE_READ. `{request,items}` 요청 상세 전후 값 |
| PATCH /students/change-requests/:id | action (APPROVED/REJECTED), reason | ADMIN/MASTER + STUDENT_MANAGE |
| PATCH /students/:id/status | status (학적코드), reason | ADMIN/MASTER + STUDENT_MANAGE |

학생 진행 화면은 신청 일자, 변경 항목 코드, 처리 상태를 받는다. 최신 요청이 반려된 경우에만 기록된 반려 사유를 함께 받는다.

변경은 기존 STUDENT_TOPCIT_WORKFLOW 프로시저를 호출한다. NULL/빈 입력은 기존 패키지 계약대로 ‘변경하지 않음’이며 연락처 삭제 API가 아니다. 학생정보 이메일은 100자 제한이다. 계정 복구용 USER_ACCOUNT.email과 학생 연락용 STUDENT.email은 서로 다른 용도다. 변경 요청은 연락처·학생 이메일·SMS만 지원한다. 승인 시 오래된 값 덮어쓰기·재처리·동일 상태 변경을 기존 패키지가 차단한다.

## TOPCIT

학생 읽기: STUDENT + TOPCIT_SELF_READ + 본인 소유. 관리자 읽기: ADMIN/MASTER + TOPCIT_MANAGE. 쓰기: ADMIN/MASTER + TOPCIT_MANAGE.

| Method / 경로 | query 또는 body | 처리 |
|---|---|---|
| GET /topcit/rounds | page | 시험일 최신순 회차 목록 |
| POST /topcit/rounds | name, examDate (YYYY-MM-DD) | 기존 create_topcit_round 호출 |
| GET /topcit/scores | page, roundId?, departmentId?, grade? | 본인/관리 범위 점수와 이전 점수·변화 |
| POST /topcit/scores | studentId, roundId, score, remark | 기존 register_topcit_score 호출 |
| PATCH /topcit/scores/:id | score, remark | 기존 update_topcit_score 호출 |
| GET /topcit/summary | page, roundId?, departmentId?, grade? | 관리자 전용 회차·학과·학년별 인원/평균/최소/최대 |

score는 JSON number의 0~1000 정수만 허용한다. 소수·문자열·범위 초과는 400, 동일 학생·회차 중복은 기존 UNIQUE 제약으로 409. 집계 학과·학년은 현재 STUDENT 값 기준이다. 업무와 공통로그는 커밋을 분리하지 않는다.

## 팀원 API 확장

`api/src/app.mjs`의 라우터 구성, `security.mjs`의 authenticated/permit/staff/master, `db.mjs`의 transaction/rows/one/audit를 재사용한다. 패키지 actor에는 req.user.userId만 전달한다. SQL은 고정문 + 바인드를 사용한다. 요청 body, Cookie 헤더, 비밀번호·토큰 또는 바인드 전체를 로그로 출력하지 않는다. 예외가 나면 transaction은 rollback 및 close를 보장한다.

HTTPS 프록시와 API는 같은 Origin으로 서비스한다. API는 loopback에만 bind한다. 외부 reverse proxy를 추가한다면 proxy IP 신뢰 및 공유 rate-limit 정책을 별도 설정해야 한다. Oracle 스키마 비밀번호는 서버에서만 읽고 브라우저 VITE_ 환경변수에 넣지 않는다.
