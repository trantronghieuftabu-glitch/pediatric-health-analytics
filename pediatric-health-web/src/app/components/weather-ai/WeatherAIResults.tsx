import { useEffect, useId, useState, type ReactNode } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Baby,
  BookOpen,
  CalendarDays,
  CloudRain,
  CloudSun,
  Droplets,
  ExternalLink,
  Info,
  Loader2,
  Thermometer,
  UserRound,
  Wind,
} from 'lucide-react';
import type {
  PublishedMedicalKnowledgeItem,
  WeatherAIDiseaseRanking,
} from '@/lib/api';
import { factorLabel } from '@/lib/medicalKnowledgeFactors';
import {
  buildTier1Presentation,
  selectShapDisplayGroups,
  type Tier1DisplayGroup,
  type Tier1DisplayKind,
} from './tier1Presentation';

const DEFAULT_DISCLAIMER =
  'Đây là thứ hạng tương đối theo mô hình, không phải xác suất mắc bệnh cá nhân, chẩn đoán, mức độ nặng hoặc mức ưu tiên y khoa; không thay thế chẩn đoán của bác sĩ.';

type ResultsVariant = 'clinical' | 'parent';

const variantStyles: Record<ResultsVariant, { card: string; rank: string; tier1: string; tier2: string }> = {
  clinical: {
    card: 'border-slate-200 bg-white',
    rank: 'bg-sky-600 text-white',
    tier1: 'border-sky-100 bg-sky-50/70',
    tier2: 'border-teal-100 bg-teal-50/70',
  },
  parent: {
    card: 'border-white bg-white/80',
    rank: 'bg-gradient-to-br from-sky-500 to-teal-500 text-white',
    tier1: 'border-sky-100 bg-gradient-to-br from-sky-50 to-white',
    tier2: 'border-teal-100 bg-gradient-to-br from-teal-50 to-white',
  },
};

export function evidenceStatusLabel(status?: string | null): string | null {
  if (status === 'SUPPORTED') return 'Có cơ sở y khoa tương đối rõ';
  if (status === 'LIMITED_OR_INDIRECT') return 'Bằng chứng còn hạn chế / gián tiếp';
  return null;
}

export function medicalKnowledgeReviewLabel(item: PublishedMedicalKnowledgeItem): string {
  if (item.knowledge_type === 'REVIEWED') return 'Đã kiểm duyệt y khoa';
  return item.auto_tier === 'BASIC'
    ? 'Tự động – Giải thích cơ bản'
    : 'Tự động – Kiểm tra nâng cao';
}

export function isSafeSourceUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

const tier1Icons: Record<Tier1DisplayKind, typeof Info> = {
  AGE: Baby,
  GENDER: UserRound,
  TIME_OF_YEAR: CalendarDays,
  TEMPERATURE: Thermometer,
  HUMIDITY: Droplets,
  PRECIPITATION: CloudRain,
  WIND: Wind,
  WEATHER_CONDITION: CloudSun,
  OTHER: Info,
};

function directionEffect(direction: 'UP' | 'DOWN'): string {
  return direction === 'UP'
    ? 'Góp phần làm điểm AI của nhóm bệnh này tăng.'
    : 'Góp phần làm điểm AI của nhóm bệnh này giảm.';
}

export function FactorList({
  title,
  groups,
  direction,
}: {
  title: string;
  groups: Tier1DisplayGroup[];
  direction: 'UP' | 'DOWN';
}) {
  if (groups.length === 0) return null;
  const isUp = direction === 'UP';
  const DirectionIcon = isUp ? ArrowUp : ArrowDown;
  return (
    <div className={`rounded-2xl border p-3 ${isUp ? 'border-emerald-100 bg-emerald-50/60' : 'border-indigo-100 bg-indigo-50/60'}`}>
      <p className={`mb-2 text-sm font-extrabold ${isUp ? 'text-emerald-800' : 'text-indigo-800'}`}>
        {isUp ? '↑' : '↓'} {title}
      </p>
      <ul className="space-y-2">
        {groups.map((group) => {
          const ConceptIcon = tier1Icons[group.kind];
          return (
          <li
            key={group.key}
            className="flex items-start gap-2.5 rounded-xl border border-white bg-white px-3 py-2.5 text-sm text-slate-700 shadow-sm"
            data-testid={`tier1-group-${group.key}`}
          >
            <ConceptIcon
              size={17}
              aria-hidden="true"
              className={`mt-0.5 shrink-0 ${isUp ? 'text-emerald-600' : 'text-indigo-600'}`}
            />
            <div className="min-w-0">
              <p className="font-semibold text-slate-800">{group.title}</p>
              {group.details.length > 0 ? (
                <ul className="mt-0.5 space-y-0.5 leading-5 text-slate-600">
                  {group.details.map((detail) => <li key={detail}>{detail}</li>)}
                </ul>
              ) : (
                <p className="mt-0.5 leading-5 text-slate-600">Điều kiện này đang được AI sử dụng để xếp hạng.</p>
              )}
              <p className={`mt-1 text-[11px] font-medium leading-4 ${isUp ? 'text-emerald-700' : 'text-indigo-700'}`}>
                <DirectionIcon size={13} aria-hidden="true" className="mr-1 inline" />
                {directionEffect(direction)}
              </p>
            </div>
          </li>
          );
        })}
      </ul>
    </div>
  );
}

