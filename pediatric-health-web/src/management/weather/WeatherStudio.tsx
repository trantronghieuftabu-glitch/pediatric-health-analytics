import { useEffect, useRef, useState } from "react";
import { MapPin, CloudSun } from "lucide-react";
import { gateway, type Row } from "../network/client";
import { useRead } from "../state/resources";
import { useWords } from "../state/locale";
import { Card, Field, ReadStatus, Failure, Empty } from "../interface/Elements";
import { ChartDataDetails } from "../interface/ChartDataDetails";
import { RecordGrid } from "../interface/RecordGrid";
import { Plot } from "../interface/Plot";
import { weatherFailure } from "./weatherFailure";
import { shapDirection, shapFeatureName, shapFeatureValue } from "./shapPresentation";
import { exactDecimal, pdfDiseaseName, pdfEstimatedCount, pdfText } from "../reporting/pdfLabels";
import { PdfWorkspaceButton } from "../reporting/PdfExport";
import type { ReportLabel, ReportLanguage } from "../reporting/pdfTypes";
import {
  checkCountResponse,
  type CountRequest,
  type CountResponse,
} from "./countContract";
const dailyFields = [
  "temperature_mean",
  "temperature_max",
  "temperature_min",
  "humidity_mean",
  "humidity_max",
  "humidity_min",
  "weather_code",
  "wind_speed_mean",
  "wind_speed_max",
  "precipitation_sum",
  "rain_sum",
  "wind_gust_max",
] as const;
const dailyLabels = [
  "Nhiệt độ TB °C",
  "Nhiệt độ max °C",
  "Nhiệt độ min °C",
  "Ẩm TB %",
  "Ẩm max %",
  "Ẩm min %",
  "Mã thời tiết",
  "Gió TB km/h",
  "Gió max km/h",
  "Giáng thủy mm",
  "Mưa mm",
  "Gió giật km/h",
];
export function weatherScopeFilters(response: CountResponse, language: ReportLanguage): ReportLabel[] {
  const provenance = response.weather_context_provenance || {};
  const weatherInput = provenance.weather_input;
  const contextSource = provenance.weather_context_source;
  const locality = [provenance.locality_name, provenance.province_name, provenance.location_name]
    .find((item): item is string => typeof item === "string" && item.trim().length > 0)?.trim();
  const weatherSource = weatherInput === "LOCAL_DAILY"
    ? pdfText(language, contextSource === "observed_historical" ? "weatherLocalObserved" : "weatherLocalForecast")
    : weatherInput === "REALTIME_FORECAST" ? pdfText(language, "weatherRealtime") : "";
  return [
    { label: pdfText(language, "contextDate"), value: response.anchor_date },
    { label: pdfText(language, "age"), value: response.age_group },
    { label: pdfText(language, "gender"), value: response.gender },
    { label: pdfText(language, "forecastMode"),
      value: pdfText(language, response.preview_mode === "PARENT_ELIGIBLE" ? "parentEligibleGroups" : "allDiseaseGroups") },
    ...(locality ? [{ label: pdfText(language, "locality"), value: locality }] : []),
    ...(weatherSource ? [{ label: pdfText(language, "weatherSource"), value: weatherSource }] : []),
  ];
}
export function dailyDates(anchor: string) {
  const date = new Date(anchor + "T12:00:00Z");
  if (!Number.isFinite(date.valueOf())) return [];
  return Array.from({ length: 7 }, (_, i) =>
    new Date(date.valueOf() - (6 - i) * 86400000).toISOString().slice(0, 10),
  );
}
export default function WeatherStudio() {
  const { say, language } = useWords();
  const options = useRead("count-options", async (signal) => {
    const value = await gateway.send<{
      model_family: string;
      age_groups: string[];
      genders: string[];
    }>("/api/weather-ai/count/options", { signal });
    if (
      value.model_family !== "count_v2" ||
      !Array.isArray(value.age_groups) ||
      !Array.isArray(value.genders) ||
      !value.age_groups.length ||
      !value.genders.length
    )
      throw new Error("Invalid Count options");
    return value;
  });
  const [age, setAge] = useState(""),
    [gender, setGender] = useState(""),
    [top, setTop] = useState(5),
    [mode, setMode] = useState<CountRequest["preview_mode"]>("ALL_MODELS"),
    [source, setSource] =
      useState<CountRequest["weather_input"]>("REALTIME_FORECAST"),
    [latitude, setLatitude] = useState(""),
    [longitude, setLongitude] = useState(""),
    [anchor, setAnchor] = useState(
      new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(
        new Date(),
      ),
    ),
    [observed, setObserved] = useState(false),
    [weather, setWeather] = useState<Record<string, Record<string, string>>>(
      {},
    ),
    [result, setResult] = useState<CountResponse>(),
    [error, setError] = useState<unknown>(),
    [busy, setBusy] = useState(false),
    [gps, setGps] = useState(false),
    [selected, setSelected] = useState("");
  const ownership = useRef(0),
    active = useRef<AbortController>();
  function invalidate() {
    ownership.current++;
    active.current?.abort();
    active.current = undefined;
    setResult(undefined);
    setError(undefined);
    setSelected("");
    setBusy(false);
    setGps(false);
  }
  function change(update: () => void) {
    invalidate();
    update();
  }
  useEffect(
    () => () => {
      ownership.current++;
      active.current?.abort();
    },
    [],
  );
  function locate() {
    invalidate();
    const owner = ownership.current;
    setGps(true);
    if (!navigator.geolocation) {
      setGps(false);
      setError(
        new Error(
          say(
            "Trình duyệt không hỗ trợ định vị.",
            "Geolocation is unavailable.",
          ),
        ),
      );
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (owner !== ownership.current) return;
        setLatitude(String(position.coords.latitude));
        setLongitude(String(position.coords.longitude));
        setGps(false);
      },
      () => {
        if (owner !== ownership.current) return;
        setGps(false);
        setError(
          new Error(
            say(
              "Không lấy được vị trí. Bạn có thể nhập tọa độ.",
              "Location access failed. Enter coordinates to continue.",
            ),
          ),
        );
      },
      { timeout: 12000 },
    );
  }
  async function submit() {
    if (active.current || !options.value) return;
    const owner = ++ownership.current,
      controller = new AbortController();
    active.current = controller;
    setResult(undefined);
    setError(undefined);
    setBusy(true);
    setGps(false);
    try {
      const payload: CountRequest = {
        age_group: age || options.value.age_groups[0],
        gender: gender || options.value.genders[0],
        top_k: top,
        preview_mode: mode,
        weather_input: source,
        timezone: "Asia/Ho_Chi_Minh",
      };
      if (source === "REALTIME_FORECAST") {
        const lat = Number(latitude),
          lon = Number(longitude);
        if (
          !latitude.trim() ||
          !longitude.trim() ||
          !Number.isFinite(lat) ||
          !Number.isFinite(lon) ||
          Math.abs(lat) > 90 ||
          Math.abs(lon) > 180
        )
          throw new Error(
            say(
              "Nhập vĩ độ và kinh độ hợp lệ.",
              "Enter valid latitude and longitude.",
            ),
          );
        payload.latitude = lat;
        payload.longitude = lon;
      } else {
        const days = dailyDates(anchor);
        if (days.length !== 7) throw new Error("Invalid date");
        payload.anchor_date = anchor;
        payload.weather_context_source = observed
          ? "observed_historical"
          : "forecast_runtime";
        payload.current_day_complete = observed;
        payload.daily_weather = days.map((date) => {
          const row: Row = { date };
          for (const field of dailyFields) {
            const input = weather[date]?.[field];
            if (!input?.trim() || !Number.isFinite(Number(input)))
              throw new Error(
                say(
                  "Cần nhập đủ số liệu cho cả bảy ngày.",
                  "Complete all seven days of weather observations.",
                ),
              );
            row[field] = Number(input);
          }
          return row;
        });
      }
      const response = checkCountResponse(
        await gateway.send<CountResponse>("/api/weather-ai/count/preview", {
          method: "POST",
          body: payload,
          signal: controller.signal,
        }),
        payload,
      );
      if (owner === ownership.current) {
        setResult(response);
        setSelected(response.results[0]?.disease_group_id || "");
      }
    } catch (failure) {
      if (owner === ownership.current) setError(failure);
    } finally {
      if (owner === ownership.current) {
        active.current = undefined;
        setBusy(false);
      }
    }
  }
  const current = result?.results.find(
    (row) => row.disease_group_id === selected,
  );
  const weatherFilters = result ? weatherScopeFilters(result, language) : [];
  return (
    <div className={`mc-stack mc-weather-studio${result && source === "REALTIME_FORECAST" ? " mc-weather-has-results" : ""}`}>
      <Card className="mc-weather-input" title={say("Thông tin dự đoán", "Prediction inputs")}
        description={say("Chọn thông tin nhóm trẻ và bối cảnh thời tiết cần phân tích.", "Choose the child group and weather context to analyse.")}
        tools={<div className="mc-analysis-filter-actions"><PdfWorkspaceButton inline /></div>}>
        <ReadStatus data={{ ...options, error: weatherFailure(options.error, say) }}>
          <form
            aria-label={say("AI thời tiết", "Weather AI")}
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <div className="mc-filters">
              <Field label={say("Nhóm tuổi", "Age group")}>
                <select
                  value={age || options.value?.age_groups[0] || ""}
                  onChange={(e) => change(() => setAge(e.target.value))}
                >
                  {options.value?.age_groups.map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </Field>
              <Field label={say("Giới tính", "Gender")}>
                <select
                  value={gender || options.value?.genders[0] || ""}
                  onChange={(e) => change(() => setGender(e.target.value))}
                >
                  {options.value?.genders.map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </Field>
              <Field label={say("Số nhóm", "Top groups")}>
                <select
                  value={top}
                  onChange={(e) => change(() => setTop(Number(e.target.value)))}
                >
                  {[5, 10, 20].map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </select>
              </Field>
              <Field label={say("Nhóm bệnh phân tích", "Disease groups")}>
                <select
                  value={mode}
                  onChange={(e) =>
                    change(() => setMode(e.target.value as typeof mode))
                  }
                >
                  <option value="ALL_MODELS">
                    {say("Tất cả 221 nhóm bệnh", "All 221 disease groups")}
                  </option>
                  <option value="PARENT_ELIGIBLE">
                    {say("Được phép hiển thị cho phụ huynh", "Visible to parents")}
                  </option>
                </select>
              </Field>
              <Field label={say("Nguồn thời tiết", "Weather input")}>
                <select
                  value={source}
                  onChange={(e) =>
                    change(() => setSource(e.target.value as typeof source))
                  }
                >
                  <option value="REALTIME_FORECAST">
                    {say("Thời tiết theo tọa độ", "Weather by coordinates")}
                  </option>
                  <option value="LOCAL_DAILY">
                    {say(
                      "Dữ liệu bảy ngày đã có",
                      "Existing daily observations",
                    )}
                  </option>
                </select>
              </Field>
            </div>
            {source === "REALTIME_FORECAST" ? (
              <div className="mc-filters">
                <Field label={say("Vĩ độ", "Latitude")}>
                  <input
                    required
                    type="number"
                    step="any"
                    min="-90"
                    max="90"
                    value={latitude}
                    onChange={(e) => change(() => setLatitude(e.target.value))}
                  />
                </Field>
                <Field label={say("Kinh độ", "Longitude")}>
                  <input
                    required
                    type="number"
                    step="any"
                    min="-180"
                    max="180"
                    value={longitude}
                    onChange={(e) => change(() => setLongitude(e.target.value))}
                  />
                </Field>
                <button type="button" onClick={locate} disabled={gps}>
                  <MapPin size={17} />
                  {gps
                    ? say("Đang định vị…", "Locating…")
                    : say("Vị trí hiện tại", "Current location")}
                </button>
              </div>
            ) : (
              <>
                <div className="mc-filters">
                  <Field label={say("Ngày cuối chuỗi", "Anchor date")}>
                    <input
                      type="date"
                      required
                      value={anchor}
                      onChange={(e) => change(() => setAnchor(e.target.value))}
                    />
                  </Field>
                  <Field
                    label={say("Bản chất dữ liệu", "Observation provenance")}
                  >
                    <select
                      value={observed ? "observed" : "forecast"}
                      onChange={(e) =>
                        change(() => setObserved(e.target.value === "observed"))
                      }
                    >
                      <option value="forecast">
                        {say(
                          "Thời tiết dự báo, ngày cuối chưa quan sát đủ",
                          "Forecast weather, current day incomplete",
                        )}
                      </option>
                      <option value="observed">
                        {say(
                          "Lịch sử quan sát đầy đủ",
                          "Complete historical observations",
                        )}
                      </option>
                    </select>
                  </Field>
                </div>
                <div className="mc-table-scroll">
                  <table>
                    <caption>
                      {say(
                        "Bảy ngày liên tiếp D−6 đến D",
                        "Seven consecutive days D−6 to D",
                      )}
                    </caption>
                    <thead>
                      <tr>
                        <th>{say("Ngày", "Date")}</th>
                        {dailyLabels.map((label) => (
                          <th key={label}>{label}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {dailyDates(anchor).map((date) => (
                        <tr key={date}>
                          <th scope="row">{date}</th>
                          {dailyFields.map((field, index) => (
                            <td key={field}>
                              <input
                                type="number"
                                step="any"
                                required
                                aria-label={`${date} ${dailyLabels[index]}`}
                                value={weather[date]?.[field] || ""}
                                onChange={(e) =>
                                  change(() =>
                                    setWeather((previous) => ({
                                      ...previous,
                                      [date]: {
                                        ...previous[date],
                                        [field]: e.target.value,
                                      },
                                    })),
                                  )
                                }
                              />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            <button
              className="mc-primary"
              disabled={busy || gps || !options.value}
            >
              <CloudSun size={18} />
              {busy
                ? say("Đang phân tích…", "Analysing…")
                : say("Dự đoán", "Predict")}
            </button>
          </form>
        </ReadStatus>
        <p className="mc-muted">
          {say(
            "Ước lượng số lượt bệnh viện trong 14 ngày, không phải xác suất mắc bệnh của từng trẻ.",
            "Estimated hospital encounters over 14 days, not an individual child's disease probability.",
          )}
        </p>
        <Failure error={weatherFailure(error, say)} />
      </Card>
      {result && (
        <>
          <Card title={`${say("Kết quả", "Results")} · ${result.anchor_date}`}>
            {current && <dl className="mc-count-metrics" data-pdf-metrics>
              <div className="mc-pdf-separate">
                <dt>{say("Số lượt bệnh viện dự kiến trong 14 ngày", "Estimated hospital encounters over 14 days")}</dt>
                <dd data-pdf-number={current.estimated_count_h14}>{pdfEstimatedCount(current.estimated_count_h14, language)}</dd>
                <small>{say(`Nhóm đang chọn · Hạng ${current.rank}`, `Selected group · Rank ${current.rank}`)}</small>
              </div>
              <div>
                <dt>{say("Nhóm bệnh được trả về", "Returned disease groups")}</dt>
                <dd>{result.returned_count}</dd>
                <small>{say("Xếp hạng theo số lượt dự kiến", "Ranked by estimated encounters")}</small>
              </div>
            </dl>}
            <div className="mc-count-table">
            <RecordGrid stateKey="WeatherStudio-RecordGrid-0"
              title={say("Xếp hạng nhóm bệnh", "Disease ranking")}
              pdf={{ filters: weatherFilters, notes: [pdfText(language, "weatherMeaning")] }}
              records={result.results}
              columns={[
                { key: "rank", label: "#", pdf: { label: say("Hạng", "Rank") }, render: (row) => <span className="mc-rank-number">{row.rank}</span> },
                { key: "disease_name", label: say("Nhóm bệnh", "Disease") },
                {
                  key: "estimated_count_h14",
                  label: say("Số lượt bệnh viện dự kiến trong 14 ngày", "Estimated hospital encounters over 14 days"),
                  pdf: { label: say("Lượt dự kiến (14 ngày)", "Estimated encounters (14 days)"),
                    value: row => pdfEstimatedCount(row.estimated_count_h14, language) },
                  render: (row) => <div className="mc-estimate-cell">
                    <strong>{pdfEstimatedCount(row.estimated_count_h14, language)}</strong>
                    <span aria-hidden="true"><i style={{ width: `${row.estimated_count_h14 / Math.max(1, ...result.results.map((item) => item.estimated_count_h14)) * 100}%` }} /></span>
                  </div>,
                },
                {
                  key: "support_group",
                  label: say("Hỗ trợ dữ liệu", "Data support"),
                  pdf: { value: row => ({
                    very_high_support: say("Rất cao", "Very high"), high_support: say("Cao", "High"),
                    medium_support: say("Trung bình", "Medium"), low_support: say("Thấp", "Low"), very_low_support: say("Rất thấp", "Very low"),
                  }[row.support_group] ?? say("Chưa xác định", "Unspecified")) },
                },
                {
                  key: "low_support_warning",
                  label: say("Ít dữ liệu", "Low support"),
                  pdf: false,
                },
              ]}
              actions={(row) => (
                <button aria-pressed={selected === row.disease_group_id} onClick={() => setSelected(row.disease_group_id)}>
                  {say("Xem giải thích", "View explanation")}
                </button>
              )}
            />
            </div>
            {!result.results.length && (
              <Empty>
                {say(
                  "Không có nhóm được phép hiển thị.",
                  "No eligible disease groups.",
                )}
              </Empty>
            )}
            <details>
              <summary>
                {say("Chi tiết mô hình", "Model details")}
              </summary>
              <dl className="mc-provenance">
                <dt>{say("Mô hình", "Model")}</dt>
                <dd>Count V2 · LightGBM Poisson · H14</dd>
                <dt>Model manifest</dt>
                <dd>{result.model_manifest_sha256}</dd>
                <dt>Feature schema</dt>
                <dd>{result.feature_schema_sha256}</dd>
                <dt>Ranking lock</dt>
                <dd>{result.ranking_rule_sha256}</dd>
                <dt>Weather</dt>
                <dd>{JSON.stringify(result.weather_context_provenance)}</dd>
              </dl>
            </details>
          </Card>
          {current && (
            <Card className="mc-pdf-separate" title={`${say("Yếu tố ảnh hưởng", "Contributing factors")} · ${current.disease_name}`}>
              <details>
                <summary>{say("Chi tiết phép giải thích", "Explanation details")}</summary>
                <p>
                base {current.explanation.base_raw_log_count.toPrecision(6)} +
                contributions ={" "}
                {current.explanation.raw_log_count.toPrecision(6)} · log-count
                </p>
              </details>
              <Plot stateKey="WeatherStudio-Plot-0"
                scopeIsFinal
                pdfExactValues
                pdfContext={{ audience: "evaluation", caption: pdfText(language, "shapUnit"),
                  filters: [{ label: pdfText(language, "diseaseGroup"),
                    value: pdfDiseaseName(current.disease_name, language, undefined, { groupCode: current.disease_group_id }) },
                    ...weatherFilters],
                  notes: [pdfText(language, "shapMeaning")] }}
                title={say("Các yếu tố ảnh hưởng đến dự đoán", "Factors contributing to the prediction")}
                scopeLabel={`${current.disease_name} · ${result.anchor_date} · ${say("SHAP trên thang log số lượt khám kỳ vọng; đóng góp của mô hình không chỉ ra nguyên nhân gây bệnh.",
                  "SHAP on the log expected encounter scale; model contributions do not establish disease causation.")}`}
                mode="bar"
                diverging
                records={[...current.explanation.factors]
                  .sort(
                    (a, b) =>
                      Math.abs(b.contribution_raw_log_count) -
                      Math.abs(a.contribution_raw_log_count),
                  )
                  .slice(0, 12)
                  .map((row) => ({ ...row, label: shapFeatureName(row.feature_name, language) }))}
                dimensions={[
                  {
                    key: "contribution_raw_log_count",
                    label: say("Mức đóng góp (thang log)", "Contribution (log scale)"),
                  },
                ]}
              />
              <ChartDataDetails stateKey="WeatherStudio-ChartDataDetails-0" title={say("Yếu tố ảnh hưởng", "Contributing factors")}>
                <RecordGrid stateKey="WeatherStudio-RecordGrid-1"
                  title={say("Toàn bộ 45 yếu tố", "All 45 factors")}
                  pdf={{ title: say("Chi tiết đóng góp của các yếu tố", "Factor contributions in detail"),
                    filters: [{ label: pdfText(language, "diseaseGroup"),
                      value: pdfDiseaseName(current.disease_name, language, undefined, { groupCode: current.disease_group_id }) },
                      ...weatherFilters],
                    notes: [pdfText(language, "shapMeaning")] }}
                  records={current.explanation.factors}
                  columns={[
                    { key: "feature_name", label: say("Đặc trưng", "Feature"), pdf: { value: row => shapFeatureName(row.feature_name, language) } },
                    { key: "feature_value", label: say("Giá trị", "Value"), pdf: { value: row => shapFeatureValue(row.feature_name, row.feature_value, language) } },
                    {
                      key: "contribution_raw_log_count",
                      label: "SHAP log-count",
                      pdf: { label: say("SHAP (log số lượt khám kỳ vọng)", "SHAP (log expected encounters)"),
                        value: row => exactDecimal(row.contribution_raw_log_count, language) },
                    },
                    { key: "direction", label: say("Hướng", "Direction"), pdf: { value: row => shapDirection(row.direction, language) } },
                  ]}
                />
              </ChartDataDetails>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
