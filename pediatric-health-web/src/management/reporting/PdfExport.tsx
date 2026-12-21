import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { Download, FileText, X } from "lucide-react";
import { gateway } from "../network/client";
import { can, verifiedOperator, type Operator } from "../security/authority";
import { downloadBlob } from "./chartExport";
import { PDF_MAX_ROWS, reportWord, type PdfOptions, type PdfReport, type ReportLanguage, type ReportLabel } from "./pdfTypes";
import { workspacePdfSource } from "./pdfLabels";
import "./pdf-export.css";

type Source = { report: PdfReport; identity: readonly unknown[]; requirements?: string[] };
type Provider = { element: RefObject<HTMLElement>; read: () => Source };
type Workspace = {
  element: RefObject<HTMLDivElement>;
  title: string;
  language: ReportLanguage;
  requirements: string[];
  operator: Operator;
  sources: Set<Provider>;
};
const PdfContext = createContext<Workspace | null>(null);
export const usePdfWorkspace = () => useContext(PdfContext);

export function PdfWorkspace({ title, language, permission, operator, children }: {
  title: string; language: ReportLanguage; permission: string; operator: Operator; children: ReactNode;
}) {
  const element = useRef<HTMLDivElement>(null), sources = useRef(new Set<Provider>());
  return <PdfContext.Provider value={{ title, language, requirements: [permission], operator, element, sources: sources.current }}>
    <div ref={element} className="mc-pdf-workspace">{children}</div>
  </PdfContext.Provider>;
}

export function usePdfSource(element: RefObject<HTMLElement>, read: () => Source, enabled: boolean) {
  const workspace = usePdfWorkspace();
  const latest = useRef(read);
  latest.current = read;
  const sources = workspace?.sources;
  useEffect(() => {
    if (!enabled || !sources) return;
    const provider = { element, read: () => latest.current() };
    sources.add(provider);
    return () => { sources.delete(provider); };
  }, [element, enabled, sources]);
}

function scopeFrom(element?: HTMLElement | null) {
  if (!element) return [];
  const values = new Map<string, string>();
  const sections = "[data-pdf-scope], .mc-analysis-filter-grid, .mc-focus-toolbar, .mc-season-scope, .mc-forecast-toolbar-controls";
  for (const field of element.querySelectorAll<HTMLElement>(`:is(${sections}) label, :is(${sections}) [data-pdf-field]`)) {
    if (!field.getClientRects().length) continue;
    const explicitLabel = field.getAttribute("data-pdf-field");
    if (explicitLabel) {
      const value = field.getAttribute("data-pdf-value");
      if (value) values.set(explicitLabel, value);
      continue;
    }
    const input = field.querySelector("select, input, button[aria-haspopup]");
    if (!input || input instanceof HTMLInputElement && ["password", "file", "hidden"].includes(input.type)) continue;
    const label = field.querySelector(":scope > span")?.textContent?.trim() ??
      (input instanceof HTMLInputElement && input.type === "checkbox" ? field.textContent?.trim() : undefined);
    const value = input instanceof HTMLSelectElement ? input.selectedOptions[0]?.text?.trim() : input instanceof HTMLInputElement
      ? (input.type === "checkbox" ? (input.checked ? "✓" : "") : input.type === "radio" ? "" : input.value.trim()) : input.textContent?.trim();
    if (label && value && value !== label) values.set(label, value);
  }
  return [...values].map(([label, value]) => ({ label, value }));
}

function assemble(source: Source, workspace: Workspace | null, anchor?: HTMLElement | null): Source {
  const local = anchor?.closest("dialog");
  const filters = [...new Map([...scopeFrom(workspace?.element.current), ...scopeFrom(local), ...source.report.filters ?? []]
    .map(item => [item.label, item])).values()];
  const report = { ...source.report, filters, source: source.report.source ??
    workspacePdfSource(source.report.language, source.requirements?.[0] ?? workspace?.requirements[0]) };
  return { ...source, report, identity: [...source.identity, JSON.stringify(filters), report.source,
    ...source.requirements ?? []] };
}

