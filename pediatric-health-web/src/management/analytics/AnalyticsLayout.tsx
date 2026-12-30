import type { ComponentProps, ReactNode } from "react";
import { ChartNoAxesCombined, RotateCcw, SlidersHorizontal, Table2 } from "lucide-react";
import { Card } from "../interface/Elements";
import { useScreenMemory } from "../state/screenState";
import { useWords } from "../state/locale";
import { PdfWorkspaceButton } from "../reporting/PdfExport";
import { RefreshAnalysis } from "./AnalysisSummary";

/** Presentation only. Screens retain ownership of filters, reads and validation. */
export function AnalyticsFilterPanel({ children, refresh, reset, status, disabled = false, trailing }: {
  children: ReactNode; refresh: () => void; reset?: () => void;
  status?: ReactNode; disabled?: boolean; trailing?: ReactNode;
}) {
  const { say } = useWords();
  return <Card title={say("Bộ lọc phân tích", "Analysis filters")} icon={<SlidersHorizontal size={20} />}
    className="mc-analysis-filter-panel" tools={<AnalyticsFilterActions refresh={refresh} reset={reset} disabled={disabled} />}>
    <div className="mc-analysis-filter-grid">{children}{trailing && <div className="mc-analysis-filter-selection-action">{trailing}</div>}</div>
    {status && <div className="mc-analysis-filter-status">{status}</div>}
  </Card>;
}

export function AnalyticsFilterActions({ refresh, reset, disabled }: { refresh: () => void; reset?: () => void; disabled?: boolean }) {
  const memory = useScreenMemory();
  const { say } = useWords();
  return <div className="mc-analysis-filter-actions">
    <button type="button" onClick={reset || memory?.reset}>
      <RotateCcw size={16} aria-hidden="true" />{say("Đặt lại mặc định", "Reset defaults")}
    </button>
    <RefreshAnalysis refresh={refresh} disabled={disabled} />
    <PdfWorkspaceButton inline />
  </div>;
}

export function AnalyticsChartPanel({ className = "", icon = <ChartNoAxesCombined size={19} />, ...props }: ComponentProps<typeof Card>) {
  return <Card {...props} icon={icon} className={`mc-analytics-chart-panel ${className}`} />;
}

export function AnalyticsDataPanel({ className = "", icon = <Table2 size={19} />, ...props }: ComponentProps<typeof Card>) {
  return <Card {...props} icon={icon} className={`mc-analytics-data-panel ${className}`} />;
}
