import { useSavedState, stateRules as rules } from "../state/screenState";
import { useState } from "react";
import { gateway, periodIsValid, type Row } from "../network/client";
import { useRead } from "../state/resources";
import { useWords } from "../state/locale";
import { Card, Field, ReadStatus } from "../interface/Elements";
import { ChartDataDetails } from "../interface/ChartDataDetails";
import { RecordGrid } from "../interface/RecordGrid";
import { ChartDisplay, annualViews, seasonalViews } from "../interface/ChartDisplay";
import { ChartToolbar } from "../interface/ChartToolbar";
import {
  forecastRecords,
  exactForecastDetails,
  type ForecastRecord,
} from "./forecastApi";
import { ForecastToolbar, ForecastRunConfirmation, useForecastDataStatus, useForecastJob } from "./ForecastJob";
export default function ForecastStudio() {
  const { say } = useWords();
  const forecastJob = useForecastJob();
  const [focused, setFocused] = useState<ForecastRecord>(),
    [confirm, setConfirm] = useState(false),
    [chartOrder, setChartOrder] = useSavedState('chart-order', 'forecast', rules.oneOf(['forecast','source'])),
    [accuracyPeriod, setAccuracyPeriod] = useSavedState('accuracy-period', '', rules.period),
    [requestedAccuracy, setRequestedAccuracy] = useState("");
  const dataStatus = useForecastDataStatus();
  const forecastPeriod = dataStatus.value?.next_forecast_period ?? "";
  const results = useRead(
    ["forecast", forecastPeriod, forecastJob.completedId],
    async (signal) => ({
      groups: await forecastRecords("group-summary", forecastPeriod, signal),
      details: await forecastRecords("results", forecastPeriod, signal),
    }),
    Boolean(forecastPeriod),
  );
  const accuracy = useRead(
    ["accuracy", requestedAccuracy, forecastJob.completedId],
    () =>
      gateway.send<Row>("/api/forecast/accuracy", {
        query: { forecast_period: requestedAccuracy },
      }),
    Boolean(requestedAccuracy),
  );
  const comparison = [...(results.value?.groups || [])];
  if (chartOrder === "forecast") comparison.sort((a, b) => b.predicted_cases - a.predicted_cases);
  return (
    <div className="mc-stack mc-forecast-studio">
      <ForecastToolbar data={dataStatus} run={() => setConfirm(true)} refresh={() => {
        results.reload();
        dataStatus.reload();
      }} />
      <ReadStatus data={results}>
        {results.value && (
          <>
            <Card
              title={say(
                "Lượt bệnh viện trước và sau dự báo",
                "Previous and forecast hospital encounters",
              )}
              className="mc-forecast-comparison"
            >
              <ChartDisplay stateKey="ForecastStudio-Plot-0"
                title={say("So sánh dự đoán", "Forecast comparison")}
                views={[seasonalViews[0], { ...annualViews[0], vi: "Cột nhóm", en: "Grouped columns" }]}
                renderToolbar={(choice, actions) => <ChartToolbar title={say("So sánh dự đoán", "Forecast comparison")} actions={actions}>
                  <label className="mc-chart-choice"><span className="mc-sr">{say("Thứ tự biểu đồ", "Chart ordering")}</span>
                    <select value={chartOrder} onChange={event => setChartOrder(event.target.value)}>
                      <option value="forecast">{say("Lượt dự báo giảm dần", "Forecast encounters descending")}</option>
                      <option value="source">{say("Thứ tự dữ liệu", "Source order")}</option>
                    </select>
                  </label>{choice}
                </ChartToolbar>}
                records={comparison.map((row) => ({ ...row, label: row.disease_group }))}
                tooltipFields={[{ key: "forecast_period", label: say("Kỳ dự báo", "Forecast period") }]}
                dimensions={[
                  { key: "previous_cases", label: say("Kỳ trước", "Previous"), color: "var(--mc-chart-series-2)" },
                  { key: "predicted_cases", label: say("Dự báo", "Forecast"), color: "var(--mc-chart-series-1)" },
                ]}
              />
              {comparison.some((row) => row.previous_cases == null) && <p className="mc-muted">{say("Một số nhóm chưa có số liệu kỳ trước; không thay bằng 0.", "Some groups have no previous observation; missing values are not zero.")}</p>}
              <ChartDataDetails stateKey="ForecastStudio-ChartDataDetails-0" title={say("Lượt bệnh viện trước và sau dự báo", "Previous and forecast hospital encounters")}>
                <RecordGrid stateKey="ForecastStudio-RecordGrid-0"
                  title={say("Nhóm dự đoán", "Forecast groups")}
                  records={results.value.groups}
                  columns={[
                    { key: "forecast_period", label: say("Kỳ", "Period") },
                    {
                      key: "disease_group",
                      label: say("Nhóm bệnh", "Disease group"),
                    },
                    { key: "previous_cases", label: say("Kỳ trước", "Previous") },
                    { key: "predicted_cases", label: say("Dự báo", "Forecast") },
                    { key: "change_percent", label: "%" },
                    { key: "trend", label: say("Xu hướng", "Trend") },
                    {
                      key: "risk_level",
                      label: say("Mức cảnh báo", "Risk classification"),
                    },
                  ]}
                  actions={(row) => (
                    <button onClick={() => setFocused(row)}>
                      {say("Theo độ tuổi", "Age detail")}
                    </button>
                  )}
                />
              </ChartDataDetails>
            </Card>
            {focused?.forecast_period === forecastPeriod && (
              <Card
                title={`${focused.disease_group} · ${focused.forecast_period}`}
              >
                <RecordGrid stateKey="ForecastStudio-RecordGrid-1"
                title={say("Chi tiết dự đoán theo tuổi", "Exact Forecast age detail")}
                  records={exactForecastDetails(results.value.details, focused)}
                  columns={[
                    { key: "age_group", label: say("Nhóm tuổi", "Age group") },
                    {
                      key: "previous_cases",
                      label: say("Kỳ trước", "Previous"),
                    },
                    {
                      key: "predicted_cases",
                      label: say("Dự báo", "Forecast"),
                    },
                  ]}
                />
              </Card>
            )}
          </>
        )}
      </ReadStatus>
      <Card
        title={say(
          "Đánh giá theo số liệu thực tế",
          "Evaluation against actuals",
        )}
      >
        <div className="mc-filters">
          <Field label={say("Kỳ đánh giá", "Evaluation period")}>
            <input
              type="month"
              value={accuracyPeriod}
              onChange={(e) => setAccuracyPeriod(e.target.value)}
            />
          </Field>
          <button
            disabled={!periodIsValid(accuracyPeriod)}
            onClick={() => setRequestedAccuracy(accuracyPeriod)}
          >
            {say("Xem đánh giá", "Load evaluation")}
          </button>
        </div>
        {requestedAccuracy && (
          <ReadStatus data={accuracy}>
            {accuracy.value && (
              <RecordGrid stateKey="ForecastStudio-RecordGrid-2"
                title={say("Độ chính xác dự đoán", "Forecast accuracy")}
                records={Object.entries(accuracy.value).map(
                  ([metric, value]) => ({ metric, value }),
                )}
                columns={[
                  { key: "metric", label: say("Chỉ tiêu", "Metric") },
                  { key: "value", label: say("Kết quả", "Result") },
                ]}
              />
            )}
          </ReadStatus>
        )}
      </Card>
      {confirm && dataStatus.value && <ForecastRunConfirmation data={dataStatus.value} dismiss={() => setConfirm(false)} />}
    </div>
  );
}
