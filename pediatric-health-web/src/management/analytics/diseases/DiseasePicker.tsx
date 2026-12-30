import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { Pager } from "../../interface/RecordGrid";
import { SearchableMultiSelect } from "../../interface/SearchableMultiSelect";
import { useRead } from "../../state/resources";
import { useWords } from "../../state/locale";
import { useSavedState, stateRules as rules } from "../../state/screenState";
import { diseaseCatalogue, diseaseReadError, isIcdNameSearch, searchIcdNames } from "./diseaseApi";

const pageSize = 25;

export function DiseasePicker({ codes, change }: { codes: string[]; change: (codes: string[]) => void }) {
  const { say } = useWords();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useSavedState("icd-search", "", rules.text(200));
  const [settled, setSettled] = useState(query);
  const [offset, setOffset] = useSavedState("icd-search-offset", 0, rules.integer(0, 1000000));
  useEffect(() => {
    if (!open || query === settled) return;
    const timer = setTimeout(() => { setSettled(query); setOffset(0); }, 250);
    return () => clearTimeout(timer);
  }, [open, query, settled]);

  const nameSearch = isIcdNameSearch(settled);
  const result = useRead(["icd-catalogue", settled, nameSearch ? 0 : offset],
    signal => nameSearch ? searchIcdNames(settled, signal) : diseaseCatalogue(settled, offset, signal),
    open && query === settled, "/api/analytics/diseases");
  const allItems = result.value?.items ?? [];
  const items = nameSearch ? allItems.slice(offset, offset + pageSize) : allItems;
  const options = items.map(d => ({
    value: d.icd_code,
    label: `${d.icd_code} ${d.disease_name || say(d.name_status === "VARIES" ? "Tên lưu chưa thống nhất" : "Chưa có tên được xác định",
      d.name_status === "VARIES" ? "Recorded names vary" : "Name not established")}`,
    description: `${d.encounters.toLocaleString()} ${say("lượt", "encounters")}`,
    disabled: !codes.includes(d.icd_code) && codes.length >= 5,
  }));

  return <div className="mc-icd-picker" data-pdf-field={say("Mã ICD", "ICD codes")} data-pdf-value={codes.join(", ")}>
    <SearchableMultiSelect label={say("Mã ICD", "ICD codes")}
      summary={say(`Chọn mã bệnh (${codes.length}/5)`, `Choose ICD codes (${codes.length}/5)`)}
      placeholder={say("Chọn mã bệnh", "Choose ICD codes")}
      searchLabel={say("Tìm theo mã ICD hoặc tên bệnh", "Search ICD code or disease name")}
      searchPlaceholder={say("VD: J18.9, G01* hoặc tên bệnh", "e.g. J18.9, G01* or disease name")}
      emptyMessage={say("Không có mã phù hợp trong dữ liệu bệnh viện.", "No matching code in hospital records.")}
      options={options} value={codes}
      onToggle={(code, checked) => change(checked ? [...codes, code] : codes.filter(item => item !== code))}
      remote={{ query, change: setQuery, setOpen, loading: query !== settled || result.loading,
        error: diseaseReadError(result.error), retry: result.reload,
        pagination: (result.value?.total ?? 0) > pageSize &&
          <Pager start={offset} count={items.length} total={result.value?.total ?? 0} size={pageSize} change={setOffset}
            label={say("Phân trang mã bệnh", "ICD catalogue pages")} />,
      }} />
    {!!codes.length && <ul aria-label={say("Mã bệnh đã chọn", "Selected ICD codes")}>{codes.map(code =>
      <li key={code}><span>{code}</span><button type="button" aria-label={say(`Bỏ chọn ${code}`, `Remove ${code}`)}
        onClick={() => change(codes.filter(item => item !== code))}><X size={14} /></button></li>)}</ul>}
  </div>;
}
