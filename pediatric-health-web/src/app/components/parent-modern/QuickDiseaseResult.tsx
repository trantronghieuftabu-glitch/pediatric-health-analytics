import { useState, type MouseEvent } from 'react';
import { ExternalLink, HeartHandshake, ShieldCheck, Stethoscope, TriangleAlert, type LucideIcon } from 'lucide-react';
import { splitDiseaseLabel } from '@/lib/disease';
import type { CountViewRow } from './useParentWeather';
import type { ParentCountResponse } from '@/lib/parentCountApi';
import { ParentReferences } from './ParentReferences';
import { buildSnapshot, explanationHref, saveSnapshot, type ExplanationContext } from './explanationSnapshot';

function Lines({ title, rows, empty, Icon, tone }: { title: string; rows: string[]; empty: string; Icon: LucideIcon; tone: 'symptoms' | 'care' | 'prevention' }) {
  return <section className={`modern-health-block modern-health-${tone}`} aria-label={title}>
    <h4><Icon size={18} strokeWidth={1.8} aria-hidden /><span>{title}</span></h4>{rows.length ? <ul>{rows.map((line, index) => <li key={index}>{line}</li>)}</ul>
    : <p className="modern-muted">{empty}</p>}</section>;
}

export function QuickDiseaseResult({ row, context, response }: {
  row: CountViewRow; context: ExplanationContext; response: ParentCountResponse;
}) {
  const [token] = useState(() => crypto.randomUUID());
  const [error, setError] = useState(false);
  function prepare(event: MouseEvent<HTMLAnchorElement>) {
    try { saveSnapshot(token, buildSnapshot(row, context, response)); setError(false); }
    catch { event.preventDefault(); setError(true); }
  }
  return <article className="modern-quick-result" aria-label={`Hạng ${row.rank}: ${splitDiseaseLabel(row.disease_name).vi}`} data-testid="modern-quick-result">
    <header><span className="modern-quick-rank" aria-label={`Xếp hạng ${row.rank}`}>#{row.rank}</span>
      <div><h3>{splitDiseaseLabel(row.disease_name).vi}</h3></div></header>
    <div className="modern-quick-guidance">
      <Lines title="Triệu chứng thường gặp" rows={row.knowledge.symptoms} empty="Chưa có dữ liệu triệu chứng phù hợp cho nhóm bệnh này." Icon={Stethoscope} tone="symptoms" />
      <section className="modern-health-block modern-health-warning" aria-label="Dấu hiệu nguy hiểm cần chú ý">
        <h4><TriangleAlert size={18} strokeWidth={1.8} aria-hidden /><span>Dấu hiệu nguy hiểm cần chú ý</span></h4><p>{row.knowledge.warning}</p>
      </section>
      <Lines title="Phụ huynh nên làm gì" rows={row.knowledge.prevention} empty="Chưa có hướng dẫn bổ sung cho nhóm bệnh này." Icon={HeartHandshake} tone="care" />
    </div>
    <ParentReferences result={row} />
    <a className="modern-explanation-link" href={explanationHref(row.disease_group_id, token)} target="_blank" rel="noopener noreferrer"
      aria-label={`Tìm hiểu thêm về nhóm bệnh: ${splitDiseaseLabel(row.disease_name).vi} (mở tab mới)`}
      onClick={prepare} onAuxClick={prepare} onContextMenu={prepare}>Tìm hiểu thêm về nhóm bệnh <ExternalLink size={16} aria-hidden /><span className="sr-only"> (mở tab mới)</span></a>
    {error && <p role="alert">Không thể lưu tạm kết quả để mở tab giải thích. Hãy cho phép lưu trữ trên trình duyệt rồi thử lại.</p>}
  </article>;
}
