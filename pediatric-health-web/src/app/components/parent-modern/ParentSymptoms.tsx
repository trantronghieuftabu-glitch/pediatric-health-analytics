import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { ChevronDown, Search, ShieldCheck, TriangleAlert } from 'lucide-react';
import { getPublicDiseaseKnowledge, type DiseaseKnowledgeRow } from '@/lib/api';
import { splitDiseaseLabel } from '@/lib/disease';
import { ParentFooter } from './ParentFooter';
import { ParentHeader } from './ParentHeader';
import { useParentDocument } from './parentUiContext';
import { indexSymptomGuidance, parseSymptomQuery, searchSymptoms } from './symptomSearch';
import './parent-modern.css';

const PAGE_SIZE = 3;
const NO_CONTENT = 'Chưa có nội dung hướng dẫn.';
const PREVIEW_LENGTH = 112;

type KnowledgeState =
  | { status: 'loading' | 'error' }
  | { status: 'ready'; rows: DiseaseKnowledgeRow[] };

function guidancePreview(text: string) {
  const first = text.split(/[;\r\n]+|(?<=[.!?])\s+/).map((part) => part.trim()).find(Boolean) ?? text;
  if (first.length <= PREVIEW_LENGTH) return first === text ? first : `${first.replace(/\.$/, '')}…`;
  const space = first.lastIndexOf(' ', PREVIEW_LENGTH);
  return `${first.slice(0, space > 0 ? space : PREVIEW_LENGTH)}…`;
}

function SymptomResult({ match }: { match: ReturnType<typeof searchSymptoms>['matches'][number] }) {
  const { row, matchedTerms, warningMatches } = match;
  const symptoms = row.symptoms?.trim() || NO_CONTENT;
  const warning = row.warning_signs?.trim() || NO_CONTENT;
  return (
    <article className="parent-symptom-result">
      <h3>{splitDiseaseLabel(row.disease_group).vi}</h3>
      <p className="parent-symptom-matched-terms">
        Từ khóa khớp: {matchedTerms.join(', ')}
        {warningMatches.length > 0 && <span> · Khớp với dấu hiệu cần đi khám</span>}
      </p>
      <dl className="parent-symptom-previews">
        <div>
          <dt>Triệu chứng thường gặp</dt>
          <dd>{guidancePreview(symptoms)}</dd>
        </div>
        <div className="parent-symptom-warning">
          <dt><TriangleAlert size={15} aria-hidden /> Cần đi khám nếu</dt>
          <dd>{guidancePreview(warning)}</dd>
        </div>
      </dl>
      <details>
        <summary className="parent-symptom-toggle">
          <span className="parent-symptom-show">Xem chi tiết</span>
          <span className="parent-symptom-hide">Thu gọn</span>
          <ChevronDown size={16} aria-hidden />
        </summary>
        <div className="parent-symptom-detail">
          <section>
            <h4>Triệu chứng thường gặp</h4>
            <p>{symptoms}</p>
          </section>
          <section className="parent-symptom-warning">
            <h4><TriangleAlert size={17} aria-hidden /> Dấu hiệu cần đi khám</h4>
            {warningMatches.length > 0 && <p className="parent-symptom-keywords">Khớp ở mục này: {warningMatches.join(', ')}</p>}
            <p>{warning}</p>
          </section>
          <section>
            <h4>Cách phòng bệnh</h4>
            <p>{row.prevention?.trim() || NO_CONTENT}</p>
          </section>
        </div>
      </details>
    </article>
  );
}

function CommonWarnings({ warnings }: { warnings: string[] }) {
  if (!warnings.length) return null;
  const [first, ...rest] = warnings;
  const preview = guidancePreview(first);
  const details = preview === first ? rest : warnings;
  return (
    <section className="parent-symptom-common-warning" aria-labelledby="parent-common-warning-title">
      <h2 id="parent-common-warning-title"><TriangleAlert size={17} aria-hidden /> Cảnh báo chung</h2>
      <p>{preview}</p>
      {details.length > 0 && (
        <details>
          <summary className="parent-symptom-toggle">
            <span className="parent-symptom-show">Xem thêm cảnh báo</span>
            <span className="parent-symptom-hide">Thu gọn cảnh báo</span>
            <ChevronDown size={16} aria-hidden />
          </summary>
          <ul>{details.map((warning) => <li key={warning}>{warning}</li>)}</ul>
        </details>
      )}
    </section>
  );
}

