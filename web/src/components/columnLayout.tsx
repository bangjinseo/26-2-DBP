import { useLayoutEffect, useRef, useState, type PointerEvent } from "react";

export type Sizing = {
  key: string;
  header: string;
  minWidth?: number;
  maxWidth?: number;
  align?: "left" | "right" | "center";
};
export function alignment(c: Sizing) {
  return (
    c.align ??
    (/금액|잔액|예산$|수입|지출|지급|비율|집행률|한도|점수|평균|정원|인원|변경 전|변경 후|^신청$|^미출석$|^출석 확정$|^확정 출석$|^최저$|^최고$|학년|적립|인원|^검토 대기$|^완료 응답$|^강연$|건수$/.test(
      c.header,
    )
      ? "right"
      : /상태|상세|구분|처리$|관리$|검토|승인$|확정$|선택/.test(c.header)
        ? "center"
        : "left")
  );
}
type Limit = { min: number; max: number; ideal: number };
const sum = (a: number[]) => a.reduce((v, w) => v + w, 0);
function load(key: string, count: number) {
  try {
    const a = JSON.parse(localStorage.getItem(key) ?? "null");
    if (
      Array.isArray(a) &&
      a.length === count &&
      a.every((n) => Number.isFinite(n) && n > 0 && n <= 10000)
    )
      return a as number[];
  } catch {
    /* Storage can be disabled. */
  }
  return null;
}
// Allocate every minimum first. Redistribute spare space until capped columns fit.
function fit(limits: Limit[], room: number, preferred: number[] | null) {
  const widths = limits.map((l) => l.min);
  let spare = room - sum(widths);
  for (let pass = 0; pass <= widths.length && spare > 0.01; pass++) {
    const weights = limits.map((l, i) =>
      widths[i] >= l.max
        ? 0
        : Math.max(0, (preferred?.[i] ?? l.ideal) - widths[i]),
    );
    if (!sum(weights))
      limits.forEach((l, i) => {
        if (widths[i] < l.max) weights[i] = l.ideal;
      });
    const total = sum(weights);
    if (!total) break;
    widths.forEach(
      (w, i) =>
        (widths[i] = Math.min(limits[i].max, w + (spare * weights[i]) / total)),
    );
    spare = room - sum(widths);
  }
  return widths;
}
function measure(table: HTMLTableElement, columns: Sizing[], offset: number) {
  const canvas = document.createElement("canvas").getContext("2d")!;
  const style = getComputedStyle(table);
  canvas.font = style.fontSize + " " + style.fontFamily;
  const records = Array.from(table.tBodies[0].rows).filter(
    (row) => !row.classList.contains("expanded-table-row"),
  );
  return columns.map((c, i) => {
    const cells = records.map((row) => row.cells[i + offset]);
    const text = cells.map(
      (cell) => cell.querySelector(".cell-content")?.textContent ?? "",
    );
    const numeric = text.every(
      (v) => /^[₩+\d,.%원\s—-]+$/.test(v) || v === "집계 데이터 없음",
    );
    const longest = Math.ceil(
      Math.max(0, ...text.map((v) => canvas.measureText(v).width)),
    );
    const min =
      c.minWidth ??
      (numeric
        ? Math.max(62, longest + 22)
        : /상세|처리$|검토/.test(c.header)
          ? 84
          : /일자|일시|날짜|일$|학번|연락처|시작|종료|최근 로그인|사용 기간/.test(
                c.header,
              )
            ? 102
            : 74);
    const max = Math.max(min, c.maxWidth ?? (numeric ? 240 : 540));
    const ideal = Math.min(
      max,
      Math.max(
        min,
        Math.min(250, longest + 28),
        Math.min(136, canvas.measureText(c.header).width + 32),
      ),
    );
    return { min, max, ideal };
  });
}
export function useColumnLayout(
  columns: Sizing[],
  selectable: boolean,
  scope: string,
  rows: unknown[],
) {
  const ref = useRef<HTMLDivElement>(null);
  const key =
    "portal:widths:v1:" + scope + ":" + columns.map((c) => c.key).join("|");
  const [saved, setSaved] = useState<{ key: string; widths: number[] | null }>(
    () => ({ key, widths: load(key, columns.length) }),
  );
  const [layout, setLayout] = useState<{ room: number; limits: Limit[] }>({
    room: 0,
    limits: [],
  });
  const [drag, setDrag] = useState<{
    index: number;
    start: number;
    initial: number[];
    widths: number[];
  } | null>(null);
  useLayoutEffect(() => {
    const wrapper = ref.current;
    if (!wrapper) return;
    const table = wrapper.querySelector("table")!;
    const limits = measure(table, columns, selectable ? 1 : 0);
    let previous = -1;
    const update = () => {
      if (wrapper.clientWidth === previous) return;
      previous = wrapper.clientWidth;
      const room = wrapper.clientWidth - (selectable ? 40 : 0);
      setLayout({
        room,
        limits: limits.map((l) => ({
          ...l,
          max:
            sum(limits.map((column) => column.max)) < room
              ? Math.max(l.max, room / limits.length + 90)
              : l.max,
        })),
      });
      setDrag(null);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(wrapper);
    return () => observer.disconnect();
  }, [key, rows, selectable]);
  useLayoutEffect(() => {
    setSaved({ key, widths: load(key, columns.length) });
  }, [key]);
  const { room, limits } = layout;
  const pref = saved.key === key ? saved.widths : null;
  const stacked =
    room < 530 ||
    limits.length !== columns.length ||
    room < sum(limits.map((l) => l.min));
  const widths = drag?.widths ?? fit(limits, room, pref);
  function persist(next: number[] | null) {
    setSaved({ key, widths: next });
    try {
      if (next) localStorage.setItem(key, JSON.stringify(next));
      else localStorage.removeItem(key);
    } catch {
      /* Keep session settings. */
    }
  }
  function adjust(initial: number[], i: number, delta: number) {
    const next = [...initial];
    const j = i + 1;
    const dx = Math.min(
      limits[i].max - initial[i],
      initial[j] - limits[j].min,
      Math.max(limits[i].min - initial[i], initial[j] - limits[j].max, delta),
    );
    next[i] += dx;
    next[j] -= dx;
    return next;
  }
  function handle(i: number) {
    if (stacked || i === columns.length - 1) return null;
    const moved = (e: PointerEvent) =>
      drag && adjust(drag.initial, i, e.clientX - drag.start);
    return (
      <span
        className="column-handle"
        role="separator"
        aria-orientation="vertical"
        tabIndex={0}
        aria-label={columns[i].header + " 열 너비"}
        aria-valuenow={Math.round(widths[i])}
        aria-valuemin={limits[i].min}
        aria-valuemax={limits[i].max}
        title="드래그 또는 좌우 방향키로 조절 · 두 번 클릭하면 내용에 맞춤"
        data-moving={drag?.index === i}
        onPointerDown={(e) => {
          if (e.button !== 0 || !e.isPrimary) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setDrag({ index: i, start: e.clientX, initial: widths, widths });
        }}
        onPointerMove={(e) => {
          if (
            drag?.index === i &&
            e.currentTarget.hasPointerCapture(e.pointerId)
          )
            setDrag({ ...drag, widths: moved(e)! });
        }}
        onPointerUp={(e) => {
          if (drag?.index === i) {
            if (e.clientX !== drag.start) persist(moved(e));
            setDrag(null);
          }
        }}
        onLostPointerCapture={() => setDrag(null)}
        onDoubleClick={() =>
          persist(adjust(widths, i, limits[i].ideal - widths[i]))
        }
        onKeyDown={(e) => {
          if (["ArrowLeft", "ArrowRight", "Enter", "Home"].includes(e.key)) {
            e.preventDefault();
            if (e.key === "Home") persist(null);
            else
              persist(
                adjust(
                  widths,
                  i,
                  e.key === "Enter"
                    ? limits[i].ideal - widths[i]
                    : e.key === "ArrowLeft"
                      ? -12
                      : 12,
                ),
              );
          }
        }}
      />
    );
  }
  const guide = drag
    ? sum(widths.slice(0, drag.index + 1)) + (selectable ? 40 : 0)
    : null;
  return {
    ref,
    stacked,
    widths,
    handle,
    guide,
    custom: !!pref,
    reset: () => persist(null),
  };
}
