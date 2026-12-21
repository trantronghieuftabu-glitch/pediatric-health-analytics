import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronDown } from 'lucide-react';
import type { ParentCountFactor, ParentCountResult } from '@/lib/parentCountApi';
import { PdfExportButton } from '../../../management/reporting/PdfExport';
import { svgPng } from '../../../management/reporting/chartExport';
import { exactDecimal, pdfSource } from '../../../management/reporting/pdfLabels';
import { splitDiseaseLabel } from '@/lib/disease';
import './parent-shap.css';

const TABS = [
  { key: 'UP', label: 'Làm dự đoán tăng' },
  { key: 'DOWN', label: 'Làm dự đoán giảm' },
  { key: 'MIXED', label: 'Ảnh hưởng kết hợp' },
] as const;
const directionLabels: Record<ParentCountFactor['direction'], string> = {
  UP: 'Tăng dự đoán',
  DOWN: 'Giảm dự đoán',
  MIXED: 'Ảnh hưởng kết hợp',
  NEUTRAL: 'Bằng 0',
};
const unit = 'log số lượt khám kỳ vọng';
const numberFormat = new Intl.NumberFormat('vi-VN', { maximumSignificantDigits: 3 });
const signedFormat = new Intl.NumberFormat('vi-VN', { maximumSignificantDigits: 3, signDisplay: 'exceptZero' });

type QuantifiedFactor = ParentCountFactor & { contribution_log_expected_count: number };

function isQuantified(factor: ParentCountFactor): factor is QuantifiedFactor {
  return factor.direction !== 'MIXED' && typeof factor.contribution_log_expected_count === 'number'
    && Number.isFinite(factor.contribution_log_expected_count);
}
function contributionRows(factors: ParentCountFactor[]) {
  return factors.filter(isQuantified)
    .sort((left, right) => Math.abs(right.contribution_log_expected_count) - Math.abs(left.contribution_log_expected_count));
}

function chartImage(rows: QuantifiedFactor[]) {
  const max = Math.max(0, ...rows.map(row => Math.abs(row.contribution_log_expected_count))) || 1;
  const zero = 500, half = 210, width = 795, height = 66 + rows.length * 37;
  const escape = (text: string) => text.replace(/[&<>]/g, value => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[value]!);
  const bars = rows.map((row, index) => {
    const value = row.contribution_log_expected_count, end = zero + value / max * half, y = 38 + index * 37;
    const color = value > 0 ? '#319B83' : value < 0 ? '#E89B67' : '#94A8A1';
    const label = row.display_name.length > 35 ? row.display_name.slice(0, 34) + '…' : row.display_name;
    return `<text x="15" y="${y + 17}">${escape(label)}</text>
      <rect x="${Math.min(end, zero)}" y="${y + 2}" width="${Math.abs(end - zero) || 2}" height="19" rx="4" fill="${color}"/>
      <text x="${end + (value < 0 ? -7 : 7)}" y="${y + 17}" text-anchor="${value < 0 ? 'end' : 'start'}">${signedFormat.format(value)}</text>`;
  }).join('');
  return svgPng(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="100%" height="100%" fill="#fff"/>
    <g font-family="Arial,sans-serif" font-size="14" fill="#254b3c">
    <text x="15" y="24">SHAP · ${unit}</text><text x="${zero}" y="24" text-anchor="middle">0</text>
    <line x1="${zero}" x2="${zero}" y1="31" y2="${height - 17}" stroke="#b7cbc2"/>
    ${bars}</g></svg>`);
}

function FactorList({ factors }: { factors: ParentCountFactor[] }) {
  return <ul className="modern-factor-list">
    {factors.map(factor => <li key={factor.factor_id}>
      <strong>{factor.display_name}</strong>
      <p>{factor.display_value}</p>
    </li>)}
  </ul>;
}

function FactorCards({ factors }: { factors: ParentCountFactor[] }) {
  const [tab, setTab] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const selected = factors.filter(factor => factor.direction === TABS[tab].key);
  const neutral = factors.filter(factor => factor.direction === 'NEUTRAL');

  function select(index: number) {
    setTab(index);
    setExpanded(false);
  }

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = event.key === 'ArrowRight' ? (index + 1) % TABS.length
      : event.key === 'ArrowLeft' ? (index + TABS.length - 1) % TABS.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? TABS.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    select(next);
    buttons.current[next]?.focus();
  }

  return <div className="modern-factor-cards">
    <div role="tablist" aria-label="Chiều ảnh hưởng đến dự đoán" className="modern-segments">
      {TABS.map((item, index) => <button key={item.key} type="button" role="tab"
        id={`${id}-${item.key}`} aria-controls={`${id}-panel`}
        aria-selected={tab === index} tabIndex={tab === index ? 0 : -1}
        ref={element => { buttons.current[index] = element; }}
        onClick={() => select(index)} onKeyDown={event => navigate(event, index)}>
        {item.label} ({factors.filter(factor => factor.direction === item.key).length})
      </button>)}
    </div>
    <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${TABS[tab].key}`} tabIndex={0}>
      {selected.length > 0 ? <FactorList factors={expanded ? selected : selected.slice(0, 3)} />
        : <p className="modern-muted">Chưa có yếu tố theo chiều này.</p>}
      {selected.length > 3 && <button type="button" className="modern-text-button"
        aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? 'Thu gọn' : 'Xem tất cả yếu tố'}
      </button>}
    </div>
    {neutral.length > 0 && <div className="modern-factor-extra">
      <h4>Đóng góp bằng 0</h4>
      <FactorList factors={neutral} />
    </div>}
  </div>;
}

