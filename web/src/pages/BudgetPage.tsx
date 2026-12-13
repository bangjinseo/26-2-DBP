import { BudgetDialog } from "./BudgetDialog";
import { BudgetSummary, Usage, itemTotals } from "../components/BudgetSummary";
import { won, dateText, labelFor, HelpTooltip } from "../components/Guidance";
import { useEffect, useState, type FormEvent } from "react";
import {
  PageHeader, SearchPanel, ActionToolbar, DataTable, Tabs, Pagination,
  LoadingState, ErrorState, PermissionGuard, useToast, type User, type Column,
} from "../components";
import { request } from "../api";
import { EditForm, type FormSpec, type Field } from "./Forms";

type Row = Record<string, string | number | null>;
type List = { items: Row[]; hasNext: boolean };
type Meta = { projects: Row[]; items: Row[]; departments: Row[]; professors: Row[]; subjects: Row[] };
type Summary = { overall: Row; filtered: Row };

const emptyMeta: Meta = { projects: [], items: [], departments: [], professors: [], subjects: [] };
const emptySummary: Summary = { overall: {}, filtered: {} };

const value = (row: Row, key: string) => row[key] === null || row[key] === undefined ? "—" : String(row[key]);
const dateOnly = (v: Row[string] | undefined) => typeof v === "string" ? v.slice(0, 10) : "";
const fieldValue = (v: Row[string] | undefined) => v ?? undefined;
const option = (rows: Row[], key: string, label: string) => rows.map((row) => ({ value: String(row[key]), label: String(row[label]) }));
const reason: Field = { name: "reason", label: "처리 사유", multiline: true, maxLength: 500 };
const descriptions: Record<string,string> = {
 planning:"사업별 예산을 등록하고 배정 금액과 담당 부서를 관리합니다.",
 overview:"배정 예산과 승인 지출을 비교하고 입금·지급 기록을 확인합니다.",
 expenses:"예산을 선택해 지출 신청을 검토하고 승인, 지급 및 입금 내역을 관리합니다.",
 simulation:"예상 지출을 입력해 예산이 얼마나 남는지 미리 비교합니다.",
 history:"예산별 변경 금액과 사유, 처리자를 확인합니다."
};
const simulationDecision = (current: number, approved: number, available: number, amount: number) => {
  if (current === 0) return "CALCULATION_UNAVAILABLE";
  if (amount > available || approved + amount > current) return "OVER_LIMIT";
  return ((approved + amount) / current) * 100 >= 80 ? "NEAR_LIMIT" : "NORMAL";
};

