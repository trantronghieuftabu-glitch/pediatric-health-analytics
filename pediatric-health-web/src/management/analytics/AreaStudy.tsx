import { AnalyticsFilterPanel, AnalyticsChartPanel, AnalyticsDataPanel } from "./AnalyticsLayout";
import { useState } from "react";
import { useSavedState, useSavedChoiceCheck, stateRules as rules } from "../state/screenState";
import { gateway, readRows, normalized, type Row } from "../network/client";
import { useRead } from "../state/resources";
import { useWords } from "../state/locale";
import { useOperator } from "../security/Identity";
import { can } from "../security/authority";
import {
  Field,
  ReadStatus,
  ConfirmAction,
  Empty,
  Failure,
} from "../interface/Elements";
import { ChartDisplay, annualViews, rankedViews } from "../interface/ChartDisplay";
import { ChartDataDetails } from "../interface/ChartDataDetails";
import { RecordGrid } from "../interface/RecordGrid";
import { SearchableMultiSelect } from "../interface/SearchableMultiSelect";
import { AnalysisSummary, countTotal } from "./AnalysisSummary";
import { AreaDiseasePie } from "./AreaDiseasePie";
import { chartLimits } from "../interface/chartPolicy";
import { TopChoice } from "./Controls";
import { ExploreData } from "./ExploreData";
export function provincesForRegion(
  provinces: Row[],
  mappings: Row[],
  region: string,
) {
  const canonical = (value: unknown) =>
    normalized(String(value || ""))
      .replace(/^(tinh\s+|thanh pho\s+|tp[.\s]+)/, "")
      .replace(/[.\s]+/g, " ")
      .trim();
  const selected = mappings.filter((row) => row.mien_code === region);
  return provinces.filter((province) =>
    selected.some(
      (mapping) =>
        (mapping.province_code &&
          String(mapping.province_code) === String(province.code)) ||
        [
          mapping.province_name,
          ...(Array.isArray(mapping.aliases) ? mapping.aliases : []),
        ].some((name) => canonical(name) === canonical(province.name)),
    ),
  );
}

async function readEachArea<T>(codes: string[], load: (code: string) => Promise<T>) {
  const values: T[] = [];
  for (let start = 0; start < codes.length; start += 4) {
    values.push(...await Promise.all(codes.slice(start, start + 4).map(load)));
  }
  return values;
}
function areaFilters(code: string, level: string, district: string, ward: string) {
  return { province_code: code, district_code: level === "province" ? undefined : district,
    ward_code: level === "ward" ? ward : undefined };
}
export function readAreaScopes(codes: string[], signal: AbortSignal, level: string, district: string, ward: string) {
  return readEachArea(codes, async code => {
    const query = areaFilters(code, level, district, ward);
    const [cases, advice] = await Promise.all([
      readRows("/api/areas/case-summary", { ...query, level, data_type: "predict_current", limit: 200 }, signal),
      gateway.send<Row>("/api/areas/recommendations", { query, signal }),
    ]);
    return { code, cases, advice };
  });
}
function readAreaGroups(codes: string[], signal: AbortSignal, level: string, district: string, ward: string, top: number) {
  return readEachArea(codes, async code => {
    const query = { ...areaFilters(code, level, district, ward), data_type: "predict_current", limit: top };
    const [diseases, risks] = await Promise.all([
      readRows("/api/areas/disease-summary", query, signal),
      readRows("/api/areas/local-risks", query, signal),
    ]);
    return { code, diseases, risks };
  });
}