function ContributionChart({ factors }: { factors: ParentCountFactor[] }) {
  const id = useId();
  const [active, setActive] = useState<ParentCountFactor['factor_id'] | null>(null);
  const rows = contributionRows(factors);
  const mixed = factors.filter(factor => factor.direction === 'MIXED');
  const absoluteMax = Math.max(0, ...rows.map(factor => Math.abs(factor.contribution_log_expected_count)));
  const axisMax = absoluteMax || 1;

  return <div className="modern-contribution">
    <div className="modern-contribution-heading">
      <div>
        <h3>Mức đóng góp của các yếu tố</h3>
        <p className="modern-muted">Đơn vị SHAP · {unit}</p>
      </div>
      {rows.length > 0 && <ul className="modern-contribution-legend" aria-label="Chiều đóng góp">
        <li data-direction="down">{directionLabels.DOWN}</li>
        <li data-direction="up">{directionLabels.UP}</li>
      </ul>}
    </div>
    {rows.length === 0
      ? <p className="modern-muted">Chọn Dạng thẻ để xem chiều tác động của từng yếu tố.</p>
      : <ul className="modern-contribution-chart" aria-label={`Đóng góp SHAP theo ${unit}`}>
        {rows.map(factor => {
          const contribution = factor.contribution_log_expected_count;
          const formatted = signedFormat.format(contribution);
          const direction = factor.direction.toLowerCase();
          const offset = contribution / axisMax * 50;
          const tooltipId = `${id}-${factor.factor_id}`;
          const open = active === factor.factor_id;
          return <li key={factor.factor_id} className="modern-contribution-row">
            <button type="button" className="modern-contribution-point" data-direction={direction}
              aria-describedby={open ? tooltipId : undefined}
              onMouseEnter={() => setActive(factor.factor_id)}
              onMouseLeave={event => { if (document.activeElement !== event.currentTarget) setActive(null); }}
              onFocus={() => setActive(factor.factor_id)} onBlur={() => setActive(null)}
              onClick={() => setActive(factor.factor_id)}
              onKeyDown={event => {
                if (event.key === 'Escape' && open) { event.stopPropagation(); setActive(null); }
              }}>
              <span className="modern-contribution-name">{factor.display_name}</span>
              <span className="modern-contribution-plot">
                <span className="modern-contribution-track">
                  <span className="modern-contribution-bar" aria-hidden="true"
                    style={{ width: contribution === 0 ? undefined : `${Math.abs(offset)}%` }} />
                  <span className="modern-contribution-value" style={{ left: `${50 + offset}%` }}>{formatted}</span>
                </span>
              </span>
            </button>
            {open && <div id={tooltipId} role="tooltip" className="modern-contribution-tooltip">
              <strong>{factor.display_name}</strong>
              <span>{factor.display_value}</span>
              <span>{formatted} · {unit}</span>
              <span>{directionLabels[factor.direction]}</span>
            </div>}
          </li>;
        })}
      </ul>}
    {rows.length > 0 && <div className="modern-contribution-scale" aria-hidden="true">
      <div>{absoluteMax > 0 && <span>{numberFormat.format(-axisMax)}</span>}
        <span>0</span>{absoluteMax > 0 && <span>{signedFormat.format(axisMax)}</span>}</div>
    </div>}
    {mixed.length > 0 && <div className="modern-factor-extra">
      <h4>Ảnh hưởng kết hợp</h4>
      <FactorList factors={mixed} />
    </div>}
  </div>;
}