export function BudgetPage({ user }: { user: User }) {
  const [tab, setTab] = useState("planning"), [page, setPage] = useState(1), [version, setVersion] = useState(0);
  const [q, setQ] = useState(""), [status, setStatus] = useState(""), [query, setQuery] = useState("");
  const [data, setData] = useState<List>({ items: [], hasNext: false }), [busy, setBusy] = useState(true), [error, setError] = useState("");
  const [summary, setSummary] = useState<Summary>(emptySummary), [summaryBusy, setSummaryBusy] = useState(true);
  const [meta, setMeta] = useState<Meta>(emptyMeta), [selected, setSelected] = useState<Set<string | number>>(new Set());
  const [detail, setDetail] = useState<Row | null>(null);
  const [entry,setEntry]=useState<"지출 신청"|"수입 등록"|null>(null);
  const [form, setForm] = useState<FormSpec | null>(null);
  const [simulationAmount, setSimulationAmount] = useState(""), [simulationBudgetId, setSimulationBudgetId] = useState(""), [simulations, setSimulations] = useState<Row[]>([]);
  const [confirmingSimulationId, setConfirmingSimulationId] = useState<string | number | null>(null);
  const toast = useToast();
  const manage = user.permissions.includes("BUDGET_MANAGE");
  const submit = user.permissions.includes("EXPENSE_SUBMIT");

  const path = tab === "history" ? `/budgets/history?page=${page}&${query}` : tab === "overview" ? `/budgets/items?${query}` : `/budgets?page=${page}&${query}`;
  useEffect(() => {
    let live = true;
    if(!detail&&!entry)setBusy(true); setError("");
    request<List | { items: Row[] }>(path).then((result) => {
      if (live) setData({ items: result.items, hasNext: "hasNext" in result ? result.hasNext : false });
    }).catch((e) => live && setError(e.message)).finally(() => live && setBusy(false));
    return () => { live = false; };
  }, [path, version]);
  useEffect(() => { void request<Meta>("/budgets/meta").then(setMeta).catch(() => {}); }, []);
  useEffect(() => {
    let live = true;
    if(!detail&&!entry)setSummaryBusy(true);
    void request<Summary>(`/budgets/summary?${query}`)
      .then((result) => { if (live) setSummary(result); })
      .catch((e) => { if (live) setError(e.message); })
      .finally(() => { if (live) setSummaryBusy(false); });
    return () => { live = false; };
  }, [query, version]);


  function reload(message?: string) { setVersion((v) => v + 1); setSelected(new Set()); if (message) toast(message); }
  function edit(title: string, path: string, method: string, fields: Field[], extra?: Record<string, unknown>) { setForm({ title, path, method, fields, extra }); }
  const selectedRows = data.items.filter((row) => {
    const key = row.PROJECT_BUDGET_ID ?? row.CHANGE_HISTORY_ID;
    return key !== null && key !== undefined && (selected.has(key) || selected.has(String(key)));
  });
  const one = selectedRows.length === 1 ? selectedRows[0] : null;
  const simulationBudget = data.items.find((row) => String(row.PROJECT_BUDGET_ID) === simulationBudgetId) || null;
  useEffect(() => {
    if (one?.PROJECT_BUDGET_ID !== null && one?.PROJECT_BUDGET_ID !== undefined) setSimulationBudgetId(String(one.PROJECT_BUDGET_ID));
  }, [one?.PROJECT_BUDGET_ID]);

  const budgetFields = (row?: Row): Field[] => [
    { name: "projectId", label: "사업", type: "number", value: fieldValue(row?.PROJECT_ID), options: option(meta.projects, "PROJECT_ID", "PROJECT_NAME") },
    { name: "itemId", label: "예산항목", type: "number", value: fieldValue(row?.BUDGET_ITEM_ID), options: option(meta.items, "BUDGET_ITEM_ID", "ITEM_NAME") },
    { name: "budgetCode", label: "예산 코드", value: fieldValue(row?.BUDGET_CODE), maxLength: 50 },
    { name: "budgetName", label: "예산명", value: fieldValue(row?.BUDGET_NAME), maxLength: 150 },
    { name: "departmentId", label: "담당 부서", type: "number", value: fieldValue(row?.OWNER_DEPARTMENT_ID), options: option(meta.departments, "DEPARTMENT_ID", "DEPARTMENT_NAME") },
    { name: "useStartDate", label: "사용 시작일", type: "date", value: dateOnly(row?.USE_START_DATE) },
    { name: "useEndDate", label: "사용 종료일", type: "date", value: dateOnly(row?.USE_END_DATE) },
    { name: "amount", label: "배정 예산", type: "number", min: 0, value: row?.CURRENT_AMOUNT ?? 0 },
    { name: "spendingLimit", label: "지출 한도", type: "number", min: 0, value: row?.SPENDING_LIMIT ?? 0 },
    { name: "status", label: "상태", value: row?.DISPLAY_STATUS ?? "DRAFT", options: ["DRAFT", "OPEN", "CLOSED"].map((s) => ({ value: s, label: labelFor(s) })) },
  ];
  const expenseFields = (simulation?: Row): Field[] => [
    { name: "projectBudgetId", label: "예산", type: "number", value: fieldValue(simulation?.PROJECT_BUDGET_ID ?? detail?.PROJECT_BUDGET_ID ?? one?.PROJECT_BUDGET_ID), options: option(data.items, "PROJECT_BUDGET_ID", "BUDGET_NAME") },
    { name: "professorId", label: "담당 교수", type: "number", options: option(meta.professors, "PROFESSOR_ID", "NAME") },
    { name: "subjectId", label: "지출 세목", type: "number", options: option(meta.subjects, "EXPENSE_SUBJECT_ID", "SUBJECT_NAME") },
    { name: "expenseDate", label: "지출일", type: "date", value: new Date().toLocaleDateString("sv-SE") },
    { name: "detail", label: simulation ? "확정 지출 내용" : "지출 내용", maxLength: 200 },
    { name: "amount", label: "금액", type: "number", min: 0, value: simulation?.EXPECTED_AMOUNT ?? undefined },
  ];

  const moneyColumn = (key:string, header:string):Column<Row> => ({
    key,header,help:["배정 예산","승인 지출","남은 예산"].includes(header)?"":header,align:"right",render:r=>r[key]==null?<span className="muted">집계 데이터 없음</span>:won(r[key])
  });
  const totals = [moneyColumn("CURRENT_AMOUNT","배정 예산"),moneyColumn("APPROVED_EXPENSE","승인 지출"),moneyColumn("BUDGET_BALANCE","남은 예산")];
  const usage:Column<Row> = {key:"usage",header:"집행률",help:"사용 상태",minWidth:119,maxWidth:144,align:"center",render:r=><Usage row={r}/>};
  const planningColumns: Column<Row>[] = [
    {key:"name",header:"예산명 · 코드",minWidth:125,render:r=><>{value(r,"BUDGET_NAME")}<small>{value(r,"BUDGET_CODE")}</small></>},
    {key:"project",header:"사업 · 담당 부서",minWidth:116,render:r=><>{value(r,"PROJECT_NAME")}<small>{value(r,"DEPARTMENT_NAME")}</small></>},
    {key:"item",header:"예산항목",minWidth:102,render:r=>value(r,"ITEM_NAME")},
    ...totals, usage,
    {key:"status",header:"운영 상태",maxWidth:108,render:r=>labelFor(r.DISPLAY_STATUS)}
  ];
  planningColumns.push({ key: "detail", header: "상세", minWidth:96, maxWidth:110, render: (row) => {
    return <button aria-haspopup="dialog" onClick={() => toggleDetail(row)}>상세 보기</button>;
  } });
  const overviewColumns: Column<Row>[] = [
    {key:"item",header:"예산항목",minWidth:98,render:r=>value(r,"ITEM_NAME")},
    ...totals,usage,moneyColumn("TOTAL_INCOME","총 수입"),moneyColumn("ACTUAL_PAID","실제 지급"),moneyColumn("ACTUAL_CASH_BALANCE","실제 자금 잔액")
  ];
  overviewColumns.push({ key: "detail", header: "상세", minWidth:96, maxWidth:110, render: (row) => {
    return <button aria-haspopup="dialog" onClick={() => toggleDetail(row)}>거래 보기</button>;
  } });
  const historyColumns: Column<Row>[] = ["BUDGET_CODE", "BUDGET_NAME", "CHANGE_TYPE", "OLD_AMOUNT", "NEW_AMOUNT", "REASON", "CHANGER_NAME", "CHANGED_AT"].map((key) => ({ key, header: ({ BUDGET_CODE: "예산 코드", BUDGET_NAME: "예산명", CHANGE_TYPE: "변경 유형", OLD_AMOUNT: "변경 전", NEW_AMOUNT: "변경 후", REASON: "사유", CHANGER_NAME: "처리자", CHANGED_AT: "처리일시" } as Record<string, string>)[key], render: (row) => ["OLD_AMOUNT", "NEW_AMOUNT"].includes(key) ? won(row[key]) : key==="CHANGE_TYPE"?labelFor(row[key]):key==="CHANGED_AT"?dateText(row[key],true):value(row, key) }));
  const columns = tab === "overview" ? overviewColumns : tab === "history" ? historyColumns : planningColumns;

  function resetFilters(){
    setQ("");setStatus("");setQuery("");setPage(1);setDetail(null);setSelected(new Set());
  }
  function search(event: FormEvent) {
    event.preventDefault(); const p = new URLSearchParams(); if(q.trim())p.set(tab==="history"?"budgetId":"q",q.trim());setDetail(null);setSelected(new Set()); if (status) p.set("status", status); setQuery(p.toString()); setPage(1);
  }
  function toggleDetail(row:Row){setDetail(row)}
  return <>
    <PageHeader title="예산 수립 및 집행 관리" description={descriptions[tab]} />
    {summaryBusy ? <p role="status">예산 합계를 불러오는 중입니다.</p> : <>
      <BudgetSummary row={summary.overall}/>
      {query && tab!=="history" && !busy && <BudgetSummary filtered row={tab==="overview"?itemTotals(data.items):summary.filtered}/>}
    </>}
    <Tabs active={tab} onChange={(id) => { setTab(id); resetFilters(); }} items={[
      { id: "overview", label: "예산 현황" }, { id: "planning", label: "예산 수립" }, { id: "expenses", label: "지출·수입 관리" },
      { id: "simulation", label: "집행 시뮬레이션" }, { id: "history", label: "변경 이력" },
    ]} />
    <SearchPanel onSearch={search} onClear={resetFilters} active={!!query}>
      <label>{tab==="history"?"예산 ID":"통합 검색"}<input type={tab==="history"?"number":"search"} min={1} placeholder={tab==="history"?"예산 ID 입력":tab==="overview"?"예산항목명 또는 항목 코드":"예산명, 사업명, 예산 코드, 담당 부서"} value={q} onChange={(e) => setQ(e.target.value)} maxLength={100} /></label>
      {!["overview", "history"].includes(tab) && <label>예산 상태<select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">전체</option>{["DRAFT","OPEN","CLOSED"].map(s=><option key={s} value={s}>{labelFor(s)}</option>)}</select></label>}
    </SearchPanel>
    <ActionToolbar>
      <strong>{busy?"조회 중":tab==="history"?"현재 페이지 "+data.items.length+"건":(query?"검색 결과 ":"전체 ")+(tab==="overview"?data.items.length:summary.filtered.BUDGET_COUNT??data.items.length)+"건"+(query&&summary.overall.BUDGET_COUNT!=null?" / 전체 "+summary.overall.BUDGET_COUNT+"건":"")}</strong><button onClick={() => reload()}>새로고침</button>
      {tab === "planning" && <PermissionGuard anyOf={["BUDGET_MANAGE"]}>
        <button className="primary" onClick={() => edit("예산 추가", "/budgets", "POST", budgetFields())}>예산 추가</button>
        <button disabled={!one} onClick={() => one && edit("예산 수정", `/budgets/${one.PROJECT_BUDGET_ID}`, "PATCH", [...budgetFields(one).filter((f) => !["projectId", "itemId", "budgetCode"].includes(f.name)), reason])}>수정</button>
        <button disabled={!one} onClick={() => one && edit("예산 복사", `/budgets/${one.PROJECT_BUDGET_ID}/copy`, "POST", [
          { name: "budgetCode", label: "새 예산 코드", maxLength: 50 }, { name: "budgetName", label: "새 예산명", value: `${value(one, "BUDGET_NAME")} 사본`, maxLength: 150 },
          { name: "departmentId", label: "담당 부서", type: "number", value: fieldValue(one.OWNER_DEPARTMENT_ID), options: option(meta.departments, "DEPARTMENT_ID", "DEPARTMENT_NAME") },
          { name: "useStartDate", label: "사용 시작일", type: "date", value: dateOnly(one.USE_START_DATE) }, { name: "useEndDate", label: "사용 종료일", type: "date", value: dateOnly(one.USE_END_DATE) }, reason,
        ])}>복사</button>
        <button disabled={selectedRows.length < 1} onClick={() => edit("선택 예산 상태 변경", "/budgets/bulk-status", "POST", [{ name: "status", label: "상태", options: ["DRAFT", "OPEN", "CLOSED"].map((s) => ({ value: s, label: labelFor(s) })) }, reason], { ids: selectedRows.map((r) => r.PROJECT_BUDGET_ID) })}>상태 변경</button>
        <button disabled={selectedRows.length !== 2} onClick={() => edit("예산 전용", "/budgets/transfer-item", "POST", [{ name: "sourceBudgetId", label: "전용할 예산 ID", type: "number", value: fieldValue(selectedRows[0]?.PROJECT_BUDGET_ID) }, { name: "targetBudgetId", label: "전용 받을 예산 ID", type: "number", value: fieldValue(selectedRows[1]?.PROJECT_BUDGET_ID) }, { name: "amount", label: "전용 금액", type: "number", min: 0 }, reason])}>예산 전용</button><HelpTooltip term="예산 전용"/>
        <button disabled={!one} onClick={() => one && edit("부서 이관", "/budgets/transfer-department", "POST", [{ name: "sourceBudgetId", label: "원본 예산 ID", type: "number", value: fieldValue(one.PROJECT_BUDGET_ID) }, { name: "departmentId", label: "이관 받을 부서", type: "number", options: option(meta.departments, "DEPARTMENT_ID", "DEPARTMENT_NAME") }, { name: "amount", label: "이관 금액", type: "number", min: 0 }, reason])}>부서 이관</button><HelpTooltip term="부서 이관"/>
      </PermissionGuard>}
      {tab === "expenses" && <>
        <button disabled={!one} onClick={() => one && toggleDetail(one)}>선택 예산 거래 조회</button>
        {submit && <button onClick={()=>setEntry("지출 신청")}>지출 신청</button>}
        {manage && <button onClick={()=>setEntry("수입 등록")}>수입 등록</button>}
      </>}
    </ActionToolbar>
    {tab==="planning"&&manage&&<p className="selection-hint">{selectedRows.length?"선택 "+selectedRows.length+"건 · ":""}예산 한 건을 선택하면 수정·복사·이관할 수 있습니다. 예산 전용은 두 건을 선택하세요.</p>}
    {tab==="expenses"&&!one&&<p className="selection-hint">거래를 조회하려면 예산 한 건을 선택하세요.</p>}
    {tab === "simulation" && <section className="workspace-section">
      <h2>가상 지출 비교<HelpTooltip term="집행 시뮬레이션"/></h2><p>비교안은 브라우저에서만 계산되며 확정하기 전에는 지출 신청이 생성되지 않습니다. 등록 시에는 승인 대기액도 한도에 반영됩니다.</p>
      <form className="inline-form" onSubmit={(e) => {
        e.preventDefault();
        if (!simulationBudget || !simulationAmount) return;
        const amount = Number(simulationAmount), current = Number(simulationBudget.CURRENT_AMOUNT), approved = Number(simulationBudget.APPROVED_EXPENSE);
        const spendingLimit = Number(simulationBudget.SPENDING_LIMIT), available = Math.max(0, Math.min(current - approved, spendingLimit - approved));
        const decision = simulationDecision(current, approved, available, amount);
        setSimulations((items) => [...items, {
          ID: `${Date.now()}-${items.length}`, PROJECT_BUDGET_ID: simulationBudget.PROJECT_BUDGET_ID, BUDGET_NAME: simulationBudget.BUDGET_NAME,
          CURRENT_AMOUNT: current, APPROVED_EXPENSE: approved, SPENDING_LIMIT: spendingLimit, AVAILABLE_LIMIT: available,
          EXPECTED_AMOUNT: amount, AFTER_BALANCE: current - approved - amount, AFTER_AVAILABLE_LIMIT: available - amount,
          AFTER_RATE: current ? ((approved + amount) / current) * 100 : null, DECISION_STATUS: decision,
          CAN_CONFIRM: current > 0 && amount > 0 && amount <= available ? 1 : 0, CONFIRM_STATUS: "비교 중",
        }]);
        setSimulationAmount("");
      }}>
        <label>예산<select value={simulationBudgetId} onChange={(e) => setSimulationBudgetId(e.target.value)} required><option value="">선택</option>{data.items.map((row) => <option key={String(row.PROJECT_BUDGET_ID)} value={String(row.PROJECT_BUDGET_ID)}>{String(row.BUDGET_NAME)}</option>)}</select></label>
        <label>예상 지출<input type="number" min="1" value={simulationAmount} onChange={(e) => setSimulationAmount(e.target.value)} /></label><button disabled={!simulationBudget||Number(simulationAmount)<=0}>비교안 추가</button><span>예산을 선택하고 1원 이상 입력하세요. 탭을 옮겨도 선택한 예산은 유지됩니다.</span>
      </form>
      <DataTable<Row> rows={simulations} rowKey={(r) => String(r.ID)} columns={[
        { key: "budget", header: "예산", render: (r) => value(r, "BUDGET_NAME") },
        { key: "current", header: "배정 예산", render: (r) => won(r.CURRENT_AMOUNT) },
        { key: "approved", header: "승인 지출", render: (r) => won(r.APPROVED_EXPENSE) },
        { key: "available", header: "사용 가능 한도", render: (r) => won(r.AVAILABLE_LIMIT) },
        { key: "amount", header: "예상 지출", render: (r) => won(r.EXPECTED_AMOUNT) },
        { key: "balance", header: "지출 후 잔액", render: (r) => won(r.AFTER_BALANCE) },
        { key: "limit", header: "지출 후 한도", render: (r) => won(r.AFTER_AVAILABLE_LIMIT) },
        { key: "rate", header: "예상 집행률", help:"예상 사용 상태", align:"center", render: (r) => <Usage row={{...r, EXECUTION_RATE:r.AFTER_RATE}} /> },
        { key: "status", header: "처리 상태", render: (r) => value(r, "CONFIRM_STATUS") },
        { key: "confirm", header: "확정", minWidth:109, render: (r) => !submit?"—":Number(r.CAN_CONFIRM)!==1?<span className="muted">한도 확인 필요</span>:<button disabled={Number(r.CAN_CONFIRM) !== 1 || r.CONFIRM_STATUS === "등록 완료" || !submit} onClick={() => {
          setConfirmingSimulationId(r.ID);
          edit("비교안 지출 신청 확정", "/budget-simulations/confirm", "POST", expenseFields(r), { projectBudgetId: r.PROJECT_BUDGET_ID, amount: r.EXPECTED_AMOUNT });
        }}>지출 신청 등록</button> },
      ]} />
    </section>}
    {tab !== "simulation" && (error ? <ErrorState message={error} onRetry={() => reload()} /> : busy ? <LoadingState /> : <DataTable<Row>
      caption={descriptions[tab]} rows={data.items} columns={columns} rowKey={(r) => String(r.PROJECT_BUDGET_ID ?? r.CHANGE_HISTORY_ID)}
      selectedKeys={!["overview", "history"].includes(tab) ? selected : undefined}
      onSelectionChange={!["overview", "history"].includes(tab) ? setSelected : undefined}
    />)}
    {!["overview", "simulation"].includes(tab) && <Pagination page={page} hasNext={data.hasNext} onChange={setPage} />}
    {(detail||entry) && <BudgetDialog user={user} initial={detail??one??data.items[0]} choices={data.items} entry={entry}
      fields={expenseFields().filter(f=>!["amount","projectBudgetId"].includes(f.name))}
      onClose={()=>{setDetail(null);setEntry(null)}} onRefresh={()=>setVersion(v=>v+1)} />}
    {form && <EditForm spec={form} onClose={() => { setForm(null); setConfirmingSimulationId(null); }} onSaved={() => {
      if (confirmingSimulationId !== null) {
        setSimulations((items) => items.map((item) => item.ID === confirmingSimulationId ? { ...item, CONFIRM_STATUS: "등록 완료" } : item));
      }
      setForm(null); setConfirmingSimulationId(null); reload("저장되었습니다.");
    }} />}
  </>;
}
