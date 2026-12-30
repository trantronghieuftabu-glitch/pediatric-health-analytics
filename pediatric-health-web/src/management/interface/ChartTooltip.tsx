import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useWords } from "../state/locale";
import "./chart-tooltip.css";

export type TooltipPoint = { x?: number; y?: number };

export const viewportTooltip = {
  position: { x: 0, y: 0 },
  wrapperStyle: { width: 0, height: 0, pointerEvents: "none" },
  isAnimationActive: false,
} as const;

type TooltipRow = { label: ReactNode; value: ReactNode; color?: string; unit?: string };
type TooltipContent = {
  title: ReactNode;
  rows: TooltipRow[];
  unit?: string;
  metadata?: TooltipRow[];
  total?: ReactNode;
  coordinate?: TooltipPoint;
  localOnly?: boolean;
};

export function ChartTooltip({ title, rows, unit, metadata = [], total, coordinate, localOnly }: TooltipContent) {
  const { say } = useWords();
  const marker = useRef<HTMLSpanElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const [host, setHost] = useState<Element | null>(null);
  const floating = coordinate != null;
  const point = useRef(coordinate);
  const updatePosition = useRef<() => void>(() => {});

  useLayoutEffect(() => {
    const anchor = marker.current;
    if (anchor) setHost(anchor.closest("dialog") ?? anchor.closest(".mc-workspace") ?? document.body);
  }, [floating]);

  useLayoutEffect(() => {
    const anchor = marker.current, panel = tip.current;
    const chart = anchor?.closest<HTMLElement>(".recharts-wrapper");
    const wrapper = anchor?.parentElement;
    if (!host || !chart || !wrapper || !panel) return;
    const viewport = window.visualViewport;
    const inset = 8, distance = 12;
    let frame = 0;

    function place() {
      if (!chart || !wrapper || !panel || !point.current) return;
      const { x = 0, y = 0 } = point.current;
      const left = viewport?.offsetLeft ?? 0, top = viewport?.offsetTop ?? 0;
      const root = document.documentElement;
      const width = Math.min(viewport?.width ?? window.innerWidth, root.clientWidth || window.innerWidth);
      const height = viewport?.height ?? (root.clientHeight || window.innerHeight);
      const right = left + width, bottom = top + height;
      const chartBox = chart.getBoundingClientRect();
      const pointX = chartBox.left + x, pointY = chartBox.top + y;
      const hidden = wrapper.style.visibility === "hidden" || (localOnly && !chart.matches(":hover, :focus-within")) ||
        pointX < left || pointX > right || pointY < top || pointY > bottom;
      panel.style.visibility = hidden ? "hidden" : "visible";
      if (hidden) return;
      panel.style.setProperty("--mc-tooltip-width", `${width - inset * 2}px`);
      const box = panel.getBoundingClientRect();
      const fit = (anchor: number, size: number, low: number, high: number) => {
        const after = anchor + distance;
        const before = anchor - distance - size;
        const edge = high - size - inset;
        return Math.max(low + inset, Math.min(after <= edge || before < low + inset ? after : before, edge));
      };
      panel.style.left = `${fit(pointX, box.width, left, right)}px`;
      panel.style.top = `${fit(pointY, box.height, top, bottom)}px`;
    }

    function schedule() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    }

    updatePosition.current = place;
    // Scroll can come from the chart, the page or a native dialog's body.
    window.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);
    viewport?.addEventListener("resize", schedule);
    viewport?.addEventListener("scroll", schedule);
    const size = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    size?.observe(panel);
    size?.observe(chart);
    // Recharts hides its wrapper when Escape dismisses the current point.
    const visibility = new MutationObserver(schedule);
    visibility.observe(wrapper, { attributes: true, attributeFilter: ["style"] });

    return () => {
      cancelAnimationFrame(frame);
      updatePosition.current = () => {};
      size?.disconnect();
      visibility.disconnect();
      window.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
      viewport?.removeEventListener("resize", schedule);
      viewport?.removeEventListener("scroll", schedule);
    };
  }, [host, localOnly]);

  useLayoutEffect(() => {
    point.current = coordinate;
    updatePosition.current();
  });

  const columns = rows.length > 5 ? 2 : 1;
  const entries = (items: TooltipRow[]) => items.map(({ label, value, color, unit: suffix }, index) =>
    <li key={index} className="mc-tooltip-row">
      <span className="mc-tooltip-label">{color && <i style={{ background: color }} aria-hidden="true" />}<span>{label}</span></span>
      <b className="mc-tooltip-value">{value}{suffix && <small>{suffix}</small>}</b>
    </li>);
  const content = <div ref={tip} role="tooltip" className={`mc-data-tooltip${floating ? " mc-floating-chart-tooltip" : ""}`} data-columns={columns}>
    <header>
      <strong>{title}</strong>
      {unit && <small>{unit}</small>}
    </header>
    {!!metadata.length && <ul className="mc-tooltip-metadata">{entries(metadata)}</ul>}
    <ul className="mc-tooltip-grid" style={{ "--mc-tooltip-rows": Math.max(1, Math.ceil(rows.length / columns)) } as CSSProperties}>{entries(rows)}</ul>
    {total != null && <footer><span>{say("Tổng", "Total")}</span><b>{total}</b></footer>}
  </div>;
  return floating ? <><span ref={marker} aria-hidden="true" />{host && createPortal(content, host)}</> : content;
}
