import { useEffect, useState, type FormEvent } from "react";
import {
  PageHeader, SearchPanel, ActionToolbar, DataTable, Drawer, Pagination,
  LoadingState, ErrorState, PermissionGuard, useToast, type User, type Column,
} from "../components";
import { HelpTooltip, labelFor, dateText } from "../components/Guidance";
import { request, mutate } from "../api";
import { EditForm, type Field, type FormSpec } from "./Forms";

type Row = Record<string, string | number | null>;
type List = { items: Row[]; hasNext: boolean };
type Options = { programs: Row[]; mileageStandards: Row[]; professors: Row[] };
const descriptions: Record<string, string> = {
  programs: "프로그램의 운영일과 주관 기관을 확인합니다.",
  lectures: "월별 강연 일정과 참가 신청 현황을 확인합니다. 강연을 선택하면 세부 정보가 열립니다.",
  attendance: "강연별 출석 기록을 확인하고 검토가 필요한 인원을 찾습니다.",
  mileage: "참여한 강연별 마일리지 신청 점수와 실제 적립 점수를 확인합니다.",
  surveys: "프로그램별 조사 기간과 진행 상태를 확인합니다.",
};
const searchHints: Record<string, string> = {
  programs: "프로그램명 검색", lectures: "강연명, 강연자 또는 장소",
  attendance: "강연명, 강연자 또는 장소", surveys: "조사명 또는 프로그램명",
};
const labels: Record<string, string> = {
  PROGRAM_ID: "프로그램 ID", PROGRAM_NAME: "프로그램명", PROGRAM_TYPE: "유형", PROGRAM_DATE: "운영일", HOST_ORG: "주관 기관",
  LECTURE_ID: "강연 ID", TITLE: "강연명", LECTURER_NAME: "강사", LOCATION: "장소", LECTURE_START_AT: "시작", LECTURE_END_AT: "종료",
  CAPACITY: "정원", STATUS: "상태", REGISTRATION_COUNT: "신청", PENDING_ATTENDANCE_COUNT: "검토 대기", CONFIRMED_ATTENDANCE_COUNT: "확정 출석",
  ATTENDANCE_ID: "출석 ID", PARTICIPANT_NAME: "참가자", PARTICIPANT_TYPE: "구분", CHECKED_AT: "입장일시", CONFIRMATION_STATUS: "확정 상태", CORRECTION_STATUS: "정정 상태", IS_UNREGISTERED: "미신청 출석",
  STUDENT_NO: "학번", STUDENT_NAME: "학생명", APPLICATION_STATUS: "신청 구분", CONFIRMED_BY_LOGIN_ID: "처리자", CONFIRMED_AT: "처리일시",
  STUDENT_REGISTRATION_COUNT: "학생 신청", GUEST_REGISTRATION_COUNT: "일반 신청", ATTENDANCE_COUNT: "출석 확인",
  UNREGISTERED_COUNT: "미신청 현장 출석", PENDING_COUNT: "검토 대기", CONFIRMED_COUNT: "확정", REJECTED_COUNT: "반려", ABSENT_COUNT: "미출석",
  ACTOR_LOGIN_ID: "처리자", TARGET_TYPE: "대상", TARGET_ID: "대상 번호", ACTION_TYPE: "처리", PROCESSED_AT: "처리일시", REASON: "사유", OLD_VALUE: "변경 전", NEW_VALUE: "변경 후",
  APPLICATION_ID: "신청 ID", LECTURE_TITLE: "강연", APPLIED_MILEAGE: "신청 점수", EARNED_MILEAGE: "적립 점수", APPLIED_AT: "신청일",
  SURVEY_ID: "조사 ID", SURVEY_NAME: "조사명", START_DATE: "시작일", END_DATE: "종료일", SURVEY_STATUS: "상태", RESPONSE_COUNT: "완료 응답",
  QUESTION_ORDER: "문항 번호", QUESTION_TEXT: "문항", QUESTION_TYPE: "문항 유형",
  IS_REQUIRED: "필수 여부", AVERAGE_SCORE: "평균 점수",
};
const surveyStatuses = { DRAFT: "작성 중", OPEN: "진행 중", CLOSED: "종료" };
const questionTypes = { SCORE: "점수형", TEXT: "주관식" };
const mileageStatuses: Record<string, string> = {
  PENDING: "승인 대기", APPROVED: "승인", REJECTED: "반려", CANCELLED: "취소", REVOKED: "회수",
};
const valueLabels: Record<string, Record<string, string>> = {
  PROGRAM_TYPE: { EDUCATION: "교육", PROJECT: "프로젝트" },
  SURVEY_STATUS: surveyStatuses,
  QUESTION_TYPE: questionTypes,
  IS_REQUIRED: { Y: "필수", N: "선택" },
  CONFIRMATION_STATUS: { PENDING: "확인 대기" },
};
const titles: Record<string, string> = { programs: "프로그램", lectures: "강연 관리", attendance: "출석 관리", mileage: "마일리지 관리", surveys: "프로그램 만족도 조사" };
const show = (v: Row[string]) => v == null ? "—" : typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v) ? dateText(v, true) : String(v);
function showField(key: string, value: Row[string], pageId: string) {
  const choices = pageId === "mileage" && key === "STATUS" ? mileageStatuses : valueLabels[key];
  if (typeof value === "string" && choices && Object.hasOwn(choices, value)) return choices[value];
  if (/STATUS$|_TYPE$|^IS_/.test(key)) return labelFor(value);
  if (key.endsWith("_DATE")) return dateText(value);
  if (typeof value === "number" && /COUNT|MILEAGE|CAPACITY/.test(key)) return value.toLocaleString("ko-KR");
  return show(value);
}
const fieldValue = (v: Row[string] | undefined) => v ?? undefined;
const options = (rows: Row[], id: string, label: string) => rows.map((r) => ({ value: String(r[id]), label: String(r[label]) }));
const reason: Field = { name: "reason", label: "처리 사유", multiline: true, maxLength: 500 };

