import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ActionToolbar, DataTable, Drawer, EmptyState, ErrorState, LoadingState,
  PageHeader, Pagination, SearchPanel, Tabs, useToast,
  type Column, type User,
} from "../components";
import { request } from "../api";
import { dateText } from "../components/Guidance";
import { EditForm, type Field, type FormSpec } from "./Forms";
import { EngagementPage } from "./EngagementPage";
import { RequestList } from "./LectureRequestPage";

type Row = Record<string, string | number | null>;
type Page = { items: Row[]; hasNext: boolean };
type Category = { CATEGORY_CODE: string; CATEGORY_NAME: string; DEFAULT_MILEAGE: number };
type ProgramTypes = { items: Category[]; maxMileage: number };
type Detail = { program: Row; activities: Row[]; lectures: Row[] };
const categoryOrder = ["CAPSTONE", "LECTURE_EDU", "CONTEST", "STARTUP", "ASSESSMENT", "OVERSEAS", "OTHER"];
const formLabel = (v: Row[string]) => v === "COMPOSITE" ? "복합 프로그램" : "독립 프로그램";
const statusLabel: Record<string, string> = { PLANNED: "운영 예정", ONGOING: "운영 중", COMPLETED: "완료", CANCELLED: "취소" };
const legacyTypeLabel: Record<string, string> = { EDUCATION: "교육", PROJECT: "프로젝트", CONTEST: "경진대회" };
const typeLabel = (row: Row) => row.PROGRAM_CATEGORY ?? legacyTypeLabel[String(row.PROGRAM_TYPE)] ?? row.PROGRAM_TYPE ?? "미분류";
const fmt = (v: Row[string]) => v == null ? "—" : /\d{4}-\d{2}-\d{2}T/.test(String(v)) ? dateText(v, true) : String(v);

