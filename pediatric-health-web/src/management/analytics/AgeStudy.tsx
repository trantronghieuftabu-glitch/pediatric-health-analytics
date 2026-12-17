import { AnalyticsFilterPanel, AnalyticsChartPanel as Card, AnalyticsDataPanel } from "./AnalyticsLayout";
import { useSavedState, useSavedChoiceCheck, stateRules as rules } from "../state/screenState";
import { gateway, numeric, type Row } from "../network/client";
import { useRead } from "../state/resources";
import { useWords } from "../state/locale";
import { Field, ReadStatus, Failure, Empty } from "../interface/Elements";
import { ChartDisplay, compositionViews, annualViews, timelineViews, seasonalViews } from "../interface/ChartDisplay";
import { SearchableCombobox } from "../interface/SearchableCombobox";
import { useDiseaseGroupChoices } from "../interface/useDiseaseGroupChoices";
import { ChartDataDetails } from "../interface/ChartDataDetails";
import { RecordGrid } from "../interface/RecordGrid";
import { observations, inclusiveAges, calendarSeries } from "./observations";
import { PeriodChoice, TopChoice, groupColumns } from "./Controls";
import { AnalysisSummary } from "./AnalysisSummary";
import { ExploreData } from "./ExploreData";
export default function AgeStudy() {
  const { say, language } = useWords();
  const [period, setPeriod] = useSavedState("period", "", rules.period),
    [lower, setLower] = useSavedState("lower", "", rules.age),
    [upper, setUpper] = useSavedState("upper", "", rules.age),
    [top, setTop] = useSavedState("top", 10, rules.oneOf([5,8,10])),
    [focus, setFocus] = useSavedState("focus", "", rules.text(512));
  const periods = useRead("age-periods", (signal) =>
    observations("periods", {}, signal),
    true, "/api/dashboard/periods",
  );
  const validPeriod = !period || !!periods.value?.some(row => row.period === period);
  useSavedChoiceCheck("period", !!periods.value, validPeriod, () => setPeriod(""));
  let age: ReturnType<typeof inclusiveAges> = {
      min_month_age: undefined,
      max_month_age: undefined,
    },
    invalid: unknown;
  try {
    age = inclusiveAges(lower, upper);
  } catch (error) {
    invalid = error;
  }
  const scope = { period, ...age };
  const ready = !invalid && !!periods.value && validPeriod;
  const total = useRead(["age-total", scope], async signal => {
    const result = await gateway.send<Row>("/api/dashboard/cases-by-age-range", { query: scope, signal });
    return numeric(result.total_cases);
  }, ready, "/api/dashboard/cases-by-age-range");
  const results = useRead(["age-ranking", scope, top],
    signal => observations("disease-by-age-range", { ...scope, limit: top }, signal), ready, "/api/dashboard/disease-by-age-range");
  const selected = results.value?.find(
    (row) => row.disease_group === focus,
  );
  const groupChoices = useDiseaseGroupChoices((results.value ?? []).map(row => ({ value: String(row.disease_group), label: String(row.disease_group) })));
  const ageRange = age.min_month_age != null && age.max_month_age != null
    ? say(`${age.min_month_age} – ${age.max_month_age} tháng`, `${age.min_month_age}–${age.max_month_age} months`)
    : age.min_month_age != null
      ? say(`Từ ${age.min_month_age} tháng`, `From ${age.min_month_age} months`)
      : age.max_month_age != null
        ? say(`Đến ${age.max_month_age} tháng`, `Up to ${age.max_month_age} months`)
        : say("Toàn bộ khoảng tuổi", "All ages");
  return (
    <div className="mc-stack mc-age-study mc-analytics-page">
      <AnalyticsFilterPanel refresh={() => { periods.reload(); total.reload(); results.reload(); }} status={invalid || periods.error ? <Failure error={invalid || periods.error} retry={periods.error ? periods.reload : undefined} /> : undefined}>

          <PeriodChoice
            records={periods.value || []}
            value={period}
            change={setPeriod}
          />
          <Field label={say("Từ tháng tuổi", "Minimum age in months")}>
            <input
              type="number"
              min="0"
              placeholder={say("VD: 0", "e.g. 0")}
              value={lower}
              onChange={(e) => setLower(e.target.value)}
            />
          </Field>
          <Field label={say("Đến tháng tuổi", "Maximum age in months")}>
            <input
              type="number"
              min="0"
              placeholder={say("VD: 12", "e.g. 12")}
              value={upper}
              onChange={(e) => setUpper(e.target.value)}
            />
          </Field>
      </AnalyticsFilterPanel>
      <div className="mc-analysis-scope-row"><TopChoice value={top} change={setTop} /></div>
      <ReadStatus data={total}>{total.value != null && <AnalysisSummary label={say("Tóm tắt khoảng tuổi", "Age interval summary")} items={[
        { label: say("Tổng lượt trong khoảng tuổi", "Encounters in the age interval"), value: total.value.toLocaleString(language === "vi" ? "vi-VN" : "en") },
        { label: say("Khoảng lọc", "Filter range"), value: <>{ageRange}<small>{period ? say(`Kỳ ${period}`, `Period ${period}`) : say("Tất cả kỳ", "All periods")}</small></> },
        { label: say("Số nhóm hiển thị", "Displayed groups"), value: results.value ? say(`${results.value.length} nhóm`, `${results.value.length} groups`) : "—" },
      ]} />}</ReadStatus>
      <ReadStatus data={results}>
        {results.value && (
          <>
            <Card
              title={say("Nhóm bệnh theo độ tuổi", "Disease groups by age")}
            >
              <ChartDisplay stateKey="AgeStudy-Plot-0"
                categoryKind="disease" previewLimit={top} scopeIsFinal
                title="Age groups"
                views={[seasonalViews[1], ...compositionViews]}
                colorByCategory
                records={results.value.map((row) => ({
                  ...row,
                  label: row.disease_group,
                }))}
                dimensions={[
                  { key: "case_count", label: say("Lượt", "Encounters") },
                ]}
              />

            </Card>
            <AnalyticsDataPanel title={say("Số liệu chi tiết", "Detailed counts")}>
              <ChartDataDetails stateKey="AgeStudy-ChartDataDetails-0" title={say("Nhóm bệnh theo độ tuổi", "Disease groups by age")}>
                <RecordGrid stateKey="AgeStudy-RecordGrid-0"
                  title="Age observations"
                  records={results.value}
                  columns={groupColumns}
                  actions={(row) => (
                    <button onClick={() => setFocus(String(row.disease_group))}>
                      {say("Theo kỳ", "Period detail")}
                    </button>
                  )}
                />
              </ChartDataDetails>
              {selected && <p role="status" className="mc-muted"><a href="#age-period-detail">
                {say(`Xem biểu đồ theo kỳ: ${selected.disease_group}`, `View period chart: ${selected.disease_group}`)}
              </a></p>}
            </AnalyticsDataPanel>
            <div id="age-period-detail" tabIndex={-1}>
              <Card title={say("Chi tiết nhóm bệnh theo kỳ", "Disease group detail by period")}
                description={selected && String(selected.disease_group)}
                tools={<SearchableCombobox label={say("Nhóm bệnh theo kỳ", "Disease group by period")}
                  searchLabel={say("Tìm nhóm bệnh", "Find disease group")} placeholder={say("Chọn nhóm đang hiển thị", "Choose a displayed group")}
                  value={selected ? focus : ""} options={[{ value: "", label: say("Chọn nhóm đang hiển thị", "Choose a displayed group") }, ...groupChoices]} onChange={setFocus} />}>
                {selected ? <ChartDisplay stateKey="AgeStudy-Plot-1" categoryKind="period" title={say("Phân bố độ tuổi theo kỳ", "Age period distribution")}
                  views={[timelineViews[0], annualViews[0]]}
                  records={calendarSeries(Array.isArray(selected.period_distribution) ? selected.period_distribution : [])}
                  dimensions={[{ key: "cases", label: say("Lượt", "Encounters") }]} />
                  : <Empty>{say("Chọn một nhóm trong danh sách hoặc bảng số liệu.", "Choose a group from the list or the data table.")}</Empty>}
              </Card>
            </div>
          </>
        )}
      </ReadStatus>
      <ExploreData view="age" filters={scope} enabled={ready} />
    </div>
  );
}
