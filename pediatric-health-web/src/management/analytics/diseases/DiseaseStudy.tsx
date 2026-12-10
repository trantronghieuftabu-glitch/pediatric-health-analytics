import { AnalyticsFilterPanel, AnalyticsChartPanel as Card, AnalyticsDataPanel } from "../AnalyticsLayout";
import { AnalysisSummary } from "../AnalysisSummary";
import { useSavedState, useScreenMemory, stateRules as rules } from "../../state/screenState";
import { chartLimits } from "../../interface/chartPolicy";
import { TopChoice } from "../Controls";
import { useTemporaryIcdSelection } from "../../state/temporaryIcdSelection";
import { ChartColumn } from "lucide-react";
import { useRead } from "../../state/resources";
import { useWords } from "../../state/locale";
import { Field, ReadStatus, Empty } from "../../interface/Elements";
import { PeriodPicker } from "../../interface/PeriodPicker";
import { SearchableCombobox } from "../../interface/SearchableCombobox";
import { RecordGrid } from "../../interface/RecordGrid";
import { ChartDataDetails } from "../../interface/ChartDataDetails";
import { DiseaseChart } from "./DiseaseChart";
import type { Row } from "../../network/client";
import { diseaseOptions, diseaseAnalysis, diseasePeriods, diseaseChart, diseaseReadError, diseaseScope, emptySelection, isDiseaseSelection, type DiseaseSelection, type DiseaseView } from "./diseaseApi";
import { ExploreData } from "../ExploreData";
import { DiseasePicker } from "./DiseasePicker";
import "./disease-study.css";

type DiseaseFilters = Omit<DiseaseSelection, "codes">;
const { codes: _codes, ...emptyFilters } = emptySelection;
const validFilters = (value: unknown): value is DiseaseFilters => !!value && typeof value === "object" && !Array.isArray(value)
  && !Object.hasOwn(value, "codes") && isDiseaseSelection({ ...value, codes: [] });

