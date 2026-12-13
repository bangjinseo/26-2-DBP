# 통합 포털 운영 배포 점검

## 구성

- `web/dist`는 HTTPS 웹 서버에서 제공한다.
- 동일한 HTTPS Origin의 `/api`를 loopback `127.0.0.1:8788`로 reverse proxy한다.
- API 프로세스를 인터넷에 직접 노출하지 않는다.
- `APP_ORIGIN`은 포트까지 포함한 실제 브라우저 Origin과 정확히 일치시킨다.
- `PUBLIC_APP_BASE`는 휴대전화에서 접근 가능한 HTTPS 웹 주소로 설정한다. 강연 참가 신청과 QR 출석 링크에 사용된다.

예시 환경변수 이름만 저장소에 두고 실제 값은 운영 비밀 저장소에서 주입한다.

```text
DB_USER
DB_PASSWORD
DB_CONNECT_STRING
PORT=8788
APP_ORIGIN=https://portal.example.ac.kr
PUBLIC_APP_BASE=https://portal.example.ac.kr
SMTP_HOST
SMTP_PORT
SMTP_USER
SMTP_PASSWORD
SMTP_FROM
```

`.env`, Oracle 비밀번호, SMTP 비밀번호, 쿠키값과 QR 원문 토큰은 Git·브라우저 로그·서버 요청 로그에 남기지 않는다.

## 배포 순서

1. Oracle 백업과 적용 대상 스키마를 확인한다.
2. 운영 데이터 삭제 없이 필요한 마이그레이션만 순서대로 적용하고 `USER_ERRORS`를 확인한다.
3. `npm ci --prefix api`, `npm ci --prefix web`, `npm run build --prefix web`을 실행한다.
4. API를 loopback 8788에서 실행하고 `GET /api/health`가 Oracle 연결과 함께 성공하는지 확인한다.
5. HTTPS 웹 서버에 `web/dist`를 배치하고 `/api`를 8788로 전달한다.
6. 브라우저 로그인·refresh·로그아웃과 역할별 접근을 확인한다.
7. 외부 휴대전화에서 공개 참가 신청 링크와 QR 출석 링크를 확인한다.

reverse proxy는 요청의 원래 `Origin`을 유지해야 한다. API와 웹을 서로 다른 Origin으로 공개하거나 Secure 쿠키를 해제하지 않는다. 다중 API 인스턴스를 운영할 경우 현재 메모리 기반 rate-limit 저장소를 공유 저장소로 교체한 뒤 확장한다.

## 예산 시뮬레이션 예약 한도 적용

예산 운영 구조와 `BUDGET_CASHFLOW_WORKFLOW` 스펙이 이미 설치된 스키마에서는 별도 배포 세션으로 [14번 마이그레이션](../sql/14_budget_simulation_reservation_migration.sql)을 실행한다.

```sql
@sql/14_budget_simulation_reservation_migration.sql
SELECT name, type, line, position, text FROM user_errors ORDER BY name, type, sequence;
SELECT object_name, object_type FROM user_objects WHERE status = 'INVALID';
```

14번은 기존 스펙을 확인하고 패키지 본문만 교체한다. 본문 컴파일 오류가 있으면 오류를 표시하고 실행을 중단한다. 두 조회 결과가 모두 0건인지 확인한 뒤 배포를 계속한다. Oracle DDL은 암묵적으로 커밋되므로 적용 전에 현재 패키지 본문을 보관하고 배포 세션의 미완료 트랜잭션을 정리한다.

빈 실습 스키마에서는 `sql/run_demo.sql`이 10번을 통해 같은 본문을 설치한다. 테이블 변경과 실습 데이터가 포함된 초기화 및 테스트 스크립트는 전용 검증 스키마에서 사용한다.

## 확인 목록

- 브라우저 주소와 `APP_ORIGIN`이 정확히 일치함
- 인증 쿠키가 HttpOnly·Secure·SameSite=Strict·Path=/로 발급됨
- API 8788이 외부 인터페이스에 노출되지 않음
- `/api/health`와 Oracle 업무 패키지가 정상임
- 비밀번호 재설정 메일의 HTTPS 링크가 실제 포털을 가리킴
- QR에 포함된 주소가 localhost가 아닌 `PUBLIC_APP_BASE`임
- 모바일에서 예산 표가 문서 폭을 확장하지 않고 인라인 상세를 내부 스크롤로 조회할 수 있음
- 운영 로그에 요청 body, Cookie, DB bind, 비밀번호와 토큰이 출력되지 않음

운영 HTTPS 서버와 외부 단말이 없는 개발 환경에서는 외부 QR·메일·실제 접근성 검증을 완료로 기록하지 않는다.
