import en from './locales/en';
import vi from './locales/vi';
import type { LocaleMessages, SupportedLanguage } from './types';
import * as shell from './domains/shell';
import * as analytics from './domains/analytics';
import * as data from './domains/data';
import * as forecast from './domains/forecast';
import * as weather from './domains/weather';
import * as references from './domains/references';
import * as account from './domains/account';
import * as parent from './domains/parent';
import * as reports from './domains/reports';
import * as screens from './domains/screens';
import * as common from './domains/common';
import * as pdf from './domains/pdf';

export type { SupportedLanguage } from './types';

export const DEFAULT_LANGUAGE: SupportedLanguage = 'vi';

export const resources: Record<SupportedLanguage, { translation: LocaleMessages } & Record<string, LocaleMessages>> = {
  vi: { translation: vi, common: common.vi, shell: shell.vi, analytics: analytics.vi, data: data.vi, forecast: forecast.vi, weather: weather.vi, references: references.vi, account: account.vi, parent: parent.vi, reports: reports.vi, screens: screens.vi, pdf: pdf.vi },
  en: { translation: en, common: common.en, shell: shell.en, analytics: analytics.en, data: data.en, forecast: forecast.en, weather: weather.en, references: references.en, account: account.en, parent: parent.en, reports: reports.en, screens: screens.en, pdf: pdf.en },
};

export const supportedLanguages = Object.keys(resources) as SupportedLanguage[];

export const languageOptions: Array<{ code: SupportedLanguage; label: string }> = [
  { code: 'vi', label: 'Tiếng Việt' },
  { code: 'en', label: 'English' },
];

export function isSupportedLanguage(value: unknown): value is SupportedLanguage {
  return typeof value === 'string' && supportedLanguages.includes(value as SupportedLanguage);
}
