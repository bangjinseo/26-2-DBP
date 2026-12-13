import { useEffect, useState } from "react";
import { PageHeader, LoadingState, ErrorState, type User } from "../components";
import { request } from "../api";
import { EditForm, type FormSpec } from "./Forms";

type Profile = Record<string, string | number | null>;
const statusLabels = {
  PENDING: "승인 대기",
  APPROVED: "승인",
  REJECTED: "반려",
};
type RequestStatus = keyof typeof statusLabels;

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
  const [latest, setLatest] = useState<RequestStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [version, setVersion] = useState(0);
  const [form, setForm] = useState<FormSpec | null>(null);
  const [opening, setOpening] = useState(false);
  const [formError, setFormError] = useState("");

  useEffect(() => {
    let live = true;
    setLoading(true);
    setLoadError("");
    request<{ items: { REQUEST_STATUS: RequestStatus }[] }>("/students/change-requests")
      .then(({ items }) => {
        if (live) setLatest(items[0]?.REQUEST_STATUS ?? null);
      })
      .catch((e) => {
        if (live) setLoadError(e.message);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => { live = false; };
  }, [version]);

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
        actions={user.studentId && user.permissions.includes("STUDENT_CHANGE_REQUEST") && (
          <button type="button" disabled={opening} onClick={openForm}>변경 신청</button>
        )}
      />
      {formError && <ErrorState message={formError} />}
      <section className="workspace-section" aria-label="최근 변경 요청 상태">
        <h2>최근 변경 요청 상태</h2>
        {loading ? (
          <LoadingState />
        ) : loadError ? (
          <ErrorState message={loadError} onRetry={() => setVersion((v) => v + 1)} />
        ) : (
          <p role="status">{latest ? statusLabels[latest] : "변경 요청 내역이 없습니다."}</p>
        )}
      </section>
      {form && (
        <EditForm
          spec={form}
          onClose={() => setForm(null)}
          onSaved={() => {
            setForm(null);
            setVersion((v) => v + 1);
          }}
        />
      )}
    </>
  );
}
