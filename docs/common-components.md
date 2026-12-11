# 공통 UI 사용 계약

`web/src/components/index.tsx`에서 모든 공통 컴포넌트를 가져온다. 스타일은 `web/src/styles.css`를 한 번 불러온다. 별도 UI 라이브러리는 필요 없다.

| 컴포넌트 | 주요 props / 사용법 |
|---|---|
| AppLayout | sidebar, actions, children. 앱 전체에서 한 번 사용 |
| Sidebar | groups: {id,label,icon,items:{id,label,permissions?}[]}[], active, onSelect. 대분류 아코디언(aria-expanded), 권한 없는 하위 메뉴·빈 대분류 숨김, 선택 페이지의 대분류 자동 펼침 |
| PageHeader | title, description?, actions? |
| SearchPanel | onSearch(FormEvent), children. 검색 입력에 label 필수 |
| ActionToolbar | children. 등록/수정 버튼과 조회 건수 |
| DataTable<T> | columns: {key,header,render}[], rows, rowKey, caption? |
| Tabs | items: {id,label}[], active, onChange. 좌우 키 지원 |
| Drawer / Modal | open, title, onClose, children. native dialog의 포커스 가두기·복원, Escape 지원 |
| ConfirmDialog | open, title, onConfirm, onClose, busy?, children |
| Pagination | page(1부터), hasNext, onChange |
| Toast | 앱 루트를 감싼 뒤 useToast()(메시지) 사용 |
| EmptyState | message? |
| LoadingState | 조회 중 표시 |
| ErrorState | message, onRetry? |
| PermissionGuard | anyOf: 기능코드[], fallback?, children. UserContext 필요 |

```tsx
import {PageHeader, SearchPanel, ActionToolbar, DataTable, PermissionGuard} from './components';
// UserContext는 App에서 /api/auth/me 결과로 제공한다.
<>
  <PageHeader title="업무 목록" />
  <SearchPanel onSearch={e => {e.preventDefault(); reload();}}>
    <label>검색어<input value={q} onChange={e=>setQ(e.target.value)} /></label>
  </SearchPanel>
  <ActionToolbar><PermissionGuard anyOf={['YOUR_PERMISSION']}>
    <button onClick={openCreate}>등록</button>
  </PermissionGuard></ActionToolbar>
  <DataTable rows={rows} rowKey={r=>r.ID}
    columns={[{key:'name',header:'이름',render:r=>r.NAME}]} />
</>
```

화면 순서는 제목 → 검색 → 작업 도구 → 표 → 상세 Drawer로 통일한다. 카드·칩·이모지는 사용하지 않는다. 색상은 오류와 중요한 경고에 제한한다. 상세 버튼은 키보드로 접근 가능하게 둔다.

API 호출은 `web/src/api.ts`의 `request`를 재사용한다. HttpOnly 쿠키를 자동 전송하고 만료 시 refresh를 한 번 수행한다. localStorage에 인증 정보를 저장하지 않는다. 메뉴 숨김은 보안 경계가 아니므로 서버에서도 세션과 기능권한을 검사한다. 다른 도메인은 별도 Express Router에 구현해 `api/src/app.mjs`에 연결하고 `authenticated`, `permit` 미들웨어를 재사용한다. actor ID를 요청에서 읽지 않는다.
