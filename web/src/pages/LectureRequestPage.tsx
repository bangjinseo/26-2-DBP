import {HelpTooltip,won,dateText} from "../components/Guidance";
import { useEffect, useState, Fragment } from "react";
import { request, mutate } from "../api";
import {
  PageHeader,
  SearchPanel,
  ActionToolbar,
  DataTable,
  Tabs,
  Drawer,
  Modal,
  ConfirmDialog,
  PermissionGuard,
  ErrorState,
  LoadingState,
  useToast,
  type Column,
} from "../components";
import { LectureDetail } from "./ProfessorDashboardPage";

const states = {
  DRAFT: "임시저장",
  PENDING: "승인 대기",
  APPROVED: "승인 완료",
  REJECTED: "반려",
  CANCELLED: "취소",
};
const actions: Record<string, string> = {
  CREATE: "작성",
  EDIT: "수정",
  SUBMIT: "신청",
  RESUBMIT: "재신청",
  APPROVE: "승인",
  REJECT: "반려",
  CANCEL: "취소",
};
type Budget = {
  PROJECT_BUDGET_ID: number;
  PROJECT_NAME: string;
  BUDGET_NAME: string;
  AVAILABLE_AMOUNT: number;
};
type Profile = { PROFESSOR_NAME: string; AFFILIATION: string | null };
type Program = { PROGRAM_ID: number; PROGRAM_NAME: string };
type ProgramType = { CATEGORY_CODE: string; CATEGORY_NAME: string };
type Item = Profile &
  Partial<Budget> &
  Partial<Program> & {
    REQUEST_ID: number;
    TITLE: string;
    LECTURER_NAME: string | null;
    LOCATION: string | null;
    DESCRIPTION: string | null;
    START_INPUT: string | null;
    END_INPUT: string | null;
    CAPACITY: number | null;
    REQUESTED_AMOUNT: number;
    BUDGET_PURPOSE: string | null;
    NOTES: string | null;
    SUBMITTED_AT: string | null;
    STATUS: keyof typeof states;
    REVISION: number;
    LECTURE_ID: number | null;
    REJECTION_REASON: string | null;
    OPERATING_MODE: "EXISTING" | "INDEPENDENT";
    PROGRAM_CATEGORY_CODE: string | null;
    PROGRAM_CATEGORY_NAME: string | null;
  };
type List = {
  professor: Profile | null;
  budgets: Budget[];
  programs: Program[];
  programTypes: ProgramType[];
  items: Item[];
  pending: number | null;
};
type Detail = {
  item: Item;
  events: { ACTION_TYPE: string; ACTED_AT: string; REASON: string | null }[];
};
type Operation = "approve" | "reject" | "cancel" | "submit" | "resubmit";
type Payload = Record<string, unknown>;
const money=(n?:number)=>n==null?"—":won(n);
const stamp=(v:string|null)=>dateText(v,true);
const when=(s:string|null)=>s?.replaceAll("-",".").replace("T"," ")||"—";
const warning =
  "요청액이 가용 예산을 초과합니다. 승인해도 예산은 차감되지 않습니다.";