/** Only contributors explicitly enabled in a permitted workspace can join an aggregate export. */
export function PdfWorkspaceButton({ section, title, filters }: { section?: string; title?: string; filters?: ReportLabel[] } = {}) {
  const workspace = usePdfWorkspace();
  if (!workspace) return null;
  const capture = (): Source => {
    const scope = section ? workspace.element.current?.querySelector(section) : workspace.element.current;
    const items = [...workspace.sources].filter(({ element }) => {
      const node = element.current;
      return node && scope?.contains(node) && !node.closest("dialog") &&
        (node.getClientRects().length > 0 || [...node.children].some(child => child.getClientRects().length > 0));
    });
    const blocks = items.map(item => item.read());
    const metrics = [...(scope?.querySelectorAll<HTMLElement>("[data-pdf-metric], [data-pdf-metrics] > div") ?? [])]
      .filter(node => node.getClientRects().length)
      .map(node => ({ label: node.querySelector("dt")?.textContent ?? "", value: node.querySelector("dd")?.textContent ?? "" }))
      .filter(item => item.label && item.value);
    const sources = [...new Set(blocks.flatMap(block => [
      ...block.report.tables?.map(table => table.source) ?? [],
      ...block.report.figures?.map(figure => figure.source) ?? [],
    ]).filter((label): label is string => !!label))];
    return { report: {
      title: title ?? workspace.title, language: workspace.language, metrics, filters, kind: "summary",
      source: sources.length ? sources.join(" · ") : undefined,
      tables: blocks.flatMap(block => block.report.tables ?? []),
      figures: blocks.flatMap(block => block.report.figures ?? []),
      notes: [reportWord(workspace.language, "Tổng hợp từ các khối số liệu đang hiển thị. Mỗi bảng có phạm vi trích xuất riêng.",
        "Compiled from visible data sections. Each table has its own export scope.")],
    }, identity: [...items, ...blocks.flatMap(block => block.identity), JSON.stringify(metrics)],
    requirements: [...new Set(blocks.flatMap(block => block.requirements ?? []))] };
  };
  return <div className="mc-pdf-workspace-actions"><PdfExportButton capture={capture}
    label={title ?? reportWord(workspace.language, "Báo biểu tổng hợp", "Summary report")} /></div>;
}

function sameSource(left: Source, right: Source) {
  return left.identity.length === right.identity.length && left.identity.every((value, index) => Object.is(value, right.identity[index]));
}

