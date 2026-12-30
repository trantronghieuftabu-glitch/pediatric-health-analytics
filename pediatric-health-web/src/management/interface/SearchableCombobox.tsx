import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search } from "lucide-react";
import { normalized } from "../network/client";
import { useWords } from "../state/locale";
import { Failure } from "./Elements";
import "./searchable-combobox.css";

export type SearchChoice = {
  value: string;
  label: string;
  description?: string;
  keywords?: readonly string[];
  categories?: readonly string[];
  disabled?: boolean;
};

type RemoteSearch = {
  query: string;
  change: (query: string) => void;
  setOpen: (open: boolean) => void;
  loading: boolean;
  error?: unknown;
  retry: () => void;
  pagination?: ReactNode;
};

type Props = {
  label: string;
  searchLabel: string;
  placeholder: string;
  options: readonly SearchChoice[];
  searchPlaceholder?: string;
  emptyMessage?: string;
  summary?: string;
  disabled?: boolean;
  remote?: RemoteSearch;
} & (
  | { multiple?: false; value: string; onChange: (value: string) => void }
  | { multiple: true; value: readonly string[]; onToggle: (value: string, checked: boolean) => void }
);

function matches(option: SearchChoice, terms: readonly string[]) {
  const searchable = normalized([option.label, option.value, option.description, ...(option.keywords ?? [])].join(" "));
  return terms.every(term => searchable.includes(term) ||
    (/^[a-z]\d{2}(?:\.[a-z\d]+)?$/.test(term) && option.categories?.includes(term.slice(0, 3))));
}

