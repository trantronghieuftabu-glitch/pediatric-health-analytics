import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { CalendarDays, Check, ChevronDown, Search } from "lucide-react";
import { stateRules } from "../state/screenState";
import { useWords } from "../state/locale";
import "./period-picker.css";

export function periodLabel(period: string) {
  return stateRules.period(period) && period ? `${period.slice(5)}/${period.slice(0, 4)}` : period;
}

/** Controlled YYYY-MM value; menu/search/manual drafts never enter screen storage. */
export function PeriodPicker({ label, value, change, periods, loading = false, ready = true, disabled = false }: {
  label: string; value: string; change: (period: string) => void; periods: readonly string[];
  loading?: boolean; ready?: boolean; disabled?: boolean;
}) {
  const { say } = useWords(), id = useId();
  const trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null), manualInput = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false), [manual, setManual] = useState(false);
  const [query, setQuery] = useState(""), [draft, setDraft] = useState("");
  const [entry, setEntry] = useState<"month" | "text">("month"), [error, setError] = useState(false);
  const [placement, setPlacement] = useState<CSSProperties>({});
  const choices = useMemo(() => [...new Set(periods.filter(p => !!p && stateRules.period(p)))].sort().reverse(), [periods]);
  const visible = choices.filter(p => `${p} ${periodLabel(p)}`.includes(query.trim()));
  const outside = value && choices.length > 0 && (value < choices.at(-1)! || value > choices[0]);
  const warning = value && ready && !loading && stateRules.period(value) && !choices.includes(value)
    ? outside ? say(`Kỳ ngoài phạm vi nguồn: ${periodLabel(choices.at(-1)!)} – ${periodLabel(choices[0])}.`, `Outside source range: ${periodLabel(choices.at(-1)!)}–${periodLabel(choices[0])}.`)
      : say("Kỳ này chưa được ghi nhận trong danh sách nguồn.", "This period is not recorded in the source catalogue.") : "";

  function close(restoreFocus = false) { setOpen(false); if (restoreFocus) trigger.current?.focus(); }
  function positionMenu() {
    if (!trigger.current) return;
    const rect = trigger.current.getBoundingClientRect();
    if (rect.height > 0 && (rect.bottom <= 0 || rect.top >= window.innerHeight)) return close();
    const width = Math.min(Math.max(rect.width, 300), Math.max(0, window.innerWidth - 24));
    const below = window.innerHeight - rect.bottom - 16, above = rect.top - 16;
    const upward = below < 280 && above > below;
    setPlacement({ width, left: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)),
      maxHeight: Math.max(0, Math.min(420, upward ? above : below)),
      ...(upward ? { bottom: window.innerHeight - rect.top + 8 } : { top: rect.bottom + 8 }) });
  }
  function show() {
    if (disabled) return;
    positionMenu(); setQuery(""); setDraft(value); setManual(false); setEntry("month"); setError(false); setOpen(true);
  }
  function choose(period: string) { change(period); close(true); }
  function apply() {
    const period = draft.trim();
    if (!stateRules.period(period)) { setError(true); manualInput.current?.focus(); return; }
    choose(period);
  }
  useEffect(() => {
    if (!open) return;
    (manual ? manualInput : search).current?.focus();
    const outsideClick = (event: PointerEvent) => {
      if (event.target instanceof Node && !menu.current?.contains(event.target) && !trigger.current?.contains(event.target)) close();
    };
    const moved = (event: Event) => { if (!(event.target instanceof Node) || !menu.current?.contains(event.target)) positionMenu(); };
    document.addEventListener("pointerdown", outsideClick, true);
    window.addEventListener("resize", positionMenu); window.addEventListener("scroll", moved, true);
    return () => { document.removeEventListener("pointerdown", outsideClick, true);
      window.removeEventListener("resize", positionMenu); window.removeEventListener("scroll", moved, true); };
  }, [open, manual, entry]);
  useEffect(() => { if (disabled) close(); }, [disabled]);

  function keyboard(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(true); return; }
    if (manual) return;
    const options = [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') || [])];
    if (!options.length) return;
    const index = options.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = index < 0 ? (event.key === "ArrowDown" ? 0 : options.length - 1)
        : Math.max(0, Math.min(options.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)));
      options[next].focus(); options[next].scrollIntoView?.({ block: "nearest" });
    } else if (index >= 0 && (event.key === "Home" || event.key === "End")) {
      event.preventDefault(); options[event.key === "Home" ? 0 : options.length - 1].focus();
    } else if (event.target === search.current && event.key === "Enter") { event.preventDefault(); options[0].click(); }
  }

  const popup = open && <div ref={menu} className="mc-search-menu mc-period-menu" style={placement}
    id={`${id}-menu`} role="dialog" aria-modal="false" aria-label={`${label} · ${say("Chọn kỳ", "Choose period")}`}
    onKeyDown={keyboard} onBlur={event => {
      if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget) && !trigger.current?.contains(event.relatedTarget)) close();
    }}>
    {manual ? <form className="mc-period-manual" onSubmit={event => { event.preventDefault(); apply(); }}>
      <div className="mc-period-entry-modes">
        <button type="button" aria-pressed={entry === "month"} onClick={() => setEntry("month")}>{say("Chọn bằng lịch", "Use calendar")}</button>
        <button type="button" aria-pressed={entry === "text"} onClick={() => setEntry("text")}>{say("Nhập YYYY-MM", "Type YYYY-MM")}</button>
      </div>
      <label className="mc-field"><span>{say("Tháng/năm", "Month/year")}</span>
        <input ref={manualInput} type={entry} placeholder="YYYY-MM"
          value={draft} aria-invalid={error || undefined} aria-describedby={error ? `${id}-error` : undefined}
          onChange={event => { setDraft(event.target.value); setError(false); }} />
      </label>
      {error && <p id={`${id}-error`} role="alert">{say("Nhập đúng YYYY-MM, tháng từ 01 đến 12.", "Use YYYY-MM, with a month from 01 to 12.")}</p>}
      <div className="mc-period-manual-actions"><button type="button" onClick={() => { setManual(false); setError(false); }}>{say("Danh sách kỳ", "Period list")}</button>
        <button type="submit" className="mc-primary">{say("Áp dụng", "Apply")}</button></div>
    </form> : <>
      <div className="mc-search-filter"><Search size={17} aria-hidden="true" />
        <input ref={search} type="search" aria-label={`${say("Tìm kỳ", "Find period")} · ${label}`} placeholder={say("Tìm tháng hoặc năm…", "Search month or year…")}
          value={query} onChange={event => setQuery(event.target.value)} autoComplete="off" />
      </div>
      <div className="mc-period-options" role="listbox" aria-label={label} aria-busy={loading}>
        {!query && <button type="button" role="option" tabIndex={-1} aria-selected={!value} onClick={() => choose("")}>{say("Tất cả kỳ", "All periods")}{!value && <Check size={16} aria-hidden="true" />}</button>}
        {loading ? <p role="status">{say("Đang tải các kỳ…", "Loading periods…")}</p> : visible.map(period => <button key={period} type="button" role="option" tabIndex={-1}
          aria-selected={value === period} onClick={() => choose(period)}>{periodLabel(period)}{value === period && <Check size={16} aria-hidden="true" />}</button>)}
        {!loading && !visible.length && <p role="status">{say("Không có kỳ phù hợp.", "No matching periods.")}</p>}
      </div>
      <button type="button" className="mc-period-manual-command" onClick={() => { setDraft(value); setManual(true); }}>{say("Chọn tháng thủ công…", "Choose month manually…")}</button>
    </>}
  </div>;
  return <div className="mc-field mc-period-picker" data-pdf-field={label} data-pdf-value={value ? periodLabel(value) : say("Tất cả kỳ", "All periods")}>
    <span id={`${id}-label`}>{label}</span>
    <button ref={trigger} type="button" className="mc-period-trigger" disabled={disabled} aria-busy={loading || undefined}
      aria-labelledby={`${id}-label`} aria-describedby={`${id}-value${warning ? ` ${id}-warning` : ""}`}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? `${id}-menu` : undefined}
      onClick={() => open ? close() : show()} onKeyDown={event => {
        if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) { event.preventDefault(); show(); }
      }}>
      <CalendarDays size={17} aria-hidden="true" /><span id={`${id}-value`}>{value ? periodLabel(value) : say("Tất cả kỳ", "All periods")}</span><ChevronDown size={16} aria-hidden="true" />
    </button>
    {warning && <small id={`${id}-warning`} role="status" className="mc-period-warning">{warning}</small>}
    {popup && createPortal(popup, trigger.current?.closest(".mc-workspace") || trigger.current?.closest(".mc-app") || document.body)}
  </div>;
}