export function PdfExportButton({ capture, label, filename = "graduation-report", disabled = false, extraPermissions = [], png, language, includeValues = false }: {
  capture: () => Source; label?: string; filename?: string; disabled?: boolean; extraPermissions?: string[];
  png?: () => Promise<Blob>; language?: ReportLanguage; includeValues?: boolean;
}) {
  const workspace = usePdfWorkspace();
  const locale = language ?? workspace?.language ?? "vi";
  const word = (vi: string, en: string) => reportWord(locale, vi, en);
  const button = useRef<HTMLButtonElement>(null), dialog = useRef<HTMLDialogElement>(null);
  const head = useId();
  const snapshot = useRef<Source>();
  const task = useRef<AbortController>();
  const live = useRef({ capture, workspace, extraPermissions, disabled });
  live.current = { capture, workspace, extraPermissions, disabled };
  const previewUrl = useRef<string>();
  const [preview, setPreview] = useState<{ url: string; blob: Blob }>();
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [opts, setOpts] = useState<PdfOptions>({
    landscape: false, scope: "all", first: 100, includeFigures: true, includeSummary: true, includeTable: true,
    institution: "", signature: false,
  });
  const captureNow = () => assemble(live.current.capture(), live.current.workspace, button.current);
  function clearPreview() {
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = undefined;
    setPreview(undefined);
  }
  function close() {
    task.current?.abort();
    task.current = undefined;
    clearPreview();
    setBusy(false);
    setOpen(false);
    dialog.current?.close();
    button.current?.focus();
  }
  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
  }, [open]);
  useEffect(() => () => {
    task.current?.abort();
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
  }, []);
  async function checkAccess(signal: AbortSignal) {
    const ctx = live.current.workspace;
    if (!ctx) return; // Public parent export only uses the result already shown on that device.
    const user = verifiedOperator(await gateway.send("/api/auth/me", { signal }));
    if (user.id !== ctx.operator.id || ![...ctx.requirements, ...live.current.extraPermissions, ...snapshot.current?.requirements ?? []]
      .every(permission => can(user, permission)))
      throw new Error(word("Tài khoản không còn quyền xuất dữ liệu này.", "Your account no longer has access to this data."));
  }
  function checkSource() {
    if (live.current.disabled || !snapshot.current || !sameSource(snapshot.current, captureNow()))
      throw new Error(word("Phạm vi đã thay đổi. Hãy đóng và mở lại tùy chọn xuất.", "The scope changed. Close and reopen the export options."));
    return snapshot.current.report;
  }
  function show() {
    snapshot.current = captureNow();
    setError("");
    const tables = snapshot.current.report.tables ?? [];
    const kind = snapshot.current.report.kind ?? "summary";
    setOpts(previous => ({ ...previous, includeSummary: kind !== "chart", includeFigures: kind !== "table",
      includeTable: includeValues || kind !== "chart" || !snapshot.current?.report.figures?.length,
      scope: tables.some(table => !table.rows) ? "page" : "all",
      landscape: tables.some(table => table.columns.length > 7) }));
    setOpen(true);
  }
  function change<K extends keyof PdfOptions>(key: K, value: PdfOptions[K]) {
    clearPreview();
    setError("");
    setOpts(previous => ({ ...previous, [key]: value }));
  }
  async function execute(mode: "preview" | "download" | "png") {
    if (task.current) return;
    const controller = new AbortController();
    task.current = controller;
    setBusy(true);
    setError("");
    try {
      const report = checkSource();
      await checkAccess(controller.signal);
      controller.signal.throwIfAborted();
      checkSource();
      const blob = mode === "png" && png ? await png() : preview?.blob ??
        await (await import("./pdfDocument")).renderPdf(report, opts, controller.signal);
      controller.signal.throwIfAborted();
      checkSource();
      if (mode !== "preview") {
        await checkAccess(controller.signal);
        controller.signal.throwIfAborted();
        checkSource();
        downloadBlob(blob, `${filename}.${mode === "png" ? "png" : "pdf"}`);
      } else if (!preview) {
        await checkAccess(controller.signal);
        controller.signal.throwIfAborted();
        checkSource();
        const url = URL.createObjectURL(blob);
        previewUrl.current = url;
        setPreview({ url, blob });
      }
    } catch (failure) {
      if (!controller.signal.aborted) {
        clearPreview();
        setError(failure instanceof Error ? failure.message : word("Không thể xuất báo biểu.", "The report could not be exported."));
      }
    } finally {
      if (task.current === controller) {
        task.current = undefined;
        setBusy(false);
      }
    }
  }
  const report = snapshot.current?.report, tables = report?.tables ?? [];
  const hasTables = tables.length > 0, hasFigures = !!report?.figures?.length, hasMetrics = !!report?.metrics?.length;
  const hasContent = (hasTables && opts.includeTable) || (hasFigures && opts.includeFigures) || (hasMetrics && opts.includeSummary);
  return <>
    <button ref={button} type="button" className="graduation-pdf-button" disabled={disabled} onClick={show}>
      <FileText size={16} aria-hidden />{label ?? "PDF"}
    </button>
    {open && <dialog ref={dialog} className="graduation-pdf-dialog" aria-labelledby={head} lang={locale}
      onCancel={event => { event.preventDefault(); close(); }}>
      <header><h2 id={head}>{word("Xuất báo biểu", "Export report")}</h2>
        <button type="button" aria-label={word("Đóng", "Close")} onClick={close}><X size={19} /></button></header>
      <div className="graduation-pdf-body">
        <h3>{report?.title}</h3>
        {hasContent && <fieldset disabled={busy}>
          <label>{word("Khổ giấy", "Page size")}<select value={opts.landscape ? "landscape" : "portrait"}
            onChange={event => change("landscape", event.target.value === "landscape")}>
            <option value="portrait">{word("A4 dọc", "A4 portrait")}</option>
            <option value="landscape">{word("A4 ngang", "A4 landscape")}</option>
          </select></label>
          <label>{word("Đơn vị lập báo cáo", "Reporting unit")}<input maxLength={140} value={opts.institution}
            onChange={event => change("institution", event.target.value)} /></label>
          {hasTables && tables.some(table => table.rows) && opts.includeTable && <label>{word("Phạm vi xuất bảng", "Table export scope")}
            <select value={opts.scope} onChange={event => change("scope", event.target.value as PdfOptions["scope"])}>
              <option value="all">{word("Tất cả dòng phù hợp", "All matching rows")}</option>
              <option value="page">{word("Trang hiện tại", "Current page")}</option>
              <option value="first">{word("Giới hạn số dòng", "Limit rows")}</option>
            </select></label>}
          {hasTables && opts.includeTable && opts.scope === "first" && <label>{word("Số dòng tối đa mỗi bảng", "Maximum rows per table")}
            <input type="number" min={1} max={PDF_MAX_ROWS} value={opts.first}
              onChange={event => change("first", Math.max(1, Math.min(PDF_MAX_ROWS, Math.trunc(Number(event.target.value)))))} /></label>}
        </fieldset>}
        <fieldset className="graduation-pdf-contents" disabled={busy}>
          <legend>{word("Nội dung", "Contents")}</legend>
          {hasMetrics && <label><input type="checkbox" checked={opts.includeSummary} onChange={event => change("includeSummary", event.target.checked)} />{word("Chỉ số tổng hợp", "Summary measures")}</label>}
          {hasFigures && <label><input type="checkbox" checked={opts.includeFigures} onChange={event => change("includeFigures", event.target.checked)} />{word("Biểu đồ", "Charts")}</label>}
          {hasTables && <label><input type="checkbox" checked={opts.includeTable} onChange={event => change("includeTable", event.target.checked)} />{word("Bảng số liệu", "Data tables")}</label>}
          <label><input type="checkbox" checked={opts.signature} onChange={event => change("signature", event.target.checked)} />{word("Khu vực chữ ký", "Signature area")}</label>
        </fieldset>
        {!hasTables && !hasFigures && !hasMetrics && <p>{word("Chưa có dữ liệu hiển thị để xuất.", "There are no visible results to export.")}</p>}
        {error && <p role="alert">{error}</p>}
        {preview && <iframe title={word("Xem trước tệp PDF", "PDF preview")} src={preview.url} />}
      </div>
      <footer>
        {busy && <span role="status">{word("Đang tạo tệp…", "Preparing file…")}</span>}
        {png && <button type="button" disabled={busy} onClick={() => void execute("png")}>PNG</button>}
        <button type="button" disabled={busy || !hasContent} onClick={() => void execute("preview")}>{word("Xem trước PDF", "Preview PDF")}</button>
        <button type="button" className="mc-primary" disabled={busy || !hasContent} onClick={() => void execute("download")}><Download size={16} aria-hidden />{word("Tải PDF", "Download PDF")}</button>
      </footer>
    </dialog>}
  </>;
}