export default function DiseaseStudy({ view }: { view: DiseaseView }) {
  const { say, language } = useWords();
  const memory = useScreenMemory();
  const [filters, save] = useSavedState<DiseaseFilters>("selection", emptyFilters, validFilters);
  const [top, setTop] = useSavedState("top", 5, rules.oneOf(chartLimits));
  const [codes, chooseCodes] = useTemporaryIcdSelection(view);
  const selection: DiseaseSelection = { ...filters, codes };
  function update(next: Partial<DiseaseSelection>) {
    if (next.codes) chooseCodes(next.codes);
    const { codes: _selectionCodes, ...changedFilters } = next;
    if (!Object.keys(changedFilters).length) return;
    const value = { ...filters, ...changedFilters }; save(value);
  }
  const options = useRead("icd-options", diseaseOptions, true, "/api/analytics/diseases/options");
  const periods = useRead("icd-source-periods", diseasePeriods, true, "/api/analytics/diseases/monthly");
  const firstPeriod = options.value?.first_period || undefined;
  const lastPeriod = options.value?.last_period || undefined;
  const outsideSource = !!(firstPeriod && lastPeriod && (
    selection.from && selection.from > lastPeriod || selection.to && selection.to < firstPeriod
    || selection.year && !options.value?.years.includes(Number(selection.year))));
  const valid = selection.codes.length <= 5 && (!selection.from || !selection.to || selection.from <= selection.to)
    && [selection.min, selection.max].every(v => v === "" || /^\d+$/.test(v) && Number(v) <= 2400)
    && (!selection.min || !selection.max || Number(selection.min) <= Number(selection.max));
  const overview = selection.codes.length === 0;
  const limit = overview ? top : undefined;
  const results = useRead(["icd-study", view, selection, limit], signal => diseaseAnalysis(view, selection, signal, limit), valid, `/api/analytics/diseases/${view}`);
  const temporal = view === "trend" || view === "monthly";
  const unknown = say("Chưa xác định", "Unspecified");
  const chartRows = results.value ? diseaseChart(results.value, unknown) : [];
  const undated = temporal ? results.value?.rows.filter(row => !/^\d{4}-(0[1-9]|1[0-2])$/.test(row.category || "")).reduce((total, row) => total + row.encounters, 0) || 0 : 0;
  const titles = { seasonal: ["Số lượt theo mùa và năm", "Encounters by season and year"], age: ["Số lượt theo nhóm tuổi", "Encounters by age group"],
    monthly: ["Số lượt theo tháng", "Monthly encounters"], gender: ["Số lượt theo giới tính", "Encounters by gender"],
    trend: ["Diễn biến số lượt theo thời gian", "Historical encounter trends"], areas: ["Số lượt theo địa phương", "Encounters by province"] };
  const title = say(...titles[view] as [string, string]);
  const format = (value: number) => value.toLocaleString(language === "vi" ? "vi-VN" : "en");
  return <div className="mc-stack mc-icd-study mc-analytics-page">
    <AnalyticsFilterPanel
      refresh={() => { results.reload(); options.reload(); periods.reload(); }} disabled={!valid || results.loading}
      reset={() => { chooseCodes([]); if (memory) memory.reset(); else { update(emptySelection); setTop(5); } }}
      status={options.loading || options.error || periods.error || outsideSource || !valid ? <>
        <ReadStatus data={{ ...options, error: diseaseReadError(options.error) }}>{null}</ReadStatus>
        {periods.error && <ReadStatus data={{ ...periods, error: diseaseReadError(periods.error) }}>{null}</ReadStatus>}
        {outsideSource && <div className="mc-icd-period-scope" role="status">
          <span>{say("Bộ lọc thời gian nằm ngoài phạm vi dữ liệu nguồn.", "The time filter is outside the source data range.")}</span>
          <button type="button" onClick={() => update({ from: "", to: "", year: "" })}>{say("Xóa lọc thời gian", "Clear time filter")}</button>
        </div>}
        {!valid && <p role="alert">{say("Kiểm tra khoảng thời gian, tháng tuổi và giới hạn tối đa 5 mã bệnh.", "Check the period, age interval and limit of five ICD codes.")}</p>}
      </> : undefined}
    >
      <div className="mc-analysis-field-wide"><div className="mc-analysis-field-heading"><span className="mc-analysis-field-label">{say("Mã bệnh (ICD)", "Disease codes (ICD)")}</span>
        <span className="mc-icd-mode" data-testid="icd-mode">{say(overview ? `Tổng quan · Top ${top}` : "Phân tích ICD đã chọn", overview ? `Overview · Top ${top}` : "Selected ICD analysis")}</span></div>
        <DiseasePicker codes={selection.codes} change={codes => update({ codes })} />
      </div>
          <TopChoice value={top} change={setTop} disabled={!overview} label={say("Số bệnh hiển thị", "Displayed diseases")} />
          <PeriodPicker label={say("Từ kỳ", "From period")} value={selection.from} change={from => update({ from })}
            periods={periods.value || []} loading={periods.loading} ready={!!periods.value} />
          <PeriodPicker label={say("Đến kỳ", "Through period")} value={selection.to} change={to => update({ to })}
            periods={periods.value || []} loading={periods.loading} ready={!!periods.value} />
          {(view === "seasonal" || view === "monthly") && <Field label={say("Năm dữ liệu", "Observation year")}><select value={selection.year} onChange={e => update({ year: e.target.value })}><option value="">{say("Tất cả năm", "All years")}</option>{options.value?.years.map(year => <option key={year} value={year}>{year}</option>)}</select></Field>}
          {view === "seasonal" && <Field label={say("Mùa đã ghi nhận", "Recorded season")}><select value={selection.season} onChange={e => update({ season: e.target.value })}><option value="">{say("Tất cả mùa", "All seasons")}</option>{options.value?.seasons.map(season => <option key={season}>{season}</option>)}</select></Field>}
          {view === "age" && <>
            <Field label={say("Từ tháng tuổi", "From age in months")}><input type="number" min="0" max="2400" placeholder={say("VD: 0", "E.g. 0")} value={selection.min} onChange={e => update({ min: e.target.value })} /></Field>
            <Field label={say("Đến tháng tuổi", "Through age in months")}><input type="number" min="0" max="2400" placeholder={say("VD: 12", "E.g. 12")} value={selection.max} onChange={e => update({ max: e.target.value })} /></Field>
            <label className="mc-icd-check"><input type="checkbox" checked={selection.includeUnknown} onChange={e => update({ includeUnknown: e.target.checked })} />{say("Tính cả lượt chưa có tháng tuổi", "Include encounters missing age in months")}</label>
          </>}
          {view === "gender" && <Field label={say("Giới tính", "Gender")}><select value={selection.gender} onChange={e => update({ gender: e.target.value })}><option value="">{say("Tất cả (gồm chưa xác định)", "All, including unspecified")}</option>{options.value?.genders.map(gender => <option key={gender}>{gender}</option>)}</select></Field>}
          {view === "areas" && <SearchableCombobox label={say("Tỉnh/thành phố", "Province")} searchLabel={say("Tìm địa phương", "Find a province")}
            placeholder={say("Tất cả địa phương", "All provinces")} value={selection.province} onChange={province => update({ province })}
            options={[{ value: "", label: say("Tất cả địa phương", "All provinces") }, { value: "__unknown", label: unknown },
              ...(options.value?.provinces ?? []).map(p => ({ value: p.code, label: p.code + " · " + (p.name || unknown) }))]} />}
    </AnalyticsFilterPanel>
    <ReadStatus data={{ ...results, error: diseaseReadError(results.error) }}>
      {results.value && <>
          <AnalysisSummary label={say("Tóm tắt thống kê bệnh", "Disease statistics summary")} items={[
            { label: say(overview ? `Lượt trong Top ${top}` : "Lượt ICD đã chọn", overview ? `Top ${top} encounters` : "Selected ICD encounters"), value: format(results.value.total_encounters), testId: "icd-total" },
            { label: say("Mã ICD hiển thị", "Displayed ICD codes"), valueKind: "number", value: <>{results.value.diseases.length}{overview && results.value.scope_summary && <small> / {format(results.value.scope_summary.disease_count)}</small>}</> },
            { label: say(overview ? "Tổng lượt trong phạm vi" : "Kỳ nguồn", overview ? "All encounters in scope" : "Source periods"), value: overview ? results.value.scope_summary ? format(results.value.scope_summary.total_encounters) : "—" : results.value.observed_periods.length, testId: "icd-scope-total" },
          ]} />
        {overview && <p className="mc-icd-overview-note">{say(`Top ${top} theo số lượt trong bộ lọc; cùng số lượt xếp theo mã ICD.`, `Top ${top} by encounters in the current filters; ties are ordered by ICD code.`)}
          {!!results.value.scope_summary?.missing_icd_encounters && <span>{say(` ${format(results.value.scope_summary.missing_icd_encounters)} lượt thiếu mã ICD.`, ` ${format(results.value.scope_summary.missing_icd_encounters)} encounters lack an ICD code.`)}</span>}</p>}
        <Card title={title} className="mc-icd-chart-card" icon={<ChartColumn size={19} />}>
          {results.value.total_encounters && chartRows.length ? <DiseaseChart data={results.value} title={title} /> : <Empty>{overview && results.value.scope_summary?.missing_icd_encounters
            ? say("Chưa có mã ICD hợp lệ để hiển thị; tổng phạm vi vẫn gồm các lượt thiếu mã.", "No valid ICD to display; scope totals still include encounters missing codes.")
            : say(results.value.total_encounters ? "Chưa có kỳ hợp lệ để vẽ biểu đồ thời gian. Xem các lượt chưa xác định kỳ trong bảng." : "Không có lượt ghi nhận trong bộ lọc đã chọn.", results.value.total_encounters ? "No valid periods to plot. Undated encounters remain in the table." : "No recorded encounters in the selected scope.")}</Empty>}
          {undated > 0 && <p role="status" className="mc-icd-data-note" title={say(`Tổng = ${format(results.value.total_encounters - undated)} lượt có kỳ + ${format(undated)} lượt chưa xác định kỳ.`, `Total = ${format(results.value.total_encounters - undated)} dated + ${format(undated)} undated.`)}>{say(`Chưa rõ kỳ: ${format(undated)} lượt`, `Undated: ${format(undated)} encounters`)}</p>}
          {results.value.diseases.some(d => d.encounters > 0 && d.period_count < 2) && <p className="mc-icd-data-note" role="status">{say("Dưới 2 kỳ quan sát", "Fewer than 2 observed periods")}</p>}

        </Card>
        <AnalyticsDataPanel title={say("Bảng chi tiết bệnh cụ thể", "Specific disease details")}>
          <ChartDataDetails stateKey="DiseaseStudy-ChartDataDetails-0" title={say("Bảng chi tiết bệnh cụ thể", "Specific disease details")}>
            <RecordGrid<Row> stateKey="DiseaseStudy-RecordGrid-0" title={say("Chi tiết số lượt bệnh cụ thể", "Specific disease encounter details")} records={results.value.rows.map(row => ({ ...row,
              category: row.category || unknown, area_name: row.area_name || unknown, year: row.year ?? unknown }))} columns={[
              { key: "icd_code", label: "ICD" }, ...(view === "seasonal" ? [{ key: "year", label: say("Năm", "Year") }] : []),
              { key: "category", label: say("Phân loại / kỳ", "Category / period") }, ...(view === "areas" ? [{ key: "area_name", label: say("Tên địa phương đã lưu", "Recorded province name") }] : []),
              { key: "encounters", label: say("Số lượt", "Encounters") },
            ]} />
          </ChartDataDetails>        </AnalyticsDataPanel>
        <AnalyticsDataPanel title={say("Số liệu chi tiết", "Detailed counts")}>
          <RecordGrid stateKey="DiseaseStudy-RecordGrid-1" title={say("Tổng hợp theo mã ICD", "ICD summary")} records={results.value.diseases} columns={[
            { key: "icd_code", label: "ICD" }, { key: "disease_name", label: say("Tên bệnh đã lưu", "Recorded disease name"), render: row => row.disease_name || say(row.name_status === "VARIES" ? "Tên chưa thống nhất" : "Chưa xác định tên", row.name_status === "VARIES" ? "Recorded names vary" : "Name not established") },
            { key: "encounters", label: say("Số lượt", "Encounters") }, { key: "period_count", label: say("Kỳ có lượt", "Periods with encounters") },
            { key: "missing_month_age", label: say("Thiếu tháng tuổi", "Missing age in months") }, { key: "missing_gender", label: say("Thiếu giới tính", "Missing gender") },
            { key: "missing_province", label: say("Thiếu mã tỉnh", "Missing province code") }, { key: "missing_period", label: say("Thiếu kỳ", "Missing period") },
          ]} />
        </AnalyticsDataPanel>
      </>}
    </ReadStatus>
    <ExploreData kind="icd" view={view} filters={diseaseScope(selection)} codes={codes} enabled={valid} />
  </div>;
}
