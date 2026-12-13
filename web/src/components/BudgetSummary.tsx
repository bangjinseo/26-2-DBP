import { HelpTooltip, won } from "./Guidance";
type Row = Record<string, string | number | null>;
export function rate(value: Row[string]) {
  return value == null
    ? "계산 불가"
    : Number(value).toLocaleString("ko-KR", { maximumFractionDigits: 2 }) + "%";
}
export function Decision({
  status,
  full = false,
  simulation = false,
}: {
  status: Row[string];
  full?: boolean;
  simulation?: boolean;
}) {
  if (status === "OVER_LIMIT")
    return (
      <span className="budget-warning is-over">
        {simulation ? "한도 초과" : "예산 초과"}
      </span>
    );
  if (status === "NEAR_LIMIT")
    return (
      <span className="budget-warning is-near">
        {full ? "예산 전액 사용" : "한도 임박"}
      </span>
    );
  return <span>{status === "NORMAL" ? "정상" : "계산 불가"}</span>;
}
export function Usage({ row }: { row: Row }) {
  if (row.CURRENT_AMOUNT === 0)
    return <span className="muted">배정 예산 없음</span>;
  return (
    <>
      <strong>{rate(row.EXECUTION_RATE)}</strong>
      <br />
      <Decision
        status={row.DECISION_STATUS}
        full={row.CURRENT_AMOUNT === row.APPROVED_EXPENSE}
      />
    </>
  );
}
// The unpaginated item view matches item codes; the summary endpoint searches budget codes.
export function itemTotals(items: Row[]): Row {
  const total = (k: string) => items.reduce((n, r) => n + Number(r[k] ?? 0), 0);
  const current = total("CURRENT_AMOUNT"),
    approved = total("APPROVED_EXPENSE");
  return {
    CURRENT_AMOUNT: current,
    APPROVED_EXPENSE: approved,
    BUDGET_BALANCE: total("BUDGET_BALANCE"),
    EXECUTION_RATE: current ? (100 * approved) / current : null,
    PENDING_COUNT: total("PENDING_EXPENSE_COUNT"),
    PENDING_AMOUNT: null,
  };
}
export function BudgetSummary({
  row,
  filtered = false,
}: {
  row: Row;
  filtered?: boolean;
}) {
  return (
    <section
      className={"budget-totals" + (filtered ? " filtered" : "")}
      aria-label={filtered ? "검색 결과 합계" : "전체 예산 합계"}
    >
      <div>
        <span>
          {filtered ? "검색 결과 예산" : "전체 배정 예산"}
          <HelpTooltip term="배정 예산" />
        </span>
        <strong>{won(row.CURRENT_AMOUNT)}</strong>
      </div>
      <div>
        <span>
          승인된 지출 금액
          <HelpTooltip term="승인 지출" />
        </span>
        <strong>{won(row.APPROVED_EXPENSE)}</strong>
      </div>
      <div>
        <span>
          남은 예산
          <HelpTooltip term="남은 예산" />
        </span>
        <strong>{won(row.BUDGET_BALANCE)}</strong>
      </div>
      <div>
        <span>
          예산 집행률
          <HelpTooltip term="예산 집행률" />
        </span>
        <strong>
          {row.CURRENT_AMOUNT === 0
            ? "배정 예산 없음"
            : rate(row.EXECUTION_RATE)}
        </strong>
        {row.EXECUTION_RATE != null && (
          <progress
            aria-label="배정 예산 사용 비율"
            max={100}
            value={Math.min(100, Math.max(0, Number(row.EXECUTION_RATE)))}
          />
        )}
      </div>
      <div>
        <span>
          승인 대기
          <HelpTooltip term="승인 대기" />
        </span>
        <strong>{row.PENDING_COUNT ?? "—"}건</strong>
        {row.PENDING_AMOUNT != null && <span>{won(row.PENDING_AMOUNT)}</span>}
      </div>
    </section>
  );
}