export function ModernShapDetails({ prediction, anchor }: { prediction: ParentCountResult; anchor?: string }) {
  const { factors } = prediction.explanation;
  const needsNewResult = factors.some(factor => factor.contribution_log_expected_count === undefined);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<'chart' | 'cards'>(() => factors.some(isQuantified) ? 'chart' : 'cards');
  const id = useId();
  const quantified = contributionRows(factors);
  const title = 'Mức đóng góp của các yếu tố';
  const image = () => chartImage(quantified);
  const fullRows = [...quantified, ...factors.filter(factor => !isQuantified(factor))].map(factor => [
    factor.display_name, factor.display_value,
    isQuantified(factor) ? exactDecimal(factor.contribution_log_expected_count, 'vi') : '—',
    directionLabels[factor.direction],
  ]);

  return <details className="modern-shap-disclosure" open={open}>
    <summary aria-expanded={open} aria-controls={id} onClick={event => { event.preventDefault(); setOpen(!open); }}>
      <span>Chi tiết yếu tố ảnh hưởng đến dự đoán</span><ChevronDown size={18} aria-hidden />
    </summary>
    <div id={id} hidden={!open} className="modern-shap-content">
      <div className="modern-shap-presentation">
        <div className="modern-shap-view-picker" role="group" aria-label="Cách hiển thị yếu tố">
          <button type="button" aria-pressed={view === 'cards'} onClick={() => setView('cards')}>Dạng thẻ</button>
          <button type="button" aria-pressed={view === 'chart'} onClick={() => setView('chart')}>Biểu đồ</button>
          {open && factors.length > 0 && <PdfExportButton label="Xuất giải thích" filename="graduation-shap" language="vi" includeValues
            capture={() => ({
              identity: [prediction, anchor],
              report: { title, language: 'vi', kind: quantified.length ? 'chart' : 'table', source: pdfSource('vi', 'parent'), filters: [
                { label: 'Nhóm bệnh', value: splitDiseaseLabel(prediction.disease_name).vi },
                ...(anchor ? [{ label: 'Ngày bối cảnh', value: anchor }] : []),
              ], notes: [
                'Kết quả chỉ mang tính tham khảo, không phải chẩn đoán cá nhân. Đóng góp của mô hình không biểu thị quan hệ nhân quả hay xác suất mắc bệnh.',
                'Dấu dương làm tăng và dấu âm làm giảm số lượt khám kỳ vọng trên thang log. Dấu gạch ngang là yếu tố chưa có giá trị đóng góp riêng.',
              ], tables: [{ title: 'Các yếu tố trong kết quả đã lưu', columns: ['Yếu tố', 'Giá trị đầu vào', `SHAP (${unit})`, 'Chiều tác động'], page: fullRows, numeric: [2] }],
              figures: quantified.length ? [{ title: 'Đóng góp tăng và giảm', description: unit, images: async () => [await image()] }] : undefined,
              },
            })} png={quantified.length ? image : undefined} />}
        </div>
        {needsNewResult && <div className="modern-shap-refresh">
          <p>Kết quả đã lưu thiếu giá trị SHAP. Tạo kết quả mới để xem đầy đủ biểu đồ.</p>
          <a href="/phu-huynh/du-bao#thong-tin">Tạo kết quả mới</a>
        </div>}
        {open && (view === 'chart' ? <ContributionChart factors={factors} /> : <FactorCards factors={factors} />)}
        <p className="modern-shap-note">
          Mức đóng góp mô tả cách mô hình dự đoán. Giá trị này không thể hiện nguyên nhân gây bệnh hay xác suất mắc bệnh cá nhân.
          <br />Kết quả chỉ mang tính tham khảo, không phải chẩn đoán cá nhân.
        </p>
      </div>
    </div>
  </details>;
}
