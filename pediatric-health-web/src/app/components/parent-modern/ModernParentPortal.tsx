import { Droplets, MapPin, Thermometer } from 'lucide-react';
import { ParentInformationForm } from './ParentInformationForm';
import { ParentResults } from './ParentResults';
import { useParentWeather } from './useParentWeather';
import { ParentForecastHero } from './ParentForecastHero';
import { ParentFooter } from './ParentFooter';
import { ParentHeader } from './ParentHeader';
import './parent-modern.css';

// The public response supplies both daily and historical values in the same display string.
function todayWeather(value: string | undefined, unit: '°C' | '%') {
  const windowed = value?.match(/^Trung bình hôm nay \/ 3 ngày \/ 7 ngày: (-?\d+(?:\.\d+)?) \/ -?\d+(?:\.\d+)? \/ -?\d+(?:\.\d+)? (°C|%)$/);
  const daily = windowed ?? value?.match(/^(-?\d+(?:\.\d+)?)\s*(°C|%) · trung bình hôm nay$/);
  return daily?.[2] === unit ? `${daily[1]}${unit}` : null;
}

export default function ModernParentPortal() {
  const state = useParentWeather();
  const factors = state.response?.results[0]?.explanation.factors;
  const temperature = todayWeather(factors?.find(f => f.factor_id === 'temperature')?.display_value, '°C');
  const humidity = todayWeather(factors?.find(f => f.factor_id === 'humidity')?.display_value, '%');
  const location = state.locationName
    ?? (state.locationMode === 'gps' && state.coords ? state.t('parent.location.gpsName') : 'Chưa chọn');
  return <div className="parent-modern" data-testid="parent-modern">
    <a className="modern-skip-link" href="#thong-tin">Chuyển đến thông tin của trẻ</a>
    <ParentHeader current="forecast" />
    <main>
      <ParentForecastHero />
      <div className="modern-content-backdrop">
      <div className="modern-container">
      <div className="modern-workspace">
        <ParentInformationForm state={state} />
        <div className="modern-results-column">
          <section className="modern-weather" aria-labelledby="parent-weather-today">
            <h2 id="parent-weather-today">Thời tiết hôm nay</h2>
            <dl>
              <div className="modern-weather-location">
                <dt><MapPin size={15} aria-hidden /> Vị trí</dt>
                <dd>{location}</dd>
              </div>
              <div>
                <dt><Thermometer size={15} aria-hidden /> {state.t('parent.weather.temperature')}</dt>
                <dd>{temperature ?? state.weatherPlaceholder}</dd>
              </div>
              <div>
                <dt><Droplets size={15} aria-hidden /> {state.t('parent.weather.humidity')}</dt>
                <dd>{humidity ?? state.weatherPlaceholder}</dd>
              </div>
            </dl>
          </section>
          <ParentResults state={state} />
        </div>
      </div>
      </div>
      </div>
    </main>
    <ParentFooter />
  </div>;
}
