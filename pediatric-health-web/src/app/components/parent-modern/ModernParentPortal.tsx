import { Activity, CloudSun, Droplets, Thermometer } from 'lucide-react';
import { ParentInformationForm } from './ParentInformationForm';
import { ParentResults } from './ParentResults';
import { formatNum } from './parentUiContext';
import { useParentWeather } from './useParentWeather';
import { ParentHero } from './ParentHero';
import { ParentFooter } from './ParentFooter';
import './parent-modern.css';

export default function ModernParentPortal() {
  const state = useParentWeather();
  const metrics = [
    { label: state.t('parent.weather.temperature'), value: state.response?.results[0]?.explanation.factors.find(f => f.factor_id === 'temperature')?.display_value, unit: '', Icon: Thermometer },
    { label: state.t('parent.weather.humidity'), value: state.response?.results[0]?.explanation.factors.find(f => f.factor_id === 'humidity')?.display_value, unit: '', Icon: Droplets },
  ];
  return <div className="parent-modern" data-testid="parent-modern">
    <a className="modern-skip-link" href="#thong-tin">Chuyển đến thông tin của trẻ</a>
    <header className="modern-header">
      <a href="/phu-huynh" className="modern-brand" aria-label="Theo dõi sức khỏe trẻ em"><span className="modern-brand-mark"><Activity size={25} aria-hidden /></span><strong>Theo dõi sức khỏe trẻ em</strong></a>
    </header>
    <main>
      <ParentHero />
      <div className="modern-content-backdrop">
      <div className="modern-container">
      <div className="modern-workspace">
        <ParentInformationForm state={state} />
        <div className="modern-results-column">
          <section className="modern-weather" aria-label="Thời tiết tại vị trí">
            <div className="modern-weather-title"><CloudSun size={24} strokeWidth={1.5} aria-hidden /><div><h2>{state.t('parent.weather.title')}</h2><p>{state.aiResult ? state.selectedProvince?.name ?? 'Vị trí định vị' : 'Hiển thị cùng kết quả tham khảo'}</p></div></div>
            <dl>{metrics.map(({ label, value, unit, Icon }) => { const formatted = typeof value === 'string' ? value : formatNum(value); return <div key={label}><dt><Icon size={15} aria-hidden />{label}</dt><dd>{formatted === null ? state.weatherPlaceholder : `${formatted}${unit}`}</dd></div>; })}</dl>
          </section>
          <ParentResults state={state} />
        </div>
      </div>
      <ParentFooter />
      </div>
      </div>
    </main>
  </div>;
}
