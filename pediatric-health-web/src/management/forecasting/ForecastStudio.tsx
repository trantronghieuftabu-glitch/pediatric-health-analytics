import { useSavedState, stateRules as rules } from "../state/screenState";
import { useState } from "react";
import { gateway, periodIsValid, type Row } from "../network/client";
import { useRead } from "../state/resources";
import { useWords } from "../state/locale";
import { Card, Field, ReadStatus, ConfirmAction } from "../interface/Elements";
import { ChartDataDetails } from "../interface/ChartDataDetails";
import { RecordGrid } from "../interface/RecordGrid";
import { Plot } from "../interface/Plot";
import {
  forecastRecords,
  exactForecastDetails,
  runForecast,
  type ForecastRecord,
} from "./forecastApi";
import { refreshActivity } from "../personal/activity";
import { useOperator } from "../security/Identity";
export default function ForecastStudio() {
  const { say } = useWords();
  const { operator } = useOperator();
  const [period, setPeriod] = useSavedState('saved-period', '', rules.period),
    [last, setLast] = useState(""),
    [horizon, setHorizon] = useState(1),
    [focused, setFocused] = useState<ForecastRecord>(),
    [confirm, setConfirm] = useState(false),
    [chartOrder, setChartOrder] = useSavedState('chart-order', 'forecast', rules.oneOf(['forecast','source'])),
    [accuracyPeriod, setAccuracyPeriod] = useSavedState('accuracy-period', '', rules.period),
    [requestedAccuracy, setRequestedAccuracy] = useState("");
  const results = useRead(
    ["forecast", period],
    async (signal) => ({
      groups: await forecastRecords("group-summary", period, signal),
      details: await forecastRecords("results", period, signal),
    }),
    !period || periodIsValid(period),
  );
  const accuracy = useRead(
    ["accuracy", requestedAccuracy],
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
      <div className="mc-toolbar">
        <Field label={say("Kỳ kết quả", "Forecast period")}>
          <input
            type="month"
            value={period}
            onChange={(e) => {
              setPeriod(e.target.value);
              setFocused(undefined);
            }}
          />
        </Field>
        <button className="mc-primary" onClick={() => setConfirm(true)}>
          {say("Chạy Forecast", "Run Forecast")}
        </button>
        <button onClick={results.reload}>{say("Làm mới", "Refresh")}</button>
      </div>
      <p className="mc-muted">
        {say(
          "Forecast dựa trên kỳ dữ liệu đã nhập. Không tự coi đây là dự báo được cập nhật đến hôm nay.",
          "Forecast uses the imported historical period; it is not automatically current to today.",
        )}
      </p>
      <ReadStatus data={results}>
        {results.value && (
          <>
            <Card
              title={say(
                "Lượt bệnh viện trước và sau dự báo",
                "Previous and forecast hospital encounters",
              )}
              className="mc-forecast-comparison"
              tools={<Field label={say("Thứ tự biểu đồ", "Chart ordering")}><select value={chartOrder} onChange={(event) => setChartOrder(event.target.value)}>
                <option value="forecast">{say("Lượt dự báo giảm dần", "Forecast encounters descending")}</option>
                <option value="source">{say("Thứ tự dữ liệu", "Source order")}</option>
              </select></Field>}
            >
              <Plot stateKey="ForecastStudio-Plot-0"
                title="Forecast comparison"
                mode="grouped"
                allowedModes={["grouped"]}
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
                  title="Forecast groups"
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
                      label: say("Phân loại Backend", "Backend classification"),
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
            {focused && (
              <Card
                title={`${focused.disease_group} · ${focused.forecast_period}`}
              >
                <RecordGrid stateKey="ForecastStudio-RecordGrid-1"
                  title="Exact Forecast age detail"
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
                title="Forecast accuracy"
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
      {confirm && (
        <ConfirmAction
          title={say("Chạy và lưu Forecast?", "Run and store Forecast?")}
          dismiss={() => setConfirm(false)}
          accept={async () => {
            if (last && !periodIsValid(last))
              throw new Error("Invalid historical period");
            await runForecast(last, horizon);
            refreshActivity(operator!.id);
            results.reload();
          }}
        >
          <div className="mc-form">
            <Field
              label={say(
                "Kỳ lịch sử cuối cùng (trống = tự xác định)",
                "Last historical period (blank = auto)",
              )}
            >
              <input
                type="month"
                value={last}
                onChange={(e) => setLast(e.target.value)}
              />
            </Field>
            <Field label={say("Số tháng dự báo", "Forecast horizon in months")}>
              <select
                value={horizon}
                onChange={(e) => setHorizon(Number(e.target.value))}
              >
                {[1, 2, 3].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </Field>
            <p>
              {say(
                "Thao tác này ghi kết quả dự báo vào database.",
                "This action stores forecast results in the database.",
              )}
            </p>
          </div>
        </ConfirmAction>
      )}
    </div>
  );
}