export default function AreaStudy() {
  const { say } = useWords(),
    { operator } = useOperator();
  const [selected, setSelected] = useSavedState<string[]>("provinces", [""], rules.strings(100,20)),
    [region, setRegion] = useSavedState("region", "", rules.oneOf(["","north","central","south"])),
    [level, setLevel] = useSavedState("level", "province", rules.oneOf(["province","district","ward"])),
    [district, setDistrict] = useSavedState("district", "", rules.text(20)),
    [ward, setWard] = useSavedState("ward", "", rules.text(20)),
    [top, setTop] = useSavedState("top", 10, rules.oneOf(chartLimits)),
    [confirm, setConfirm] = useState(false);
  const locations = useRead("area-catalogue", async (signal) => {
    const provinces = await readRows("/api/areas/provinces", {}, signal);
    try {
      return {
        provinces,
        regions: await readRows("/api/areas/province-regions", {}, signal),
        mappingFailure: undefined as unknown,
      };
    } catch (mappingFailure) {
      return { provinces, regions: [], mappingFailure };
    }
  }, true, ["/api/areas/provinces", "/api/areas/province-regions"]);
  const knownProvinces = new Set(["", ...(locations.value?.provinces || []).map(row => String(row.code))]);
  const validSelection = selected.every(code => knownProvinces.has(code));
  useSavedChoiceCheck("provinces", !!locations.value, validSelection, () => setSelected(selected.filter(code => knownProvinces.has(code))));
  useSavedChoiceCheck("region", !!locations.value, !region || !locations.value?.mappingFailure, () => setRegion(""));
  const codes = region
    ? provincesForRegion(
        locations.value?.provinces || [],
        locations.value?.regions || [],
        region,
      ).map((row) => String(row.code))
    : selected;
  const ready = codes.length > 0 && !!locations.value && validSelection;
  const scope = [codes, level, district, ward];
  const data = useRead(["area-scopes", scope], signal => readAreaScopes(codes, signal, level, district, ward), ready,
    ["/api/areas/case-summary", "/api/areas/recommendations"]);
  const ranked = useRead(["area-groups", scope, top], signal => readAreaGroups(codes, signal, level, district, ward, top), ready,
    ["/api/areas/disease-summary", "/api/areas/local-risks"]);
  const groupsByArea = new Map(ranked.value?.map(item => [item.code, item]));
  return (
    <div className="mc-stack mc-area-study mc-analytics-page">
      <AnalyticsFilterPanel refresh={() => { locations.reload(); data.reload(); ranked.reload(); }}>
        <ReadStatus data={locations}>
          <Failure
            error={locations.value?.mappingFailure}
            retry={locations.reload}
          />

            <Field label={say("Miền", "Region")}>
              <select
                value={region}
                onChange={(e) => {
                  setRegion(e.target.value);
                  setDistrict("");
                  setWard("");
                }}
              >
                <option value="">
                  {say("Không lọc theo miền", "No regional filter")}
                </option>
                {["north", "central", "south"].map((r, i) => (
                  <option key={r} value={r}>
                    {
                      [
                        say("Miền Bắc", "North"),
                        say("Miền Trung", "Central"),
                        say("Miền Nam", "South"),
                      ][i]
                    }
                  </option>
                ))}
              </select>
            </Field>
            {!region && <SearchableMultiSelect
              label={say("Tỉnh/thành phố", "Provinces")}
              searchLabel={say("Tìm địa phương", "Search location")}
              placeholder={say("Chọn tỉnh/thành phố", "Choose provinces")}
              options={[{ value: "", label: say("Toàn bộ dữ liệu", "All imported records") }, ...(locations.value?.provinces || []).map((row) => ({ value: String(row.code), label: String(row.name) }))]}
              value={selected}
              onToggle={(code, checked) => {
                setDistrict("");
                setWard("");
                setSelected(checked
                  ? [...selected.filter((x) => x !== ""), code].filter((x) => code !== "" || x === "")
                  : selected.filter((x) => x !== code));
              }}
            />}
            <Field label={say("Cấp tổng hợp", "Aggregation level")}>
              <select
                value={level}
                onChange={(e) => {
                  setLevel(e.target.value);
                  setDistrict("");
                  setWard("");
                }}
              >
                <option value="province">{say("Tỉnh", "Province")}</option>
                <option value="district">{say("Huyện", "District")}</option>
                <option value="ward">{say("Xã", "Ward")}</option>
              </select>
            </Field>
            {level !== "province" && (
              <Field
                label={say("Mã huyện (nếu có)", "District code (optional)")}
              >
                <input
                  value={district}
                  onChange={(e) => {
                    setDistrict(e.target.value);
                    setWard("");
                  }}
                />
              </Field>
            )}
            {level === "ward" && (
              <Field label={say("Mã xã (nếu có)", "Ward code (optional)")}>
                <input value={ward} onChange={(e) => setWard(e.target.value)} />
              </Field>
            )}

        </ReadStatus>
      </AnalyticsFilterPanel>
      <div className="mc-analysis-scope-row">
        <TopChoice value={top} change={setTop} />
        <span className="mc-muted">{say("Áp dụng cho nhóm bệnh nổi bật và bảng đánh giá khu vực.", "Applies to leading disease groups and local risk rows.")}</span>
      </div>
      {!codes.length && (
        <Empty>
          {say(
            "Phạm vi này chưa có tỉnh được ánh xạ; không thay bằng dữ liệu toàn quốc.",
            "No mapped province in this scope; national data is not substituted.",
          )}
        </Empty>
      )}
      <ReadStatus data={data}>
        {data.value?.map(scope => <section className="mc-analytics-kpi-group" key={scope.code}>
          <h2>{String(locations.value?.provinces.find(row => String(row.code) === scope.code)?.name || say("Toàn bộ dữ liệu", "All records"))}</h2>
            <AnalysisSummary items={[
              { label: say("Lượt trong phạm vi", "Encounters in scope"), value: countTotal(scope.cases.map(row => row.case_count)) },
              { label: say("Địa phương có số liệu", "Localities with data"), value: scope.cases.length },
              { label: say("Nhóm hiển thị", "Displayed groups"), value: groupsByArea.get(scope.code)?.diseases.length ?? "—" },
            ]} />
        </section>)}
        {data.value?.map(scope => <AnalyticsChartPanel key={scope.code} title={String(locations.value?.provinces.find(row => String(row.code) === scope.code)?.name || say("Toàn bộ dữ liệu", "All records"))}>
            <div className="mc-area-scope-content">
              <div>
                <h3>{say("Lượt bệnh viện theo địa phương", "Hospital encounters by locality")}</h3>
                <ChartDisplay stateKey="AreaStudy-ChartDisplay-0" title={say("Xếp hạng địa phương", "Locality ranking")} views={[rankedViews[0], annualViews[0], rankedViews[1]]} colorByCategory
                  categoryKind="locality"
                  records={scope.cases.map((row) => ({ ...row, label: row.area_name }))}
                  dimensions={[{ key: "case_count", label: say("Lượt", "Encounters") }]} />

              </div>
              <div>
                <h3>{say("Nhóm bệnh nổi bật", "Leading disease groups")}</h3>
                <ReadStatus data={ranked}>{ranked.value && <AreaDiseasePie records={groupsByArea.get(scope.code)?.diseases ?? []} switchable />}</ReadStatus>
              </div>
            </div>
            <ExploreData view="areas" stateKey={scope.code || "all"} filters={{ province: scope.code, level,
              district: level === "province" ? undefined : district, ward: level === "ward" ? ward : undefined }} />
        </AnalyticsChartPanel>)}
        {data.value?.map(scope => <AnalyticsDataPanel key={scope.code} title={String(locations.value?.provinces.find(row => String(row.code) === scope.code)?.name || say("Toàn bộ dữ liệu", "All records"))}>
                <ChartDataDetails stateKey="AreaStudy-ChartDataDetails-0" title={say("Lượt bệnh viện theo địa phương", "Hospital encounters by locality")}>
                  <RecordGrid stateKey="AreaStudy-RecordGrid-0"
                    title="Regional records"
                    records={scope.cases}
                    columns={[
                      { key: "area_name", label: say("Khu vực", "Area") },
                      { key: "case_count", label: say("Lượt", "Encounters") },
                    ]}
                  />
                </ChartDataDetails>
            <ReadStatus data={ranked}>{ranked.value && <RecordGrid stateKey="AreaStudy-RecordGrid-1"
              title="Backend local risks"
              records={groupsByArea.get(scope.code)?.risks ?? []}
              columns={[
                { key: "disease_group", label: say("Nhóm bệnh", "Disease") },
                {
                  key: "recent_cases",
                  label: say("Lượt gần đây", "Recent encounters"),
                },
                {
                  key: "risk_level",
                  label: say("Mức do Backend trả", "Backend category"),
                },
              ]}
            />}</ReadStatus>
            <ul className="mc-advice">
              {Array.isArray(scope.advice.recommendations) &&
                scope.advice.recommendations.map((advice, i) => (
                  <li key={i}>
                    {typeof advice === "string"
                      ? advice
                      : JSON.stringify(advice)}
                  </li>
                ))}
            </ul>
        </AnalyticsDataPanel>)}
      </ReadStatus>
      {can(operator!, "admin.assign_permissions") && (
        <button onClick={() => setConfirm(true)}>
          {say("Đồng bộ địa phương mặc định", "Sync default locations")}
        </button>
      )}
      {confirm && (
        <ConfirmAction
          title={say("Đồng bộ địa phương?", "Sync default locations?")}
          dismiss={() => setConfirm(false)}
          accept={async () => {
            await gateway.send("/api/areas/sync-defaults", { method: "POST" });
            locations.reload();
            data.reload();
            ranked.reload();
          }}
        >
          <p>
            {say(
              "Thao tác quản trị này sẽ cập nhật dữ liệu địa phương.",
              "This administrative action updates location data.",
            )}
          </p>
        </ConfirmAction>
      )}
    </div>
  );
}
