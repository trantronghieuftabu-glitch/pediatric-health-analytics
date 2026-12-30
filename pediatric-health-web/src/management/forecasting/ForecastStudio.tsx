import { useSavedState, stateRules as rules } from "../state/screenState";
import { useState } from "react";
import { gateway, periodIsValid } from "../network/client";
import { useRead } from "../state/resources";
import { useWords } from "../state/locale";
import { Card, Field, ReadStatus } from "../interface/Elements";
import { ChartDataDetails } from "../interface/ChartDataDetails";
import { RecordGrid } from "../interface/RecordGrid";
import { ChartDisplay, annualViews, seasonalViews } from "../interface/ChartDisplay";
import { ChartToolbar } from "../interface/ChartToolbar";
import { AnalysisSummary } from "../analytics/AnalysisSummary";
import { pdfNumber, pdfSource } from "../reporting/pdfLabels";
import { PdfWorkspaceButton } from "../reporting/PdfExport";
import { forecastEvaluationPresentation } from "./forecastPresentation";
import {
  forecastRecords,
  exactForecastDetails,
  type ForecastAccuracy,
  type ForecastRecord,
} from "./forecastApi";
import { ForecastToolbar, ForecastRunConfirmation, useForecastDataStatus, useForecastJob } from "./ForecastJob";
export default function ForecastStudio() {
  const { say, language } = useWords();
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
      gateway.send<ForecastAccuracy>("/api/forecast/accuracy", {
        query: { forecast_period: requestedAccuracy },
      }),
    Boolean(requestedAccuracy),
  );
  const comparison = [...(results.value?.groups || [])];
  const evaluation = accuracy.value ? forecastEvaluationPresentation(accuracy.value, language) : undefined;
  const evaluationPdf = {
    source: pdfSource(language, "evaluation"),
    filters: [{ label: say("Kỳ đánh giá", "Evaluation period"), value: requestedAccuracy }],
  };
  const forecastScope = [
    { label: say("Dữ liệu thực tế đến", "Actual data through"), value: dataStatus.value?.latest_source_period ?? "—" },
    { label: say("Kỳ dự đoán", "Forecast period"), value: forecastPeriod },
  ];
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
                scopeLabel={say(`Dữ liệu thực tế đến ${dataStatus.value?.latest_source_period ?? "—"} · Kỳ dự đoán ${forecastPeriod} · Đơn vị: lượt bệnh viện`,
                  `Actual data through ${dataStatus.value?.latest_source_period ?? "—"} · Forecast period ${forecastPeriod} · Unit: hospital encounters`)}
                views={[seasonalViews[0], { ...annualViews[0], vi: "Cột nhóm", en: "Grouped columns" }]}
                pdfContext={{ filters: forecastScope, caption: say("Đơn vị: lượt khám", "Unit: encounters"),
                  notes: [say("Dấu gạch ngang ở kỳ trước nghĩa là chưa ghi nhận. Dự báo là số lượt ước tính.", "A dash for the previous period means no observation. Forecast figures are estimates.")] }}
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
                  pdf={{ filters: forecastScope, notes: [say("Dự báo là số lượt ước tính. Dấu gạch ngang ở kỳ trước nghĩa là chưa ghi nhận.", "Forecast figures are estimates. A dash for the previous period means no observation.")] }}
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
                      pdf: { label: say("Phân loại biến động số lượt", "Forecast change classification") },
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
                  pdf={{ filters: [{ label: say("Nhóm bệnh", "Disease group"), value: focused.disease_group },
                    { label: say("Kỳ dự đoán", "Forecast period"), value: forecastPeriod }] }}
                  records={exactForecastDetails(results.value.details, focused).map(row => ({
                    ...row,
                    predicted_cases: row.trend === "Không thể dự đoán"
                      ? say("Không thể dự đoán", "No forecast")
                      : row.predicted_cases,
                  }))}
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
        className="mc-forecast-evaluation mc-pdf-separate"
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
            {accuracy.value && evaluation && <>
              <PdfWorkspaceButton section=".mc-forecast-evaluation"
                title={say("Đánh giá dự báo số lượt khám", "Hospital encounter forecast evaluation")}
                audience="evaluation" filters={evaluationPdf.filters} notes={evaluation.notes}
                metrics={[
                  { label: "WAPE", value: evaluation.wape },
                  { label: say("Độ chính xác theo quy ước", "Accuracy score"), value: evaluation.accuracy },
                  { label: say("Lượt thực tế được đánh giá", "Evaluated actual encounters"), value: pdfNumber(accuracy.value.overall.total_actual, language) },
                  { label: say("Lượt dự đoán", "Predicted encounters"), value: pdfNumber(accuracy.value.overall.total_predicted, language) },
                ]} />
              <p className="mc-muted">{say(
                "Chỉ đối chiếu các nhóm bệnh và độ tuổi có kết quả dự đoán.",
                "Only disease and age combinations with a forecast are evaluated.",
              )}</p>
              <AnalysisSummary items={[
                { label: say("Sai số tuyệt đối có trọng số (WAPE)", "Weighted absolute percentage error (WAPE)"), value: evaluation.wape },
                { label: say("Độ chính xác theo quy ước", "Accuracy score"), value: evaluation.accuracy },
              ]} />
              {accuracy.value.details.length > 0 && <ChartDisplay
                stateKey="ForecastStudio-Accuracy-Comparison"
                title={say("So sánh dự đoán và số liệu thực tế", "Predictions versus actual observations")}
                scopeLabel={say(`Kỳ đánh giá ${requestedAccuracy} · Đơn vị: lượt bệnh viện`, `Evaluation period ${requestedAccuracy} · Unit: hospital encounters`)}
                pdfSource={evaluationPdf.source}
                pdfContext={{ filters: evaluationPdf.filters, audience: "evaluation", notes: evaluation.notes,
                  caption: say("Đơn vị: lượt khám", "Unit: encounters") }}
                categoryKind="disease" views={[seasonalViews[0]]}
                records={accuracy.value.details.map(row => ({ ...row, label: row.disease_group }))}
                dimensions={[
                  { key: "predicted_cases", label: say("Lượt dự đoán", "Predicted encounters") },
                  { key: "actual_cases", label: say("Lượt thực tế được đánh giá", "Evaluated actual encounters") },
                ]}
              />}
              <RecordGrid stateKey="ForecastStudio-RecordGrid-2"
                title={say("Độ chính xác dự đoán", "Forecast accuracy")}
                pdf={{ ...evaluationPdf, notes: [
                  say(`WAPE trên toàn bộ nhóm được đánh giá: ${evaluation.wape}.`, `WAPE across all evaluated groups: ${evaluation.wape}.`),
                  ...evaluation.notes,
                ] }}
                records={[{ forecast_period: accuracy.value.forecast_period, ...accuracy.value.overall }]}
                columns={[
                  { key: "forecast_period", label: say("Kỳ đánh giá", "Evaluation period") },
                  { key: "total_predicted", label: say("Lượt dự đoán", "Predicted encounters") },
                  { key: "total_actual", label: say("Lượt thực tế được đánh giá", "Evaluated actual encounters") },
                  { key: "total_error", label: say("Tổng sai số tuyệt đối", "Total absolute error") },
                  { key: "overall_accuracy_percent", label: say("Độ chính xác (%)", "Accuracy (%)"),
                    pdf: { value: row => evaluation.accuracyText(row.overall_accuracy_percent) } },
                ]}
              />
              <RecordGrid stateKey="ForecastStudio-RecordGrid-3"
                title={say("Đánh giá theo nhóm bệnh", "Evaluation by disease group")}
                pdf={{ ...evaluationPdf, notes: [evaluation.notes[1]] }}
                records={accuracy.value.details}
                columns={[
                  { key: "disease_group", label: say("Nhóm bệnh", "Disease group") },
                  { key: "predicted_cases", label: say("Lượt dự đoán", "Predicted encounters") },
                  { key: "actual_cases", label: say("Lượt thực tế được đánh giá", "Evaluated actual encounters") },
                  { key: "error", label: say("Sai số tuyệt đối", "Absolute error") },
                  { key: "accuracy_percent", label: say("Độ chính xác (%)", "Accuracy (%)"),
                    pdf: { value: row => row.accuracy_percent === null ? "—" : evaluation.accuracyText(row.accuracy_percent) } },
                ]}
              />
            </>}
          </ReadStatus>
        )}
      </Card>
      {confirm && dataStatus.value && <ForecastRunConfirmation data={dataStatus.value} dismiss={() => setConfirm(false)} />}
    </div>
  );
}
