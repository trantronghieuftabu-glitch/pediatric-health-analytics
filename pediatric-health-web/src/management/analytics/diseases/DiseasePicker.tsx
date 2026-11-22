import { useEffect, useRef, useState } from "react";
import { Search, ChevronDown, X } from "lucide-react";
import { Field, ReadStatus } from "../../interface/Elements";
import { Pager } from "../../interface/RecordGrid";
import { useRead } from "../../state/resources";
import { useWords } from "../../state/locale";
import { useSavedState, stateRules as rules } from "../../state/screenState";
import { diseaseCatalogue, diseaseReadError } from "./diseaseApi";

export function DiseasePicker({ codes, change }: { codes: string[]; change: (codes: string[]) => void }) {
  const { say } = useWords();
  const popup = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useSavedState("icd-search", "", rules.text(200)), [settled, setSettled] = useState(query),
    [offset, setOffset] = useSavedState("icd-search-offset", 0, rules.integer(0,1000000));
  useEffect(() => { if (!open || query === settled) return; const timer = setTimeout(() => { setSettled(query); setOffset(0); }, 250); return () => clearTimeout(timer); }, [open, query, settled]);
  const result = useRead(["icd-catalogue", settled, offset], signal => diseaseCatalogue(settled, offset, signal), open && query === settled, "/api/analytics/diseases");
  function closePicker(focus = false) {
    popup.current?.removeAttribute("open"); setOpen(false);
    if (focus) popup.current?.querySelector("summary")?.focus();
  }
  useEffect(() => {
    const outside = (event: PointerEvent) => { if (event.target instanceof Node && !popup.current?.contains(event.target)) closePicker(); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, []);
  return <div className="mc-icd-picker">
    <details ref={popup} onToggle={event => setOpen(event.currentTarget.open)} onKeyDown={event => { if (event.key === "Escape") closePicker(true); }}>
      <summary><Search size={17} aria-hidden="true" /><span>{say("Chọn mã bệnh", "Choose ICD codes")} <small>({codes.length}/5)</small></span><ChevronDown size={16} aria-hidden="true" /></summary>
      <div className="mc-icd-menu">
        <Field label={say("Tìm theo mã ICD hoặc tên bệnh", "Search ICD code or disease name")}><input type="search" value={query} placeholder={say("VD: J18.9, G01* hoặc tên bệnh", "e.g. J18.9, G01* or disease name")} onChange={e => setQuery(e.target.value)} /></Field>
        <p className="mc-muted">{say("Không bắt buộc · tối đa 5 mã. Bỏ chọn để xem tổng quan.", "Optional · up to 5 codes. Clear selection for overview.")}</p>
        <ReadStatus data={{ ...result, error: diseaseReadError(result.error), loading: open && (query !== settled || result.loading) }}>
          <div className="mc-icd-options" role="group" aria-label={say("Mã bệnh tìm được", "Matching ICD codes")}>
            {result.value?.items.map(d => <label key={d.icd_code}>
              <input type="checkbox" checked={codes.includes(d.icd_code)} disabled={query !== settled || (!codes.includes(d.icd_code) && codes.length >= 5)}
                onChange={e => change(e.target.checked ? [...codes, d.icd_code] : codes.filter(c => c !== d.icd_code))} />
              <span><strong>{d.icd_code}</strong> {d.disease_name || say(d.name_status === "VARIES" ? "Tên lưu chưa thống nhất" : "Chưa có tên được xác định", d.name_status === "VARIES" ? "Recorded names vary" : "Name not established")}<small>{d.encounters.toLocaleString()} {say("lượt", "encounters")}</small></span>
            </label>)}
            {result.value?.total === 0 && <p role="status">{say("Không có mã phù hợp trong dữ liệu bệnh viện.", "No matching code in hospital records.")}</p>}
          </div>
          <Pager start={offset} count={result.value?.items.length || 0} total={result.value?.total || 0} size={25} change={setOffset} label={say("Phân trang mã bệnh", "ICD catalogue pages")} />
        </ReadStatus>
        <button type="button" onClick={() => closePicker(true)}>{say("Xong", "Done")}</button>
      </div>
    </details>
    {!!codes.length && <ul aria-label={say("Mã bệnh đã chọn", "Selected ICD codes")}>{codes.map(code => <li key={code}><span>{code}</span><button type="button" aria-label={say(`Bỏ chọn ${code}`, `Remove ${code}`)} onClick={() => change(codes.filter(c => c !== code))}><X size={14} /></button></li>)}</ul>}
  </div>;
}
