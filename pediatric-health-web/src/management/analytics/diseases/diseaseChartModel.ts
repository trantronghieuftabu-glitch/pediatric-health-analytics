import { diseaseChart, type DiseaseAnalysis } from "./diseaseApi";
import type { Row } from "../../network/client";

export const diseaseInks = Array.from({ length: 7 }, (_, i) => `var(--mc-chart-series-${i + 1})`);
export function diseaseColor(code: string) {
  let hash = 0;
  for (const character of code) hash = (hash * 31 + character.codePointAt(0)!) >>> 0;
  return diseaseInks[hash % diseaseInks.length];
}
/** Resolve palette collisions for the comparison, independent of request/series order. */
export function diseaseColors(codes: string[]) {
  const colors = new Map<string, string>(), used = new Set<string>();
  for (const code of [...new Set(codes)].sort()) {
    const start = diseaseInks.indexOf(diseaseColor(code));
    const color = Array.from({ length: diseaseInks.length }, (_, i) => diseaseInks[(start + i) % diseaseInks.length]).find(ink => !used.has(ink)) || diseaseColor(code);
    colors.set(code, color); used.add(color);
  }
  return colors;
}
export const linePatterns = [undefined, "7 3", "2 3", "9 3 2 3", "4 3"];
export const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
export type DiseaseSeries = { key: string; code: string; label: string; total: number; color: string; dash?: string };
export type Partition = { id: string; label: string; names: string[]; value: number; color: string };
export const numberText = (value: number, language: string) => value.toLocaleString(language === "vi" ? "vi-VN" : "en", { maximumFractionDigits: 1 });
export const periodText = (value: string) => monthPattern.test(value) ? `${value.slice(5)}/${value.slice(0, 4)}` : value;

/** Order stored age labels, never rank age bands by encounter volume or remap them. */
function ageStart(label: string) {
  if (/^(dưới|under|<)/i.test(label)) return -1;
  if (!/^\d|^(trên|over|>)/i.test(label)) return Infinity;
  const first = Number(label.match(/\d+/)?.[0]);
  return first * (/tháng|month/i.test(label) ? 1 : 12) + (/^(trên|over|>)/i.test(label) ? 0.5 : 0);
}
export function prepareDiseaseChart(data: DiseaseAnalysis, unknown: string) {
  const colors = diseaseColors(data.diseases.map(d => d.icd_code));
  const series: DiseaseSeries[] = data.diseases.map((d, i) => ({ key: `d${i}`, code: d.icd_code,
    label: d.disease_name || unknown, total: d.encounters, color: colors.get(d.icd_code)!, dash: linePatterns[i % linePatterns.length] }));
  const records = diseaseChart(data, unknown);
  if (data.view === "age") records.sort((a, b) => {
    const left = ageStart(String(a.label)), right = ageStart(String(b.label));
    return left === right ? 0 : left < right ? -1 : 1;
  });
  if (data.view === "seasonal") records.sort((a, b) => {
    const left = Number(String(a.label).slice(0, 4)), right = Number(String(b.label).slice(0, 4));
    return (Number.isFinite(left) ? left : Infinity) - (Number.isFinite(right) ? right : Infinity);
  });
  return { records, series };
}

/** Coverage is source coverage IN THE CURRENT FILTER, not a disease's nonzero months. */
export function yearCoverage(data: DiseaseAnalysis) {
  const years = new Set<number>();
  data.observed_periods.filter(p => monthPattern.test(p)).forEach(p => years.add(Number(p.slice(0, 4))));
  data.rows.forEach(r => { if (r.year != null) years.add(r.year); if (monthPattern.test(r.category || "")) years.add(Number(r.category!.slice(0, 4))); });
  if (!years.size) return [];
  const ordered = [...years].sort((a, b) => a - b), observed = new Set(data.observed_periods);
  return Array.from({ length: ordered.at(-1)! - ordered[0] + 1 }, (_, i) => {
    const year = ordered[0] + i;
    return { year, months: Array.from({ length: 12 }, (_, m) => `${year}-${String(m + 1).padStart(2, "0")}`).filter(p => observed.has(p)).length };
  });
}
export function heatmapYears(data: DiseaseAnalysis, records: Row[], key: string) {
  const lookup = new Map(records.map(row => [String(row.label), row[key] as number | null]));
  return yearCoverage(data).map(coverage => ({ ...coverage, cells: Array.from({ length: 12 }, (_, m) => {
    const period = `${coverage.year}-${String(m + 1).padStart(2, "0")}`;
    return { period, value: lookup.get(period) ?? null };
  }) }));
}

