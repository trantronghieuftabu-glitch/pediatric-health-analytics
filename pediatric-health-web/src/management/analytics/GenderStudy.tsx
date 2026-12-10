import { AnalyticsFilterPanel, AnalyticsChartPanel, AnalyticsDataPanel } from "./AnalyticsLayout";
import { useSavedState, stateRules as rules } from "../state/screenState";
import { useWords } from "../state/locale";
import { useRead } from "../state/resources";
import { Field, ReadStatus } from "../interface/Elements";
import { SearchableCombobox } from "../interface/SearchableCombobox";
import { useDiseaseGroupChoices } from "../interface/useDiseaseGroupChoices";
import { ChartDisplay, annualViews, donutView, monthlyViews, type ChartView } from "../interface/ChartDisplay";
import { AnalysisTabs, useAnalysisTab } from "./AnalysisTabs";
import { ExploreData } from "./ExploreData";
import { ChartDataDetails } from "../interface/ChartDataDetails";
import { RecordGrid } from "../interface/RecordGrid";
import { observations } from "./observations";
import { PeriodChoice, TopChoice } from "./Controls";
import { AnalysisSummary, countTotal } from "./AnalysisSummary";
const tabs = ["overall", "groups"] as const;
const groupViews: ChartView[] = [
  { ...annualViews[0], vi: "Cột nhóm", en: "Grouped columns" },
  { id: "stacked", mode: "stacked", verticalStack: true, vi: "Cột chồng · lượt", en: "Stacked columns · encounters" },
  { id: "share", mode: "stacked", verticalStack: true, percentage: true, vi: "Cột chồng 100% · tỷ trọng", en: "100% stacked · share" },
];
function useGenderStudy(byDisease: boolean, enabled: boolean) {
  const [period, setPeriod] = useSavedState(`gender-${byDisease}-period`, "", rules.period),
    [year, setYear] = useSavedState(`gender-${byDisease}-year`, "", rules.year),
    [range, setRange] = useSavedState(`gender-${byDisease}-range`, "period", rules.oneOf(["period","year"])),
    [disease, setDisease] = useSavedState(`gender-${byDisease}-disease`, "", rules.text(512)),
    [top, setTop] = useSavedState(`gender-${byDisease}-top`, 10, rules.oneOf([5,8,10]));
  const catalogue = useRead(
    ["gender-catalogue", byDisease],
    async (signal) => ({
      periods: await observations("periods", {}, signal),
      groups: byDisease ? await observations("disease-groups", {}, signal) : [],
    }),
    enabled, ["/api/dashboard/periods", "/api/dashboard/disease-groups"],
  );
  const study = useRead(
    ["gender", byDisease, period, year, range, disease, top],
    (signal) =>
      observations(
        byDisease ? "disease-by-gender" : "cases-by-gender",
        {
          period: range === "period" ? period : undefined,
          year: range === "year" && year ? Number(year) : undefined,
          disease_group: byDisease ? disease : undefined,
          limit: byDisease ? top : undefined,
        },
        signal,
      ),
    enabled, byDisease ? "/api/dashboard/disease-by-gender" : "/api/dashboard/cases-by-gender",
  );
  return { byDisease, period, setPeriod, year, setYear, range, setRange, disease, setDisease, top, setTop, catalogue, study };
}
type GenderModel = ReturnType<typeof useGenderStudy>;

