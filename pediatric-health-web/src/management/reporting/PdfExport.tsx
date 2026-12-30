import { createContext, useContext, useEffect, useId, useRef, useState, type Context, type ReactNode, type RefObject } from "react";
import { Download, FileText, X } from "lucide-react";
import { gateway } from "../network/client";
import { can, verifiedOperator, type Operator } from "../security/authority";
import { downloadBlob } from "./chartExport";
import { PDF_MAX_CELLS, PDF_MAX_ROWS, reportWord, type PdfOptions, type PdfReport, type ReportLanguage, type ReportLabel } from "./pdfTypes";
import { pdfCategory, pdfFilter, pdfLabel, pdfNumber, pdfText, workspacePdfSource } from "./pdfLabels";
import { planPdfExport } from "./pdfPartition";
import type { PdfExportProgress } from "./pdfDocument";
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
// Keep a single Context identity if a dev server/HMR graph evaluates this module twice.
const PDF_CONTEXT_KEY = Symbol.for("pediatric-health.PdfContext");
const globalContexts = globalThis as Record<symbol, unknown>;
const PdfContext = (globalContexts[PDF_CONTEXT_KEY] ??=
  createContext<Workspace | null>(null)) as Context<Workspace | null>;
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

function scopeFrom(element: HTMLElement | null | undefined, language: ReportLanguage) {
  if (!element) return [];
  const values = new Map<string, ReportLabel>();
  const sections = "[data-pdf-scope], .mc-analysis-filter-grid, .mc-focus-toolbar, .mc-season-scope, .mc-forecast-toolbar-controls";
  for (const field of element.querySelectorAll<HTMLElement>(`:is(${sections}) label, :is(${sections}) [data-pdf-field]`)) {
    if (!field.getClientRects().length || field.closest(".graduation-pdf-dialog")) continue;
    const explicitLabel = field.getAttribute("data-pdf-field");
    if (explicitLabel) {
      const choices = field.getAttribute("data-pdf-values");
      const value = field.getAttribute("data-pdf-value");
      if (choices) {
        const labels = JSON.parse(choices) as string[];
        if (labels.length) values.set(explicitLabel, { label: pdfLabel(explicitLabel, language),
          value: labels.map(value => pdfFilter({ label: explicitLabel, value }, language).value).join(", ") });
      } else if (value) values.set(explicitLabel, pdfFilter({ label: explicitLabel, value }, language));
      continue;
    }
    const input = field.querySelector("select, input, button[aria-haspopup]");
    if (!input || input.hasAttribute("disabled") || input instanceof HTMLInputElement && ["password", "file", "hidden"].includes(input.type)) continue;
    const label = field.querySelector(":scope > span")?.textContent?.trim() ??
      (input instanceof HTMLInputElement && input.type === "checkbox" ? field.textContent?.trim() : undefined);
    const value = input instanceof HTMLSelectElement ? input.selectedOptions[0]?.text?.trim() : input instanceof HTMLInputElement
      ? (input.type === "checkbox" ? input.checked ? reportWord(language, "Có", "Yes") : "" :
        input.type === "radio" ? "" : input.value.trim()) : input.textContent?.trim();
    if (label && value && value !== label) values.set(label, pdfFilter({ label, value }, language));
  }
  return [...values.values()];
}

function assemble(source: Source, workspace: Workspace | null, anchor?: HTMLElement | null): Source {
  const local = anchor?.closest("dialog");
  const { language } = source.report;
  const screenScope = source.report.audience ? [] : scopeFrom(workspace?.element.current, language);
  const filters = [...new Map([...screenScope, ...scopeFrom(local, language),
    ...(source.report.filters ?? []).map(item => pdfFilter(item, language))].map(item => [item.label, item])).values()];
  const report = { ...source.report, filters, source: source.report.source ??
    workspacePdfSource(source.report.language, source.requirements?.[0] ?? workspace?.requirements[0]) };
  return { ...source, report, identity: [...source.identity, language, JSON.stringify(filters), report.source,
    ...source.requirements ?? []] };
}