export function MixedFactorList({ groups, partial = false }: { groups: Tier1DisplayGroup[]; partial?: boolean }) {
  if (groups.length === 0) return null;
  return (
    <div className="rounded-2xl border border-amber-100 bg-amber-50/60 p-3">
      <p className="mb-2 text-sm font-semibold text-amber-900">{partial ? 'Các đóng góp được chọn' : '↕ Các yếu tố có tác động theo nhiều chiều'}</p>
      <ul className="space-y-2">
        {groups.map((group) => {
          const ConceptIcon = tier1Icons[group.kind];
          return (
            <li
              key={group.key}
              className="rounded-xl border border-amber-100 bg-white px-3 py-2 text-sm text-slate-700 shadow-sm"
              data-testid={`tier1-group-${group.key}`}
            >
              <div className="flex items-start gap-2">
                <ConceptIcon size={17} aria-hidden="true" className="mt-0.5 shrink-0 text-amber-700" />
                <div className="min-w-0">
                  <p className="font-semibold text-slate-800">{group.title}</p>
                  {group.details.map((detail) => <p key={detail} className="mt-0.5 leading-5 text-slate-600">{detail}</p>)}
                  <p className="mt-1 leading-5 text-amber-900">
                    {partial
                      ? 'Chưa đủ dữ liệu để kết luận chiều đóng góp của cả nhóm. Các mũi tên chỉ áp dụng cho từng đặc trưng dưới đây.'
                      : 'Các đặc trưng trong nhóm này góp phần làm điểm AI tăng và giảm theo hai chiều.'}
                  </p>
                  <ul className="mt-1 space-y-0.5 text-xs leading-5 text-slate-600">
                    {group.mixedDetails.map((detail, index) => (
                      <li key={`${detail.direction}-${detail.label}-${index}`}>
                        <span className={detail.direction === 'UP' ? 'text-emerald-700' : 'text-indigo-700'}>
                          {detail.direction === 'UP' ? '↑' : '↓'}
                        </span>{' '}
                        {detail.label}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function WeatherAIExplanationSections({
  prediction,
  variant = 'clinical',
  showLegacyTier2 = true,
  renderGroups,
}: {
  prediction: WeatherAIDiseaseRanking;
  variant?: ResultsVariant;
  showLegacyTier2?: boolean;
  renderGroups?: (groups: Tier1DisplayGroup[]) => ReactNode;
}) {
  const styles = variantStyles[variant];
  const tier1 = prediction.tier1;
  const [showAllFactors, setShowAllFactors] = useState(false);
  const factorsId = useId();
  useEffect(() => {
    setShowAllFactors(false);
  }, [prediction.disease_id, tier1]);
  const tier2 = prediction.tier2;
  const evidenceLabel = evidenceStatusLabel(tier2.evidence_status);
  const safeSources = (tier2.sources ?? []).filter((source) => isSafeSourceUrl(source.url));
  const { groups: tier1Groups } = buildTier1Presentation(tier1);
  const {
    up: positiveGroups, down: negativeGroups, mixed: mixedGroups,
    partial: partialGroups, hasHiddenGroups,
  } = selectShapDisplayGroups(tier1Groups, { expanded: showAllFactors, compact: variant === 'parent' });

  return (
    <div className={variant === 'parent' ? 'min-w-0 space-y-3 [overflow-wrap:anywhere]' : 'mt-4 space-y-3'}>
      {tier1.available && (
        <section id={factorsId} className={`rounded-2xl border p-4 ${styles.tier1}`} aria-label="Giải thích xếp hạng của mô hình">
          <h4 className="text-sm font-bold text-slate-900">
            Các yếu tố góp phần vào điểm AI
          </h4>
          <p className="mt-1 text-sm leading-6 text-slate-600">
            Đây là các yếu tố được chọn để giải thích đóng góp vào điểm AI. Dữ liệu thời tiết trong ngày có thể gồm cả dự báo cho những giờ chưa xảy ra.
          </p>
          {renderGroups ? renderGroups(tier1Groups) : <><div className={variant === 'parent' ? 'mt-3 grid min-w-0 grid-cols-1 gap-3' : 'mt-3 grid gap-3 lg:grid-cols-2'}>
            <FactorList title="Góp phần làm điểm AI tăng" groups={positiveGroups} direction="UP" />
            <FactorList title="Góp phần làm điểm AI giảm" groups={negativeGroups} direction="DOWN" />
          </div>
          {mixedGroups.length > 0 && <div className="mt-4"><MixedFactorList groups={mixedGroups} /></div>}
          {partialGroups.length > 0 && <div className="mt-4"><MixedFactorList groups={partialGroups} partial /></div>}
          {hasHiddenGroups && (
            <button
              type="button"
              className="mt-4 rounded-lg border border-sky-200 bg-white px-3 py-2 text-sm font-semibold text-sky-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600"
              aria-expanded={showAllFactors}
              aria-controls={factorsId}
              onClick={() => setShowAllFactors((value) => !value)}
            >
              {showAllFactors ? 'Thu gọn' : 'Xem tất cả yếu tố'}
            </button>
          )}
          </>}
          <div className="mt-4 flex items-start gap-2 border-t border-sky-100 pt-3 text-xs leading-5 text-slate-600">
            <Info size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-sky-700" />
            <p>
              Đây là cách các thông tin đầu vào đóng góp vào điểm AI của nhóm bệnh này, không có nghĩa các yếu tố này trực tiếp gây ra bệnh.
            </p>
          </div>
        </section>
      )}

      {showLegacyTier2 && tier2.available && tier2.explanation_short_vi && (
        <section className={`rounded-2xl border p-4 ${styles.tier2}`} aria-label="Giải thích y khoa và dịch tễ học">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h4 className="flex items-center gap-2 text-sm font-bold text-teal-950">
                <BookOpen size={17} aria-hidden="true" />
                Vì sao yếu tố thời tiết này có thể liên quan?
              </h4>
              <p className="mt-2 text-sm leading-6 text-slate-700">{tier2.explanation_short_vi}</p>
            </div>
            {evidenceLabel && (
              <span className="w-fit shrink-0 rounded-full border border-teal-200 bg-white px-3 py-1 text-xs font-semibold text-teal-800">
                {evidenceLabel}
              </span>
            )}
          </div>

          {tier2.limitations_vi && (
            <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">
              <Info size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
              <p><strong>Lưu ý:</strong> {tier2.limitations_vi}</p>
            </div>
          )}

          {safeSources.length > 0 && (
            <div className="mt-3">
              <p className="text-xs font-bold uppercase tracking-wide text-slate-600">Nguồn tham khảo</p>
              <ul className="mt-2 space-y-2 text-sm">
                {safeSources.map((source, index) => (
                  <li key={`${source.url}-${index}`}>
                    <a
                      href={source.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Mở nguồn tham khảo: ${source.title}`}
                      className="inline-flex items-start gap-1.5 font-medium text-sky-700 underline decoration-sky-300 underline-offset-2 hover:text-sky-900"
                    >
                      <span>
                        {source.title} — {source.organization}{source.year ? ` (${source.year})` : ''}
                      </span>
                      <ExternalLink size={14} aria-hidden="true" className="mt-1 shrink-0" />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

const medicalFactorLabels: Record<string, string> = {
  temperature: 'Nhiệt độ',
  humidity: 'Độ ẩm',
  precipitation: 'Mưa / lượng mưa',
  wind: 'Gió',
  weather_condition: 'Điều kiện thời tiết',
};

export function WeatherAIDisclaimer({ disclaimer }: { disclaimer?: string | null }) {
  return (
    <aside
      className="mt-4 flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm font-medium leading-6 text-amber-950"
      aria-label="Lưu ý quan trọng"
    >
      <Info size={19} aria-hidden="true" className="mt-0.5 shrink-0" />
      <p>{disclaimer?.trim() || DEFAULT_DISCLAIMER}</p>
    </aside>
  );
}

export function WeatherAILoadingNotice() {
  return (
    <div role="status" aria-live="polite" className="mt-4 flex items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 p-3 text-sm text-sky-800">
      <Loader2 size={18} aria-hidden="true" className="animate-spin" />
      <span>Đang lấy thời tiết, xếp hạng nhóm bệnh và chuẩn bị giải thích…</span>
    </div>
  );
}

export function WeatherAIPredictionList({
  predictions,
  disclaimer,
  variant = 'clinical',
}: {
  predictions: WeatherAIDiseaseRanking[];
  disclaimer?: string | null;
  variant?: ResultsVariant;
}) {
  const styles = variantStyles[variant];
  return (
    <div>
      <div className="space-y-4" aria-label="Các nhóm bệnh được xếp hạng">
        {predictions.map((prediction) => (
          <article
            key={prediction.disease_id}
            className={`rounded-3xl border p-4 shadow-sm sm:p-5 ${styles.card}`}
            data-testid="weather-ai-prediction-card"
          >
            <div className="flex items-start gap-3">
              <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-base font-black shadow-sm ${styles.rank}`}>
                <span aria-label={`Xếp hạng ${prediction.rank}`}>#{prediction.rank}</span>
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-bold leading-6 text-slate-900 sm:text-lg">{prediction.disease_name}</h3>
                <p className="mt-1 text-sm leading-5 text-slate-600">
                  {prediction.rank === 1
                    ? 'Được mô hình xếp là nhóm bệnh đáng lưu ý nhất trong bối cảnh hiện tại.'
                    : `Được xếp thứ ${prediction.rank} trong các nhóm bệnh đáng lưu ý ở bối cảnh hiện tại.`}
                </p>
              </div>
            </div>
            <WeatherAIExplanationSections prediction={prediction} variant={variant} />
          </article>
        ))}
      </div>
      <WeatherAIDisclaimer disclaimer={disclaimer} />
    </div>
  );
}
