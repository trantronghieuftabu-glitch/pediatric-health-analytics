import { useState } from "react";
import { useSavedState, stateRules as rules } from "../state/screenState";
import {
  PlayCircle,
  RefreshCw,
  Database,
  CalendarDays,
  Layers,
  Activity,
  ChartNoAxesCombined,
  ChartColumn,
  Trophy,
} from "lucide-react";
import { gateway, numeric, type Row } from "../network/client";
import { useRead } from "../state/resources";
import { useWords } from "../state/locale";
import { useOperator } from "../security/Identity";
import { can } from "../security/authority";
import { Card, ReadStatus, ConfirmAction } from "../interface/Elements";
import { CategoryLegend } from "../interface/CategoryLegend";
import { ChartDataDetails } from "../interface/ChartDataDetails";
import { RecordGrid } from "../interface/RecordGrid";
import { ChartDisplay, timelineViews } from "../interface/ChartDisplay";
import { Plot, palette, chartLabel, donutColor } from "../interface/Plot";
import { observations, calendarSeries } from "../analytics/observations";
import { forecastRecords, runForecast } from "../forecasting/forecastApi";
import { refreshActivity } from "../personal/activity";
import { AnnualEncounters } from "./AnnualEncounters";
import { chartLimits, compositionRecords } from "../interface/chartPolicy";
import { TopChoice } from "../analytics/Controls";
export default function Dashboard() {
  const { say, language } = useWords(),
    { operator } = useOperator();
  const [limit, setLimit] = useSavedState("top", 8, rules.oneOf(chartLimits)),
    [presentation, setPresentation] = useSavedState<"donut" | "bars">("top-view", "bars", rules.oneOf(["donut","bars"])),
    [confirm, setConfirm] = useState(false);
  const data = useRead(["dashboard", limit], async (signal) => {
    const [overview, monthly, years, groups] = await Promise.all([
      gateway.send<Row>("/api/dashboard/overview", {
        signal,
        query: { data_type: "predict_current" },
      }),
      observations("monthly-statistics", {}, signal),
      observations("cases-by-year", {}, signal),
      observations("top-disease-groups", { limit }, signal),
    ]);
    ["total_records", "total_periods", "total_disease_groups"].forEach((key) =>
      numeric(overview[key]),
    );
    return { overview, monthly, years, groups };
  });
  const permittedForecast = can(operator!, "feature.forecast");
  const groups: Row[] = (data.value?.groups ?? []).map(row => ({ ...row, label: row.disease_group }));
  const otherLabel = say(`Khác trong Top ${limit}`, `Other within Top ${limit}`);
  const slices = compositionRecords(groups, "case_count", otherLabel);
  const groupTotal = groups.reduce((sum, row) => sum + Number(row.case_count), 0);
  const saved = useRead(
    "dashboard-forecast",
    (signal) => forecastRecords("group-summary", "", signal),
    permittedForecast,
  );
  const metrics = [
    {
      title: say("Tổng bản ghi", "Imported records"),
      value: data.value?.overview.total_records,
      Icon: Database,
    },
    {
      title: say("Số kỳ dữ liệu", "Observed periods"),
      value: data.value?.overview.total_periods,
      Icon: CalendarDays,
    },
    {
      title: say("Nhóm bệnh", "Disease groups"),
      value: data.value?.overview.total_disease_groups,
      Icon: Layers,
    },
    {
      title: say("Kết quả dự báo", "Saved forecasts"),
      value: permittedForecast ? data.value?.overview.total_forecast_results : null,
      Icon: Activity,
    },
  ];
  return (
    <div className="mc-stack mc-dashboard">
      <div className="mc-toolbar">
        {permittedForecast && (
          <button
            className="mc-primary"
            disabled={!data.value}
            onClick={() => setConfirm(true)}
          >
            <PlayCircle size={18} />
            {say("Chạy dự báo", "Run forecast")}
          </button>
        )}
        <div className="mc-toolbar-end">
          <TopChoice value={limit} change={setLimit} label={say("Top nhóm bệnh", "Top disease groups")} />
          <button
            onClick={() => {
              data.reload();
              saved.reload();
            }}
          >
            <RefreshCw size={17} />
            {say("Làm mới", "Refresh")}
          </button>
        </div>
      </div>
      <dl className="mc-kpi-strip" aria-label={say("Tóm tắt dữ liệu bệnh viện", "Hospital data summary")}>
        {metrics.map(({ title, value, Icon }, index) => (
          <div key={title}>
            <dt>{title}</dt>
            <dd>
              {value == null ? "—" : Number(value).toLocaleString("vi-VN")}
            </dd>
            <Icon style={{ color: palette[[0, 1, 3, 4][index]] }} size={24} />
          </div>
        ))}
      </dl>
      <ReadStatus data={data}>
        {data.value && (
          <div className="mc-dashboard-columns">
              <Card
                className="mc-dashboard-trend"
                description={say("Diễn biến theo các kỳ có dữ liệu quan sát.", "Trend across observed data periods.")}
                icon={<ChartNoAxesCombined size={19} />}
                title={say(
                  "Lượt bệnh viện theo kỳ",
                  "Hospital encounters by period",
                )}
              >
                <ChartDisplay stateKey="Dashboard-ChartDisplay-0"
                  categoryKind="period"
                  title={say("Lượt bệnh viện theo kỳ", "Hospital encounters")}
                  views={timelineViews}
                  records={calendarSeries(data.value.monthly)}
                  dimensions={[
                    {
                      key: "cases",
                      label: say("Lượt bệnh viện", "Encounters"),
                    },
                  ]}
                />
                <ChartDataDetails stateKey="Dashboard-ChartDataDetails-0" title={say("Lượt bệnh viện theo kỳ", "Hospital encounters by period")}>
                  <RecordGrid stateKey="Dashboard-RecordGrid-0"
                    title="Periods"
                    records={data.value.monthly}
                    columns={[
                      { key: "period", label: say("Kỳ", "Period") },
                      { key: "case_count", label: say("Lượt", "Encounters") },
                    ]}
                  />
                </ChartDataDetails>
              </Card>
            <Card
              className="mc-dashboard-top"
              icon={<Trophy size={19} />}
              title={say("Top nhóm bệnh", "Leading disease groups")}
              tools={
                <div className="mc-segments">
                  {(["bars", "donut"] as const).map((mode) => (
                    <button
                      key={mode}
                      aria-pressed={presentation === mode}
                      onClick={() => setPresentation(mode)}
                    >
                      {mode === "donut"
                        ? say("Biểu đồ tròn", "Donut")
                        : say("Thanh ngang", "Bars")}
                    </button>
                  ))}
                </div>
              }
            >
              <p className="mc-muted">{say(`${groups.length} nhóm hiển thị · ${groupTotal.toLocaleString("vi-VN")} lượt trong Top ${limit}`, `${groups.length} displayed groups · ${groupTotal.toLocaleString("en")} encounters in Top ${limit}`)}</p>
              {presentation === "donut" && <p className="mc-muted">
                {say(
                  `Tỷ trọng tính trên tổng lượt của Top ${limit}.`,
                  `Shares use the total encounters in Top ${limit}.`,
                )}
              </p>}
              <Plot stateKey="Dashboard-Plot-0"
                categoryKind="disease" previewLimit={limit} scopeIsFinal donutOtherLabel={otherLabel}
                title="Top groups"
                mode={presentation === "donut" ? "donut" : "bar"}
                colorByCategory
                showLegend={false}
                horizontal={presentation === "bars"}
                records={groups}
                dimensions={[
                  { key: "case_count", label: say("Lượt", "Encounters") },
                ]}
              />
              {presentation === "donut" && <CategoryLegend records={slices}
                valueKey="case_count" label={say("Chú thích nhóm bệnh", "Disease group legend")} formatLabel={(value) => chartLabel(value, language)} color={(_, index) => donutColor(slices[index], index)} />}
              <ChartDataDetails stateKey="Dashboard-top-detail" title={say("Lượt theo nhóm bệnh", "Encounters by disease group")}>
                <RecordGrid stateKey="Dashboard-top-records" title={say("Lượt theo nhóm bệnh", "Encounters by disease group")} records={groups}
                  columns={[{ key: "label", label: say("Nhóm bệnh", "Disease group") }, { key: "case_count", label: say("Lượt", "Encounters") }]} />
              </ChartDataDetails>
            </Card>
              <Card
                className="mc-dashboard-years"
                description={say("Màu cột phân biệt năm đủ và chưa đủ 12 tháng dữ liệu.", "Column colors distinguish complete and partial observation years.")}
                icon={<ChartColumn size={19} />}
                title={say(
                  "Lượt bệnh viện theo năm",
                  "Hospital encounters by year",
                )}
              >
                <AnnualEncounters years={data.value.years} monthly={data.value.monthly} />
                <ChartDataDetails stateKey="Dashboard-ChartDataDetails-1" title={say("Lượt bệnh viện theo năm", "Hospital encounters by year")}>
                  <RecordGrid stateKey="Dashboard-RecordGrid-1"
                    title="Years"
                    records={data.value.years}
                    columns={[
                      { key: "year", label: say("Năm", "Year") },
                      { key: "case_count", label: say("Lượt", "Encounters") },
                      {
                        key: "month_count",
                        label: say("Tháng quan sát", "Observed months"),
                      },
                    ]}
                  />
                </ChartDataDetails>
              </Card>

          </div>
        )}
      </ReadStatus>
      {permittedForecast && (
        <Card title={say("Kết quả Forecast đã lưu", "Saved Forecast results")}>
          <ReadStatus data={saved}>
            {!!saved.value?.length && <Plot stateKey="Dashboard-Plot-1"
              title={say("Kỳ trước và dự báo theo nhóm bệnh", "Previous period and forecasts by disease group")}
              mode="combo"
              records={saved.value.slice(0, 8).map((row) => ({ ...row, label: `${row.disease_group} · ${row.forecast_period}` }))}
              dimensions={[
                { key: "previous_cases", label: say("Kỳ trước", "Previous period") },
                { key: "predicted_cases", label: say("Dự báo", "Forecast") },
              ]}
            />}
            <ChartDataDetails stateKey="Dashboard-ChartDataDetails-2" title={say("Kết quả Forecast đã lưu", "Saved Forecast results")}>
              <RecordGrid stateKey="Dashboard-RecordGrid-2"
                title="Saved forecasts"
                records={saved.value || []}
                columns={[
                  { key: "forecast_period", label: say("Kỳ", "Period") },
                  { key: "disease_group", label: say("Nhóm bệnh", "Disease") },
                  {
                    key: "predicted_cases",
                    label: say("Lượt dự báo", "Forecast encounters"),
                  },
                ]}
              />
            </ChartDataDetails>
          </ReadStatus>
        </Card>
      )}
      {confirm && (
        <ConfirmAction
          title={say("Chạy dự báo và lưu kết quả?", "Run and save Forecast?")}
          dismiss={() => setConfirm(false)}
          accept={async () => {
            await runForecast("", 1);
            refreshActivity(operator!.id);
            data.reload();
            saved.reload();
          }}
        >
          <p>
            {say(
              "Kết quả sẽ được lưu theo kỳ dữ liệu đã nhập. Kiểm tra dữ liệu trước khi tiếp tục.",
              "Results will be stored for the imported data period. Verify input data before continuing.",
            )}
          </p>
        </ConfirmAction>
      )}
    </div>
  );
}
