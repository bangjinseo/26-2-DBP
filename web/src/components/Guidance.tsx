import { useEffect, useId, useRef, useState } from "react";

const glossary: Record<string, string> = {
  "배정 예산":
    "현재 사업이나 항목에 배정된 예산입니다. 예산을 옮기면 금액이 달라질 수 있습니다.",
  "승인 지출":
    "관리자가 사용을 승인한 금액입니다. 아직 지급하지 않은 금액도 포함합니다.",
  "남은 예산":
    "배정 예산에서 승인된 지출을 뺀 금액입니다. 승인 대기액은 아직 빼지 않습니다.",
  "예산 집행률":
    "승인된 지출 ÷ 배정 예산 × 100입니다. 100만 원 중 30만 원을 승인하면 30%입니다.",
  "사용 상태":
    "승인된 지출이 배정 예산의 80% 이상 100% 이하면 한도 임박, 100%를 넘으면 한도 초과로 표시합니다.",
  "추가 신청 가능 금액": "배정 예산과 지출 한도 중 작은 금액에서 승인된 지출과 승인 대기액을 뺀 금액입니다. 시뮬레이션 기준이며 일반 신청의 승인 여부는 검토 시 결정됩니다.",
  "승인 대기":
    "신청을 접수하고 아직 승인하거나 반려하지 않은 지출 건수와 금액입니다.",
  "총 수입": "입금 처리가 완료된 수입의 합계입니다.",
  "실제 지급": "지출 승인 후 실제로 지급 처리를 마친 금액입니다.",
  "실제 자금 잔액":
    "입금 완료 금액에서 실제 지급액을 뺀 금액입니다. 입금·지급 기록이 없으면 집계되지 않습니다.",
  "예산 전용":
    "한 예산항목의 금액을 다른 항목으로 옮깁니다. 두 항목을 선택한 뒤 보내는 쪽과 받는 쪽을 확인하세요.",
  "부서 이관": "선택한 예산의 일부를 다른 담당 부서로 옮깁니다.",
  "예상 사용 상태":
    "예상 집행률이 80% 이상이면 한도 임박으로 표시합니다. 배정액이나 지출 한도를 넘기면 한도 초과입니다.",
  "집행 시뮬레이션":
    "지출을 신청하기 전에 예상 잔액과 집행률을 비교합니다. 확정하면 승인 대기 상태로 신청됩니다.",
  "사용 가능 한도":
    "비교할 때는 배정 예산과 지출 한도 중 작은 값에서 승인 지출을 뺍니다. 최종 등록 때는 승인 대기액도 반영합니다.",
  "확정 출석": "출석을 확인한 뒤 담당자가 최종 승인한 인원입니다.",
  미출석:
    "출석이 반려되었거나 강연이 끝난 뒤에도 출석 기록이 없는 신청자입니다.",
  "평균 만족도": "완료한 설문에서 활성화된 점수 문항의 응답을 평균한 값입니다.",
  "가용 예산":
    "지출 한도에서 승인된 금액을 뺀 값입니다. 강연을 승인해도 예산은 자동으로 차감되지 않습니다.",
  TOPCIT:
    "소프트웨어 역량을 평가하는 시험입니다. 회차별로 0~1,000점 사이의 점수를 기록합니다.",
  마일리지:
    "프로그램 참여 실적에 따라 부여되는 점수입니다. 신청 점수와 적립이 확정된 점수를 구분해 확인하세요.",
  "학적 상태": "재학, 휴학, 졸업 등 학교에 등록된 학생의 현재 상태입니다.",
  "완료 응답": "설문을 끝까지 작성해 제출한 응답 수입니다.",
  "검토 대기":
    "출석 확인 기록은 있지만 담당자의 최종 확인이 필요한 인원입니다.",
};
export function HelpTooltip({
  term,
  explanation = glossary[term],
}: {
  term: string;
  explanation?: string;
}) {
  const id = useId(),
    ref = useRef<HTMLSpanElement>(null);
  const [point, setPoint] = useState<{ left: number; top: number }>();
  const pinned = useRef(false);
  function close() {
    pinned.current = false;
    setPoint(undefined);
  }
  function show() {
    const r = ref.current!.getBoundingClientRect();
    const width = Math.min(300, document.documentElement.clientWidth - 32);
    setPoint({
      left: Math.max(
        12,
        Math.min(r.left, document.documentElement.clientWidth - width - 12),
      ),
      top: r.bottom + 145 < innerHeight ? r.bottom + 6 : r.top - 8,
    });
  }
  useEffect(() => {
    if (!point) return;
    const outside = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape, true);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [point]);
  if (!explanation) return null;
  return (
    <span
      className="help"
      ref={ref}
      onMouseEnter={show}
      onMouseLeave={() => {
        if (
          !pinned.current &&
          document.activeElement !== ref.current?.firstChild
        )
          close();
      }}
    >
      <button
        type="button"
        aria-label={term + " 설명"}
        aria-expanded={!!point}
        aria-describedby={point ? id : undefined}
        onFocus={show}
        onBlur={close}
        onClick={() => {
          if (pinned.current) close();
          else {
            pinned.current = true;
            show();
          }
        }}
      >
        ?
      </button>
      {point && (
        <span
          id={id}
          role="tooltip"
          style={{
            ...point,
            transform:
              point.top < ref.current!.getBoundingClientRect().top
                ? "translateY(-100%)"
                : undefined,
          }}
        >
          {explanation}
        </span>
      )}
    </span>
  );
}

