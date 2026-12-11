import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type FormEvent,
} from "react";

export type User = {
  userId: number;
  loginId: string;
  role: string;
  permissions: string[];
  studentId: number | null;
};
export const UserContext = createContext<User | null>(null);
export function PermissionGuard({
  anyOf,
  children,
  fallback = null,
}: {
  anyOf: string[];
  children: ReactNode;
  fallback?: ReactNode;
}) {
  const user = useContext(UserContext);
  return user && anyOf.some((p) => user.permissions.includes(p))
    ? children
    : fallback;
}
export function Sidebar({
  items,
  active,
  onSelect,
}: {
  items: { id: string; label: string; permissions?: string[] }[];
  active: string;
  onSelect: (id: string) => void;
}) {
  const user = useContext(UserContext);
  return (
    <nav aria-label="주 메뉴">
      {items
        .filter(
          (i) =>
            !i.permissions ||
            i.permissions.some((p) => user?.permissions.includes(p)),
        )
        .map((i) => (
          <button
            key={i.id}
            aria-current={active === i.id ? "page" : undefined}
            onClick={() => onSelect(i.id)}
          >
            {i.label}
          </button>
        ))}
    </nav>
  );
}
export function AppLayout({
  sidebar,
  children,
  actions,
}: {
  sidebar: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <>
      <header className="app-header">
  <div className="app-brand">
    <img
      src="/logo.svg"
      alt="국립공주대학교 SW중심대학사업단"
      className="app-logo"
    />
  </div>
  <div>{actions}</div>
</header>
      <div className="app-body">
        <aside>{sidebar}</aside>
        <main id="main-content">{children}</main>
      </div>
    </>
  );
}
export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions}
    </div>
  );
}
export function SearchPanel({
  children,
  onSearch,
}: {
  children: ReactNode;
  onSearch: (e: FormEvent) => void;
}) {
  return (
    <form className="search-panel" onSubmit={onSearch}>
      {children}
      <button type="submit">검색</button>
    </form>
  );
}
export function ActionToolbar({ children }: { children: ReactNode }) {
  return <div className="action-toolbar">{children}</div>;
}
export type Column<T> = {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
};
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  caption = "조회 결과",
  selectedKeys,
  onSelectionChange,
}: {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string | number;
  caption?: string;
  selectedKeys?: Set<string | number>;
  onSelectionChange?: (keys: Set<string | number>) => void;
}) {
  const selectable = selectedKeys !== undefined && onSelectionChange;
  const keys = rows.map(rowKey);
  const allSelected = keys.length > 0 && keys.every((key) => selectedKeys?.has(key));
  function toggle(key: string | number, checked: boolean) {
    if (!selectedKeys || !onSelectionChange) return;
    const next = new Set(selectedKeys);
    checked ? next.add(key) : next.delete(key);
    onSelectionChange(next);
  }
  return rows.length ? (
    <div className="table-scroll">
      <table>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {selectable && (
              <th scope="col">
                <input
                  type="checkbox"
                  aria-label="현재 목록 전체 선택"
                  checked={allSelected}
                  onChange={(event) => {
                    const next = new Set(selectedKeys);
                    keys.forEach((key) => event.target.checked ? next.add(key) : next.delete(key));
                    onSelectionChange(next);
                  }}
                />
              </th>
            )}
            {columns.map((c) => (
              <th scope="col" key={c.key}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={rowKey(r)}>
              {selectable && (
                <td>
                  <input
                    type="checkbox"
                    aria-label={`${rowKey(r)} 선택`}
                    checked={selectedKeys!.has(rowKey(r))}
                    onChange={(event) => toggle(rowKey(r), event.target.checked)}
                  />
                </td>
              )}
              {columns.map((c) => (
                <td key={c.key}>{c.render(r)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : (
    <EmptyState />
  );
}
export function Tabs({
  items,
  active,
  onChange,
}: {
  items: { id: string; label: string }[];
  active: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="tabs" role="tablist">
      {items.map((t, i) => (
        <button
          role="tab"
          aria-selected={active === t.id}
          tabIndex={active === t.id ? 0 : -1}
          key={t.id}
          onClick={() => onChange(t.id)}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
              const n =
                (i + (e.key === "ArrowRight" ? 1 : -1) + items.length) %
                items.length;
              onChange(items[n].id);
              (
                e.currentTarget.parentElement?.children[n] as HTMLElement
              ).focus();
            }
          }}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}
function Dialog({
  open,
  title,
  onClose,
  children,
  drawer = false,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  drawer?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current;
    if (open && !d?.open) d?.showModal();
    if (!open && d?.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className={drawer ? "drawer" : "modal"}
      aria-labelledby={id}
      onCancel={onClose}
    >
      <header>
        <h2 id={id}>{title}</h2>
        <button onClick={onClose} aria-label="닫기">
          닫기
        </button>
      </header>
      {children}
    </dialog>
  );
}
export const Modal = Dialog;
export function Drawer(props: Parameters<typeof Dialog>[0]) {
  return <Dialog {...props} drawer />;
}
export function ConfirmDialog({
  open,
  title,
  children,
  onConfirm,
  onClose,
  busy = false,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  onConfirm: () => void;
  onClose: () => void;
  busy?: boolean;
}) {
  return (
    <Modal open={open} title={title} onClose={onClose}>
      {children}
      <footer>
        <button disabled={busy} onClick={onClose}>
          취소
        </button>
        <button disabled={busy} onClick={onConfirm}>
          확인
        </button>
      </footer>
    </Modal>
  );
}
export function Pagination({
  page,
  hasNext,
  onChange,
}: {
  page: number;
  hasNext: boolean;
  onChange: (page: number) => void;
}) {
  return (
    <div className="pagination">
      <button disabled={page <= 1} onClick={() => onChange(page - 1)}>
        이전
      </button>
      <span>{page} 페이지</span>
      <button disabled={!hasNext} onClick={() => onChange(page + 1)}>
        다음
      </button>
    </div>
  );
}
export function EmptyState({
  message = "조회 결과가 없습니다.",
}: {
  message?: string;
}) {
  return <p className="state">{message}</p>;
}
export function LoadingState() {
  return (
    <p className="state" role="status">
      불러오는 중입니다.
    </p>
  );
}
export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="error" role="alert">
      {message}
      {onRetry && <button onClick={onRetry}>다시 시도</button>}
    </div>
  );
}
const ToastContext = createContext<(message: string) => void>(() => {});
export const useToast = () => useContext(ToastContext);
export function Toast({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (message) {
      const t = setTimeout(() => setMessage(""), 4500);
      return () => clearTimeout(t);
    }
  }, [message]);
  return (
    <ToastContext.Provider value={setMessage}>
      {children}
      <div role="status" aria-live="polite" className={message ? "toast" : ""}>
        {message}
      </div>
    </ToastContext.Provider>
  );
}