export function ProgramManagementPage({ user }: { user: User }) {
  const [programTypes, setProgramTypes] = useState<ProgramTypes | null>(null);
  const categories = programTypes?.items;
  const [category, setCategory] = useState("ALL");
  const [section, setSection] = useState("programs");
  const [q, setQ] = useState("");
  const [year, setYear] = useState("");
  const [month, setMonth] = useState("");
  const [status, setStatus] = useState("");
  const [formType, setFormType] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page>({ items: [], hasNext: false });
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const [selected, setSelected] = useState<Row | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailTab, setDetailTab] = useState("overview");
  const [editForm, setEditForm] = useState<FormSpec | null>(null);
  const toast = useToast();
  const canManage = user.permissions.includes("LECTURE_MANAGE");
  const isEducation = category === "LECTURE_EDU";
  // 강연·교육 유형에서는 프로그램 목록을 보여주지 않고 강연 목록을 기본으로 연다.
  const activeSection = isEducation && section === "programs" ? "lectures" : section;
  const orderedCategories = useMemo(() => [...(categories ?? [])].sort((a, b) => categoryOrder.indexOf(a.CATEGORY_CODE) - categoryOrder.indexOf(b.CATEGORY_CODE)), [categories]);

  useEffect(() => { void request<ProgramTypes>("/programs/types").then(setProgramTypes).catch((e) => setError(e.message)); }, []);
  useEffect(() => {
    if (isEducation) return;
    let live = true;
    setBusy(true); setError("");
    const params = new URLSearchParams({ page: String(page) });
    if (query) new URLSearchParams(query).forEach((v, k) => params.set(k, v));
    if (category !== "ALL") params.set("category", category);
    request<Page>(`/programs?${params}`).then((r) => { if (live) setData(r); })
      .catch((e) => { if (live) setError(e.message); })
      .finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [category, isEducation, page, query, section, version]);
  useEffect(() => {
    if (!selected) { setDetail(null); return; }
    let live = true;
    setDetail(null); setError("");
    request<Detail>(`/programs/${selected.PROGRAM_ID}`).then((r) => { if (live) setDetail(r); })
      .catch((e) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [selected, version]);

  const categoryOptions = (categories ?? []).map((c) => ({ value: c.CATEGORY_CODE, label: c.CATEGORY_NAME }));
  const fields = (categoryCode: string, row?: Row): Field[] => [
    { name: "programName", label: "프로그램명", value: row?.PROGRAM_NAME ?? undefined, maxLength: 100 },
    { name: "categoryCode", label: "프로그램 유형", type: "select", value: categoryCode, options: categoryOptions },
    { name: "operatingForm", label: "운영 형태", type: "select", value: row?.OPERATING_FORM ?? "SINGLE", options: [{ value: "SINGLE", label: "독립 프로그램" }, { value: "COMPOSITE", label: "복합 프로그램" }] },
    { name: "startDate", label: "운영 시작일", type: "date", value: row?.OPERATING_START_DATE ? String(row.OPERATING_START_DATE).slice(0, 10) : undefined },
    { name: "endDate", label: "운영 종료일", type: "date", value: row?.OPERATING_END_DATE ? String(row.OPERATING_END_DATE).slice(0, 10) : undefined },
    { name: "hostOrg", label: "주관 기관", value: row?.HOST_ORG ?? undefined, required: false, maxLength: 100 },
    { name: "managerName", label: "담당자", value: row?.MANAGER_NAME ?? undefined, required: false, maxLength: 100 },
    { name: "status", label: "운영 상태", type: "select", value: row?.PROGRAM_STATUS ?? "PLANNED", options: Object.entries(statusLabel).map(([value, label]) => ({ value, label })) },
    { name: "description", label: "프로그램 설명", multiline: true, value: row?.DESCRIPTION ?? undefined, required: false, maxLength: 2000 },
  ];
  function openProgramForm(row?: Row) {
    if (!programTypes?.items.length) return;
    const requestedCategory = row?.PROGRAM_CATEGORY_CODE ?? category;
    const selectedCategory = programTypes.items.find((item) => item.CATEGORY_CODE === requestedCategory) ?? programTypes.items[0];
    setEditForm({
      title: row ? "프로그램 수정" : "프로그램 등록",
      path: row ? `/programs/${row.PROGRAM_ID}` : "/programs",
      method: row ? "PATCH" : "POST",
      fields: fields(selectedCategory.CATEGORY_CODE, row),
      programMileage: {
        initial: row?.MILEAGE_POINTS == null ? selectedCategory.DEFAULT_MILEAGE : Number(row.MILEAGE_POINTS),
        defaults: Object.fromEntries(programTypes.items.map((item) => [item.CATEGORY_CODE, item.DEFAULT_MILEAGE])),
        max: programTypes.maxMileage,
      },
    });
  }
  const activityFields = (): Field[] => [
    { name: "programName", label: "세부 활동명", maxLength: 100 },
    { name: "categoryCode", label: "활동 유형", type: "select", options: categoryOptions },
    { name: "startDate", label: "활동 시작일", type: "date" },
    { name: "endDate", label: "활동 종료일", type: "date" },
    { name: "hostOrg", label: "주관 기관", required: false, maxLength: 100 },
    { name: "managerName", label: "담당자", required: false, maxLength: 100 },
    { name: "status", label: "운영 상태", type: "select", value: "PLANNED", options: Object.entries(statusLabel).map(([value, label]) => ({ value, label })) },
    { name: "description", label: "설명", multiline: true, required: false, maxLength: 2000 },
  ];
  function search(e: FormEvent) {
    e.preventDefault();
    const p = new URLSearchParams();
    if (q.trim()) p.set("q", q.trim());
    if (year) p.set("year", year);
    if (month) p.set("month", month);
    if (status) p.set("status", status);
    if (formType) p.set("form", formType);
    setQuery(p.toString()); setPage(1);
  }
  function clear() { setQ(""); setYear(""); setMonth(""); setStatus(""); setFormType(""); setQuery(""); setPage(1); }
  const columns: Column<Row>[] = [
    { key: "id", header: "프로그램 ID", render: (r) => r.PROGRAM_ID },
    { key: "name", header: "프로그램명", render: (r) => r.PROGRAM_NAME },
    { key: "type", header: "프로그램 유형", render: typeLabel },
    { key: "form", header: "운영 형태", render: (r) => formLabel(r.OPERATING_FORM) },
    { key: "period", header: "운영 기간", render: (r) => `${fmt(r.OPERATING_START_DATE)} ~ ${fmt(r.OPERATING_END_DATE)}` },
    { key: "status", header: "운영 상태", render: (r) => statusLabel[String(r.PROGRAM_STATUS)] ?? "미설정" },
    { key: "host", header: "주관 기관", render: (r) => r.HOST_ORG ?? "—" },
    { key: "activities", header: "세부 활동", render: (r) => Number(r.ACTIVITY_COUNT ?? 0).toLocaleString("ko-KR") },
    { key: "participants", header: "참가 신청", render: (r) => Number(r.PARTICIPANT_COUNT ?? 0).toLocaleString("ko-KR") },
    { key: "detail", header: "상세", render: (r) => <button onClick={() => { setSelected(r); setDetailTab("overview"); }}>상세 보기</button> },
  ];
  const activityColumns: Column<Row>[] = [
    { key: "name", header: "세부 활동명", render: (r) => r.PROGRAM_NAME },
    { key: "type", header: "활동 유형", render: typeLabel },
    { key: "period", header: "운영 기간", render: (r) => `${fmt(r.OPERATING_START_DATE)} ~ ${fmt(r.OPERATING_END_DATE)}` },
    { key: "status", header: "상태", render: (r) => statusLabel[String(r.PROGRAM_STATUS)] ?? "미설정" },
    { key: "lectures", header: "연결 강연", render: (r) => r.LECTURE_COUNT ?? 0 },
  ];
  const lectureColumns: Column<Row>[] = [
    { key: "title", header: "강연명", render: (r) => r.TITLE },
    { key: "program", header: "소속 프로그램", render: (r) => r.PROGRAM_NAME },
    { key: "professor", header: "담당 교수", render: (r) => r.PROFESSOR_NAME ?? r.LECTURER_NAME },
    { key: "date", header: "강연 일자", render: (r) => fmt(r.LECTURE_START_AT) },
    { key: "status", header: "운영 상태", render: (r) => statusLabel[String(r.STATUS)] ?? String(r.STATUS ?? "—") },
  ];

  return <>
    <PageHeader title="프로그램 관리" description="사업단에서 운영하는 프로그램을 조회하고 관리합니다." />
    <Tabs items={[{ id: "ALL", label: "전체" }, ...orderedCategories.map((c) => ({ id: c.CATEGORY_CODE, label: c.CATEGORY_NAME }))]} active={category} onChange={(next) => { setCategory(next); setPage(1); setSection("programs"); }} />
    {isEducation && <Tabs items={[{ id: "lectures", label: "강연 목록" }, ...(user.permissions.includes("LECTURE_REQUEST_REVIEW") ? [{ id: "requests", label: "강연 개설 신청 관리" }] : [])]} active={activeSection} onChange={setSection} variant="text" />}
    {isEducation && activeSection === "lectures" ? <EngagementPage pageId="lectures" user={user} /> : isEducation && activeSection === "requests" ? <RequestList review /> : <>
      <SearchPanel onSearch={search} active={!!query} onClear={clear}>
        <label>프로그램명 검색<input type="search" value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} /></label>
        <label>운영 연도<input type="number" min={2000} max={2100} value={year} onChange={(e) => setYear(e.target.value)} /></label>
        <label>운영 월<select value={month} onChange={(e) => setMonth(e.target.value)}><option value="">전체</option>{Array.from({ length: 12 }, (_, i) => String(i + 1)).map((m) => <option key={m} value={m}>{m}월</option>)}</select></label>
        <label>운영 상태<select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">전체</option>{Object.entries(statusLabel).map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></label>
        <label>운영 형태<select value={formType} onChange={(e) => setFormType(e.target.value)}><option value="">전체</option><option value="SINGLE">독립 프로그램</option><option value="COMPOSITE">복합 프로그램</option></select></label>
      </SearchPanel>
      <ActionToolbar>{canManage && <button disabled={!categories?.length} onClick={() => openProgramForm()}>프로그램 등록</button>}<button onClick={() => setVersion((v) => v + 1)}>새로고침</button></ActionToolbar>
      {error ? <ErrorState message={error} onRetry={() => setVersion((v) => v + 1)} /> : busy ? <LoadingState /> : <DataTable<Row> rows={data.items} columns={columns} rowKey={(r) => String(r.PROGRAM_ID)} caption="프로그램 목록" />}
      <Pagination page={page} hasNext={data.hasNext} onChange={setPage} />
    </>}
    <Drawer open={!!selected} title={selected?.PROGRAM_NAME ? String(selected.PROGRAM_NAME) : "프로그램 상세"} onClose={() => { setSelected(null); setDetail(null); }}>
      {error && selected && <ErrorState message={error} />}
      {!detail ? <LoadingState /> : <>
        <Tabs items={[
          { id: "overview", label: "기본 정보" },
          { id: "activities", label: `세부 활동 (${detail.activities.length})` },
          { id: "lectures", label: `강연 (${detail.lectures.length})` },
          ...(user.permissions.some((p) => ["LECTURE_ATTENDANCE_CONFIRM", "LECTURE_MANAGE"].includes(p)) ? [{ id: "attendance", label: "참가자·출석" }] : []),
          ...(user.permissions.some((p) => ["MILEAGE_READ", "MILEAGE_PROCESS"].includes(p)) ? [{ id: "mileage", label: "마일리지" }] : []),
          ...(user.permissions.some((p) => ["SATISFACTION_RESPOND", "SATISFACTION_RESULT_READ", "SATISFACTION_MANAGE"].includes(p)) ? [{ id: "surveys", label: "만족도 조사" }] : []),
        ]} active={detailTab} onChange={setDetailTab} />
        {detailTab === "overview" ? <>
          <dl className="program-detail-list">{[
            ["프로그램 유형", typeLabel(detail.program)],
            ["운영 형태", formLabel(detail.program.OPERATING_FORM)],
            ["운영 기간", `${fmt(detail.program.OPERATING_START_DATE)} ~ ${fmt(detail.program.OPERATING_END_DATE)}`],
            ["운영 상태", statusLabel[String(detail.program.PROGRAM_STATUS)] ?? "미설정"],
            ["지급 마일리지", detail.program.MILEAGE_POINTS == null ? "미설정" : `${detail.program.MILEAGE_POINTS}점`],
            ["주관 기관", detail.program.HOST_ORG], ["담당자", detail.program.MANAGER_NAME], ["설명", detail.program.DESCRIPTION],
          ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? "—"}</dd></div>)}</dl>
          {canManage && <button disabled={!categories?.length} onClick={() => openProgramForm(detail.program)}>기본 정보 수정</button>}
        </> : detailTab === "activities" ? <>
          <p>상위 프로그램에 연결되는 세부 활동입니다. 세부 활동의 유형은 상위 프로그램 유형과 다를 수 있습니다.</p>
          {canManage && <ActionToolbar><button onClick={() => setEditForm({ title: "세부 활동 추가", path: `/programs/${detail.program.PROGRAM_ID}/activities`, method: "POST", fields: activityFields() })}>세부 활동 추가</button></ActionToolbar>}
          {detail.activities.length ? <DataTable<Row> rows={detail.activities} columns={activityColumns} rowKey={(r) => String(r.PROGRAM_ID)} caption="세부 활동 목록" /> : <EmptyState message="등록된 세부 활동이 없습니다." />}
        </> : detailTab === "lectures" ? detail.lectures.length ? <DataTable<Row> rows={detail.lectures} columns={lectureColumns} rowKey={(r) => String(r.LECTURE_ID)} caption="프로그램 강연 목록" /> : <EmptyState message="연결된 강연이 없습니다." /> : <EngagementPage key={`${detail.program.PROGRAM_ID}-${detailTab}`} pageId={detailTab} user={user} programId={Number(detail.program.PROGRAM_ID)} />}
      </>}
    </Drawer>
    {editForm && <EditForm spec={editForm} onClose={() => setEditForm(null)} onSaved={() => { const wasActivity = editForm.path.includes("/activities"); setEditForm(null); setVersion((v) => v + 1); toast(wasActivity ? "세부 활동을 추가했습니다." : "저장했습니다."); }} />}
  </>;
}
