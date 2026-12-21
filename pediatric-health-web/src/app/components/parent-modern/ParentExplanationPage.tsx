import { useEffect, useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import { ParentReferences } from './ParentReferences';
import { ParentGeneralReferences } from './ParentGeneralReferences';
import { splitDiseaseLabel } from '@/lib/disease';
import { ModernShapDetails } from './ModernShapDetails';
import { ParentResultHero } from './ParentForecastHero';
import { ParentFooter } from './ParentFooter';
import { ParentHeader } from './ParentHeader';
import { readSnapshot, SNAPSHOT_PREFIX, type ExplanationSnapshot } from './explanationSnapshot';
import type { ParentCountResult } from '@/lib/parentCountApi';
import { useParentDocument } from './parentUiContext';
import './parent-modern.css';

function Explanation({snapshot,result}:{snapshot:ExplanationSnapshot;result:ParentCountResult}) {
 const {context,knowledge}=snapshot;
 return <article className="modern-explanation-article modern-result-detail">
 <section className="modern-explanation-context" aria-label="Ngữ cảnh kết quả đã lưu"><h3>Thông tin của lần xem kết quả</h3><dl><div><dt>Độ tuổi</dt><dd>{context.ageGroup}</dd></div><div><dt>Giới tính</dt><dd>{context.gender}</dd></div><div><dt>Vị trí lấy thời tiết</dt><dd>{context.location}</dd></div><div><dt>Ngày bối cảnh</dt><dd>{context.anchorDate}</dd></div></dl></section>
 <section className="modern-explanation-summary"><h3>Vì sao nhóm bệnh được xếp hạng?</h3><p>Kết quả dựa trên thông tin của nhóm trẻ và bối cảnh thời tiết. Thứ hạng không phải xác suất trẻ mắc bệnh hay chẩn đoán.</p></section>
 <section className="modern-explanation-warning"><h3><TriangleAlert size={19} aria-hidden/>Dấu hiệu cần đi khám</h3><p>{knowledge.warning}</p></section>
 {result.limited_training_data&&<p role="note">Dữ liệu huấn luyện cho nhóm bệnh này còn hạn chế.</p>}<div className="modern-explanation-details"><ModernShapDetails prediction={result} anchor={context.anchorDate}/></div>
 <ParentReferences result={result}/><ParentGeneralReferences key={result.disease_group_id} groupId={result.disease_group_id}/>
 <p className="modern-muted">Nguồn hướng dẫn: {knowledge.source}</p></article>;
}

function ExplanationRoute({ groupId }: { groupId: string }) {
  useParentDocument();
  const token = new URLSearchParams(window.location.search).get('snapshot') ?? '';
  const [result, setResult] = useState(() => readSnapshot(token, groupId));
  useEffect(() => {
    if (!result.ok) return;
    const expire = window.setTimeout(() => setResult({ ok: false, reason: 'expired' }), Math.max(0, result.snapshot.expiresAt - Date.now()));
    const sync = (event: StorageEvent) => { if (!event.key || event.key === SNAPSHOT_PREFIX + token) setResult(readSnapshot(token, groupId)); };
    window.addEventListener('storage', sync);
    return () => { window.clearTimeout(expire); window.removeEventListener('storage', sync); };
  }, [token, groupId, result]);
  const reason = result.ok === false ? result.reason : null;
  const prediction = result.ok ? result.snapshot.response.results.find(row => row.disease_group_id === groupId)! : null;
  const message = result.ok === true ? '' : reason === 'expired'
    ? 'Kết quả tạm đã hết hạn sau 30 phút. Hãy xem kết quả mới từ trang phụ huynh.'
    : reason === 'invalid' ? 'Không tìm thấy đúng nhóm bệnh trong kết quả đã lưu. Hãy mở lại từ trang phụ huynh.'
      : 'Không tìm thấy kết quả tạm, kết quả đã hết hạn hoặc trình duyệt không cho phép truy cập. Hãy mở “Tìm hiểu thêm” từ trang phụ huynh.';
  return <div className="parent-modern" data-testid="parent-explanation">
    <a className="modern-skip-link" href="#giai-thich">Chuyển đến giải thích kết quả</a>
    <ParentHeader current="forecast" />
    <main>
      {prediction && <ParentResultHero title={splitDiseaseLabel(prediction.disease_name).vi} rank={prediction.rank} />}
      <div className="modern-content-backdrop"><div className="modern-container modern-explanation-container" id="giai-thich">
      {result.ok && prediction ? <Explanation key={`${token}-${groupId}`} snapshot={result.snapshot} result={prediction} />
        : <section className="modern-results"><h1>Chưa thể mở giải thích</h1><p role="alert">{message}</p></section>}
    </div></div></main>
    <ParentFooter showSnapshotNotice />
  </div>;
}

export default function ParentExplanationPage({ groupId }: { groupId: string }) {
  return <ExplanationRoute key={`${groupId}-${window.location.search}`} groupId={groupId} />;
}