/** One popup for local catalogues and server-paged choices. The caller owns saved values. */
export function SearchableCombobox(props: Props) {
  const { label, searchLabel, placeholder, options, disabled, remote } = props;
  const { say } = useWords();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [placement, setPlacement] = useState<CSSProperties>({});
  const [host, setHost] = useState<HTMLElement | null>(null);
  const terms = normalized(query.trim()).split(/\s+/).filter(Boolean);
  const visible = remote || !terms.length ? options : options.filter(option => matches(option, terms));
  const value = props.value;
  const isSelected = (option: SearchChoice) => props.multiple ? props.value.includes(option.value) : value === option.value;
  const selected = options.filter(isSelected);
  const summary = props.summary ?? (props.multiple && value.length > 1
    ? say(`Đã chọn ${value.length} mục`, `${value.length} selected`) : selected[0]?.label ?? placeholder);

  function close(restoreFocus = false) {
    setOpen(false);
    setQuery("");
    remote?.setOpen(false);
    if (restoreFocus) trigger.current?.focus({ preventScroll: true });
  }
  function positionMenu() {
    const node = trigger.current;
    if (!node) return;
    const bounds = node.getBoundingClientRect();
    const dialog = node.closest("dialog")?.getBoundingClientRect();
    const viewport = window.visualViewport;
    const top = viewport?.offsetTop ?? 0, left = viewport?.offsetLeft ?? 0;
    const height = viewport?.height ?? window.innerHeight, width = viewport?.width ?? window.innerWidth;
    if (bounds.height > 0 && (bounds.bottom <= Math.max(top, dialog?.top ?? top)
      || bounds.top >= Math.min(top + height, dialog?.bottom ?? top + height))) {
      close();
      return;
    }
    const popupWidth = Math.min(Math.max(bounds.width, 320), Math.max(0, width - 24));
    const below = top + height - bounds.bottom - 20, above = bounds.top - top - 20;
    const upward = below < 280 && above > below;
    setPlacement({
      width: popupWidth,
      left: Math.max(left + 12, Math.min(bounds.left, left + width - popupWidth - 12)),
      maxHeight: Math.max(0, Math.min(320, upward ? above : below)),
      ...(upward ? { bottom: window.innerHeight - bounds.top + 8 } : { top: bounds.bottom + 8 }),
    });
  }
  function show() {
    const node = trigger.current;
    if (!node || disabled) return;
    // The active modal owns the popup so it stays reachable in its focus scope.
    setHost(node.closest("dialog") ?? node.closest<HTMLElement>(".mc-workspace") ?? node.closest<HTMLElement>(".mc-app") ?? document.body);
    positionMenu();
    setOpen(true);
    remote?.setOpen(true);
  }
  function choose(value: string, checked = true) {
    if ("onToggle" in props) props.onToggle(value, checked);
    else {
      props.onChange(value);
      close(true);
    }
  }
  useLayoutEffect(() => {
    if (!open || !menu.current) return;
    const popup = menu.current;
    // The top layer escapes overflow and transformed containers, including native dialogs.
    if (typeof popup.showPopover === "function") {
      popup.setAttribute("popover", "manual");
      popup.showPopover();
    }
    search.current?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !popup.contains(event.target) && !trigger.current?.contains(event.target)) close();
    };
    const moved = (event: Event) => {
      if (!(event.target instanceof Node) || !popup.contains(event.target)) positionMenu();
    };
    const viewport = window.visualViewport;
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", positionMenu);
    window.addEventListener("scroll", moved, true);
    viewport?.addEventListener("resize", positionMenu);
    viewport?.addEventListener("scroll", positionMenu);
    return () => {
      if (typeof popup.hidePopover === "function" && popup.matches(":popover-open")) popup.hidePopover();
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", positionMenu);
      window.removeEventListener("scroll", moved, true);
      viewport?.removeEventListener("resize", positionMenu);
      viewport?.removeEventListener("scroll", positionMenu);
    };
  }, [open]);
  useLayoutEffect(() => { if (disabled && open) close(); }, [disabled, open]);

  function keyboard(event: KeyboardEvent<HTMLDivElement>) {
    if (event.nativeEvent.isComposing) return;
    const choices = [...(menu.current?.querySelectorAll<HTMLElement>("[data-combobox-choice]:not(:disabled)") ?? [])];
    const index = choices.findIndex(choice => choice === event.target);
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === "Tab" && (!remote?.pagination || event.shiftKey && event.target === search.current)) {
      close(true);
    } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && (index >= 0 || event.target === search.current)) {
      event.preventDefault();
      if (event.key === "ArrowUp" && index === 0) return search.current?.focus();
      const next = index < 0 ? (event.key === "ArrowDown" ? 0 : choices.length - 1)
        : Math.min(choices.length - 1, index + (event.key === "ArrowDown" ? 1 : -1));
      choices[next]?.focus();
    } else if (event.key === "Enter" && (index >= 0 || event.target === search.current)) {
      event.preventDefault();
      (choices[index] ?? choices[0])?.click();
    }
  }
  const popup = open && host && createPortal(
    <div ref={menu} id={`${id}-menu`} role="dialog" aria-label={label} className="mc-search-menu mc-combobox-menu"
      style={placement} onKeyDown={keyboard} onBlur={(event) => {
        if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget) && !trigger.current?.contains(event.relatedTarget)) close();
      }}>
      <div className="mc-search-filter">
        <Search size={17} aria-hidden="true" />
        <input ref={search} aria-label={searchLabel} placeholder={props.searchPlaceholder ?? say("Nhập để tìm kiếm…", "Type to search…")}
          value={remote?.query ?? query} onChange={event => (remote?.change ?? setQuery)(event.target.value)} maxLength={200} autoComplete="off" />
      </div>
      <div className="mc-search-options" role={props.multiple ? "group" : "listbox"} aria-label={label} aria-busy={remote?.loading}>
        {remote?.loading ? <p role="status">{say("Đang tìm…", "Searching…")}</p> : remote?.error
          ? <Failure error={remote.error} retry={remote.retry} /> : visible.map(option => {
            const content = <span>{option.label}{option.description && <small>{option.description}</small>}</span>;
            return props.multiple
              ? <label key={option.value} title={option.label}><input type="checkbox" data-combobox-choice
                  checked={isSelected(option)} disabled={option.disabled} onChange={event => choose(option.value, event.target.checked)} />{content}</label>
              : <button key={option.value} type="button" role="option" tabIndex={-1} data-combobox-choice
                  aria-selected={isSelected(option)} disabled={option.disabled}
                  onClick={() => choose(option.value)}>{content}{isSelected(option) && <Check size={16} aria-hidden="true" />}</button>;
          })}
        {!remote?.loading && !remote?.error && !visible.length && <p role="status">{props.emptyMessage ?? say("Không tìm thấy kết quả.", "No matching choices.")}</p>}
      </div>
      {props.multiple && <footer className="mc-combobox-footer">
        {!remote?.loading && !remote?.error && remote?.pagination}
        <div><span aria-live="polite">{say(`Đã chọn ${value.length} mục`, `${value.length} selected`)}</span>
          <button type="button" onClick={() => close(true)}>{say("Xong", "Done")}</button></div>
      </footer>}
    </div>, host,
  );
  return <div className={`mc-field${props.multiple ? " mc-multi-select" : ""}`} data-pdf-field={label}
    data-pdf-values={props.multiple ? JSON.stringify(selected.map(option => option.label)) : undefined}
    data-pdf-value={selected.map(option => option.label).join(", ") || (props.multiple ? "" : summary)}>
    <span id={`${id}-label`}>{label}</span>
    <button ref={trigger} type="button" className="mc-multi-trigger" aria-expanded={open}
      aria-haspopup="dialog" aria-controls={open ? `${id}-menu` : undefined} disabled={disabled}
      aria-labelledby={`${id}-label ${id}-summary`} title={selected.map(option => option.label).join("\n")}
      onClick={() => open ? close() : show()} onKeyDown={event => {
        if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
          event.preventDefault();
          show();
        }
      }}>
      <span id={`${id}-summary`}>{summary}</span><ChevronDown size={17} aria-hidden="true" />
    </button>
    {popup}
  </div>;
}