/** Partition ONLY within an exact ICD. Name variants of one province retain all counts. */
export function diseasePartitions(data: DiseaseAnalysis, code: string, unknown: string) {
  const grouped = new Map<string, Partition>();
  const genders = [...new Set(data.rows.map(r => r.category).filter((v): v is string => !!v))].sort();
  for (const row of data.rows.filter(r => r.icd_code === code)) {
    const id = row.category || "", name = data.view === "areas" ? row.area_name : row.category;
    const current = grouped.get(id) || { id, label: data.view === "areas" && id ? `${id} · ${name || unknown}` : name || unknown,
      names: [], value: 0, color: !id ? "var(--mc-unknown)" : data.view === "gender" ? diseaseInks[Math.max(0, genders.indexOf(id)) % diseaseInks.length] : diseaseColor(id) };
    current.value += row.encounters;
    if (name && !current.names.includes(name)) current.names.push(name);
    grouped.set(id, current);
  }
  const items = [...grouped.values()];
  return data.view === "areas" ? items.sort((a, b) => b.value - a.value || a.id.localeCompare(b.id)) : items;
}

export type SeasonPoint = { season: string; value: number; kind: "dry" | "wet" | "other" };
export type SeasonPair = { label: string; points: SeasonPoint[]; pair: boolean };
/** Only stored dry/rainy labels are paired. Unclassified seasons/years stay visible. */
export function seasonalPairs(data: DiseaseAnalysis, code: string, unknown: string): SeasonPair[] {
  const years = new Map<string, Map<string, number>>();
  for (const row of data.rows.filter(r => r.icd_code === code)) {
    const year = row.year == null ? unknown : String(row.year), season = row.category || unknown;
    const bucket = years.get(year) || new Map<string, number>();
    bucket.set(season, (bucket.get(season) || 0) + row.encounters); years.set(year, bucket);
  }
  const result: SeasonPair[] = [];
  const order = [...years.keys()].sort((a, b) => (Number(a) || Infinity) - (Number(b) || Infinity));
  for (const year of order) {
    const paired: SeasonPoint[] = [];
    for (const [season, value] of years.get(year)!) {
      const label = season.trim().toLocaleLowerCase("vi");
      const kind = label === "mùa khô" ? "dry" : label === "mùa mưa" ? "wet" : "other";
      if (kind === "other") result.push({ label: `${year} · ${season}`, points: [{ season, value, kind }], pair: false });
      else paired.push({ season, value, kind });
    }
    if (paired.length) result.push({ label: year, points: paired, pair: true });
  }
  return result;
}

/** Fractional cells preserve shares smaller than 1%; no category is rounded away. */
export function waffleCells(items: Partition[], total: number) {
  let cumulative = 0;
  const ranges = items.map(item => {
    const start = total ? cumulative / total * 100 : 0; cumulative += item.value;
    return { item, start, end: total ? cumulative / total * 100 : 0 };
  });
  return Array.from({ length: 100 }, (_, index) => ranges.flatMap(range => {
    const start = Math.max(index, range.start), end = Math.min(index + 1, range.end);
    return end > start ? [{ item: range.item, start: start - index, width: end - start }] : [];
  }));
}
export function observedPeak(records: Row[], key: string) {
  let peak: Row | undefined;
  for (const row of records) if (monthPattern.test(String(row.label)) && typeof row[key] === "number" && Number.isFinite(row[key]) && Number(row[key]) > 0 && (!peak || Number(row[key]) > Number(peak[key]))) peak = row;
  return peak;
}
