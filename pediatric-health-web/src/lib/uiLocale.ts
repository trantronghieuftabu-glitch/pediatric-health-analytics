import i18n from 'i18next';
import { useTranslation } from 'react-i18next';
import './i18n';
import { resources } from '@/i18n/resources';

/** UI message IDs are source strings within a domain, like gettext.
 * Never pass selectors, IDs, API payloads or medical prose through this helper.
 */
export function uiText(domain: string, source: string, values: Record<string, unknown> = {}): string {
  return String(i18n.t(source, { ns: domain, keySeparator: false, nsSeparator: false, defaultValue: source, ...values }));
}

export function useUiLocale(domain: string) {
  return useTranslation(domain).i18n.resolvedLanguage;
}

export function uiLocale(): string {
  return ({ vi: 'vi-VN', en: 'en-US' } as Record<string, string>)[i18n.resolvedLanguage ?? i18n.language] ?? 'vi-VN';
}

export function uiDate(value: string | number | Date, options?: Intl.DateTimeFormatOptions): string {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString(uiLocale(), options);
}

/** Preserve a timestamp's source clock when the API does not specify an offset. */
export function uiDateTime(value: string | null | undefined, options?: Intl.DateTimeFormatOptions): string {
  if (!value) return '—';
  const naive = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) && !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value);
  const date = new Date(naive ? `${value}Z` : value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(uiLocale(), { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', ...(naive ? { timeZone: 'UTC' } : {}), ...options });
}

export function uiFactorLabel(source: string): string {
  const [label, ...value] = source.split(' — ');
  return uiMessage('references', label) + (value.length ? ` — ${uiOption(value.join(' — '))}` : '');
}

/** Existing official bilingual names only. A missing English name keeps the source. */
export function uiDiseaseName(label: { vi: string; en: string | null }): string {
  return i18n.resolvedLanguage === 'en' && label.en ? label.en : label.vi;
}

/** Labels only. Callers keep the original value on the option element. */
export function uiOption(value: string | number): string {
  const source = String(value);
  if (i18n.resolvedLanguage !== 'en') return source;
  const labels: Record<string, string> = { Nam: 'Male', 'Nữ': 'Female', Nu: 'Female', 'Khác': 'Other', 'Không rõ': 'Unknown' };
  return labels[source] ?? uiMessage('common', source).replace(/Dưới 1 tuổi/gi, 'Under 1 year').replace(/Trên 15 tuổi/gi, 'Over 15 years').replace(/tuổi/gi, 'years');
}

/** UI status/error messages can remain in state while the language changes.
 * Exact catalog matches only; unknown server messages remain source text.
 */
export function uiMessage(domain: string, source: string): string {
  const catalog = resources as unknown as Record<string, Record<string, Record<string, string>>>;
  if (catalog.vi[domain]?.[source]) return uiText(domain, source);
  const key = Object.entries(catalog.en[domain] ?? {}).find(([, value]) => value === source)?.[0];
  if (key) return uiText(domain, key);
  for (const [namespace, entries] of Object.entries(catalog.vi)) {
    const originalKey = Object.entries(entries).find(([, value]) => value === source)?.[0];
    if (originalKey) return namespace === 'translation' ? String(i18n.t(originalKey)) : uiText(namespace, originalKey);
  }
  for (const [key, translated] of Object.entries(catalog.en[domain] ?? {})) {
    if (!key.includes('{{')) continue;
    for (const pattern of [key, translated]) {
      const names = [...pattern.matchAll(/\{\{(\w+)\}\}/g)].map(match => match[1]);
      const parts = pattern.split(/\{\{\w+\}\}/g).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      const match = source.match(new RegExp('^' + parts.join('(.+?)') + '$'));
      if (match) return uiText(domain, key, Object.fromEntries(names.map((name, index) => [name, match[index + 1]])));
    }
  }
  return source;
}
