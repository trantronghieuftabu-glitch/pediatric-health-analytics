import { ClipboardList, Loader2 } from 'lucide-react';
import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { splitDiseaseLabel } from '@/lib/disease';
import type { ParentWeatherController } from './useParentWeather';
import { QuickDiseaseResult } from './QuickDiseaseResult';

/** Selection is local to this prediction, not to a disease from an earlier run. */
function RankedResult({ state: s }: { state: ParentWeatherController }) {
  const [selectedId, setSelectedId] = useState(s.resultRows[0].disease_group_id);
  const scroller = useRef<HTMLDivElement>(null);
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const id = useId();
  const selected = s.resultRows.find((row) => row.disease_group_id === selectedId) ?? s.resultRows[0];
  const selectedIndex = s.resultRows.indexOf(selected);

  function select(index: number, focus = false) {
    setSelectedId(s.resultRows[index].disease_group_id);
    const button = buttons.current[index];
    const strip = scroller.current;
    if (focus) button?.focus({ preventScroll: true });
    // Scroll this strip only; never move the whole page to select a result.
    if (strip && button) {
      const item = button.getBoundingClientRect(), bounds = strip.getBoundingClientRect();
      if (item.left < bounds.left) strip.scrollLeft += item.left - bounds.left - 4;
      else if (item.right > bounds.right) strip.scrollLeft += item.right - bounds.right + 4;
    }
  }
  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = event.key === 'ArrowRight' ? (index + 1) % s.resultRows.length
      : event.key === 'ArrowLeft' ? (index + s.resultRows.length - 1) % s.resultRows.length
        : event.key === 'Home' ? 0 : event.key === 'End' ? s.resultRows.length - 1 : null;
    if (next === null) return;
    event.preventDefault(); select(next, true);
  }

  return <>
    <div ref={scroller} className="modern-ranking-strip" role="tablist" aria-label="Chọn nhóm bệnh theo xếp hạng" aria-orientation="horizontal">
      {s.resultRows.map((row, index) => <button key={row.disease_group_id} type="button" role="tab"
        id={`${id}-rank-${index}`} aria-controls={`${id}-selected-result`}
        aria-selected={index === selectedIndex} tabIndex={index === selectedIndex ? 0 : -1}
        aria-label={`Hạng ${row.rank}: ${splitDiseaseLabel(row.disease_name).vi}`}
        ref={(button) => { buttons.current[index] = button; }}
        onClick={() => select(index)} onKeyDown={(event) => navigate(event, index)}>
        {`#${row.rank}\n${splitDiseaseLabel(row.disease_name).vi}`}
      </button>)}
    </div>
    <div id={`${id}-selected-result`} role="tabpanel" aria-labelledby={`${id}-rank-${selectedIndex}`} tabIndex={0} className="modern-selected-result">
      <QuickDiseaseResult key={selected.disease_group_id} row={selected} context={s.explanationContext} response={s.response!} />
    </div>
    <p className="modern-result-disclaimer">Kết quả chỉ mang tính tham khảo, không chẩn đoán cá nhân.</p>
  </>;
}

export function ParentResults({ state: s }: { state: ParentWeatherController }) {
  return <section id="ket-qua" className="modern-results" aria-label="Kết quả Weather AI" aria-busy={s.loading}>
    <div className="modern-section-heading"><h2>{s.t('parent.results.title')}</h2></div>
    {!s.resultRows.length ? <div className="modern-empty" role="status">
      {s.loading || s.initialLoading ? <Loader2 size={28} className="modern-spinner" aria-hidden /> : <ClipboardList size={32} strokeWidth={1.4} aria-hidden />}
      <h3>{s.loading || s.initialLoading ? s.t('parent.results.loading') : s.aiResult ? 'Chưa có nhóm bệnh để hiển thị' : s.t('parent.results.empty')}</h3>
      <p>{s.loading || s.initialLoading ? 'Vui lòng đợi trong giây lát.' : s.aiResult ? 'Hiện chưa có nhóm bệnh được phép hiển thị.' : 'Chọn thông tin của trẻ và vị trí, sau đó bấm “Xem kết quả”.'}</p>
    </div> : <RankedResult key={s.resultRequestId} state={s} />}
  </section>;
}
