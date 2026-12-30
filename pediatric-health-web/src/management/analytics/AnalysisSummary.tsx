import { ChartColumn, Layers, CalendarDays, RefreshCw } from "lucide-react";
import { useWords } from "../state/locale";
import type { ReactNode } from "react";

export function countTotal(values: unknown[]) {
  if (values.some(value => value == null || value === "" || !Number.isFinite(Number(value)))) return "—";
  return values.reduce<number>((sum, value) => sum + Number(value), 0).toLocaleString("vi-VN");
}

type SummaryItem = {
  label: string;
  value: ReactNode;
  /** Composite values and numeric-looking scope labels can declare their presentation. */
  valueKind?: "number" | "text";
  testId?: string;
  pdf?: false | string;
};

function valueKind(value: ReactNode): "number" | "text" {
  return typeof value === "number" || typeof value === "string" && /^[+−-]?\d[\d.,\s]*$/.test(value.trim())
    ? "number" : "text";
}

/** Presentation only: callers own the scope and denominator of each metric. */
export function AnalysisSummary({ items, label }: { items: SummaryItem[]; label?: string }) {
  const icons = [ChartColumn, Layers, CalendarDays];
  return <dl className="mc-analysis-summary" aria-label={label}>{items.map((item, index) => {
    const Icon = icons[index % icons.length];
    const kind = item.valueKind ?? valueKind(item.value);
    // countTotal preformats grouped integer totals for the screen.
    const pdfNumber = kind === "number" && typeof item.value === "string" && /^\d{1,3}(?:\.\d{3})+$/.test(item.value)
      ? Number(item.value.replaceAll(".", "")) : typeof item.value === "number" ? item.value : undefined;
    return <div key={item.label} data-pdf-metric={item.pdf === false ? undefined : true}>
      <span className="mc-summary-icon" aria-hidden="true"><Icon size={20} /></span>
      <dt>{item.label}</dt><dd data-value-kind={kind} data-pdf-number={pdfNumber}
        data-pdf-value={typeof item.pdf === "string" ? item.pdf : undefined} data-testid={item.testId}>{item.value}</dd>
    </div>;
  })}</dl>;
}
export function RefreshAnalysis({ refresh, disabled = false }: { refresh: () => void; disabled?: boolean }) {
  const { say } = useWords();
  return <button type="button" className="mc-primary" disabled={disabled} onClick={refresh}><RefreshCw size={16} />{say("Làm mới số liệu", "Refresh statistics")}</button>;
}