export function EngagementPage({ pageId, user, programId }: { pageId: string; user: User; programId?: number }) {
  const [page, setPage] = useState(1), [q, setQ] = useState(""), [status, setStatus] = useState(""), [query, setQuery] = useState(""), [version, setVersion] = useState(0);
  const [month, setMonth] = useState(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; });
  const [monthlySummary, setMonthlySummary] = useState<Row | null>(null);
  const [data, setData] = useState<List>({ items: [], hasNext: false }), [busy, setBusy] = useState(true), [error, setError] = useState("");
  const [selected, setSelected] = useState<Row | null>(null), [detailRows, setDetailRows] = useState<Row[]>([]), [detailBusy, setDetailBusy] = useState(false);
  const [detailSummary, setDetailSummary] = useState<Row | null>(null), [auditLogs, setAuditLogs] = useState<Row[]>([]), [logsBusy, setLogsBusy] = useState(false), [logsLoaded, setLogsLoaded] = useState(false);
  const [form, setForm] = useState<FormSpec | null>(null), [lectureOptions, setLectureOptions] = useState<Options>({ programs: [], mileageStandards: [], professors: [] });
  const [qr, setQr] = useState<{ tokenId: number; qrDataUrl: string; checkInUrl: string } | null>(null), [surveyResult, setSurveyResult] = useState<Row[]>([]), [responseId, setResponseId] = useState<number | null>(null);
  const toast = useToast();
  const path = pageId === "programs" ? "/programs" : pageId === "mileage" ? "/mileage" : pageId === "surveys" ? "/surveys" : "/lectures";
  useEffect(() => {
    let live = true; setBusy(true); setError("");
    const dates = pageId === "lectures" && /^\d{4}-\d{2}$/.test(month)
      ? (() => { const [year, m] = month.split("-").map(Number); const end = new Date(year, m, 0).getDate(); return `from=${month}-01&to=${month}-${String(end).padStart(2, "0")}`; })()
      : "";
    const scope = programId ? `programId=${programId}` : "";
    const listQuery = [query, dates, scope].filter(Boolean).join("&");
    const load = pageId === "lectures"
      ? Promise.all([
          request<List>(`${path}?page=${page}&${listQuery}`),
          request<{ summary: Row }>(`/lectures/summary?${[dates, scope].filter(Boolean).join("&")}`),
        ]).then(([list, result]) => { if (live) { setData(list); setMonthlySummary(result.summary); } })
      : request<List>(`${path}?page=${page}&${[query, scope].filter(Boolean).join("&")}`).then((r) => { if (live) setData(r); });
    load.catch((e) => live && setError(e.message)).finally(() => live && setBusy(false));
    return () => { live = false; };
  }, [path, page, query, version, month, pageId, programId]);
  useEffect(() => {
    if (user.permissions.includes("LECTURE_MANAGE")) void request<Options>("/lectures/options").then(setLectureOptions).catch(() => {});
  }, [user]);
  useEffect(() => {
    if (!selected) { setDetailRows([]); setDetailSummary(null); setAuditLogs([]); setLogsLoaded(false); return; }
    setDetailRows([]); setDetailSummary(null); setAuditLogs([]); setLogsLoaded(false);
    let detailPath = "";
    if (pageId === "lectures") detailPath = `/lectures/${selected.LECTURE_ID}/registrations`;
    if (pageId === "attendance") detailPath = `/lectures/${selected.LECTURE_ID}/registrations`;
    if (pageId === "surveys") detailPath = `/surveys/${selected.SURVEY_ID}/questions`;
    if (!detailPath) return;
    setDetailBusy(true);
    request<{ registrations?: Row[]; attendance?: Row[]; questions?: Row[]; summary?: Row }>(detailPath)
      .then((r) => { setDetailRows(r.registrations || r.attendance || r.questions || []); setDetailSummary(r.summary || null); })
      .catch((e) => setError(e.message)).finally(() => setDetailBusy(false));
  }, [selected, pageId, version]);
  function reload(message?: string) { setVersion((v) => v + 1); if (message) toast(message); }
  function edit(title: string, path: string, method: string, fields: Field[], extra?: Record<string, unknown>) { setForm({ title, path, method, fields, extra }); }
  async function run(path: string, body: object, message: string) {
    const lectureId = selected?.LECTURE_ID;
    try {
      await mutate(path, "POST", body);
      reload(message);
      if (lectureId != null) {
        const { lecture } = await request<{ lecture: Row }>(`/lectures/${lectureId}`);
        setSelected((current) => current?.LECTURE_ID === lectureId ? lecture : current);
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function search(e: FormEvent) { e.preventDefault(); const p = new URLSearchParams(); if (q) p.set("q", q); if (status) p.set("status", status); setQuery(p.toString()); setPage(1); }
  async function copyLectureText(text: string) { try { await navigator.clipboard.writeText(text); toast("클립보드에 복사했습니다."); } catch { setError("클립보드에 복사하지 못했습니다."); } }
  const lectureFields = (row?: Row): Field[] => [
    { name: "programId", label: "프로그램", type: "number", value: fieldValue(row?.PROGRAM_ID), options: options(lectureOptions.programs, "PROGRAM_ID", "PROGRAM_NAME") },
    { name: "title", label: "강연명", value: fieldValue(row?.TITLE), maxLength: 150 }, { name: "lecturerName", label: "강사명", value: fieldValue(row?.LECTURER_NAME), maxLength: 100 },
    { name: "location", label: "장소", value: fieldValue(row?.LOCATION), maxLength: 200 },
    { name: "lectureStartAt", label: "시작 일시", type: "datetime-local", value: typeof row?.LECTURE_START_AT === "string" ? row.LECTURE_START_AT.slice(0, 16) : undefined },
    { name: "lectureEndAt", label: "종료 일시", type: "datetime-local", value: typeof row?.LECTURE_END_AT === "string" ? row.LECTURE_END_AT.slice(0, 16) : undefined },
    { name: "capacity", label: "정원", type: "number", min: 1, value: row?.CAPACITY ?? 500 },
    {
      name: "mileageStandardId", label: "마일리지 기준", required: false, value: row ? row.MILEAGE_STANDARD_ID ?? "" : "PROGRAM_DEFAULT",
      options: [...(row ? [] : [{ value: "PROGRAM_DEFAULT", label: "프로그램 기본값" }]), { value: "", label: "미지정" }, ...lectureOptions.mileageStandards
        .filter((standard) => row?.PROGRAM_ID == null || standard.PROGRAM_ID === row.PROGRAM_ID)
        .map((standard) => ({
          value: String(standard.STANDARD_ID),
          label: `${show(standard.PROGRAM_NAME)} · ${standard.PARTICIPATION_AWARD_TYPE === "AWARD" ? "수상" : "참여"} ${show(standard.GRANT_MILEAGE)}점`,
        }))],
    },
  ];
  const columnsMap: Record<string, string[]> = {
    programs: ["PROGRAM_ID", "PROGRAM_NAME", "PROGRAM_TYPE", "PROGRAM_DATE", "HOST_ORG"],
    lectures: ["TITLE", "PROGRAM_NAME", "LECTURER_NAME", "LOCATION", "LECTURE_START_AT", "STATUS", "REGISTRATION_COUNT"],
    attendance: ["TITLE", "LECTURER_NAME", "LECTURE_START_AT", "STATUS", "PENDING_ATTENDANCE_COUNT", "CONFIRMED_ATTENDANCE_COUNT"],
    mileage: ["APPLICATION_ID", "STUDENT_NO", "STUDENT_NAME", "LECTURE_TITLE", "APPLIED_MILEAGE", "EARNED_MILEAGE", "STATUS", "APPLIED_AT"],
    surveys: ["SURVEY_NAME", "PROGRAM_NAME", "START_DATE", "END_DATE", "SURVEY_STATUS", "RESPONSE_COUNT"],
  };
  const columns: Column<Row>[] = columnsMap[pageId].map((key) => ({ key, header: labels[key], render: (row) => showField(key, row[key], pageId) }));
  const registrationLink = selected && pageId === "lectures"
    ? new URL(`/public/lectures/${selected.LECTURE_ID}/register`, location.origin).toString()
    : "";
  if (pageId === "mileage" && user.permissions.includes("MILEAGE_PROCESS")) columns.push({ key: "revoke", header: "처리", render: (row) => row.STATUS === "APPROVED" ? <button onClick={() => edit("마일리지 회수", `/mileage-applications/${row.APPLICATION_ID}/revoke`, "POST", [reason])}>회수</button> : "—" });
  if (["lectures", "attendance", "surveys"].includes(pageId)) columns.push({ key: "detail", header: "상세", render: (row) => <button onClick={() => setSelected(row)}>상세 보기</button> });

  return <>
    <PageHeader title={titles[pageId]} description={<>{descriptions[pageId]}{pageId === "mileage" && <HelpTooltip term="마일리지" />}</>} />
    <SearchPanel onSearch={search} active={!!query || (pageId === "lectures" && !!month)} onClear={() => {
      setQuery("");
      setQ("");
      setStatus("");
      setMonth("");
      setPage(1);
    }}>
      {pageId === "mileage" ? (
        <label>신청 상태
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">전체</option>
            {Object.entries(mileageStatuses).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
          </select>
        </label>
      ) : (
        <label>검색<input type="search" placeholder={searchHints[pageId]} value={q} onChange={(e) => setQ(e.target.value)} maxLength={100} /></label>
      )}
      {pageId === "lectures" && <label>월<input type="month" value={month} onChange={(e) => { setMonth(e.target.value); setPage(1); }} /></label>}
      {["lectures", "attendance"].includes(pageId) && <label>상태<select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">전체</option>{["DRAFT", "RECRUITING", "ATTENDANCE", "COMPLETED", "CANCELLED"].map((code) => <option key={code} value={code}>{labelFor(code)}</option>)}</select></label>}
      {pageId === "surveys" && (
        <label>상태
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">전체</option>
            {Object.entries(surveyStatuses).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
          </select>
        </label>
      )}
    </SearchPanel>
    {pageId === "lectures" && <p className="inline-summary" aria-live="polite">{busy || !monthlySummary ? "월간 현황 조회 중…" : `${month||"전체 기간"} · 강연 ${show(monthlySummary.LECTURE_COUNT)}건 · 신청 ${show(monthlySummary.REGISTRATION_COUNT)}건 · 확정 출석 ${show(monthlySummary.CONFIRMED_COUNT)}건 · 출석 검토 대기 ${show(monthlySummary.PENDING_COUNT)}건`}</p>}
    <ActionToolbar><strong>{query?"검색 결과 · ":""}현재 페이지 {data.items.length}건</strong><button onClick={() => reload()}>새로고침</button>
      {pageId === "lectures" && <PermissionGuard anyOf={["LECTURE_MANAGE"]}><button onClick={() => edit("강연 등록", "/lectures", "POST", lectureFields())}>강연 등록</button></PermissionGuard>}
      {pageId === "surveys" && <PermissionGuard anyOf={["SATISFACTION_MANAGE"]}><button onClick={() => edit("만족도 조사 등록", "/surveys", "POST", [
        { name: "programId", label: "프로그램", type: "number", options: options(lectureOptions.programs, "PROGRAM_ID", "PROGRAM_NAME") },
        { name: "lectureId", label: "연결 강연 ID", type: "number", required: false }, { name: "name", label: "조사명", maxLength: 150 },
        { name: "startDate", label: "시작일", type: "date" }, { name: "endDate", label: "종료일", type: "date" },
      ])}>조사 등록</button></PermissionGuard>}
    </ActionToolbar>
    {error ? <ErrorState message={error} onRetry={() => reload()} /> : busy ? <LoadingState /> : <DataTable<Row> rows={data.items} columns={columns} rowKey={(row) => String(row[({programs:"PROGRAM_ID",lectures:"LECTURE_ID",attendance:"LECTURE_ID",surveys:"SURVEY_ID",mileage:"APPLICATION_ID"} as Record<string,string>)[pageId]])} />}
    <Pagination page={page} hasNext={data.hasNext} onChange={setPage} />
    <Drawer open={!!selected} title={`${titles[pageId]} 상세`} onClose={() => { setSelected(null); setQr(null); setSurveyResult([]); setResponseId(null); }}>
      {selected && <dl className="detail-grid">{columnsMap[pageId].map((key) => <div key={key} style={{ display: "contents" }}><dt>{labels[key]}</dt><dd>{showField(key, selected[key], pageId)}</dd></div>)}</dl>}
      {selected && detailSummary && ["lectures", "attendance"].includes(pageId) && <p className="inline-summary">신청 {show(detailSummary.REGISTRATION_COUNT)}건 (학생 {show(detailSummary.STUDENT_REGISTRATION_COUNT)} · 일반 {show(detailSummary.GUEST_REGISTRATION_COUNT)} · 미신청 현장 {show(detailSummary.UNREGISTERED_COUNT)}) · 출석 확인 {show(detailSummary.ATTENDANCE_COUNT)}건 · 확정 {show(detailSummary.CONFIRMED_COUNT)} · 검토 대기 {show(detailSummary.PENDING_COUNT)} · 반려 {show(detailSummary.REJECTED_COUNT)} · 미출석 {show(detailSummary.ABSENT_COUNT)}</p>}
      {registrationLink && selected?.STATUS === "RECRUITING" && <p>참가 신청 URL: <a href={registrationLink} target="_blank" rel="noreferrer">{registrationLink}</a></p>}
      {selected && pageId === "lectures" && <ActionToolbar>
        <PermissionGuard anyOf={["LECTURE_MANAGE"]}>
          {selected.STATUS === "RECRUITING" && <><button onClick={() => copyLectureText(new URL(`/public/lectures/${selected.LECTURE_ID}/register`, location.origin).toString())}>신청 링크 복사</button><button onClick={() => copyLectureText(`${show(selected.TITLE)}\n일시: ${show(selected.LECTURE_START_AT)} ~ ${show(selected.LECTURE_END_AT)}\n장소: ${show(selected.LOCATION)}\n참가 신청: ${new URL(`/public/lectures/${selected.LECTURE_ID}/register`, location.origin)}`)}>안내문 복사</button></>}
          <button onClick={() => edit("강연 수정", `/lectures/${selected.LECTURE_ID}`, "PATCH", lectureFields(selected).filter((f) => f.name !== "programId"))}>수정</button>
          {selected.STATUS === "DRAFT" && <button onClick={() => run(`/lectures/${selected.LECTURE_ID}/open`, { reason: "참가 모집 시작" }, "참가 모집을 시작했습니다.")}>모집 시작</button>}
          {selected.STATUS === "RECRUITING" && <button onClick={() => run(`/lectures/${selected.LECTURE_ID}/start-attendance`, { reason: "출석 접수 시작" }, "출석 접수를 시작했습니다.")}>출석 시작</button>}
          {!["COMPLETED", "CANCELLED"].includes(String(selected.STATUS)) && <button onClick={() => run(`/lectures/${selected.LECTURE_ID}/cancel`, { reason: "강연 취소" }, "강연을 취소했습니다.")}>취소</button>}
          <button onClick={() => edit("담당 교수 배정", `/lectures/${selected.LECTURE_ID}/professor`, "POST", [
            { name: "professorId", label: "교수", type: "number", options: options(lectureOptions.professors, "PROFESSOR_ID", "NAME") },
            { name: "userId", label: "연결 사용자 ID", type: "number" },
          ])}>담당 교수</button>
          <button onClick={() => edit("참가자 CSV 가져오기", `/lectures/${selected.LECTURE_ID}/registrations/import`, "POST", [{ name: "csv", label: "UTF-8 CSV", multiline: true, maxLength: 100000 }])}>CSV 가져오기</button>
          <button onClick={() => void mutate<{ tokenId: number; qrDataUrl: string; checkInUrl: string }>(`/lectures/${selected.LECTURE_ID}/qr`, "POST", { ttlMinutes: 15 }).then(setQr).catch((e) => setError(e.message))}>QR 발급</button>
        </PermissionGuard>
      </ActionToolbar>}
      {qr && <section className="qr-result"><img src={qr.qrDataUrl} alt="강연 출석 QR" /><a href={qr.checkInUrl} target="_blank" rel="noreferrer">출석 링크</a><button onClick={() => void mutate(`/lectures/${selected?.LECTURE_ID}/qr/${qr.tokenId}`, "PATCH", { active: false }).then(() => { setQr(null); toast("QR을 비활성화했습니다."); }).catch((e) => setError(e.message))}>QR 비활성화</button></section>}
      {selected && pageId === "attendance" && <ActionToolbar><PermissionGuard anyOf={["LECTURE_ATTENDANCE_CONFIRM"]}><button onClick={() => run(`/lectures/${selected.LECTURE_ID}/confirm-attendance`, {}, "출석을 일괄 확정했습니다.")}>출석 일괄 확정</button></PermissionGuard><PermissionGuard anyOf={["MILEAGE_PROCESS"]}><button onClick={() => run(`/lectures/${selected.LECTURE_ID}/create-mileage`, {}, "확정 출석자의 마일리지를 처리했습니다.")}>마일리지 생성</button></PermissionGuard></ActionToolbar>}
      {selected && ["lectures", "attendance"].includes(pageId) && <ActionToolbar><PermissionGuard anyOf={["LECTURE_READ", "LECTURE_MANAGE", "LECTURE_ATTENDANCE_CONFIRM"]}><button disabled={logsBusy} onClick={() => { setLogsBusy(true); void request<{ logs: Row[] }>(`/lectures/${selected.LECTURE_ID}/logs`).then((r) => { setAuditLogs(r.logs); setLogsLoaded(true); }).catch((e) => setError(e.message)).finally(() => setLogsBusy(false)); }}>{logsBusy ? "로그 조회 중…" : "변경 로그"}</button></PermissionGuard></ActionToolbar>}
      {selected && pageId === "surveys" && <ActionToolbar>
        <PermissionGuard anyOf={["SATISFACTION_MANAGE"]}>
          {selected.SURVEY_STATUS === "DRAFT" && <><button onClick={() => edit("문항 추가", `/surveys/${selected.SURVEY_ID}/questions`, "POST", [
            { name: "questionOrder", label: "문항 순서", type: "number", min: 1 }, { name: "questionText", label: "문항", multiline: true, maxLength: 500 },
            { name: "questionType", label: "문항 유형", options: Object.entries(questionTypes).map(([value, label]) => ({ value, label })) }, { name: "isRequired", label: "필수 여부", options: [{ value: "true", label: "필수" }, { value: "false", label: "선택" }] },
          ])}>문항 추가</button><button onClick={() => edit("조사 공개", `/surveys/${selected.SURVEY_ID}/status`, "POST", [{ name: "status", label: "상태", value: "OPEN", options: [{ value: "OPEN", label: "공개" }] }, reason])}>공개</button></>}
          {selected.SURVEY_STATUS === "OPEN" && <button onClick={() => edit("조사 종료", `/surveys/${selected.SURVEY_ID}/status`, "POST", [{ name: "status", label: "상태", value: "CLOSED", options: [{ value: "CLOSED", label: "종료" }] }, reason])}>종료</button>}
          <button onClick={() => edit("조사 복사", `/surveys/${selected.SURVEY_ID}/copy`, "POST", [{ name: "name", label: "사본 조사명", value: `${show(selected.SURVEY_NAME)} 사본`, maxLength: 150 }])}>복사</button>
        </PermissionGuard>
        <PermissionGuard anyOf={["SATISFACTION_RESULT_READ", "SATISFACTION_MANAGE"]}><button onClick={() => void request<{ results: Row[] }>(`/surveys/${selected.SURVEY_ID}/results`).then((r) => setSurveyResult(r.results)).catch((e) => setError(e.message))}>결과 조회</button></PermissionGuard>
        <PermissionGuard anyOf={["SATISFACTION_RESULT_READ", "SATISFACTION_MANAGE"]}><a className="button-link" href={`/api/surveys/${selected.SURVEY_ID}/results?format=csv`}>결과 CSV</a></PermissionGuard>
        {selected.SURVEY_STATUS === "OPEN" && user.role === "STUDENT" && user.permissions.includes("SATISFACTION_RESPOND") && !responseId && <button onClick={() => void mutate<{ responseId: number }>(`/surveys/${selected.SURVEY_ID}/responses`, "POST").then((r) => setResponseId(r.responseId)).catch((e) => setError(e.message))}>응답 시작</button>}
      </ActionToolbar>}
      {detailBusy ? <LoadingState /> : detailRows.length > 0 && <DataTable<Row> rows={detailRows} rowKey={(r) => String(r.REGISTRATION_ID ?? r.ATTENDANCE_ID ?? r.QUESTION_ID)} columns={[
        ...(pageId === "lectures" || pageId === "attendance"
          ? ["PARTICIPANT_NAME", "STUDENT_NO", "PARTICIPANT_TYPE", "APPLICATION_STATUS", "IS_UNREGISTERED", "CHECKED_AT", "CONFIRMATION_STATUS", "CONFIRMED_BY_LOGIN_ID", "CONFIRMED_AT"]
          : ["QUESTION_ORDER", "QUESTION_TEXT", "QUESTION_TYPE", "IS_REQUIRED"]
        ).map((key) => ({
          key,
          header: labels[key],
          render: (row: Row) => {
            if (key !== "APPLICATION_STATUS") return showField(key, row[key], pageId);
            if (row.IS_UNREGISTERED === "Y") return "미신청 현장 출석";
            if (row.STATUS === "REGISTERED") return row.CHECKED_AT ? "신청" : "미출석";
            return labelFor(row.STATUS);
          },
        })),
        ...(pageId === "attendance" && user.permissions.includes("LECTURE_ATTENDANCE_CONFIRM") ? [{ key: "review", header: "검토", render: (r: Row) => r.CONFIRMATION_STATUS === "PENDING" ? <><button onClick={() => edit("출석 승인", `/lectures/${selected?.LECTURE_ID}/attendance/${r.ATTENDANCE_ID}/review`, "POST", [{ name: "action", label: "처리", value: "CONFIRMED", options: [{ value: "CONFIRMED", label: "승인" }] }, reason])}>승인</button><button onClick={() => edit("출석 반려", `/lectures/${selected?.LECTURE_ID}/attendance/${r.ATTENDANCE_ID}/review`, "POST", [{ name: "action", label: "처리", value: "REJECTED", options: [{ value: "REJECTED", label: "반려" }] }, reason])}>반려</button></> : r.CONFIRMATION_STATUS === "CONFIRMED" ? <button onClick={() => edit("출석 정정 및 마일리지 회수", `/lectures/${selected?.LECTURE_ID}/attendance/${r.ATTENDANCE_ID}/correct`, "POST", [reason])}>정정</button> : r.CONFIRMATION_STATUS === "REJECTED" && r.CORRECTION_STATUS === "CORRECTED" ? <button onClick={() => edit("출석 재확정", `/lectures/${selected?.LECTURE_ID}/attendance/${r.ATTENDANCE_ID}/reconfirm`, "POST", [{ ...reason, label: "재확정 사유" }])}>재확정</button> : "—" }] : []),
        ...(pageId === "surveys" && responseId ? [{ key: "answer", header: "응답", render: (r: Row) => <button onClick={() => edit("문항 답변", `/survey-responses/${responseId}/answers`, "POST", r.QUESTION_TYPE === "SCORE" ? [{ name: "score", label: "점수 (1~5)", type: "number", min: 1, max: 5 }] : [{ name: "answerText", label: "답변", multiline: true, maxLength: 2000 }], { questionId: r.QUESTION_ID })}>답변</button> }] : []),
      ]} />}
      {(["lectures", "attendance"].includes(pageId)) && selected && <a className="button-link" href={`/api/lectures/${selected.LECTURE_ID}/registrations?format=csv`}>참가·출석 명단 CSV 다운로드</a>}
      {logsLoaded && <><h3>강연·출석·마일리지 변경 로그</h3>{auditLogs.length ? <DataTable<Row> rows={auditLogs} rowKey={(r) => String(r.LOG_ID)} columns={["PROCESSED_AT", "ACTOR_LOGIN_ID", "TARGET_TYPE", "TARGET_ID", "ACTION_TYPE", "OLD_VALUE", "NEW_VALUE", "REASON"].map((key) => ({ key, header: labels[key], render: (r) => showField(key, r[key], pageId) }))} /> : <p>조회된 로그가 없습니다.</p>}</>}
      {pageId === "surveys" && responseId && <ActionToolbar><button onClick={() => void mutate(`/survey-responses/${responseId}/complete`, "POST").then(() => { setResponseId(null); setSelected(null); reload("만족도 응답을 제출했습니다."); }).catch((e) => setError(e.message))}>응답 제출</button></ActionToolbar>}
      {surveyResult.length > 0 && (
        <>
          <h3>집계 결과</h3>
          <DataTable<Row>
            rows={surveyResult}
            rowKey={(r) => String(r.QUESTION_ID)}
            columns={["QUESTION_ORDER", "QUESTION_TEXT", "QUESTION_TYPE", "AVERAGE_SCORE", "RESPONSE_COUNT"].map((key) => ({
              key,
              header: key === "RESPONSE_COUNT" ? "응답 수" : labels[key],
              render: (r) => showField(key, r[key], pageId),
            }))}
          />
        </>
      )}
    </Drawer>
    {form && <EditForm spec={form} onClose={() => setForm(null)} onSaved={() => { setForm(null); reload("저장되었습니다."); }} />}
  </>;
}

export function PublicLecturePage({ lectureId, mode }: { lectureId: number; mode: "register" | "check-in" }) {
  const [lecture, setLecture] = useState<Row | null>(null), [error, setError] = useState(""), [done, setDone] = useState(false), [busy, setBusy] = useState(false);
  const [signedInStudent, setSignedInStudent] = useState(false), [sessionKnown, setSessionKnown] = useState(false);
  const [studentIdentity, setStudentIdentity] = useState("");
  useEffect(() => {
    let live = true;
    setStudentIdentity("");
    setSessionKnown(false);
    void Promise.all([
      request<{ lecture: Row }>(`/public/lectures/${lectureId}?mode=${mode}`),
      request<{ user: User }>("/auth/me", {}, false).catch(() => null),
    ]).then(([r, session]) => {
      if (!live) return;
      setLecture(r.lecture);
      const user = session?.user;
      setSignedInStudent(user?.role === "STUDENT");
      if (mode === "register" && user?.role === "STUDENT" && user.studentId != null) {
        void request<{ student: Row }>(`/students/${user.studentId}`).then(({ student }) => {
          if (live && student.DEPARTMENT_NAME && student.STUDENT_NAME) {
            setStudentIdentity(`${student.DEPARTMENT_NAME} ${student.STUDENT_NAME}`);
          }
        }).catch(() => {
          if (live) setStudentIdentity("");
        });
      }
    }).catch((e) => { if (live) setError(e.message); }).finally(() => { if (live) setSessionKnown(true); });
    return () => { live = false; };
  }, [lectureId, mode]);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy(true); setError(""); const form = new FormData(e.currentTarget);
    try {
      const common = signedInStudent ? {} : { participantName: form.get("name"), contactInfo: form.get("contact") };
      if (mode === "register") await mutate(`/lectures/${lectureId}/registrations`, "POST", signedInStudent ? { participantType: "STUDENT" } : { ...common, participantType: "GUEST" });
      else await mutate(`/lectures/${lectureId}/check-in`, "POST", { ...common, token: new URLSearchParams(location.search).get("token") });
      setDone(true);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <main className="public-page"><PageHeader title={mode === "register" ? "강연 참가 신청" : "강연 QR 출석"} description={lecture ? `${show(lecture.TITLE)} · ${show(lecture.LECTURE_START_AT)} · ${show(lecture.LOCATION)}` : undefined} />
    {error && <ErrorState message={error} />}{done ? <p className="state">처리가 완료되었습니다.</p> : <form className="form-stack" onSubmit={submit}>
      {sessionKnown && !signedInStudent && <><label>이름<input name="name" required maxLength={100} /></label><label>연락처<input name="contact" required maxLength={200} /></label></>}
      {signedInStudent && mode === "register" && studentIdentity && <p className="public-lecture-student">{studentIdentity}로 신청합니다.</p>}
      {signedInStudent && mode === "check-in" && <p>로그인한 학생 본인 정보로 출석을 확인합니다.</p>}
      <button disabled={busy || !sessionKnown || !lecture}>{busy ? "처리 중" : mode === "register" ? "참가 신청" : "출석 확인"}</button>
    </form>}
  </main>;
}
