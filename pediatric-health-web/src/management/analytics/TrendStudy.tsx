import { AnalyticsFilterPanel, AnalyticsChartPanel as Card, AnalyticsDataPanel } from "./AnalyticsLayout";
import { useSavedState, useSavedChoiceCheck, stateRules as rules } from "../state/screenState";
import { periodIsValid, type Row } from "../network/client";
import { useRead } from "../state/resources";
import { useWords } from "../state/locale";
import { Field, ReadStatus, Empty, Failure } from "../interface/Elements";
import { PeriodPicker } from "../interface/PeriodPicker";
import { ChartDataDetails } from "../interface/ChartDataDetails";
import { RecordGrid } from "../interface/RecordGrid";
import { Plot } from "../interface/Plot";
import { SearchableMultiSelect } from "../interface/SearchableMultiSelect";
import { SearchableCombobox } from "../interface/SearchableCombobox";
import { useDiseaseGroupChoices } from "../interface/useDiseaseGroupChoices";
import { observations, joinDiseaseSeries } from "./observations";
import { AnalysisSummary, countTotal } from "./AnalysisSummary";
import { chartLimits } from "../interface/chartPolicy";
import { TopChoice } from "./Controls";
export default function TrendStudy() {
  const { say } = useWords();
  const [selection, setSelection] = useSavedState<string[] | undefined>("groups", undefined, (v): v is string[] | undefined => v === undefined || rules.strings()(v)),
    [from, setFrom] = useSavedState("from", "", rules.period),
    [to, setTo] = useSavedState("to", "", rules.period),
    [top, setTop] = useSavedState("top", 5, rules.oneOf(chartLimits)),
    [month, setMonth] = useSavedState("month", 1, rules.integer(1,12)),
    [focus, setFocus] = useSavedState("focus", "", rules.text(512)),
    [view, setView] = useSavedState<"line" | "small-multiples">("view", "line", rules.oneOf(["line","small-multiples"]));
  const catalogue = useRead("trend-catalogue", (signal) =>
    observations("disease-groups", {}, signal),
    true, "/api/dashboard/disease-groups",
  );
  const periods = useRead("trend-periods", signal => observations("periods", {}, signal), true, "/api/dashboard/periods");
  const groupChoices = useDiseaseGroupChoices((catalogue.value ?? []).map(row => ({
    value: String(row.disease_group), label: String(row.disease_group),
  })));
  const auto = selection === undefined;
  const known = new Set(catalogue.value?.map(row => String(row.disease_group)));
  const validSelection = (selection ?? []).every(group => known.has(group));
  useSavedChoiceCheck("groups", !!catalogue.value, validSelection, () => setSelection(selection?.filter(group => known.has(group))));
  const valid =
    (!from || periodIsValid(from)) &&
    (!to || periodIsValid(to)) &&
    (!from || !to || from <= to);
  const trends = useRead(
    ["trends", selection ?? top, from, to],
    async (signal) => {
      if (selection === undefined) {
        const rows = await observations("disease-trend", { start_period: from, end_period: to, limit: top }, signal);
        const grouped = new Map<string, Row[]>();
        for (const row of rows) {
          const name = String(row.disease_group);
          if (!grouped.has(name)) grouped.set(name, []);
          grouped.get(name)!.push(row);
        }
        return Array.from(grouped, ([name, records]) => ({ name, records }));
      }
      const result: { name: string; records: Row[] }[] = [];
      for (let start = 0; start < selection.length; start += 4) {
        const batch = await Promise.all(
          selection.slice(start, start + 4).map(async (name) => {
            const records = await observations(
                "disease-trend",
                { disease_group: name, start_period: from, end_period: to },
                signal,
              );
            return { name, records };
          }),
        );
        result.push(...batch);
      }
      return result;
    },
    valid && (auto || !!catalogue.value && validSelection && selection.length > 0),
    "/api/dashboard/disease-trend",
  );
  const groups = selection ?? trends.value?.map(group => group.name) ?? [];
  const activeFocus = groups.includes(focus) ? focus : "";
  const annual = useRead(["trend-annual", activeFocus, month], (signal) =>
    observations("year-over-year", { month, disease_group: activeFocus }, signal),
    true, "/api/dashboard/year-over-year",
  );
  const displayed = (trends.value || []).filter(
    (group) => !activeFocus || group.name === activeFocus,
  );
  return (
    <div className="mc-stack mc-trend-study mc-analytics-page">
      <AnalyticsFilterPanel refresh={() => { trends.reload(); annual.reload(); periods.reload(); }} status={periods.error ? <Failure error={periods.error} retry={periods.reload} /> : undefined} trailing={<>
        {!auto && <button type="button" onClick={() => { setSelection(undefined); setFocus(""); }}>{say("Dùng Top tự động", "Use automatic ranking")}</button>}
        <button type="button" onClick={() => setSelection([])}>{say("Bỏ chọn tất cả", "Clear selection")}</button>
      </>}>
        <ReadStatus data={catalogue}>

            <SearchableMultiSelect
              label={say("Nhóm bệnh", "Disease groups")}
              searchLabel={say("Tìm nhóm bệnh", "Find disease group")}
              placeholder={say("Chọn nhóm bệnh", "Choose disease groups")}
              options={groupChoices}
              value={groups}
              onToggle={(name, checked) => {
                setSelection(checked ? [...groups, name] : groups.filter((group) => group !== name));
                setFocus("");
              }}
            />
            <PeriodPicker label={say("Từ kỳ", "From period")} value={from} change={setFrom}
              periods={(periods.value || []).map(row => String(row.period))} loading={periods.loading} ready={!!periods.value} />
            <PeriodPicker label={say("Đến kỳ", "Through period")} value={to} change={setTo}
              periods={(periods.value || []).map(row => String(row.period))} loading={periods.loading} ready={!!periods.value} />
            <TopChoice value={top} change={setTop} disabled={!auto} />
<Field label={say("Kiểu hiển thị xu hướng", "Trend view")}><select value={view} onChange={(event) => setView(event.target.value as "line" | "small-multiples")}>
                <option value="line">{say("Biểu đồ đường tổng hợp", "Combined line chart")}</option>
                <option value="small-multiples">{say("Biểu đồ riêng từng nhóm", "Small multiples")}</option>
              </select></Field>
              <SearchableCombobox label={say("Tập trung nhóm bệnh", "Focus disease group")}
                searchLabel={say("Tìm nhóm đã chọn", "Find selected group")}
                placeholder={say("Không tập trung nhóm", "No group focus")}
                options={[{ value: "", label: say("Không tập trung nhóm", "No group focus") },
                  ...groups.map(name => groupChoices.find(choice => choice.value === name) ?? { value: name, label: name })]}
                value={activeFocus} onChange={setFocus} />
              <Field label={say("Tháng so sánh", "Comparison month")}> <select
            aria-label={say("Tháng so sánh", "Comparison month")}
            value={month}
            onChange={(e) => setMonth(Number(e.target.value))}
          >
            {Array.from({ length: 12 }, (_, i) => (
              <option key={i} value={i + 1}>
                {i + 1}
              </option>
            ))}
          </select></Field>
        </ReadStatus>
      </AnalyticsFilterPanel>
      {!valid && (
        <p role="alert">
          {say("Khoảng kỳ không hợp lệ.", "Invalid period interval.")}
        </p>
      )}
      {!auto && !groups.length && (
        <Empty>
          {say(
            "Chọn ít nhất một nhóm bệnh để xem xu hướng.",
            "Choose a disease group to display its trend.",
          )}
        </Empty>
      )}
      <ReadStatus data={trends}>
        {trends.value && (displayed.some(group => group.records.length > 0) ? (
          <><AnalysisSummary items={[
            { label: auto && !activeFocus ? say(`Lượt trong Top ${top}`, `Top ${top} encounters`) : say("Lượt trong nhóm đã chọn", "Encounters in selected groups"), value: countTotal(displayed.flatMap(group => group.records.map(row => row.case_count))) },
            { label: say("Nhóm hiển thị", "Displayed groups"), value: displayed.length },
            { label: say("Kỳ quan sát", "Observed periods"), value: new Set(displayed.flatMap(group => group.records.map(row => String(row.period)))).size },
          ]} /><Card
            title={say("Xu hướng theo kỳ", "Trends over time")}

          >
            <Plot stateKey="TrendStudy-Plot-0"
              categoryKind="period" seriesKind="disease" scopeIsFinal
              title="Disease trends"
              mode={view}
              records={joinDiseaseSeries(displayed)}
              dimensions={displayed.map((group, i) => ({
                key: "series" + i,
                label: group.name,
              }))}
            />

          </Card></>
        ) : <Empty>{say("Không có dữ liệu ghi nhận trong khoảng kỳ đã chọn.", "No observations in the selected period range.")}</Empty>)}
      </ReadStatus>
      <Card
        description={say(`Tháng ${month} · ${activeFocus || "Toàn bộ nhóm bệnh"} · Không giới hạn từ/đến kỳ`, `Month ${month} · ${activeFocus || "All disease groups"} · No from/through-period limit`)}
        title={say(
          "So sánh cùng tháng qua các năm",
          "Same-month comparison across years",
        )}

      >
        <ReadStatus data={annual}>
          <Plot stateKey="TrendStudy-Plot-1"
            categoryKind="year"
            title="Year over year"
            mode="bar"
            records={(annual.value || []).map((row) => ({
              ...row,
              label: row.year,
            }))}
            dimensions={[
              { key: "case_count", label: say("Lượt", "Encounters") },
            ]}
          />
        </ReadStatus>
      </Card>
      <ReadStatus data={trends}>{trends.value && <AnalyticsDataPanel title={say("Số liệu chi tiết", "Detailed counts")}>
            <ChartDataDetails stateKey="TrendStudy-ChartDataDetails-0" title={say("Xu hướng theo kỳ", "Trends over time")}>
              <RecordGrid<Row> stateKey="TrendStudy-RecordGrid-0"
                title="Trend observations"
                records={displayed.flatMap((group) =>
                  group.records.map((row) => ({
                    ...row,
                    disease_group: group.name,
                  })),
                )}
                columns={[
                  {
                    key: "disease_group",
                    label: say("Nhóm bệnh", "Disease group"),
                  },
                  { key: "period", label: say("Kỳ", "Period") },
                  { key: "case_count", label: say("Lượt", "Encounters") },
                ]}
              />
            </ChartDataDetails>      </AnalyticsDataPanel>}</ReadStatus>
    </div>
  );
}