export default function ParentSymptoms() {
  useParentDocument();
  const [query, setQuery] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [attempt, setAttempt] = useState(0);
  const [knowledge, setKnowledge] = useState<KnowledgeState>({ status: 'loading' });

  useEffect(() => {
    let active = true;
    getPublicDiseaseKnowledge(true).then((rows) => {
      if (!Array.isArray(rows)) throw new Error('Invalid disease knowledge response');
      if (active) setKnowledge({ status: 'ready', rows });
    }).catch(() => {
      if (active) setKnowledge({ status: 'error' });
    });
    return () => { active = false; };
  }, [attempt]);

  const { terms, hasUnsupported } = useMemo(() => parseSymptomQuery(submitted), [submitted]);
  const index = useMemo(() => knowledge.status === 'ready' ? indexSymptomGuidance(knowledge.rows) : null, [knowledge]);
  const { matches, commonWarnings } = useMemo(() => index && terms.length
    ? searchSymptoms(index, terms) : { matches: [], commonWarnings: [] }, [index, terms]);
  const searchable = Boolean(index?.entries.length);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!searchable) return;
    setSubmitted(query);
    setLimit(PAGE_SIZE);
  }

  return (
    <div className="parent-modern" data-testid="parent-symptoms">
      <a className="modern-skip-link" href="#parent-symptoms-main">Chuyển đến tra cứu triệu chứng</a>
      <ParentHeader current="symptoms" />
      <main className="modern-container parent-symptoms" id="parent-symptoms-main" tabIndex={-1}>
        <section className="parent-symptom-search" aria-labelledby="parent-symptoms-title">
          <h1 id="parent-symptoms-title">Tra cứu triệu chứng</h1>
          <p id="parent-symptom-example">Nhập từng triệu chứng, cách nhau bằng dấu phẩy.</p>
          <form role="search" aria-label="Tra cứu hướng dẫn theo triệu chứng" onSubmit={submit}>
            <label htmlFor="parent-symptom-query">Triệu chứng của trẻ</label>
            <div className="parent-symptom-form-row">
              <input id="parent-symptom-query" type="search" value={query}
                onChange={(event) => setQuery(event.target.value)} placeholder="Ví dụ: sốt, ho"
                aria-describedby="parent-symptom-example" autoComplete="off" spellCheck={false} />
              <button className="parent-action" type="submit" disabled={!searchable || !query.trim()}>
                <Search size={18} aria-hidden /> Tra cứu
              </button>
            </div>
          </form>
        </section>

        <p className="parent-symptom-note"><ShieldCheck size={20} aria-hidden />
          <span>Thông tin tham khảo, không thay thế chẩn đoán hoặc tư vấn y tế. Tìm hỗ trợ y tế ngay nếu trẻ có dấu hiệu nguy hiểm.</span>
        </p>

        {knowledge.status === 'loading' && <p className="parent-symptom-status" role="status">Đang tải nội dung hướng dẫn…</p>}
        {knowledge.status === 'error' && (
          <div className="parent-symptom-status">
            <p role="alert">Không tải được nội dung hướng dẫn. Vui lòng thử lại.</p>
            <button className="parent-action parent-action-secondary" type="button" onClick={() => {
              setKnowledge({ status: 'loading' });
              setAttempt((value) => value + 1);
            }}>Tải lại</button>
          </div>
        )}
        {knowledge.status === 'ready' && !searchable && (
          <p className="parent-symptom-status" role="status">Chưa có nội dung hướng dẫn để tra cứu triệu chứng.</p>
        )}
        {hasUnsupported && (
          <p className="parent-symptom-status" role="status">Đã bỏ qua phần diễn đạt phủ định. Hãy nhập riêng những triệu chứng trẻ đang có.</p>
        )}
        <CommonWarnings key={submitted} warnings={commonWarnings} />
        {searchable && terms.length > 0 && (
          <section className="parent-symptom-results" aria-labelledby="parent-symptom-results-title">
            <div className="parent-symptom-results-heading">
              <h2 id="parent-symptom-results-title">Nội dung hướng dẫn liên quan</h2>
              {matches.length > 0 && <p role="status">{Math.min(limit, matches.length)} / {matches.length} kết quả</p>}
            </div>
            {matches.length === 0 && (
              <p role="status" className="parent-symptom-empty">Chưa tìm thấy hướng dẫn phù hợp. Trẻ vẫn có thể cần đi khám.</p>
            )}
            {matches.length > 0 && (
              <ul key={submitted} className="parent-symptom-list">
                {matches.slice(0, limit).map((match) => (
                  <li key={match.row.id}><SymptomResult match={match} /></li>
                ))}
              </ul>
            )}
            {matches.length > limit && (
              <button className="parent-action parent-action-secondary" type="button" onClick={() => setLimit((value) => value + PAGE_SIZE)}>
                Xem thêm {Math.min(PAGE_SIZE, matches.length - limit)} kết quả <ChevronDown size={18} aria-hidden />
              </button>
            )}
          </section>
        )}
      </main>
      <ParentFooter />
    </div>
  );
}
