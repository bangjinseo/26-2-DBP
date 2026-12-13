import {dateText,won} from "../components/Guidance";
import {rate} from "../components/BudgetSummary";
import { useState, useEffect } from "react";
import { request } from "../api";
import {
  PageHeader,
  SearchPanel,
  DataTable,
  Tabs,
  Drawer,
  PermissionGuard,
  ErrorState,
  LoadingState,
  EmptyState,
  type Column,
} from "../components";

type Professor = { PROFESSOR_ID: number; PROFESSOR_NAME: string };
type Attendance = {
  APPLICANTS: number;
  CONFIRMED: number;
  ABSENT: number;
  SATISFACTION: number | null;
};
type Money = { ALLOCATED: number; APPROVED: number };
type Summary = Professor &
  Attendance &
  Money & { AFFILIATION: string | null; LECTURES: number; RATE: number | null };
type Lecture = Professor &
  Attendance & {
    LECTURE_ID: number;
    TITLE: string;
    LECTURE_START_AT: string;
    LOCATION: string;
    STATUS: string;
  };
type Budget = Professor &
  Money & {
    PROJECT_BUDGET_ID: number;
    PROJECT_NAME: string;
    BUDGET_NAME: string;
    BUDGET_CODE: string;
    USE_START_DATE: string | null;
    USE_END_DATE: string | null;
  };
type Report = { summary: Summary[]; lectures: Lecture[]; budgets: Budget[] };
const states: Record<string, string> = {
  CONFIRMED: "확정",
  PENDING: "확인 대기",
  REJECTED: "반려",
  ABSENT: "미출석",
  WAITING: "출석 전",
};
const phases: Record<string, string> = {
  DRAFT: "준비",
  RECRUITING: "모집 중",
  ATTENDANCE: "출석 처리",
  COMPLETED: "종료",
  CANCELLED: "취소",
};
type Detail = {
  lecture: Lecture;
  participants: {
    REGISTRATION_ID: number;
    PARTICIPANT_NAME: string;
    PARTICIPANT_TYPE: string;
    ATTENDANCE: string;
  }[];
  ratings: {
    QUESTION_ID: number;
    QUESTION_TEXT: string;
    ANSWERS: number;
    AVERAGE_SCORE: number;
  }[];
};

function useReport<T>(path: string) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    setData(undefined);
    request<T>("/professor-dashboard" + path, { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted) setData(value);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [path, attempt]);
  return {
    data,
    refresh: () => retry(attempt + 1),
    state: error ? (
      <ErrorState message={error} onRetry={() => retry(attempt + 1)} />
    ) : (
      <LoadingState />
    ),
  };
}
const day = dateText;
const name: Column<Professor> = {
  key: "prof",
  header: "교수",
  render: (r) => r.PROFESSOR_NAME,
};
const attendance: Column<Attendance>[] = [
  { key: "count", header: "신청", render: (r) => r.APPLICANTS },
  { key: "ok", header: "확정 출석", render: (r) => r.CONFIRMED },
  { key: "absent", header: "미출석", render: (r) => r.ABSENT },
  {
    key: "score",
    header: "평균 만족도",
    render: (r) => r.SATISFACTION?.toFixed(2) ?? "—",
  },
];
const amounts: Column<Money>[] = [
  {
    key: "allocated",
    header: "배정 예산",
    render: (r) => won(r.ALLOCATED),
  },
  {
    key: "approved",
    header: "승인 지출",
    render: (r) => won(r.APPROVED),
  },
];

export function LectureDetail({ id }: { id: number }) {
  const { data, state } = useReport<Detail>("/lectures/" + id);
  if (!data) return state;
  return (
    <>
      <h3>{data.lecture.TITLE}</h3>
      <p>
        {day(data.lecture.LECTURE_START_AT)} · {data.lecture.LOCATION}
      </p>
      <h4>참가 신청 및 출석</h4>
      <DataTable
        rows={data.participants}
        rowKey={(r) => r.REGISTRATION_ID}
        caption="참가 신청 및 출석"
        columns={[
          { key: "name", header: "신청자", render: (r) => r.PARTICIPANT_NAME },
          {
            key: "type",
            header: "구분",
            render: (r) => (r.PARTICIPANT_TYPE === "STUDENT" ? "학생" : "일반"),
          },
          {
            key: "status",
            header: "출석",
            render: (r) => states[r.ATTENDANCE],
          },
        ]}
      />
      <h4>만족도 결과</h4>
      <DataTable
        rows={data.ratings}
        rowKey={(r) => r.QUESTION_ID}
        caption="문항별 만족도"
        columns={[
          { key: "q", header: "문항", render: (r) => r.QUESTION_TEXT },
          { key: "n", header: "응답", render: (r) => r.ANSWERS },
          {
            key: "score",
            header: "평균",
            render: (r) => r.AVERAGE_SCORE.toFixed(2),
          },
        ]}
      />
    </>
  );
}

