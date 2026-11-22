import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Search } from "lucide-react";
import { normalized } from "../network/client";
import { useWords } from "../state/locale";

interface Choice { value: string; label: string }

/** Compact presentation only: the caller owns selection and exclusivity rules. */
export function SearchableMultiSelect({ label, searchLabel, placeholder, options, value, onToggle }: {
  label: string;
  searchLabel: string;
  placeholder: string;
  options: Choice[];
  value: string[];
  onToggle: (value: string, checked: boolean) => void;
}) {
  const { say } = useWords();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [placement, setPlacement] = useState<CSSProperties>({});
  const visible = options.filter((option) => normalized(option.label).includes(normalized(query.trim())));
  const selected = options.filter((option) => value.includes(option.value));
  const summary = selected.length === 1 ? selected[0].label
    : selected.length ? say(`Đã chọn ${selected.length} mục`, `${selected.length} selected`) : placeholder;

  function positionMenu() {
    if (!trigger.current) return;
    const rect = trigger.current.getBoundingClientRect();
    if (rect.height > 0 && (rect.bottom <= 0 || rect.top >= window.innerHeight)) {
      setOpen(false);
      setQuery("");
      return;
    }
    const width = Math.min(Math.max(rect.width, 320), Math.max(0, window.innerWidth - 24));
    const below = window.innerHeight - rect.bottom - 20;
    const above = rect.top - 20;
    const upward = below < 240 && above > below;
    setPlacement({
      width,
      left: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)),
      maxHeight: Math.max(0, Math.min(400, upward ? above : below)),
      ...(upward ? { bottom: window.innerHeight - rect.top + 8 } : { top: rect.bottom + 8 }),
    });
  }
  function close(restoreFocus = false) {
    setOpen(false);
    setQuery("");
    if (restoreFocus) trigger.current?.focus();
  }
  function toggleMenu() {
    if (open) return close();
    positionMenu();
    setOpen(true);
  }
  useEffect(() => {
    if (!open) return;
    search.current?.focus();
    const outside = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node) || (!menu.current?.contains(target) && !trigger.current?.contains(target))) close();
    };
    const moved = (event: Event) => {
      if (!(event.target instanceof Node) || !menu.current?.contains(event.target)) positionMenu();
    };
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", positionMenu);
    window.addEventListener("scroll", moved, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", positionMenu);
      window.removeEventListener("scroll", moved, true);
    };
  }, [open]);
  function keyboard(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === "Tab") {
      // Let normal Tab navigation continue from the trigger to the next field.
      close(true);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const checkboxes = Array.from(menu.current?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') || []);
      if (!checkboxes.length) return;
      event.preventDefault();
      const current = checkboxes.indexOf(document.activeElement as HTMLInputElement);
      const next = current < 0 ? (event.key === "ArrowDown" ? 0 : checkboxes.length - 1)
        : Math.max(0, Math.min(checkboxes.length - 1, current + (event.key === "ArrowDown" ? 1 : -1)));
      checkboxes[next].focus();
    }
  }
  const popup = open && <div
    ref={menu} id={`${id}-menu`} role="dialog" aria-modal="false" aria-labelledby={`${id}-label`}
    className="mc-search-menu" style={placement} onKeyDown={keyboard}
  >
    <div className="mc-search-filter">
      <Search size={17} aria-hidden="true" />
      <input ref={search} aria-label={searchLabel} placeholder={say("Nhập để tìm kiếm…", "Type to search…")}
        value={query} onChange={(event) => setQuery(event.target.value)} autoComplete="off" />
    </div>
    <div className="mc-search-options" role="group" aria-label={say("Các lựa chọn", "Available choices")}>
      {visible.map((option) => <label key={option.value} title={option.label}>
        <input type="checkbox" checked={value.includes(option.value)} onChange={(event) => onToggle(option.value, event.target.checked)} />
        <span>{option.label}</span>
      </label>)}
      {!visible.length && <p role="status">{say("Không tìm thấy kết quả.", "No matching choices.")}</p>}
    </div>
    <footer>
      <span aria-live="polite">{say(`Đã chọn ${value.length} mục`, `${value.length} selected`)}</span>
      <button type="button" onClick={() => close(true)}>{say("Xong", "Done")}</button>
    </footer>
  </div>;
  return <div className="mc-field mc-multi-select">
    <span id={`${id}-label`}>{label}</span>
    <button ref={trigger} type="button" className="mc-multi-trigger" aria-expanded={open}
      aria-haspopup="dialog" aria-controls={open ? `${id}-menu` : undefined}
      aria-labelledby={`${id}-label ${id}-summary`} title={selected.map((option) => option.label).join("\n")}
      onClick={toggleMenu} onKeyDown={(event) => {
        if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
          event.preventDefault(); positionMenu(); setOpen(true);
        }
      }}>
      <span id={`${id}-summary`}>{summary}</span><ChevronDown size={17} aria-hidden="true" />
    </button>
    {popup && createPortal(popup, (trigger.current?.closest(".mc-workspace") || trigger.current?.closest(".mc-app")) || document.body)}
  </div>;
}