function Editor({
  list,
  item,
  busy,
  error,
  onSave,
  onClose,
}: {
  list: List;
  item?: Item;
  busy: boolean;
  error: string;
  onSave: (body: Payload) => void;
  onClose: () => void;
}) {
  const [amount, setAmount] = useState(String(item?.REQUESTED_AMOUNT ?? 0));
  const [budget, setBudget] = useState(String(item?.PROJECT_BUDGET_ID ?? ""));
  const [operatingMode, setOperatingMode] = useState<"EXISTING" | "INDEPENDENT">(item?.OPERATING_MODE ?? "EXISTING");
  const selected = list.budgets.find(
    (b) => b.PROJECT_BUDGET_ID === Number(budget),
  );
  const pending = item?.STATUS === "PENDING";
  return (
    <Modal open title={item ? "신청 수정" : "강연 개설 신청"} onClose={onClose}>
      <form
        className="form-stack"
        onSubmit={(e) => {
          e.preventDefault();
          const data = Object.fromEntries(new FormData(e.currentTarget));
          const submit =
            (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") ===
            "submit";
          onSave({
            ...data,
            revision: item?.REVISION,
            operatingMode,
            requestedAmount: Number(amount),
            projectBudgetId: budget ? Number(budget) : null,
            submit,
          });
        }}
      >
        <strong>
          {list.professor?.PROFESSOR_NAME} · {list.professor?.AFFILIATION}
        </strong>
        {item?.REJECTION_REASON && (
          <p className="error">반려 사유 · {item.REJECTION_REASON}</p>
        )}
        <label>
          강연명
          <input
            name="title"
            required
            maxLength={150}
            defaultValue={item?.TITLE}
          />
        </label>
        <label>강연 운영 형태
          <select name="operatingMode" value={operatingMode} disabled={pending} onChange={(e) => setOperatingMode(e.target.value as "EXISTING" | "INDEPENDENT")}>
            <option value="EXISTING">기존 프로그램에 강연 추가</option>
            <option value="INDEPENDENT">독립 강연 프로그램 개설</option>
          </select>
        </label>
        {operatingMode === "EXISTING" ? <label>소속 프로그램
          <select name="programId" required defaultValue={item?.PROGRAM_ID ?? ""}>
            <option value="">프로그램 선택</option>
            {list.programs.map((p) => <option key={p.PROGRAM_ID} value={p.PROGRAM_ID}>{p.PROGRAM_NAME}</option>)}
          </select>
        </label> : <label>프로그램 유형
          <select name="programCategoryCode" required defaultValue={item?.PROGRAM_CATEGORY_CODE ?? "LECTURE_EDU"}>
            {list.programTypes.map((t) => <option key={t.CATEGORY_CODE} value={t.CATEGORY_CODE}>{t.CATEGORY_NAME}</option>)}
          </select>
          <small>승인되면 이 강연을 위한 독립 프로그램이 함께 생성됩니다.</small>
        </label>}
        <label>
          강연자명
          <input
            name="lecturerName"
            required
            maxLength={100}
            defaultValue={item?.LECTURER_NAME ?? ""}
          />
        </label>
        <label>
          강연 목적 및 상세 내용
          <textarea
            rows={3}
            name="description"
            required
            maxLength={1000}
            defaultValue={item?.DESCRIPTION ?? ""}
          />
        </label>
        <label>
          희망 시작 일시
          <input
            type="datetime-local"
            name="startAt"
            required
            defaultValue={item?.START_INPUT ?? ""}
          />
        </label>
        <label>
          희망 종료 일시
          <input
            type="datetime-local"
            name="endAt"
            required
            defaultValue={item?.END_INPUT ?? ""}
          />
        </label>
        <label>
          희망 장소
          <input
            name="location"
            required
            maxLength={200}
            defaultValue={item?.LOCATION ?? ""}
          />
        </label>
        <label>
          모집 정원(명)
          <input
            name="capacity"
            type="number"
            required
            min={1}
            max={999999}
            defaultValue={item?.CAPACITY ?? ""}
          />
        </label>
        <label>
          담당 사업 예산
          <select
            value={budget}
            required={Number(amount) > 0}
            onChange={(e) => setBudget(e.target.value)}
          >
            <option value="">예산 미사용</option>
            {list.budgets.map((b) => (
              <option key={b.PROJECT_BUDGET_ID} value={b.PROJECT_BUDGET_ID}>
                {b.PROJECT_NAME} · {b.BUDGET_NAME}
              </option>
            ))}
          </select>
        </label>
        {selected && <span>가용 예산 {money(selected.AVAILABLE_AMOUNT)}<HelpTooltip term="가용 예산"/></span>}
        <label>
          필요 예산(원)
          <input
            type="number"
            min={0}
            max={9999999999999}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            required
          />
        </label>
        {selected && Number(amount) > selected.AVAILABLE_AMOUNT && (
          <p className="error">{warning}</p>
        )}
        <label>
          예산 사용 목적
          <input
            name="budgetPurpose"
            required={Number(amount) > 0}
            maxLength={500}
            defaultValue={item?.BUDGET_PURPOSE ?? ""}
          />
        </label>
        <label>
          요청사항 (선택)
          <textarea
            name="notes"
            maxLength={500}
            defaultValue={item?.NOTES ?? ""}
          />
        </label>
        {error && <ErrorState message={error} />}
        <footer>
          {!pending && (
            <button disabled={busy} formNoValidate value="save">
              {item?.STATUS === "REJECTED" ? "수정 저장" : "임시저장"}
            </button>
          )}
          <button type="submit" disabled={busy} value="submit">
            {pending
              ? "수정 저장"
              : item?.STATUS === "REJECTED"
                ? "수정 후 재신청"
                : "신청하기"}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

function Contents({ detail }: { detail: Detail }) {
  const x = detail.item;
  const entries: [string, string | number | null | undefined][] = [
    ["신청 교수", x.PROFESSOR_NAME],
    ["학과", x.AFFILIATION],
    ["연계 프로그램", x.PROGRAM_NAME],
    ["운영 형태", x.OPERATING_MODE === "INDEPENDENT" ? "독립 강연 프로그램" : "기존 프로그램에 추가"],
    ["독립 프로그램 유형", x.PROGRAM_CATEGORY_NAME],
    ["강연자", x.LECTURER_NAME],
    ["목적 및 내용", x.DESCRIPTION],
    ["희망 일시", when(x.START_INPUT) + " ~ " + when(x.END_INPUT)],
    ["희망 장소", x.LOCATION],
    ["정원", x.CAPACITY],
    ["담당 사업", x.PROJECT_NAME],
    ["예산명", x.BUDGET_NAME],
    ["요청 예산", money(x.REQUESTED_AMOUNT)],
    ["가용 예산", money(x.AVAILABLE_AMOUNT)],
    ["사용 목적", x.BUDGET_PURPOSE],
    ["요청사항", x.NOTES],
    ["신청일", stamp(x.SUBMITTED_AT)],
  ];
  return (
    <>
      <h3 style={{ overflowWrap: "anywhere" }}>
        {x.TITLE} · {states[x.STATUS]}
      </h3>
      {x.REJECTION_REASON && (
        <p className="error">반려 사유 · {x.REJECTION_REASON}</p>
      )}
      {x.AVAILABLE_AMOUNT != null &&
        x.REQUESTED_AMOUNT > x.AVAILABLE_AMOUNT && (
          <p className="error">{warning}</p>
        )}
      <dl>
        {entries.map(([k, v]) => (
          <Fragment key={k}>
            <dt>{k}</dt>
            <dd style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
              {v ?? "—"}
            </dd>
          </Fragment>
        ))}
      </dl>
      <h3>처리 이력</h3>
      <ol>
        {detail.events.map((e, i) => (
          <li key={i}>
            {stamp(e.ACTED_AT)} · {actions[e.ACTION_TYPE]} {e.REASON}
          </li>
        ))}
      </ol>
    </>
  );
}

export function LectureRequestPage() {
  return (
    <PermissionGuard anyOf={["LECTURE_REQUEST_SELF_READ"]}>
      <RequestList review={false} />
    </PermissionGuard>
  );
}

export function RequestList({ review }: { review: boolean }) {
  const root = review ? "/admin/lecture-requests" : "/lecture-requests";
  const toast = useToast();
  const [list, setList] = useState<List>();
  const [tab, setTab] = useState("");
  const [query, setQuery] = useState("");
  const [refresh, reload] = useState(0);
  const [error, setError] = useState("");
  const [loading,setLoading]=useState(true);
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<Detail>();
  const [editing, edit] = useState(false);
  const [operation, confirm] = useState<Operation>();
  const [reason, setReason] = useState("");
  const [lecture, showLecture] = useState<number>();
  const x = detail?.item;
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const params = new URLSearchParams(query);
    if (tab) params.set("status", tab);
    request<List>(root + (review ? "" : "/my") + "?" + params, {
      signal: controller.signal,
    })
      .then((data) => {
        if (!controller.signal.aborted) setList(data);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      }).finally(()=>{if(!controller.signal.aborted)setLoading(false)});
    return () => controller.abort();
  }, [root, tab, query, refresh, review]);
  function close() {
    setDetail(undefined);
    edit(false);
    confirm(undefined);
    setError("");
    setReason("");
    showLecture(undefined);
  }
  async function open(id: number) {
    setBusy(true);
    setError("");
    try {
      setDetail(await request<Detail>(root + "/" + id));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function persist(body: Payload, action?: Operation) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const path =
        root + (x ? "/" + x.REQUEST_ID : "") + (action ? "/" + action : "");
      const result = await mutate<{ status: keyof typeof states }>(
        path,
        review || (!action && x) ? "PATCH" : "POST",
        body,
      );
      toast("저장되었습니다 · " + states[result.status]);
      close();
      setTab("");
      setQuery("");
      reload((v) => v + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const columns: Column<Item>[] = [
    { key: "id", header: "신청번호", render: (r) => r.REQUEST_ID },
    { key: "title", header: "강연명", render: (r) => r.TITLE },
    { key: "mode", header: "운영 형태", render: (r) => r.OPERATING_MODE === "INDEPENDENT" ? "독립 프로그램" : "기존 프로그램" },
    { key: "day", header: "희망 강연일", render: (r) => when(r.START_INPUT) },
    {
      key: "amount",
      header: "요청 예산",
      render: (r) => money(r.REQUESTED_AMOUNT),
    },
    { key: "sent", header: "신청일", render: (r) => stamp(r.SUBMITTED_AT) },
    { key: "status", header: "처리 상태", render: (r) => states[r.STATUS] },
    {
      key: "open",
      header: "상세",
      render: (r) => (
        <button disabled={busy} onClick={() => open(r.REQUEST_ID)}>
          상세보기
        </button>
      ),
    },
  ];
  if (review)
    columns.splice(
      1,
      0,
      { key: "prof", header: "신청 교수", render: (r) => r.PROFESSOR_NAME },
      { key: "dept", header: "학과", render: (r) => r.AFFILIATION },
    );
  const newRequest = (
    <PermissionGuard anyOf={["LECTURE_REQUEST_CREATE"]}>
      <button
        className="primary" disabled={!list || busy}
        onClick={() => {
          close();
          edit(true);
        }}
      >
        강연 개설 신청
      </button>
    </PermissionGuard>
  );
  const confirmTitle = {
    approve: "강연 개설 승인",
    reject: "신청 반려",
    cancel: "신청 취소",
    submit: "신청 제출",
    resubmit: "재신청",
  };
  return (
    <>
      <PageHeader
        title={review ? "강연 개설 신청 관리" : "내 강연 개설 신청"}
        actions={!review && newRequest}
        description={
          review
            ? "신청 내용을 확인하고 승인하면 준비 상태의 강연이 생성됩니다."
            : "희망 일정과 필요 예산을 작성해 강연을 신청합니다. 강연명만 입력해도 임시저장할 수 있습니다."
        }
      />
      <SearchPanel active={!!query||!!tab} onClear={()=>{setQuery("");setTab("");reload(v=>v+1)}}
        key={query}
        onSearch={(e) => {
          e.preventDefault();
          const params = new URLSearchParams();
          new FormData(e.currentTarget as HTMLFormElement).forEach((v, k) => {
            if (v) params.set(k, String(v));
          });
          setQuery(params.toString());
          reload((v) => v + 1);
        }}
      >
        <label>
          {review ? "교수 또는 강연명" : "강연명"}
          <input
            name="q" type="search" placeholder={review?"교수 이름 또는 강연명":"신청한 강연명"}
            maxLength={100}
            defaultValue={new URLSearchParams(query).get("q") ?? ""}
          />
        </label>
        {review && (
          <label>
            학과
            <input
              name="department"
              maxLength={100}
              defaultValue={new URLSearchParams(query).get("department") ?? ""}
            />
          </label>
        )}
        <label>
          프로그램
          <select
            name="programId"
            defaultValue={new URLSearchParams(query).get("programId") ?? ""}
          >
            <option value="">전체</option>
            {list?.programs.map((p) => (
              <option key={p.PROGRAM_ID} value={p.PROGRAM_ID}>
                {p.PROGRAM_NAME}
              </option>
            ))}
          </select>
        </label>
        <label>
          신청 시작일
          <input
            type="date"
            name="from"
            defaultValue={new URLSearchParams(query).get("from") ?? ""}
          />
        </label>
        <label>
          신청 종료일
          <input
            type="date"
            name="to"
            defaultValue={new URLSearchParams(query).get("to") ?? ""}
          />
        </label>
      </SearchPanel>
      <Tabs
        active={tab}
        onChange={setTab}
        items={[
          { id: "", label: "전체" },
          ...Object.entries(states)
            .filter(([id]) => !review || id !== "DRAFT")
            .map(([id, label]) => ({ id, label })),
        ]}
      />
      <ActionToolbar>
        {review && <strong>전체 승인 대기 {list?.pending ?? 0}건</strong>}
        <span>조회 {list?.items.length ?? 0}건</span>
        <button onClick={() => reload((v) => v + 1)}>새로고침</button>
      </ActionToolbar>
      {error && !editing && !detail ? (
        <ErrorState message={error} onRetry={() => reload((v) => v + 1)} />
      ) : loading ? <LoadingState/> : list ? (
        <DataTable
          rows={list.items}
          rowKey={(r) => r.REQUEST_ID}
          columns={columns}
        />
      ) : (
        <LoadingState />
      )}
      {editing && list && (
        <Editor
          list={list}
          item={x}
          busy={busy}
          error={error}
          onSave={(body) => persist(body)}
          onClose={() => {
            if (!busy) close();
          }}
        />
      )}
      {detail && x && !editing && !lecture && (
        <Drawer
          open
          title={"신청 상세 #" + x.REQUEST_ID}
          onClose={() => {
            if (!busy) close();
          }}
        >
          <Contents detail={detail} />
          <footer>
            {x.LECTURE_ID && (
              <button onClick={() => showLecture(x.LECTURE_ID!)}>
                승인 강연 상세
              </button>
            )}
            {review && x.STATUS === "PENDING" && (
              <>
                <button onClick={() => confirm("reject")}>반려</button>
                <button onClick={() => confirm("approve")}>승인</button>
              </>
            )}
            {!review && ["DRAFT", "REJECTED", "PENDING"].includes(x.STATUS) && (
              <PermissionGuard anyOf={["LECTURE_REQUEST_CREATE"]}>
                <button onClick={() => confirm("cancel")}>신청 취소</button>
                <button onClick={() => edit(true)}>수정</button>
                {x.STATUS === "DRAFT" && (
                  <button onClick={() => confirm("submit")}>신청 제출</button>
                )}
                {x.STATUS === "REJECTED" && (
                  <button onClick={() => confirm("resubmit")}>재신청</button>
                )}
              </PermissionGuard>
            )}
          </footer>
        </Drawer>
      )}
      {lecture && (
        <Drawer open title="승인 강연 상세" onClose={close}>
          <LectureDetail id={lecture} />
        </Drawer>
      )}
      {operation && x && (
        <ConfirmDialog
          open
          title={confirmTitle[operation]}
          busy={busy}
          onClose={() => {
            if (!busy) {
              confirm(undefined);
              setError("");
              setReason("");
            }
          }}
          onConfirm={() => persist({ revision: x.REVISION, reason }, operation)}
        >
          <p>
            {x.TITLE} · {confirmTitle[operation]}하시겠습니까?
          </p>
          {operation === "reject" && (
            <label>
              반려 사유
              <textarea
                required
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
          )}
          {operation === "approve" && (
            <p>준비 상태로 강연이 생성됩니다. 요청 예산은 차감되지 않습니다.</p>
          )}
          {error && <ErrorState message={error} />}
        </ConfirmDialog>
      )}
    </>
  );
}