export function ProfessorDashboardPage({ compare }: { compare: boolean }) {
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState("summary");
  const [detail, setDetail] = useState<number>();
  const { data, state, refresh } = useReport<Report>("/?" + query);
  const [options, setOptions] = useState<Summary[]>([]);
  useEffect(() => {
    if (data && !new URLSearchParams(query).has("professorId"))
      setOptions(data.summary);
  }, [data, query]);
  const applied = new URLSearchParams(query);
  return (
    <PermissionGuard
      anyOf={[compare ? "PROFESSOR_REPORT_COMPARE" : "PROFESSOR_REPORT_SELF"]}
    >
      <PageHeader
        title={compare ? "교수별 성과·예산 비교" : "담당 강연 및 사업 예산"}
        description={(compare?"교수별 강연, 참가자, 만족도와 예산 사용 현황을 비교합니다. ":"담당 강연의 신청자, 만족도와 사업별 예산을 확인합니다. ")+"강연 시작일과 지출일 기준이며 배정 예산은 조회 기간과 겹치는 예산의 현재액입니다."}
      />
      <SearchPanel active={!!query} onClear={()=>{setQuery("");setDetail(undefined);refresh()}}
        onSearch={(e) => {
          e.preventDefault();
          const params = new URLSearchParams();
          new FormData(e.currentTarget as HTMLFormElement).forEach((v, k) => {
            if (v) params.set(k, String(v));
          });
          if (params.toString() === query) refresh();
          else setQuery(params.toString());
          setDetail(undefined);
        }}
      >
        {compare && (
          <label>
            담당 교수
            <select name="professorId">
              <option value="">전체 교수</option>
              {options.map((p) => (
                <option key={p.PROFESSOR_ID} value={p.PROFESSOR_ID}>
                  {p.PROFESSOR_NAME} · {p.AFFILIATION || p.PROFESSOR_ID}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          시작일
          <input type="date" name="from" />
        </label>
        <label>
          종료일
          <input type="date" name="to" />
        </label>
      </SearchPanel>
      {!data ? (
        state
      ) : !data.summary.length ? (
        <EmptyState message="연결된 교수 정보가 없습니다. 관리자에게 담당 계정 연결을 요청하세요." />
      ) : (
        <>
          <p>
            {applied.has("from") || applied.has("to")
              ? (applied.get("from") || "처음") + " ~ " + (applied.get("to") || "종료일 제한 없음")
              : "전체 기간"}{" "}
            · 교수 {data.summary.length}명 · 강연{" "}
            {data.summary.reduce((n, p) => n + p.LECTURES, 0)}건 · 신청{" "}
            {data.summary.reduce((n, p) => n + p.APPLICANTS, 0)}명 · 출석 확정{" "}
            {data.summary.reduce((n, p) => n + p.CONFIRMED, 0)}명
          </p>
          <Tabs
            items={[
              { id: "summary", label: compare ? "교수별 비교" : "성과 요약" },
              { id: "lectures", label: "담당 강연" },
              { id: "budgets", label: "사업 예산" },
            ]}
            active={tab}
            onChange={setTab}
          />
          {tab === "summary" ? (
            <>
              <DataTable<Summary>
                rows={data.summary}
                rowKey={(r) => r.PROFESSOR_ID}
                columns={[
                  name,
                  {
                    key: "affiliation",
                    header: "소속",
                    render: (r) => r.AFFILIATION || "—",
                  },
                  {
                    key: "lectures",
                    header: "강연",
                    render: (r) => r.LECTURES,
                  },
                  ...attendance,
                  ...amounts,
                  {
                    key: "rate",
                    header: "예산 집행률",
                    render: (r) =>
                      r.ALLOCATED===0?"배정 예산 없음":rate(r.RATE),
                  },
                ]}
              />
              <p>
                취소 강연은 집계에서 제외합니다. 미출석은 출석 반려와 종료 후
                출석 기록이 없는 신청자입니다. 공동 담당 사업의 예산과 지출은 각
                교수에게 전액 표시됩니다.
              </p>
            </>
          ) : tab === "lectures" ? (
            <DataTable<Lecture>
              rows={data.lectures}
              rowKey={(r) => r.LECTURE_ID}
              columns={[
                name,
                {
                  key: "day",
                  header: "강연일",
                  render: (r) => day(r.LECTURE_START_AT),
                },
                {
                  key: "title",
                  header: "강연명",
                  render: (r) => (
                    <button onClick={() => setDetail(r.LECTURE_ID)}>
                      {r.TITLE}
                    </button>
                  ),
                },
                {
                  key: "phase",
                  header: "상태",
                  render: (r) => phases[r.STATUS],
                },
                ...attendance,
              ]}
            />
          ) : (
            <DataTable<Budget>
              rows={data.budgets}
              rowKey={(r) => r.PROFESSOR_ID + "-" + r.PROJECT_BUDGET_ID}
              columns={[
                name,
                {
                  key: "project",
                  header: "사업",
                  render: (r) => r.PROJECT_NAME,
                },
                {
                  key: "budget",
                  header: "예산",
                  render: (r) =>
                    r.BUDGET_NAME || r.BUDGET_CODE || r.PROJECT_BUDGET_ID,
                },
                {
                  key: "period",
                  header: "사용 기간",
                  render: (r) =>
                    day(r.USE_START_DATE) + " ~ " + day(r.USE_END_DATE),
                },
                ...amounts,
              ]}
            />
          )}
        </>
      )}
      <Drawer
        open={detail !== undefined}
        title="담당 강연 상세"
        onClose={() => setDetail(undefined)}
      >
        {detail !== undefined && <LectureDetail key={detail} id={detail} />}
      </Drawer>
    </PermissionGuard>
  );
}
