import { Fragment, createContext, useContext, useEffect, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { useWords } from "./locale";

const VERSION = 1;
const PREFIX = "graduation:admin-ui:v1:";
export const screenStorageKey = (userId: number, screen: string) => `${PREFIX}${userId}:${screen}`;
const icdScreens = ["icd-seasonal", "icd-age", "icd-monthly", "icd-gender", "icd-trend", "icd-areas"];
const analyticsScreens = new Set(["seasonal", "age-analysis", "monthly-disease-analysis", "gender-analysis", "disease-trend-analysis", "areas", ...icdScreens]);
type Guard<T> = (value: unknown) => value is T;
type SavedValues = Record<string, unknown>;
interface ScreenMemory {
  values: SavedValues;
  write: (field: string, value: unknown, fallback: unknown) => void;
  reset: () => void;
  notify: () => void;
  tableSearch: boolean;
  wasRestored: (field: string) => boolean;
}
const Memory = createContext<ScreenMemory | null>(null);
const AnalyticsMemory = createContext<Map<string, SavedValues> | null>(null);

/** One authenticated React workspace owns these filters; never browser storage. */
export function AnalyticsFilterScope({ userId, children }: { userId: number; children: ReactNode }) {
  return <AnalyticsFilterSession key={userId} userId={userId}>{children}</AnalyticsFilterSession>;
}

function AnalyticsFilterSession({ userId, children }: { userId: number; children: ReactNode }) {
  const [screens] = useState(() => new Map<string, SavedValues>());
  useEffect(() => {
    // Remove only this account's obsolete Analytics keys, never other settings.
    for (const screen of analyticsScreens) {
      try { localStorage.removeItem(screenStorageKey(userId, screen)); } catch { /* RAM remains usable without storage. */ }
    }
    removeAnalyticsQuery();
    return () => { screens.clear(); };
  }, [userId, screens]);
  return <AnalyticsMemory.Provider value={screens}>{children}</AnalyticsMemory.Provider>;
}

function removeAnalyticsQuery() {
  const query = new URLSearchParams(location.search);
  let changed = false;
  for (const name of [...query.keys()]) if (name === "icd" || name.startsWith("icd_")) { query.delete(name); changed = true; }
  if (changed) history.replaceState(history.state, "", location.pathname + (query.size ? "?" + query : "") + location.hash);
}

export const stateRules = {
  text: (max = 500): Guard<string> => (v): v is string => typeof v === "string" && v.length <= max && !/[\u0000-\u001f]/.test(v),
  boolean: (v: unknown): v is boolean => typeof v === "boolean",
  integer: (min: number, max: number): Guard<number> => (v): v is number => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max,
  oneOf: <T extends string | number>(values: readonly T[]): Guard<T> => (v): v is T => values.includes(v as T),
  period: (v: unknown): v is string => typeof v === "string" && (v === "" || /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(v)),
  age: (v: unknown): v is string => typeof v === "string" && (v === "" || /^\d{1,4}$/.test(v) && Number(v) <= 2400),
  year: (v: unknown): v is string => typeof v === "string" && (v === "" || /^\d{4}$/.test(v) && Number(v) >= 1900 && Number(v) <= 2200),
  strings: (maxItems = 500, maxLength = 512): Guard<string[]> => (v): v is string[] => Array.isArray(v) && v.length <= maxItems && v.every(s => typeof s === "string" && s.length <= maxLength && !/[\u0000-\u001f]/.test(s)) && new Set(v).size === v.length,
};

function load(key: string): { values: SavedValues; invalid: boolean } {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return { values: {}, invalid: false };
    if (raw.length > 262144) throw new Error("Oversize state");
    const value = JSON.parse(raw);
    if (value?.version !== VERSION || !value.values || typeof value.values !== "object" || Array.isArray(value.values)) throw new Error("Old or invalid state");
    return { values: { ...value.values }, invalid: false };
  } catch { return { values: {}, invalid: true }; }
}

