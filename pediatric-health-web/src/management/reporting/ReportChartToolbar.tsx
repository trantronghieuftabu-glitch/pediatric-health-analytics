import { useRef, type ReactNode } from "react";
import { Maximize2, SlidersHorizontal } from "lucide-react";
import type { ChartActions } from "../interface/chartTypes";
import { Field } from "../interface/Elements";
import { useWords } from "../state/locale";

export function ReportChartToolbar({ choice, actions, temporal, top, changeTop, order, changeOrder }: {
  choice: ReactNode; actions: ChartActions; temporal: boolean; top: number; changeTop: (value: number) => void; order: string; changeOrder: (value: string) => void;
}) {
  const { say } = useWords();
  const settings = useRef<HTMLDetailsElement>(null);
  return <div className="mc-report-plot-toolbar" role="group" aria-label={say("Công cụ biểu đồ báo cáo", "Report chart controls")}>
    {choice}
    {!temporal && <details ref={settings} className="mc-report-chart-options" onKeyDown={(event) => {
      if (event.key === "Escape") { settings.current!.open = false; settings.current?.querySelector("summary")?.focus(); }
    }}><summary><SlidersHorizontal size={16} />{say("Tùy chọn", "Options")}</summary>
      <div className="mc-report-chart-settings">
        <Field label={say("Số mục hiển thị", "Displayed items")}><select value={top} onChange={(event) => changeTop(Number(event.target.value))}>{[5, 8, 10].map((value) => <option key={value} value={value}>Top {value}</option>)}</select></Field>
        <Field label={say("Thứ tự biểu đồ", "Chart ordering")}><select value={order} onChange={(event) => changeOrder(event.target.value)}><option value="value">{say("Số lượt giảm dần", "Encounters descending")}</option><option value="source">{say("Thứ tự dữ liệu", "Source order")}</option></select></Field>
      </div>
    </details>}
    {actions.canExpand && <button type="button" className="mc-report-expand" aria-label={say("Phóng to · Biểu đồ báo cáo", "Expand chart · Report chart")} onClick={actions.expand}><Maximize2 size={16} />{say("Phóng to", "Expand")}</button>}
  </div>;
}
