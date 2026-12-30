import { gateway } from "../network/client";
import { useRead } from "../state/resources";
import type { SearchChoice } from "./SearchableCombobox";

type GroupMetadata = { disease_group_id: string; disease_group_name: string; report_group_code: string | null };
const cataloguePath = "/api/public/weather-options";
const sameName = (name: string) => name.trim().normalize("NFC").toLowerCase();
const vietnameseName = (name: string) => sameName(name.split(" - ", 1)[0]);
const categoryNumber = (code: string) => (code.charCodeAt(0) - 97) * 100 + Number(code.slice(1));

function reportCategories(code: string) {
  return code.toLowerCase().split(",").flatMap(part => {
    const range = part.trim().match(/^([a-z]\d{2})(?:-([a-z]\d{2}))?$/);
    if (!range) return [];
    const start = categoryNumber(range[1]), end = categoryNumber(range[2] ?? range[1]);
    return Array.from({ length: Math.max(0, end - start + 1) }, (_, i) => {
      const n = start + i;
      return String.fromCharCode(97 + Math.floor(n / 100)) + String(n % 100).padStart(2, "0");
    });
  });
}

/** Enrich the search from published metadata. Selection keeps the owning screen's value. */
export function useDiseaseGroupChoices(choices: SearchChoice[], identity: "name" | "count" = "name") {
  const catalogue = useRead("group-search-metadata",
    signal => gateway.send<{ disease_catalog?: GroupMetadata[] }>(cataloguePath, { signal, credential: null }),
    choices.some(choice => choice.value !== ""), cataloguePath);
  const raw = catalogue.value?.disease_catalog;
  const entries = Array.isArray(raw) ? raw.filter(row => typeof row?.disease_group_name === "string") : [];
  if (!entries.length) return choices;
  return choices.map(choice => {
    if (!choice.value) return choice;
    const exact = (entry: GroupMetadata) => sameName(entry.disease_group_name) === sameName(choice.label);
    const candidates = identity === "count" ? entries.filter(entry => entry.disease_group_id === choice.value)
      : entries.filter(exact);
    const found = candidates.length === 1 ? candidates[0] : undefined;
    const short = identity === "name" && !found ? entries.filter(entry => vietnameseName(entry.disease_group_name) === sameName(choice.label)) : [];
    const match = found ?? (short.length === 1 ? short[0] : undefined);
    if (!match) return choice;
    const code = match.report_group_code ?? "";
    return {
      ...choice,
      description: code || choice.description,
      keywords: [...(choice.keywords ?? []), match.disease_group_name, match.disease_group_id, code],
      categories: reportCategories(code),
    };
  });
}
