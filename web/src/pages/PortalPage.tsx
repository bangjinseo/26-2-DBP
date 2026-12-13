import {HelpTooltip,dateText} from "../components/Guidance";
const pageHelp:Record<string,string>={
 students:"학생의 기본 정보와 학적 상태를 조회하고 변경 이력을 확인합니다.",
 changes:"학생이 요청한 정보 변경 내용을 검토하고 처리 결과를 확인합니다.",
 topcit:"시험 회차별 점수와 이전 시험 대비 점수 변화를 확인합니다.",
 signups:"신청자의 역할과 등록 정보를 검토하고 가입을 승인하거나 반려합니다.",
 users:"사용자별 역할과 로그인 상태를 확인하고 계정 권한을 관리합니다."
};
import { useEffect, useState } from "react";
import {
  PageHeader,
  SearchPanel,
  ActionToolbar,
  DataTable,
  Tabs,
  Drawer,
  Pagination,
  LoadingState,
  ErrorState,
  PermissionGuard,
  useToast,
  type User,
  type Column,
} from "../components";
import { request } from "../api";
import { EditForm, type FormSpec, type Field } from "./Forms";
type Row = Record<string, string | number | null>;
type List = { items: Row[]; hasNext: boolean };
const reason: Field = { name: "reason", label: "처리 사유", maxLength: 500 };
const remark: Field = {
  name: "remark",
  label: "등록·수정 사유",
  maxLength: 500,
};
const scoreField: Field = {
  name: "score",
  label: "점수 (0~1000)",
  type: "number",
  min: 0,
  max: 1000,
};
const titles: Record<string, string> = {
  students: "학생 인적사항",
  changes: "학생정보 변경 요청",
  topcit: "TOPCIT",
  signups: "가입 승인",
  users: "사용자 관리",
};
const labels: Record<string, string> = {
  STUDENT_ID: "학생 ID",
  STUDENT_NO: "학번",
  STUDENT_NAME: "이름",
  DEPARTMENT_NAME: "학과",
  GRADE: "학년",
  STATUS_NAME: "학적 상태",
  STATUS_CODE: "학적코드",
  MOBILE_PHONE: "연락처",
  EMAIL: "이메일",
  SMS_YN: "SMS 수신",
  ADMISSION_DATE: "입학일",
  ADMISSION_TYPE_NAME: "입학구분",
  STATUS_CHANGED_AT: "학적 변경일",
  COLLEGE_NAME: "대학",
  CAMPUS: "캠퍼스",
  REQUEST_ID: "요청 ID",
  REQUEST_STATUS: "처리 상태",
  REQUESTED_AT: "신청일",
  PROCESSED_AT: "처리일",
  PROCESS_COMMENT: "처리 사유",
  DISPLAY_NAME: "이름",
  REQUESTED_ROLE: "신청 역할",
  LOGIN_ID: "아이디",
  USER_TYPE: "역할",
  ACCOUNT_STATUS: "계정상태",
  LAST_LOGIN_AT: "최근 로그인",
  CREATED_AT: "등록일",
  ROUND_ID: "회차 ID",
  ROUND_NAME: "시험 회차",
  EXAM_DATE: "시험일",
  TOTAL_SCORE: "점수",
  PREVIOUS_SCORE: "이전 점수",
  SCORE_CHANGE: "점수 변화",
  STUDENT_COUNT: "응시 인원",
  AVERAGE_SCORE: "평균",
  MIN_SCORE: "최저",
  MAX_SCORE: "최고",
  FIELD_NAME: "항목",
  OLD_VALUE: "이전 값",
  NEW_VALUE: "신청 값",
  OLD_STATUS_CODE: "이전 학적",
  NEW_STATUS_CODE: "변경 학적",
  CHANGE_DATE: "변경일",
  CHANGE_REASON: "변경 사유",
};
const statusNames: Record<string, string> = {
  ENROLLED:"재학", LEAVE:"휴학", GRADUATED:"졸업", DROPPED:"자퇴",
  PENDING: "승인 대기",
  ACTIVE: "활성",
  SUSPENDED: "정지",
  REJECTED: "반려",
  APPROVED: "승인",
  ADMIN: "일반관리자",
  MASTER: "마스터관리자",
  PROFESSOR: "담당 교수",
  STUDENT: "학생",
};
function display(v: Row[string]) {
  if (v === null || v === undefined) return "—";
  const s = String(v);
  return (
    statusNames[s] ||
    (/^\d{4}-\d{2}-\d{2}T/.test(s) ? dateText(s,true) : s)
  );
}
function details(row: Row) {
  return (
    <dl>
      {Object.entries(row)
        .filter(([k]) => labels[k])
        .map(([k, v]) => (
          <div key={k} style={{ display: "contents" }}>
            <dt>{labels[k]}</dt>
            <dd>{k==="SMS_YN"?(v==="Y"?"수신":"수신 안 함"):display(v)}</dd>
          </div>
        ))}
    </dl>
  );
}
export function PortalPage({ pageId, user }: { pageId: string; user: User }) {
  const [tab, setTab] = useState("scores"),
    [page, setPage] = useState(1),
    [q, setQ] = useState(""),
    [status, setStatus] = useState(""),
    [round, setRound] = useState(""),
    [department, setDepartment] = useState(""),
    [grade, setGrade] = useState("");
  const [query, setQuery] = useState(""),
    [data, setData] = useState<List>({ items: [], hasNext: false }),
    [busy, setBusy] = useState(true),
    [error, setError] = useState(""),
    [version, setVersion] = useState(0);
  const [selected, setSelected] = useState<Row | null>(null),
    [detailRows, setDetailRows] = useState<Row[]>([]),
    [detailError, setDetailError] = useState(""),
    [detailBusy, setDetailBusy] = useState(false),
    [form, setForm] = useState<FormSpec | null>(null);
  const [codes, setCodes] = useState<{ statuses: Row[]; departments: Row[] }>({
    statuses: [],
    departments: [],
  });
  const toast = useToast();
  const path =
    pageId === "students"
      ? "/students"
      : pageId === "changes"
        ? "/students/change-requests"
        : pageId === "signups"
          ? "/admin/signup-requests"
          : pageId === "users"
            ? "/admin/users"
            : `/topcit/${tab}`;
  useEffect(() => {
    let live = true;
    setBusy(true);
    setError("");
    request<List>(`${path}?page=${page}&${query}`)
      .then((d) => {
        if (live) setData(d);
      })
      .catch((e) => {
        if (live) setError(e.message);
      })
      .finally(() => {
        if (live) setBusy(false);
      });
    return () => {
      live = false;
    };
  }, [path, page, query, version]);
  useEffect(() => {
    if (
      user.permissions.some((p) =>
        ["STUDENT_SELF_READ", "STUDENT_MANAGE_READ"].includes(p),
      )
    )
      void request<typeof codes>("/students/codes")
        .then(setCodes)
        .catch(() => {});
  }, [user]);
  useEffect(() => {
    let live = true;
    setDetailRows([]);
    setDetailError("");
    if (!selected || !["students", "changes"].includes(pageId)) return;
    setDetailBusy(true);
    const p =
      pageId === "students"
        ? `/students/${selected.STUDENT_ID}`
        : `/students/change-requests/${selected.REQUEST_ID}`;
    request<{ history?: Row[]; items?: Row[] }>(p)
      .then((d) => {
        if (live) setDetailRows(d.history || d.items || []);
      })
      .catch((e) => {
        if (live) setDetailError(e.message);
      })
      .finally(() => {
        if (live) setDetailBusy(false);
      });
    return () => {
      live = false;
    };
  }, [selected, pageId]);
  function reload() {
    setVersion((v) => v + 1);
  }
  function edit(
    title: string,
    path: string,
    method: string,
    fields: Field[],
    extra?: Record<string, unknown>,
  ) {
    setForm({ title, path, method, fields, extra });
  }
  function clearSearch(){
    setQ("");setStatus("");setRound("");setDepartment("");setGrade("");setQuery("");setPage(1);
  }
  const columnsByPage: Record<string, string[]> = {
    students: [
      "STUDENT_NO",
      "STUDENT_NAME",
      "DEPARTMENT_NAME",
      "GRADE",
      "STATUS_NAME",
      "MOBILE_PHONE",
    ],
    changes: ["STUDENT_NO", "STUDENT_NAME", "REQUEST_STATUS", "REQUESTED_AT"],
    signups: [
      "LOGIN_ID",
      "DISPLAY_NAME",
      "EMAIL",
      "REQUESTED_ROLE",
      "STUDENT_NO",
      "REQUEST_STATUS",
    ],
    users: [
      "LOGIN_ID",
      "EMAIL",
      "USER_TYPE",
      "ACCOUNT_STATUS",
      "LAST_LOGIN_AT",
    ],
    scores: [
      "STUDENT_NO",
      "STUDENT_NAME",
      "ROUND_NAME",
      "DEPARTMENT_NAME",
      "GRADE",
      "TOTAL_SCORE",
      "SCORE_CHANGE",
    ],
    rounds: ["ROUND_ID", "ROUND_NAME", "EXAM_DATE"],
    summary: [
      "ROUND_NAME",
      "DEPARTMENT_NAME",
      "GRADE",
      "STUDENT_COUNT",
      "AVERAGE_SCORE",
      "MIN_SCORE",
      "MAX_SCORE",
    ],
  };
  const keys = columnsByPage[pageId === "topcit" ? tab : pageId];
  const columns: Column<Row>[] = keys.map((k) => ({
    key: k,
    header: labels[k],
    render: (r) => k.endsWith("_AT")||k.endsWith("_DATE")?dateText(r[k]):display(r[k]),
  }));
  if (tab !== "summary" || pageId !== "topcit")
    columns.push({
      key: "detail",
      header: "상세",
      render: (r) => <button onClick={() => setSelected(r)}>상세</button>,
    });
  const staff = user.role === "ADMIN" || user.role === "MASTER";
  return (
    <>
      <PageHeader
        title={titles[pageId]}
        description={<>{user.role==="STUDENT"&&pageId==="students"?"본인 정보와 학적 상태를 확인하고 정보 변경을 요청합니다.":pageHelp[pageId]}{pageId==="topcit"&&<HelpTooltip term="TOPCIT"/>}</>}
      />
      {pageId === "topcit" && (
        <Tabs
          active={tab}
          onChange={(t) => {
            setTab(t);clearSearch();
            setPage(1);
            setSelected(null);
          }}
          items={[
            { id: "scores", label: "점수 목록" },
            { id: "rounds", label: "시험 회차" },
            ...(staff && user.permissions.includes("TOPCIT_MANAGE_READ")
              ? [{ id: "summary", label: "학과·학년별 집계" }]
              : []),
          ]}
        />
      )}
      <SearchPanel active={!!query} onClear={clearSearch}
        onSearch={(e) => {
          e.preventDefault();
          setPage(1);
          const p = new URLSearchParams();
          if (q) p.set("q", q);
          if (status) p.set("status", status);
          if (round) p.set("roundId", round);
          if (department) p.set("departmentId", department);
          if (grade) p.set("grade", grade);
          setQuery(p.toString());
          reload();
        }}
      >
        {["students", "users"].includes(pageId) && (
          <label>
            {pageId === "students" ? "이름·학번" : "아이디·이메일"}
            <input
              type="search" placeholder={pageId==="students"?"학번 또는 학생 이름":"아이디 또는 이메일"}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              maxLength={100}
            />
          </label>
        )}
        {["changes", "signups"].includes(pageId) && (
          <label>
            처리 상태
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">전체</option>
              {["PENDING", "APPROVED", "REJECTED"].map((s) => (
                <option key={s} value={s}>
                  {statusNames[s]}
                </option>
              ))}
            </select>
          </label>
        )}
        {pageId === "topcit" && tab !== "rounds" && (
          <>
            <label>
              회차 ID
              <input
                type="number"
                min="1"
                value={round}
                onChange={(e) => setRound(e.target.value)}
              />
            </label>
            <label>
              학과
              <select
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
              >
                <option value="">전체</option>
                {codes.departments.map((d) => (
                  <option key={d.DEPARTMENT_ID} value={String(d.DEPARTMENT_ID)}>
                    {d.DEPARTMENT_NAME}
                  </option>
                ))}
              </select>
            </label>
            <label>
              학년
              <select value={grade} onChange={(e) => setGrade(e.target.value)}>
                <option value="">전체</option>
                {[1, 2, 3, 4].map((g) => (
                  <option key={g}>{g}</option>
                ))}
              </select>
            </label>
          </>
        )}
        {pageId === "topcit" && tab === "rounds" && <span>시험일 최신순</span>}
      </SearchPanel>
      <ActionToolbar>
        <span>{query?"검색 결과 · ":""}현재 페이지 {data.items.length}건</span>
        <button onClick={reload}>새로고침</button>
        {pageId === "topcit" && staff && (
          <PermissionGuard anyOf={["TOPCIT_MANAGE"]}>
            <button
              onClick={() =>
                edit("시험 회차 등록", "/topcit/rounds", "POST", [
                  { name: "name", label: "회차명", maxLength: 100 },
                  { name: "examDate", label: "시험일", type: "date" },
                ])
              }
            >
              회차 등록
            </button>
            <button
              onClick={() =>
                edit("학생 점수 등록", "/topcit/scores", "POST", [
                  {
                    name: "studentId",
                    label: "학생 ID (학생 상세에서 확인)",
                    type: "number",
                    min: 1,
                  },
                  {
                    name: "roundId",
                    label: "회차 ID (시험 회차 탭에서 확인)",
                    type: "number",
                    min: 1,
                  },
                  scoreField,
                  remark,
                ])
              }
            >
              점수 등록
            </button>
          </PermissionGuard>
        )}
      </ActionToolbar>
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : busy ? (
        <LoadingState />
      ) : (
        <DataTable
          rows={data.items}
          columns={columns}
          rowKey={(r) =>
            String(
              r.STUDENT_ID ??
                r.REQUEST_ID ??
                r.USER_ID ??
                r.SCORE_ID ??
                r.ROUND_ID,
            ) +
            "-" +
            String(r.SCORE_ID ?? r.ROUND_ID ?? "") +
            "-" +
            String(r.DEPARTMENT_ID ?? "") +
            "-" +
            String(r.GRADE ?? "")
          }
        />
      )}
      <Pagination
        page={page}
        hasNext={!busy && data.hasNext}
        onChange={setPage}
      />
      <Drawer
        open={!!selected}
        title={`${titles[pageId]} 상세`}
        onClose={() => setSelected(null)}
      >
        {selected && (
          <>
            {details(selected)}
            {pageId === "students" && (
              <>
                <h3>학적 변경 이력</h3>
                {detailBusy ? (
                  <LoadingState />
                ) : detailError ? (
                  <ErrorState message={detailError} />
                ) : (
                  <DataTable<Row>
                    rows={detailRows}
                    rowKey={(r) => String(r.HISTORY_ID)}
                    columns={[
                      "OLD_STATUS_CODE",
                      "NEW_STATUS_CODE",
                      "CHANGE_DATE",
                      "CHANGE_REASON",
                    ].map((k) => ({
                      key: k,
                      header: labels[k],
                      render: (r) => display(r[k]),
                    }))}
                  />
                )}
                <ActionToolbar>
                  {user.role === "STUDENT" && (
                    <PermissionGuard anyOf={["STUDENT_CHANGE_REQUEST"]}>
                      <button
                        onClick={() =>
                          edit(
                            "학생정보 변경 요청",
                            `/students/${selected.STUDENT_ID}/change-requests`,
                            "POST",
                            [
                              {
                                name: "mobilePhone",
                                label: "연락처",
                                value: selected.MOBILE_PHONE ?? "",
                                required: false,
                                maxLength: 20,
                              },
                              {
                                name: "email",
                                label: "이메일",
                                type: "email",
                                value: selected.EMAIL ?? "",
                                required: false,
                                maxLength: 100,
                              },
                              {
                                name: "smsYn",
                                label: "SMS 수신 동의",
                                value: selected.SMS_YN ?? "N",
                                options: [
                                  { value: "Y", label: "동의" },
                                  { value: "N", label: "미동의" },
                                ],
                              },
                            ],
                          )
                        }
                      >
                        변경 요청
                      </button>
                    </PermissionGuard>
                  )}
                  {staff && (
                    <PermissionGuard anyOf={["STUDENT_MANAGE"]}>
                      <button
                        onClick={() =>
                          edit(
                            "학적상태 변경",
                            `/students/${selected.STUDENT_ID}/status`,
                            "PATCH",
                            [
                              {
                                name: "status",
                                label: "새 학적상태",
                                options: codes.statuses.map((s) => ({
                                  value: String(s.STATUS_CODE),
                                  label: String(s.STATUS_NAME),
                                })),
                              },
                              reason,
                            ],
                          )
                        }
                      >
                        학적 변경
                      </button>
                    </PermissionGuard>
                  )}
                </ActionToolbar>
              </>
            )}
            {pageId === "changes" && (
              <>
                <h3>변경 요청 내용</h3>
                {detailBusy ? (
                  <LoadingState />
                ) : detailError ? (
                  <ErrorState message={detailError} />
                ) : (
                  <DataTable<Row>
                    rows={detailRows}
                    rowKey={(r) => String(r.FIELD_NAME)}
                    columns={["FIELD_NAME", "OLD_VALUE", "NEW_VALUE"].map(
                      (k) => ({
                        key: k,
                        header: labels[k],
                        render: (r) => display(r[k]),
                      }),
                    )}
                  />
                )}
              </>
            )}
            {["changes", "signups"].includes(pageId) &&
              selected.REQUEST_STATUS === "PENDING" && (
                <PermissionGuard
                  anyOf={[
                    pageId === "changes" ? "STUDENT_MANAGE" : "USER_MANAGE",
                  ]}
                >
                  <ActionToolbar>
                    {["APPROVED", "REJECTED"].map((a) => (
                      <button
                        key={a}
                        onClick={() =>
                          edit(
                            statusNames[a],
                            pageId === "changes"
                              ? `/students/change-requests/${selected.REQUEST_ID}`
                              : `/admin/signup-requests/${selected.REQUEST_ID}/${a === "APPROVED" ? "approve" : "reject"}`,
                            "PATCH",
                            [reason],
                            pageId === "changes" ? { action: a } : undefined,
                          )
                        }
                      >
                        {statusNames[a]}
                      </button>
                    ))}
                  </ActionToolbar>
                </PermissionGuard>
              )}
            {pageId === "topcit" && tab === "scores" && staff && (
              <PermissionGuard anyOf={["TOPCIT_MANAGE"]}>
                <button
                  onClick={() =>
                    edit(
                      "점수 수정",
                      `/topcit/scores/${selected.SCORE_ID}`,
                      "PATCH",
                      [
                        { ...scoreField, value: selected.TOTAL_SCORE ?? 0 },
                        remark,
                      ],
                    )
                  }
                >
                  점수 수정
                </button>
              </PermissionGuard>
            )}
            {pageId === "users" && selected.USER_TYPE !== "MASTER" && (
              <PermissionGuard anyOf={["USER_MANAGE"]}>
                <ActionToolbar>
                  <button
                    onClick={() =>
                      edit(
                        "계정 상태 변경",
                        `/admin/users/${selected.USER_ID}/status`,
                        "PATCH",
                        [
                          {
                            name: "status",
                            label: "계정 상태",
                            options: [
                              { value: "ACTIVE", label: "활성" },
                              { value: "SUSPENDED", label: "정지" },
                            ],
                          },
                          reason,
                        ],
                      )
                    }
                  >
                    상태 변경
                  </button>
                  {selected.USER_TYPE !== "STUDENT" && (
                    <button
                      onClick={() =>
                        edit(
                          "역할 변경",
                          `/admin/users/${selected.USER_ID}/role`,
                          "PATCH",
                          [
                            {
                              name: "role",
                              label: "역할",
                              options: [
                                { value: "ADMIN", label: "일반관리자" },
                                { value: "PROFESSOR", label: "담당 교수" },
                              ],
                            },
                            reason,
                          ],
                        )
                      }
                    >
                      역할 변경
                    </button>
                  )}
                </ActionToolbar>
              </PermissionGuard>
            )}
          </>
        )}
      </Drawer>
      {form && (
        <EditForm
          key={form.title + form.path}
          spec={form}
          onClose={() => setForm(null)}
          onSaved={() => {
            setForm(null);
            setSelected(null);
            reload();
            toast("처리되었습니다.");
          }}
        />
      )}
    </>
  );
}