const labels: Record<string, string> = {
  OPEN: "사용 가능",
  CLOSED: "마감",
  DRAFT: "작성 중",
  PENDING: "승인 대기",
  APPROVED: "승인 완료",
  REJECTED: "반려",
  CANCELLED: "취소",
  RECEIVED: "입금 완료",
  EXPENSE: "지출",
  INCOME: "수입",
  UNTRACKED: "지급 기록 없음",
  UNPAID: "지급 전",
  PAID: "지급 완료",
  AMOUNT_CHANGE: "금액 변경",
  ITEM_TRANSFER: "예산 전용",
  ASSIGN_PROFESSOR: "담당 교수 연결",
  REGISTER: "참가 신청",
  LECTURE_ATTENDANCE: "강연 출석",
  LECTURE_REGISTRATION: "강연 신청",
  MILEAGE_APPLICATION: "마일리지 신청",
  CHECK_IN: "입장 확인",
  MANUAL: "수동 확인",
  HACKATHON: "해커톤",
  CONTEST: "경진대회",
  SPECIAL_LECTURE: "특강",
  PRESENTATION: "발표회",
  SEMINAR: "세미나",
  WORKSHOP: "워크숍",
  CREATE: "등록",
  UPDATE: "수정",
  EDIT: "수정",
  COPY: "복사",
  DELETE: "삭제",
  STATUS: "상태 변경",
  STATUS_CHANGE: "상태 변경",
  TRANSFER: "예산 전용",
  TRANSFER_IN: "전용 받음",
  TRANSFER_OUT: "전용 보냄",
  DEPARTMENT_TRANSFER: "부서 이관",
  RECRUITING: "모집 중",
  ATTENDANCE: "출석 접수 중",
  COMPLETED: "완료",
  REVOKED: "회수",
  REGISTERED: "신청 완료",
  CONFIRMED: "확정",
  RECONFIRMED: "재확정",
  CORRECTED: "정정",
  ACTIVE: "활성",
  SUSPENDED: "정지",
  MASTER: "마스터관리자",
  ADMIN: "일반관리자",
  PROFESSOR: "담당 교수",
  STUDENT: "학생",
  GUEST: "일반",
  SCORE: "점수형",
  TEXT: "서술형",
  Y: "예",
  N: "아니요",
  LECTURE: "강연",
  MILEAGE: "마일리지",
  IN_PROGRESS: "진행 중",
};
export const labelFor = (v: unknown) =>
  v == null
    ? "—"
    : Object.hasOwn(labels, String(v))
      ? labels[String(v)]
      : String(v);
export const won = (v: unknown) =>
  v == null ? "집계 데이터 없음" : Number(v).toLocaleString("ko-KR") + "원";
export function dateText(v: unknown, withTime = false) {
  if (!v) return "—";
  const d = new Date(String(v));
  if (!Number.isFinite(d.getTime())) return "—";
  const two = (n: number) => String(n).padStart(2, "0");
  return (
    d.getFullYear() +
    "." +
    two(d.getMonth() + 1) +
    "." +
    two(d.getDate()) +
    (withTime ? " " + two(d.getHours()) + ":" + two(d.getMinutes()) : "")
  );
}