/** No response cache: only explicitly registered, validated UI fields can be written. */
export function ScreenStateScope({ userId, screen, children }: { userId: number; screen: string; children: ReactNode }) {
  const { say } = useWords();
  const key = screenStorageKey(userId, screen);
  const analyticsMemory = useContext(AnalyticsMemory);
  const temporary = analyticsScreens.has(screen);
  const [initial] = useState(() => {
    if (temporary) return { values: { ...analyticsMemory?.get(key) }, invalid: false };
    claimScreenUrl(userId); return load(key);
  });
  const values = useRef(initial.values);
  const restored = useRef(new Set(Object.keys(initial.values)));
  const [notice, setNotice] = useState(initial.invalid);
  const [revision, setRevision] = useState(0);
  const noticePending = useRef(false);
  const noticeRevision = useRef(0);
  const notify = () => { if (!noticePending.current) { const owner = noticeRevision.current; noticePending.current = true; queueMicrotask(() => { if (owner === noticeRevision.current) setNotice(true); }); } };
  function persist() {
    if (temporary) {
      if (Object.keys(values.current).length) analyticsMemory?.set(key, { ...values.current });
      else analyticsMemory?.delete(key);
      return;
    }
    try {
      if (Object.keys(values.current).length) localStorage.setItem(key, JSON.stringify({ version: VERSION, values: values.current }));
      else localStorage.removeItem(key);
    } catch { notify(); }
  }
  useEffect(() => { if (temporary) removeAnalyticsQuery(); }, [key, temporary]);
  useEffect(() => { if (initial.invalid && !Object.keys(values.current).length) { try { localStorage.removeItem(key); } catch { /* Storage may be disabled. */ } } }, [key, initial]);
  const reset = () => {
    if (!mayLeaveScreen()) return;
    values.current = {}; restored.current.clear(); persist(); noticeRevision.current++; setNotice(false); noticePending.current = false;
    removeAnalyticsQuery();
    setRevision(v => v + 1);
  };
  const memory: ScreenMemory = {
    values: values.current, reset, notify,
    wasRestored: field => restored.current.has(field),
    write(field, value, fallback) {
      restored.current.delete(field);
      if (JSON.stringify(value) === JSON.stringify(fallback) || value === undefined) delete values.current[field];
      else values.current[field] = value;
      persist();
    },
    // Patient-import/account/profile search text may contain identifying information.
    tableSearch: !["data-import", "users", "account", "settings", "notifications", "weather-risk"].includes(screen),
  };
  const resettable = !analyticsScreens.has(screen) &&
    !["account", "settings", "notifications", "weather-risk", "dashboard", "forecast", "data-import", "medical-knowledge"].includes(screen) &&
    !screen.startsWith("icd-");
  return <Memory.Provider value={memory}>
    {notice && <p role="status">{say("Một số lựa chọn đã lưu không còn hợp lệ hoặc trình duyệt không cho phép lưu. Hãy kiểm tra bộ lọc; bạn có thể đặt lại mặc định.", "Some saved choices are invalid or browser storage is unavailable. Review the filters or reset defaults.")}</p>}
    {resettable && <div className="mc-toolbar"><button type="button" onClick={reset}>{say("Đặt lại mặc định", "Reset defaults")}</button></div>}
    <Fragment key={revision}>{children}</Fragment>
  </Memory.Provider>;
}

export function useScreenMemory() { return useContext(Memory); }
export function useSavedState<T>(field: string, initial: T | (() => T), guard: Guard<NoInfer<T>>, enabled = true): [T, Dispatch<SetStateAction<T>>] {
  const scope = useContext(Memory);
  const memory = enabled ? scope : null;
  const fallback = useRef<T>(typeof initial === "function" ? (initial as () => T)() : initial);
  const [value, setValue] = useState<T>(() => {
    if (!memory || !Object.hasOwn(memory.values, field)) return fallback.current;
    const candidate = memory.values[field];
    if (guard(candidate)) return candidate;
    memory.notify(); return fallback.current;
  });
  const current = useRef(value); current.current = value;
  const update: Dispatch<SetStateAction<T>> = action => {
    const next = typeof action === "function" ? (action as (v: T) => T)(current.current) : action;
    current.current = next; setValue(next);
    memory?.write(field, guard(next) ? next : fallback.current, fallback.current);
  };
  return [value, update];
}

/** Revalidate restored references once their read-only catalogue has loaded. */
export function useSavedChoiceCheck(field: string, ready: boolean, valid: boolean, recover: () => void) {
  const memory = useContext(Memory);
  useEffect(() => {
    if (ready && !valid && memory?.wasRestored(field)) { memory.notify(); recover(); }
  }, [ready, valid, memory, recover, field]);
}

/** Preserve URL filters for deliberate deep links; never reuse another user's URL state. */
export function claimScreenUrl(userId: number) {
  const previous = history.state?.graduationUiOwner;
  if (previous != null && previous !== userId) {
    const q = new URLSearchParams(location.search);
    for (const key of [...q.keys()]) if (key === "icd" || key.startsWith("icd_")) q.delete(key);
    history.replaceState({ ...history.state, graduationUiOwner: userId }, "", location.pathname + "?" + q);
  } else history.replaceState({ ...history.state, graduationUiOwner: userId }, "", location.href);
}

export function mayLeaveScreen() {
  return window.dispatchEvent(new Event("graduation-before-screen-leave", { cancelable: true }));
}
/** Warn only; never persist editing payloads, passwords, files or API responses. */
export function useUnsavedChanges(dirty: boolean) {
  const { say } = useWords();
  useEffect(() => {
    if (!dirty) return;
    const leave = (event: Event) => {
      if (!event.defaultPrevented && !window.confirm(say("Biểu mẫu có nội dung chưa lưu. Bạn có muốn rời trang và bỏ nội dung đang nhập?", "This form has unsaved changes. Leave and discard the entered content?"))) event.preventDefault();
    };
    const unload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("graduation-before-screen-leave", leave);
    window.addEventListener("beforeunload", unload);
    return () => { window.removeEventListener("graduation-before-screen-leave", leave); window.removeEventListener("beforeunload", unload); };
  }, [dirty, say]);
}
