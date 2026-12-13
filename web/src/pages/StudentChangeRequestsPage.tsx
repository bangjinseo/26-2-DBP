import { useEffect, useState } from "react";
import { PageHeader, DataTable, Pagination, LoadingState, ErrorState, type Column, type User } from "../components";
import { request } from "../api";
import { EditForm, type FormSpec } from "./Forms";
import "./StudentChangeRequestsPage.css";

type Profile = Record<string, string | number | null>;
const statusLabels = {
  PENDING: "승인 대기",
  APPROVED: "승인 완료",
  REJECTED: "반려",
};
type RequestStatus = keyof typeof statusLabels;
type ChangeRequest = {
  REQUEST_ID: number;
  REQUESTED_AT: string;
  REQUEST_STATUS: RequestStatus;
  FIELD_NAMES: string | null;
  REJECTION_REASON: string | null;
};
type ProgressResponse = { latest: ChangeRequest | null; items: ChangeRequest[]; hasNext: boolean };

const stages = ["신청 접수", "승인 대기", "처리 완료"];
const completedStages: Record<RequestStatus, number> = { PENDING: 1, APPROVED: 3, REJECTED: 2 };
const fieldLabels = new Map([
  ["mobile_phone", "연락처"],
  ["email", "이메일"],
  ["sms_yn", "SMS 수신 동의"],
]);
const dateFormat = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium" });

function changedFields(fields: ChangeRequest["FIELD_NAMES"]) {
  return fields?.split(",").map((field) => fieldLabels.get(field)).filter(Boolean).join(", ") || "—";
}

const historyColumns: Column<ChangeRequest>[] = [
  { key: "date", header: "신청 일자", render: (item) => dateFormat.format(new Date(item.REQUESTED_AT)) },
  { key: "fields", header: "변경 항목", render: (item) => changedFields(item.FIELD_NAMES) },
  { key: "status", header: "처리 상태", render: (item) => statusLabels[item.REQUEST_STATUS] },
];

function RequestProgress({ status }: { status: RequestStatus }) {
  const completed = completedStages[status];
  return (
    <ol className="student-change-steps" role="list" aria-label="변경 신청 진행 단계">
      {stages.map((stage, index) => {
        const state = index < completed ? "complete" : index === completed ? "current" : "upcoming";
        return (
          <li key={stage} data-state={state} aria-current={state === "current" ? "step" : undefined}>
            <span className="student-change-step-marker" aria-hidden="true">
              {state === "complete" ? "✓" : index + 1}
            </span>
            <span>{stage}</span>
            {state === "complete" && <span className="sr-only"> 완료</span>}
          </li>
        );
      })}
    </ol>
  );
}

export function studentChangeForm(student: Profile): FormSpec {
  return {
    title: "내 정보 변경요청",
    path: `/students/${student.STUDENT_ID}/change-requests`,
    method: "POST",
    fields: [
      {
        name: "mobilePhone",
        label: "연락처",
        value: student.MOBILE_PHONE ?? "",
        required: false,
        maxLength: 20,
      },
      {
        name: "email",
        label: "이메일",
        type: "email",
        value: student.EMAIL ?? "",
        required: false,
        maxLength: 100,
      },
      {
        name: "smsYn",
        label: "SMS 수신 동의",
        value: student.SMS_YN ?? "N",
        options: [
          { value: "Y", label: "동의" },
          { value: "N", label: "미동의" },
        ],
      },
    ],
  };
}

export function StudentChangeRequestsPage({ user }: { user: User }) {
  const [data, setData] = useState<ProgressResponse | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [version, setVersion] = useState(0);
  const [form, setForm] = useState<FormSpec | null>(null);
  const [opening, setOpening] = useState(false);
  const [formError, setFormError] = useState("");
  const canApply = Boolean(user.studentId && user.permissions.includes("STUDENT_CHANGE_REQUEST"));
  const latest = data?.latest;

  useEffect(() => {
    let live = true;
    setLoading(true);
    setLoadError("");
    request<ProgressResponse>(`/students/change-requests?view=progress&page=${page}`)
      .then((result) => {
        if (!Object.hasOwn(result, "latest")) {
          throw new Error("진행 정보를 불러오려면 API 서버를 다시 시작해 주세요.");
        }
        if (live) setData(result);
      })
      .catch((e) => {
        if (live) setLoadError(e.message);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => { live = false; };
  }, [page, version]);

  async function openForm() {
    setOpening(true);
    setFormError("");
    try {
      const { student } = await request<{ student: Profile }>(`/students/${user.studentId}`);
      setForm(studentChangeForm(student));
    } catch (e) {
      setFormError((e as Error).message);
    } finally {
      setOpening(false);
    }
  }

  return (
    <>
      <PageHeader
        title="내 정보 변경요청"
        description="개인정보 변경 신청 내역 및 처리 상태를 확인할 수 있습니다."
        actions={canApply && (
          <button className="student-change-apply" type="button" disabled={opening} onClick={openForm}>변경 신청</button>
        )}
      />
      {formError && <ErrorState message={formError} />}
      <section className="workspace-section" aria-label="최근 변경 요청 상태">
        <div className="student-change-heading">
          <h2>최근 변경 요청 상태</h2>
          {latest && !loadError && (
            <p className="student-change-status" data-status={latest.REQUEST_STATUS} role="status">
              {statusLabels[latest.REQUEST_STATUS]}
            </p>
          )}
        </div>
        {loadError ? (
          <ErrorState message={loadError} onRetry={() => setVersion((v) => v + 1)} />
        ) : latest ? (
          <>
            <RequestProgress status={latest.REQUEST_STATUS} />
            <dl className="detail-grid student-change-details">
              <dt>신청 일자</dt><dd>{dateFormat.format(new Date(latest.REQUESTED_AT))}</dd>
              <dt>변경 요청 항목</dt><dd>{changedFields(latest.FIELD_NAMES)}</dd>
              <dt>현재 처리 상태</dt><dd>{statusLabels[latest.REQUEST_STATUS]}</dd>
              {latest.REQUEST_STATUS === "REJECTED" && latest.REJECTION_REASON && (
                <><dt>반려 사유</dt><dd className="student-change-reason">{latest.REJECTION_REASON}</dd></>
              )}
            </dl>
            <p className="student-change-note">관리자의 승인이 완료되면 변경된 정보가 반영됩니다.</p>
          </>
        ) : loading ? (
          <LoadingState />
        ) : (
          <p className="student-change-note" role="status">
            {canApply ? "변경 신청 버튼을 눌러 개인정보 변경을 신청하세요." : "접수된 변경 신청이 없습니다."}
          </p>
        )}
      </section>
      {data && !loadError && (
        <section className="workspace-section student-change-history" aria-label="이전 변경 신청 내역">
          <h2>이전 변경 신청 내역</h2>
          {loading ? (
            <LoadingState />
          ) : data.items.length ? (
            <DataTable columns={historyColumns} rows={data.items} rowKey={(item) => item.REQUEST_ID} caption="이전 변경 신청 내역" />
          ) : (
            <p className="student-change-note">변경 신청 내역이 없습니다.</p>
          )}
          {!loading && (page > 1 || data.hasNext) && (
            <Pagination page={page} hasNext={data.hasNext} onChange={setPage} />
          )}
        </section>
      )}
      {form && (
        <EditForm
          spec={form}
          onClose={() => setForm(null)}
          onSaved={() => {
            setForm(null);
            setPage(1);
            setVersion((v) => v + 1);
          }}
        />
      )}
    </>
  );
}
