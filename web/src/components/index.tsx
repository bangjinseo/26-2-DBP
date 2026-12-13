import { HelpTooltip } from "./Guidance";
import { alignment, useColumnLayout, type Sizing } from "./columnLayout";
import {
  createContext,
  Fragment,
  useContext,
  useEffect, useLayoutEffect,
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
export type MenuItem = { id: string; label: string; permissions?: string[] };
export type MenuGroup = {
  id: string;
  label: string;
  icon: "student" | "budget" | "program" | "system";
  items: MenuItem[];
};
const menuIcons: Record<MenuGroup["icon"], ReactNode> = {
  student: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="8" r="4" />
      <path d="M4.5 20.5c0-3.8 3.4-6 7.5-6s7.5 2.2 7.5 6" />
    </svg>
  ),
  budget: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="6" width="18" height="13" rx="2" />
      <path d="M3 10.5h18" />
      <path d="M7 15h4" />
    </svg>
  ),
  program: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M8 3v4M16 3v4M3 10h18" />
    </svg>
  ),
  system: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 7h10M18 7h2M4 17h2M10 17h10M4 12h16" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="8" cy="17" r="2" />
    </svg>
  ),
};
const chevron = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M9 6l6 6-6 6" />
  </svg>
);
export function Sidebar({
  groups,
  active,
  onSelect,
}: {
  groups: MenuGroup[];
  active: string;
  onSelect: (id: string) => void;
}) {
  const user = useContext(UserContext);
  // Collapsed-by-exception: unlisted groups start expanded, and toggles the
  // user made are kept when the active page changes.
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  useEffect(() => {
    const owner = groups.find((g) => g.items.some((i) => i.id === active));
    if (owner)
      setCollapsed((c) => (c[owner.id] ? { ...c, [owner.id]: false } : c));
  }, [groups, active]);
  const visible = groups
    .map((g) => ({
      ...g,
      items: g.items.filter(
        (i) =>
          !i.permissions ||
          i.permissions.some((p) => user?.permissions.includes(p)),
      ),
    }))
    .filter((g) => g.items.length > 0);
  return (
    <nav aria-label="주 메뉴">
      {visible.map((g) => {
        const open = !collapsed[g.id];
        return (
          <section className="menu-group" key={g.id}>
            <button
              type="button"
              className="menu-group-toggle"
              aria-expanded={open}
              aria-controls={`menu-${g.id}`}
              onClick={() =>
                setCollapsed((c) => ({ ...c, [g.id]: !c[g.id] }))
              }
            >
              <span className="menu-icon" aria-hidden="true">
                {menuIcons[g.icon]}
              </span>
              <span className="menu-group-label">{g.label}</span>
              <span
                className={open ? "menu-chevron open" : "menu-chevron"}
                aria-hidden="true"
              >
                {chevron}
              </span>
            </button>
            <ul id={`menu-${g.id}`} className="menu-items" hidden={!open}>
              {g.items.map((i) => (
                <li key={i.id}>
                  <button
                    type="button"
                    aria-current={active === i.id ? "page" : undefined}
                    onClick={() => onSelect(i.id)}
                  >
                    {i.label}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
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
  const [collapsed, setCollapsed] = useState(false);
  const menuLabel = collapsed ? "메뉴 열기" : "메뉴 접기";
  return (
    <>
      <header className="app-header">
        <strong className="brand">
          <button
            type="button"
            className="nav-switch"
            aria-label={menuLabel}
            aria-controls="portal-nav"
            aria-expanded={!collapsed}
            title={menuLabel}
            onClick={() => setCollapsed((isCollapsed) => !isCollapsed)}
          >
            <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M3 6h18M3 12h18M3 18h18" />
            </svg>
          </button>
          <img src="/kongju-logo.jpg" alt="국립공주대학교" />
          SW중심대학 통합 운영 포털
        </strong>
        <div>{actions}</div>
      </header>
      <div className="app-body">
        <aside id="portal-nav" hidden={collapsed}>{sidebar}</aside>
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
  description?: ReactNode;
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
  onClear,
  active,
}: {
  children: ReactNode;
  onSearch: (e: FormEvent) => void;
  onClear?: () => void;
  active?: boolean;
}) {
  return (
    <form className="search-panel" onSubmit={onSearch}>
      {children}
      <button type="submit">검색</button>
      {onClear && <button type="button" onClick={e=>{e.currentTarget.form?.reset();onClear()}}>조건 초기화</button>}
      {active && <strong className="filter-notice">검색 조건 적용 중</strong>}
    </form>
  );
}
export function ActionToolbar({ children }: { children: ReactNode }) {
  return <div className="action-toolbar">{children}</div>;
}
export const TableScope = createContext("portal");
export type Column<T> = Sizing & {
  help?:string;
  render: (row: T) => ReactNode;
};
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  caption = "조회 결과",
  selectedKeys,
  onSelectionChange,
  expandedKey,
  renderExpandedRow,
}: {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string | number;
  caption?: string;
  selectedKeys?: Set<string | number>;
  onSelectionChange?: (keys: Set<string | number>) => void;
  expandedKey?: string | number | null;
  renderExpandedRow?: (row: T) => ReactNode;
}) {
  const selectable = selectedKeys !== undefined && onSelectionChange;
  const layout=useColumnLayout(columns,!!selectable,useContext(TableScope)+":"+caption,rows);
  const keys = rows.map(rowKey);
  const allSelected = keys.length > 0 && keys.every((key) => selectedKeys?.has(key));
  function toggle(key: string | number, checked: boolean) {
    if (!selectedKeys || !onSelectionChange) return;
    const next = new Set(selectedKeys);
    checked ? next.add(key) : next.delete(key);
    onSelectionChange(next);
  }
  return rows.length ? (
    <div className="table-scroll" ref={layout.ref}>
      {!layout.stacked && layout.custom && <button type="button" className="reset-widths" onClick={layout.reset}>열 너비 초기화</button>}
      {layout.guide!==null && <span aria-hidden="true" className="column-guide" style={{left:layout.guide}}/>}
      <table className={layout.stacked?"stacked":undefined}>
        <caption className="sr-only">{caption}</caption>
        {!layout.stacked && <colgroup>
          {selectable && <col style={{width:40}}/>}
          {columns.map((c,i)=><col key={c.key} style={{width:layout.widths[i]}}/>)}
        </colgroup>}
        <thead>
          <tr>
            {selectable && (
              <th className="selection" scope="col"><span>전체 선택</span>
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
            {columns.map((c,i) => (
              <th scope="col" key={c.key} data-align={alignment(c)}>
                {c.header}{!layout.stacked&&<HelpTooltip term={c.help??c.header}/>}{layout.handle(i)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const key = rowKey(r);
            return <Fragment key={key}>
            <tr className={selectedKeys?.has(key)?"selected":undefined}>
              {selectable && (
                <td className="selection" data-label="선택">
                  <input
                    type="checkbox"
                    aria-label={`${key} 선택`}
                    checked={selectedKeys!.has(key)}
                    onChange={(event) => toggle(key, event.target.checked)}
                  />
                </td>
              )}
              {columns.map((c) => (
                <td key={c.key} data-align={alignment(c)}>{layout.stacked&&<span className="cell-label">{c.header}<HelpTooltip term={c.help??c.header}/></span>}<div className="cell-content">{c.render(r)}</div></td>
              ))}
            </tr>
            {expandedKey === key && renderExpandedRow && (
              <tr className="expanded-table-row">
                <td colSpan={columns.length + (selectable ? 1 : 0)}>{renderExpandedRow(r)}</td>
              </tr>
            )}
            </Fragment>;
          })}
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
  variant = "underline",
}: {
  items: { id: string; label: string }[];
  active: string;
  onChange: (id: string) => void;
  variant?: "underline" | "text";
}) {
  return (
    <div className={variant === "text" ? "tabs tabs-text" : "tabs"} role="tablist">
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
  useLayoutEffect(() => {
    const d = ref.current;
    if (open && !d?.open) d?.showModal();
    if (!open && d?.open) d.close();
    return () => { if (d?.open) d.close(); };
  }, [open]);
  return (
    <dialog
      ref={ref}
      className={drawer ? "drawer" : "modal"}
      aria-labelledby={id}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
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
