import { useState } from "react";
import { useSavedState, stateRules as rules } from "../state/screenState";
import {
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
import { Card, ReadStatus } from "../interface/Elements";
import { ChartDataDetails } from "../interface/ChartDataDetails";
import { RecordGrid } from "../interface/RecordGrid";
import { ChartDisplay, timelineViews } from "../interface/ChartDisplay";
import { ChartToolbar, ChartTypeChoice } from "../interface/ChartToolbar";
import { Plot, palette, chartLabel } from "../interface/Plot";
import { observations, calendarSeries } from "../analytics/observations";
import { forecastRecords } from "../forecasting/forecastApi";
import { ForecastToolbar, ForecastRunConfirmation, useForecastDataStatus, useForecastJob } from "../forecasting/ForecastJob";
import { AnnualEncounters } from "./AnnualEncounters";
import { chartLimits } from "../interface/chartPolicy";
import { TopChoice } from "../analytics/Controls";
import { ExploreData } from "../analytics/ExploreData";
export default function Dashboard() {
  const { say, language } = useWords(),
    { operator } = useOperator();
  const [limit, setLimit] = useSavedState("top", 8, rules.oneOf(chartLimits)),
    [presentation, setPresentation] = useSavedState<"donut" | "bars">("top-view", "bars", rules.oneOf(["donut","bars"])),
    [confirm, setConfirm] = useState(false);
  const forecastJob = useForecastJob();
  const data = useRead(["dashboard", limit, forecastJob.completedId], async (signal) => {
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
  const forecastStatus = data.value?.overview.forecast_data_status;
  const forecastVersioned = data.value?.overview.forecast_versioned === true;
  const forecastData = useForecastDataStatus(permittedForecast);
  const forecastPeriod = forecastData.value?.next_forecast_period ?? "";
  const groups: Row[] = (data.value?.groups ?? []).map(row => ({ ...row, label: row.disease_group }));
  const groupTotal = groups.reduce((sum, row) => sum + Number(row.case_count), 0);
  const saved = useRead(
    ["dashboard-forecast", forecastPeriod, forecastJob.completedId],
    (signal) => forecastRecords("group-summary", forecastPeriod, signal),
    permittedForecast && Boolean(forecastPeriod),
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
      title: forecastVersioned ? say("Kết quả dự báo hiện hành", "Current forecast results")
        : forecastStatus === "stale" ? say("Kết quả dự báo cần cập nhật", "Saved forecasts need refresh") : say("Kết quả dự báo", "Saved forecasts"),
      value: permittedForecast ? data.value?.overview.total_forecast_results : null,
      Icon: Activity,
    },
  ];
  return (
    <div className="mc-stack mc-dashboard">
      <ForecastToolbar data={forecastData} run={permittedForecast ? () => setConfirm(true) : undefined} refresh={() => {
        data.reload();
        forecastData.reload();
        saved.reload();
      }}>
        <TopChoice value={limit} change={setLimit} label={say("Top nhóm bệnh", "Top disease groups")} />
      </ForecastToolbar>
      <dl className="mc-kpi-strip" data-pdf-metrics aria-label={say("Tóm tắt dữ liệu bệnh viện", "Hospital data summary")}>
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
      {forecastVersioned && (forecastStatus === "stale" || forecastStatus === "unverified") && (
        <p role="status" className="mc-muted">
          {forecastStatus === "stale"
            ? say("Dữ liệu nguồn đã đổi. Cần chạy dự đoán để có kết quả hiện hành.", "The source changed. Run Forecast for current results.")
            : say("Kết quả dự báo cũ đang được lưu với nguồn chưa xác minh.", "Legacy forecast results are retained with an unverified source.")}
        </p>
      )}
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
            >
              <p className="mc-muted">{say(`${groups.length} nhóm hiển thị · ${groupTotal.toLocaleString("vi-VN")} lượt trong Top ${limit}`, `${groups.length} displayed groups · ${groupTotal.toLocaleString("en")} encounters in Top ${limit}`)}</p>
              {presentation === "donut" && <p className="mc-muted">
                {say(
                  `Tỷ trọng tính trên tổng lượt của Top ${limit}.`,
                  `Shares use the total encounters in Top ${limit}.`,
                )}
              </p>}
              <Plot stateKey="Dashboard-Plot-0"
                categoryKind="disease" previewLimit={limit} scopeIsFinal
                donutLegend={{ label: say("Chú thích nhóm bệnh", "Disease group legend") }}
                focusFollowsView toolbar={actions => <ChartToolbar title="Top groups" actions={actions}>
                  <ChartTypeChoice title={say("Top nhóm bệnh", "Leading disease groups")} value={presentation} change={setPresentation}
                    options={[{ id: "bars", vi: "Thanh ngang", en: "Bars" }, { id: "donut", vi: "Biểu đồ tròn", en: "Donut" }]} />
                </ChartToolbar>}
                title="Top groups"
                pdfTitle={say("Top nhóm bệnh", "Leading disease groups")}
                scopeLabel={say(`Top ${limit} · Đơn vị: lượt bệnh viện`, `Top ${limit} · Unit: hospital encounters`)}
                mode={presentation === "donut" ? "donut" : "bar"}
                colorByCategory
                showLegend={presentation === "donut"}
                horizontal={presentation === "bars"}
                records={groups}
                dimensions={[
                  { key: "case_count", label: say("Lượt", "Encounters") },
                ]}
              />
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
      <ExploreData view="dashboard" />
      {permittedForecast && (
        <Card title={say("Kết quả dự đoán đã lưu", "Saved Forecast results")}>
          <ReadStatus data={forecastData.loading || forecastData.error ? forecastData : saved}>
            {!!saved.value?.length && <Plot stateKey="Dashboard-Plot-1"
              pdfPermission="feature.forecast"
              title={say("Kỳ trước và dự báo theo nhóm bệnh", "Previous period and forecasts by disease group")}
              scopeLabel={say("Kết quả dự báo đã lưu · Đơn vị: lượt bệnh viện", "Stored forecast · Unit: hospital encounters")}
              mode="combo"
              records={saved.value.slice(0, 8).map((row) => ({ ...row, label: `${row.disease_group} · ${row.forecast_period}` }))}
              dimensions={[
                { key: "previous_cases", label: say("Kỳ trước", "Previous period") },
                { key: "predicted_cases", label: say("Dự báo", "Forecast") },
              ]}
            />}
            <ChartDataDetails stateKey="Dashboard-ChartDataDetails-2" title={say("Kết quả dự đoán đã lưu", "Saved Forecast results")}>
              <RecordGrid stateKey="Dashboard-RecordGrid-2"
                pdf={{ permission: "feature.forecast" }}
                title={say("Kết quả dự đoán đã lưu", "Saved forecasts")}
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
      {confirm && forecastData.value && <ForecastRunConfirmation data={forecastData.value} dismiss={() => setConfirm(false)} />}
    </div>
  );
}