function GenderFilters({ model }: { model: GenderModel }) {
  const { say } = useWords();
  const { byDisease, range, setRange, year, setYear, period, setPeriod, disease, setDisease, top, setTop, catalogue } = model;
  const groups = useDiseaseGroupChoices((catalogue.value?.groups ?? []).map(row => ({
    value: String(row.disease_group), label: String(row.disease_group),
  })));
  return <fieldset className="mc-analysis-filter-group"><legend>{say(byDisease ? "Giới tính theo nhóm bệnh" : "Phân bố giới tính", byDisease ? "Gender within disease groups" : "Gender distribution")}</legend>
    <div className={`mc-analysis-filter-group-grid${byDisease ? "" : " mc-analysis-filter-group-pair"}`}>
        {byDisease && <SearchableCombobox label={say("Nhóm bệnh", "Disease group")}
          searchLabel={say("Tìm nhóm bệnh", "Find disease group")} placeholder={say("Tất cả", "All")}
          options={[{ value: "", label: say("Tất cả", "All") }, ...groups]} value={disease} onChange={setDisease} />}
        <Field label={say("Phạm vi", "Scope")}>
          <select value={range} onChange={(e) => setRange(e.target.value)}>
            <option value="period">{say("Theo kỳ", "By period")}</option>
            <option value="year">{say("Theo năm", "By year")}</option>
          </select>
        </Field>
        {range === "period" ? (
          <PeriodChoice
            records={catalogue.value?.periods || []}
            value={period}
            change={setPeriod}
          />
        ) : (
          <Field label={say("Năm", "Year")}>
            <select value={year} onChange={(e) => setYear(e.target.value)}>
              <option value="">{say("Tất cả năm", "All years")}</option>
              {[
                ...new Set(
                  (catalogue.value?.periods || []).map((row) =>
                    String(row.year ?? String(row.period).slice(0, 4)),
                  ),
                ),
              ]
                .sort()
                .map((value) => (
                  <option key={value}>{value}</option>
                ))}
            </select>
          </Field>
        )}
        {byDisease && (
          <>
            <TopChoice value={top} change={setTop} />
          </>
        )}
    </div>
  </fieldset>;
}
function GenderMetrics({ model }: { model: GenderModel }) {
  const { say } = useWords(); const { byDisease, study, range, year, period } = model;
  return <ReadStatus data={model.catalogue}><ReadStatus data={study}>{study.value && <AnalysisSummary items={[
  { label: byDisease ? say("Lượt trong nhóm hiển thị", "Encounters in displayed groups") : say("Tổng lượt", "Total encounters"), value: countTotal(study.value!.flatMap(row => byDisease ? [row.male_cases, row.female_cases, row.other_cases] : [row.case_count])) },
  { label: byDisease ? say("Nhóm hiển thị", "Displayed groups") : say("Phân loại giới tính", "Gender categories"), value: study.value!.length },
  { label: say("Phạm vi", "Scope"), valueKind: "text", value: (range === "year" ? year : period) || say("Tất cả kỳ", "All periods") },
]} />}</ReadStatus></ReadStatus>;
}
function GenderChart({ model }: { model: GenderModel }) {
  const { say } = useWords(); const { byDisease, study } = model;
  return <AnalyticsChartPanel title={say(byDisease ? "Giới tính theo nhóm bệnh" : "Phân bố giới tính", byDisease ? "Gender within disease groups" : "Gender distribution")}
    description={byDisease ? say("Ở dạng 100%, tỷ trọng tính trên tổng lượt của từng nhóm bệnh.", "In the 100% view, shares use the total for each disease group.") : undefined}>
    <ReadStatus data={model.catalogue}><ReadStatus data={study}>
          <ChartDisplay stateKey={`GenderStudy-Plot-0:${byDisease}`}
            categoryKind={byDisease ? "disease" : "fixed"} previewLimit={model.top} scopeIsFinal
            title="Gender"
            views={byDisease ? groupViews : [donutView, ...monthlyViews]}
            records={(study.value || []).map((row) => ({
              ...row,
              label: byDisease ? row.disease_group : row.gender,
            }))}
            dimensions={
              byDisease
                ? [
                    { key: "male_cases", label: say("Nam", "Male"), color: "var(--mc-chart-blue)" },
                    { key: "female_cases", label: say("Nữ", "Female"), color: "var(--mc-chart-rose)" },
                    {
                      key: "other_cases",
                      label: say("Khác/không rõ", "Other/unknown"),
                      color: "var(--mc-chart-purple)",
                    },
                  ]
                : [{ key: "case_count", label: say("Lượt", "Encounters") }]
            }
          />
    </ReadStatus></ReadStatus>
  </AnalyticsChartPanel>;
}
function GenderTable({ model }: { model: GenderModel }) {
  const { say } = useWords(); const { byDisease, study } = model;
  return <AnalyticsDataPanel title={say(byDisease ? "Số liệu giới tính theo nhóm bệnh" : "Số liệu phân bố giới tính", byDisease ? "Disease gender counts" : "Gender distribution counts")}>
    <ReadStatus data={model.catalogue}><ReadStatus data={study}>
          <ChartDataDetails stateKey={`GenderStudy-ChartDataDetails-0:${byDisease}`} title={byDisease ? say("Giới tính theo nhóm bệnh", "Gender within disease groups") : say("Phân bố giới tính", "Gender distribution")}>
            <RecordGrid stateKey={`GenderStudy-RecordGrid-0:${byDisease}`}
              title={byDisease ? "Disease gender" : "Gender totals"}
              records={study.value || []}
              columns={
                byDisease
                  ? [
                      {
                        key: "disease_group",
                        label: say("Nhóm bệnh", "Disease"),
                      },
                      { key: "male_cases", label: say("Nam", "Male") },
                      { key: "female_cases", label: say("Nữ", "Female") },
                      { key: "other_cases", label: say("Khác", "Other") },
                    ]
                  : [
                      { key: "gender", label: say("Giới tính", "Gender") },
                      { key: "case_count", label: say("Lượt", "Encounters") },
                      { key: "percentage", label: "%" },
                    ]
              }
            />
          </ChartDataDetails>    </ReadStatus></ReadStatus>
  </AnalyticsDataPanel>;
}
export default function GenderStudy() {
  const { say } = useWords();
  const [active, setActive] = useAnalysisTab(tabs);
  const overall = useGenderStudy(false, active === "overall"), groups = useGenderStudy(true, active === "groups");
  const model = active === "overall" ? overall : groups;
  return <div className="mc-stack mc-gender-study mc-analytics-page">
    <AnalysisTabs tabs={tabs} value={active} change={setActive} label={say("Các góc phân tích giới tính", "Gender analysis views")}
      titles={{ overall: say("Phân bố giới tính", "Gender distribution"), groups: say("Giới tính theo nhóm bệnh", "Gender within disease groups") }}>
      <AnalyticsFilterPanel refresh={() => { model.study.reload(); model.catalogue.reload(); }}>
        <GenderFilters model={model} />
      </AnalyticsFilterPanel>
      <GenderMetrics model={model} />
      <GenderChart model={model} />
      <GenderTable model={model} />
      <ExploreData view="gender" stateKey={active} filters={model.range === "year" ? { year: model.year } : { period: model.period }}
        fixedGroups={model.byDisease && model.disease ? [model.disease] : undefined} />
    </AnalysisTabs>
  </div>;
}
