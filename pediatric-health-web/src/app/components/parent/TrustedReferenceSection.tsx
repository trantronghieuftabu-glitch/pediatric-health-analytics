import { uiText, useUiLocale } from '@/lib/uiLocale';

import type { TrustedReferenceItem } from '@/lib/api';
import { safeTrustedReferenceUrl } from '../weather-ai/trustedReferences';

const trUi = (source: string, values?: Record<string, unknown>) => uiText('parent', source, values);

export function TrustedReferenceSection({ items, collapsible = false }: { items: TrustedReferenceItem[]; collapsible?: boolean }) {
  useUiLocale('parent');
  const seen = new Set<number>();
  const sources = items.flatMap((item) => item.references).filter((source) => {
    if (seen.has(source.source_id)) return false;
    seen.add(source.source_id);
    return true;
  });
  if (sources.length === 0) return null;
  const bibliography = (entries: typeof sources) => (
    <ul className="mt-3 space-y-2">
      {entries.map((source) => {
        const url = safeTrustedReferenceUrl(source.original_url);
        const metadata = [source.publication_year, source.journal]
          .filter((value) => value !== null && value !== '');
        return (
          <li key={source.source_id} className="grid min-w-0 items-center gap-x-3 gap-y-2 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-[minmax(0,1fr)_auto]">
            <div className="min-w-0">
              <h5 className="min-w-0 [overflow-wrap:anywhere] text-sm font-medium leading-6 text-slate-900">{source.title}</h5>
              <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm leading-5 text-slate-600">
                <span className="[overflow-wrap:anywhere]">{source.provider_id || source.source_type}</span>
                {metadata.length > 0 && <span className="[overflow-wrap:anywhere]">{metadata.join(' · ')}</span>}
              </div>
            </div>
            {url && <a href={url} target="_blank" rel="noopener noreferrer" aria-label={trUi("Xem bài viết: {{v0}} (mở tab mới)", { v0: source.title })} className="inline-flex min-h-11 items-center justify-self-start rounded-lg border border-blue-100 bg-blue-50 px-3 text-sm font-medium text-blue-800 hover:bg-blue-100 hover:text-blue-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700">{trUi("Xem bài viết")}<span aria-hidden="true" className="ml-1.5">↗</span></a>}
          </li>
        );
      })}
    </ul>
  );
  return (
    <section aria-label={trUi("Nguồn đọc thêm")} className="border-t border-slate-100 pt-4">
      <h4 className="text-lg font-semibold text-slate-900">{trUi("Nguồn đọc thêm")}</h4>
      <p className="mt-1 text-xs leading-5 text-slate-600">
        {trUi("Các bài viết để tìm hiểu thêm về sức khỏe. Nguồn đọc thêm không quyết định thứ hạng của nhóm bệnh.")}</p>
      {collapsible ? (
        <details className="mt-2">
          <summary className="cursor-pointer rounded-md py-2 text-sm font-medium text-teal-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700">
            {trUi("Xem nguồn đọc thêm (")}{sources.length})
          </summary>
          {bibliography(sources)}
        </details>
      ) : <>
        {bibliography(sources.slice(0, 3))}
        {sources.length > 3 && <details className="mt-4">
          <summary className="min-h-11 cursor-pointer rounded-lg py-3 text-sm font-semibold text-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700">{trUi("Xem thêm tài liệu (")}{sources.length - 3})</summary>
          {bibliography(sources.slice(3))}
        </details>}
      </>}
    </section>
  );
}