/** Only contributors explicitly enabled in a permitted workspace can join an aggregate export. */
export function PdfWorkspaceButton({ section, title, filters, metrics: suppliedMetrics, notes, audience, inline = false }: {
  section?: string; title?: string; filters?: ReportLabel[]; metrics?: ReportLabel[]; notes?: string[]; audience?: PdfReport["audience"]; inline?: boolean;
} = {}) {
  const workspace = usePdfWorkspace();
  if (!workspace) return null;
  const capture = (): Source => {
    const scope = section ? workspace.element.current?.querySelector(section) : workspace.element.current;
    const items = [...workspace.sources].flatMap(provider => {
      const node = provider.element.current;
      if (!node || !scope?.contains(node) || node.closest("dialog") || !section && node.closest(".mc-pdf-separate") ||
        !(node.getClientRects().length > 0 || [...node.children].some(child => child.getClientRects().length > 0))) return [];
      return [{ provider, node }];
    }).sort((a, b) => a.node.compareDocumentPosition(b.node) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
    const blocks = items.map(({ provider }) => provider.read()).filter(block =>
      block.requirements?.every(permission => workspace.requirements.includes(permission)) ?? true);
    const language = workspace.language;
    const metrics = suppliedMetrics ?? [...(scope?.querySelectorAll<HTMLElement>("[data-pdf-metric], [data-pdf-metrics] > div") ?? [])]
      .filter(node => node.getClientRects().length && (section || !node.closest(".mc-pdf-separate")))
      .map(node => {
        const label = node.getAttribute("data-pdf-label") ?? node.querySelector("dt")?.textContent ?? "";
        const value = node.querySelector<HTMLElement>("dd");
        const number = value?.getAttribute("data-pdf-number");
        return { label: pdfLabel(label, language), value: number == null ? pdfCategory(value?.getAttribute("data-pdf-value") ??
          value?.textContent ?? "", language) : pdfNumber(Number(number), language) };
      })
      .filter(item => item.label && item.value);
    // Standalone chart/table exports retain their full scope. In a summary a chart
    // and its corresponding values table would present the same data twice.
    const lead = blocks.find(block => block.report.figures?.length)?.report;
    const figure = lead?.figures?.[0];
    const tables = blocks.flatMap(block => block.report.kind === "table" ? block.report.tables ?? [] : []);
    return { report: {
      title: title ?? workspace.title, language, metrics, filters: filters ?? lead?.filters ?? (tables.length === 1 ? tables[0].filters : undefined), kind: "summary", audience,
      preferredContent: figure ? "chart" : "table", source: figure?.source ?? tables[0]?.source,
      tables, figures: figure ? [figure] : [], notes: notes ?? lead?.notes,
    }, identity: [...items.map(({provider}) => provider), ...blocks.flatMap(block => block.identity), JSON.stringify(metrics),
      JSON.stringify(notes)],
    requirements: [...new Set(blocks.flatMap(block => block.requirements ?? []))] };
  };
  const button = <PdfExportButton capture={capture}
    label={title ?? reportWord(workspace.language, "Báo biểu tổng hợp", "Summary report")} />;
  return inline ? button : <div className="mc-pdf-workspace-actions">{button}</div>;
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
  const [preview, setPreview] = useState<{
    url: string; blob: Blob; multiPart: boolean; partNumber: number; totalParts: number; rowStart: number; rowEnd: number; totalRows: number;
  }>();
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [progress, setProgress] = useState<PdfExportProgress | null>(null);
  const [canceled, setCanceled] = useState(false);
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
  function cancelExport() {
    if (!task.current) return;
    task.current.abort();
    task.current = undefined;
    setProgress(null);
    setBusy(false);
    setCanceled(true);
  }
  function close() {
    task.current?.abort();
    task.current = undefined;
    clearPreview();
    setProgress(null);
    setCanceled(false);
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
    setCanceled(false);
    setProgress(null);
    const tables = snapshot.current.report.tables ?? [];
    const { kind = "summary", figures, preferredContent, defaultScope } = snapshot.current.report;
    const chartFirst = (preferredContent === "chart" || kind === "chart") && !!figures?.length;
    const includeTable = includeValues || !chartFirst;
    const canChooseAll = tables.every(table => Boolean(table.slice || table.rows));
    const initialScope = !canChooseAll ? "page"
      : defaultScope ?? (tables.some(table => kind === "summary" && (table.total ?? 0) > table.page.length) ? "page" : "all");
    setOpts(previous => ({ ...previous, includeSummary: kind !== "chart",
      includeFigures: kind !== "table" && preferredContent !== "table", includeTable,
      scope: initialScope,
      landscape: includeTable && tables.some(table => table.columns.length > 7) }));
    setOpen(true);
  }
  function change<K extends keyof PdfOptions>(key: K, value: PdfOptions[K]) {
    clearPreview();
    setError("");
    setCanceled(false);
    setOpts(previous => ({ ...previous, [key]: value }));
  }
  async function execute(mode: "preview" | "download" | "png") {
    if (task.current) return;
    const controller = new AbortController();
    task.current = controller;
    setBusy(true);
    setError("");
    setCanceled(false);
    setProgress(null);
    try {
      const report = checkSource();
      await checkAccess(controller.signal);
      controller.signal.throwIfAborted();
      checkSource();
      const activePlan = planPdfExport(report, opts);
      const multiPart = activePlan.parts.length > 1;
      if (mode === "png" && png) {
        const blob = await png();
        controller.signal.throwIfAborted();
        await checkAccess(controller.signal);
        controller.signal.throwIfAborted();
        checkSource();
        downloadBlob(blob, `${filename}.png`);
        return;
      }
      if (mode === "preview") {
        if (!preview) {
          const pdfModule = await import("./pdfDocument");
          const blob = multiPart
            ? await pdfModule.renderPdfPart(report, opts, 0, controller.signal)
            : await pdfModule.renderPdf(report, opts, controller.signal);
          controller.signal.throwIfAborted();
          await checkAccess(controller.signal);
          controller.signal.throwIfAborted();
          checkSource();
          const url = URL.createObjectURL(blob);
          previewUrl.current = url;
          const firstPart = activePlan.parts[0];
          setPreview({
            url, blob, multiPart,
            partNumber: firstPart.partNumber,
            totalParts: activePlan.parts.length,
            rowStart: firstPart.rowStart,
            rowEnd: firstPart.rowEnd,
            totalRows: activePlan.totalExportRows,
          });
        }
        return;
      }
      const pdfModule = await import("./pdfDocument");
      if (!multiPart) {
        const blob = preview && !preview.multiPart
          ? preview.blob
          : await pdfModule.renderPdf(report, opts, controller.signal);
        controller.signal.throwIfAborted();
        await checkAccess(controller.signal);
        controller.signal.throwIfAborted();
        checkSource();
        downloadBlob(blob, `${filename}.pdf`);
        return;
      }
      const archive = await pdfModule.exportPdfPackage(report, opts, filename, controller.signal, {
        onProgress: next => {
          if (!controller.signal.aborted) setProgress(next);
        },
        beforePart: () => { checkSource(); },
        afterPart: () => { checkSource(); },
      });
      controller.signal.throwIfAborted();
      await checkAccess(controller.signal);
      controller.signal.throwIfAborted();
      checkSource();
      downloadBlob(archive.blob, archive.filename);
    } catch (failure) {
      if (!controller.signal.aborted) {
        clearPreview();
        setError(failure instanceof Error ? failure.message : word("Không thể xuất báo biểu.", "The report could not be exported."));
      }
    } finally {
      if (task.current === controller) {
        task.current = undefined;
        setProgress(null);
        setBusy(false);
      }
    }
  }
  const report = snapshot.current?.report, tables = report?.tables ?? [];
  const hasTables = tables.length > 0, hasFigures = !!report?.figures?.length, hasMetrics = !!report?.metrics?.length;
  const hasContent = (hasTables && opts.includeTable) || (hasFigures && opts.includeFigures) || (hasMetrics && opts.includeSummary);
  const plan = report ? planPdfExport(report, opts) : undefined;
  const isMultiPart = Boolean(plan && opts.includeTable && plan.parts.length > 1);
  const blockedByLimit = Boolean(plan && opts.includeTable && plan.exceedsSingleFile && !plan.canSplit);
  const firstLimit = plan?.firstRowLimit ?? PDF_MAX_ROWS;
  const effectiveFirst = Math.max(1, Math.min(opts.first, firstLimit));
  const number = (value: number) => pdfNumber(value, locale, 0);
  const scopeSummary = hasTables && opts.includeTable && plan
    ? plan.cellConstrained
      ? pdfText(locale, "exportScopeSummaryCellLimited", {
        selected: number(plan.totalExportRows),
        total: number(plan.totalMatchingRows),
        perPart: number(plan.maxRowsPerPart),
        cells: number(PDF_MAX_CELLS),
        cols: number(plan.widestColumns),
      })
      : pdfText(locale, "exportScopeSummary", {
        selected: number(plan.totalExportRows),
        total: number(plan.totalMatchingRows),
        perPart: number(plan.maxRowsPerPart),
        rows: number(PDF_MAX_ROWS),
        cells: number(PDF_MAX_CELLS),
      })
    : "";
  const progressText = !busy ? ""
    : progress && progress.totalParts > 1
      ? progress.stage === "packaging"
        ? pdfText(locale, "progressZip", { parts: number(progress.totalParts) })
        : pdfText(locale, "progressPart", {
          part: number(progress.partNumber),
          parts: number(progress.totalParts),
          from: number(progress.rowStart),
          to: number(progress.rowEnd),
          total: number(progress.totalRows),
        })
      : word("Đang tạo tệp…", "Preparing file…");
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
          {hasTables && tables.some(table => table.slice || table.rows) && opts.includeTable && <label>{word("Phạm vi xuất bảng", "Table export scope")}
            <select value={opts.scope} onChange={event => change("scope", event.target.value as PdfOptions["scope"])}>
              <option value="all">{word("Tất cả dòng phù hợp", "All matching rows")}</option>
              <option value="page">{word("Trang hiện tại", "Current page")}</option>
              <option value="first">{word("Chọn số dòng đầu tiên", "Select first rows")}</option>
            </select></label>}
          {hasTables && opts.includeTable && opts.scope === "first" && <label>
            {tables.length > 1 ? word("Số dòng đầu tiên mỗi bảng", "First rows per table") : word("Số dòng đầu tiên cần xuất", "First rows to export")}
            <input type="number" min={1} max={firstLimit} value={effectiveFirst}
              onChange={event => {
                const parsed = Math.trunc(Number(event.target.value));
                change("first", Number.isFinite(parsed) && parsed > 0 ? Math.min(firstLimit, parsed) : 1);
              }} /></label>}
        </fieldset>}
        <fieldset className="graduation-pdf-contents" disabled={busy}>
          <legend>{word("Nội dung", "Contents")}</legend>
          {hasMetrics && <label><input type="checkbox" checked={opts.includeSummary} onChange={event => change("includeSummary", event.target.checked)} />{word("Chỉ số tổng hợp", "Summary measures")}</label>}
          {hasFigures && <label><input type="checkbox" checked={opts.includeFigures} onChange={event => change("includeFigures", event.target.checked)} />{word("Biểu đồ", "Charts")}</label>}
          {hasTables && <label><input type="checkbox" checked={opts.includeTable} onChange={event => change("includeTable", event.target.checked)} />{word("Bảng số liệu", "Data tables")}</label>}
          <label><input type="checkbox" checked={opts.signature} onChange={event => change("signature", event.target.checked)} />{word("Khu vực chữ ký", "Signature area")}</label>
        </fieldset>
        {!hasTables && !hasFigures && !hasMetrics && <p>{word("Chưa có dữ liệu hiển thị để xuất.", "There are no visible results to export.")}</p>}
        {scopeSummary && <p className="graduation-pdf-scope-summary">{scopeSummary}</p>}
        {isMultiPart && plan && !error && <p className="graduation-pdf-notice" role="status">{pdfText(locale, "splitNotice", {
          rows: number(PDF_MAX_ROWS),
          cells: number(PDF_MAX_CELLS),
          parts: number(plan.parts.length),
          total: number(plan.totalMatchingRows),
          perPart: number(plan.maxRowsPerPart),
        })}</p>}
        {blockedByLimit && !error && <p role="alert">{pdfText(locale, "tableLimitHint", {
          rows: number(PDF_MAX_ROWS),
          cells: number(PDF_MAX_CELLS),
        })}</p>}
        {canceled && !busy && !error && <p className="graduation-pdf-notice" role="status">{pdfText(locale, "exportCanceled")}</p>}
        {error && <p role="alert">{error}</p>}
        {preview && <>
          {preview.multiPart && <p className="graduation-pdf-preview-note" role="status">{pdfText(locale, "previewPartNotice", {
            part: number(preview.partNumber),
            parts: number(preview.totalParts),
            from: number(preview.rowStart),
            to: number(preview.rowEnd),
            total: number(preview.totalRows),
          })}</p>}
          <iframe title={preview.multiPart
            ? word(`Xem trước tệp PDF (Phần ${preview.partNumber}/${preview.totalParts})`, `PDF preview (Part ${preview.partNumber} of ${preview.totalParts})`)
            : word("Xem trước tệp PDF", "PDF preview")} src={preview.url} />
        </>}
      </div>
      <footer>
        {busy && <div className="graduation-pdf-progress" role="status" aria-live="polite">
          <span>{progressText}</span>
          {progress && progress.totalParts > 1 && <progress
            max={progress.totalParts}
            value={progress.stage === "packaging" ? progress.totalParts : Math.max(0, progress.partNumber - 1)}
          />}
        </div>}
        {busy && <button type="button" onClick={cancelExport}>{word("Hủy xuất", "Cancel export")}</button>}
        {png && <button type="button" disabled={busy} onClick={() => void execute("png")}>PNG</button>}
        <button type="button" disabled={busy || !hasContent} onClick={() => void execute("preview")}>
          {isMultiPart && plan
            ? word(`Xem trước phần 1/${plan.parts.length}`, `Preview part 1/${plan.parts.length}`)
            : word("Xem trước PDF", "Preview PDF")}
        </button>
        <button type="button" className="mc-primary" disabled={busy || !hasContent} onClick={() => void execute("download")}>
          <Download size={16} aria-hidden />
          {isMultiPart && plan
            ? word(`Tải ZIP (${plan.parts.length} PDF)`, `Download ZIP (${plan.parts.length} PDFs)`)
            : word("Tải PDF", "Download PDF")}
        </button>
      </footer>
    </dialog>}
  </>;
}
