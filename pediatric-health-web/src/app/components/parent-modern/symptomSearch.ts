import type { DiseaseKnowledgeRow } from '@/lib/api';

const REPORT_CODE = /^[A-Z]\d{2}(?:\.[A-Z0-9]+)?(?:-[A-Z]\d{2}(?:\.[A-Z0-9]+)?)?$/;
const MIN_SHARED_GROUPS = 3;

function words(value: string) {
  return value.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
}

function fold(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');
}

function chapters(code: string | null | undefined) {
  const parts = (code ?? '').toUpperCase().replace(/\s+/g, '').split(',');
  if (!parts.every((part) => REPORT_CODE.test(part))) return [];
  return [...new Set(parts.flatMap((part) => part.split('-')).filter((part) => !/^[OVWXYZ]/.test(part))
    .map((part) => {
      // R signs, P perinatal conditions and S/T injuries remain searchable.
      if (/^[AB]/.test(part)) return 'AB';
      if (/^[ST]/.test(part)) return 'ST';
      if (part.startsWith('C') || (part.startsWith('D') && Number(part.slice(1, 3)) < 50)) return 'CD';
      return part[0];
    }))];
}

const negatedPrefix = /(?:^| )(?:khong|chua)(?: (?:co|bi|thay|con))?$/;

function phrasePosition(text: string, phrase: string) {
  const padded = ' ' + text + ' ';
  const needle = ' ' + phrase + ' ';
  for (let position = padded.indexOf(needle); position !== -1; position = padded.indexOf(needle, position + 1)) {
    const prefix = fold(padded.slice(0, position).trim());
    // “Buồn nôn” is a different symptom from vomiting.
    if (negatedPrefix.test(prefix) || (fold(phrase) === 'non' && /(?:^| )buon$/.test(prefix))) continue;
    return position;
  }
  return -1;
}

export function parseSymptomQuery(query: string) {
  const terms = new Map<string, { label: string; phrase: string }>();
  let hasUnsupported = false;
  for (const entry of query.split(',')) {
    const phrase = words(entry);
    const key = fold(phrase);
    if (!key) continue;
    if (/(?:^| )(?:khong|chua)(?: |$)/.test(key)) {
      hasUnsupported = true;
    } else if (!terms.has(key)) {
      terms.set(key, { label: entry.trim(), phrase });
    }
  }
  return { terms: [...terms.values()], hasUnsupported };
}

function fragments(value: string | null | undefined) {
  return (value ?? '').split(/(?<=[.!?])\s+|[;\r\n]+/u).flatMap((part) => {
    const text = part.trim();
    const literal = words(text);
    return literal ? [{ text, literal, key: fold(literal) }] : [];
  });
}

type Fragment = ReturnType<typeof fragments>[number];
type ChapterUse = Map<string, Map<string, Set<number>>>;

function track(groupUse: ChapterUse, text: Fragment[], groupChapters: string[], id: number) {
  for (const fragment of text) {
    const groups = groupUse.get(fragment.key) ?? new Map<string, Set<number>>();
    for (const chapter of groupChapters) {
      const ids = groups.get(chapter) ?? new Set<number>();
      ids.add(id);
      groups.set(chapter, ids);
    }
    groupUse.set(fragment.key, groups);
  }
}

export function indexSymptomGuidance(rows: DiseaseKnowledgeRow[]) {
  const symptomUse: ChapterUse = new Map();
  const warningUse: ChapterUse = new Map();
  const entries = rows.flatMap((row) => {
    const groupChapters = chapters(row.report_group_code);
    if (!groupChapters.length) return [];
    const symptoms = fragments(row.symptoms);
    const warnings = fragments(row.warning_signs);
    if (!symptoms.length && !warnings.length) return [];
    track(symptomUse, symptoms, groupChapters, row.id);
    track(warningUse, warnings, groupChapters, row.id);
    return [{ row, groupChapters, symptoms, warnings }];
  });

  const copiedSymptoms = new Map<string, string | null>();
  for (const [key, groups] of symptomUse) {
    if (groups.size < 3) continue;
    // If a fragment is copied across unrelated chapters, keep it only in its dominant chapter.
    const [first, second] = [...groups].sort((a, b) => b[1].size - a[1].size);
    copiedSymptoms.set(key, first[1].size > second[1].size ? first[0] : null);
  }
  const sharedWarnings = new Map<string, number>();
  for (const [key, groups] of warningUse) {
    const count = new Set([...groups.values()].flatMap((ids) => [...ids])).size;
    if (count >= MIN_SHARED_GROUPS) sharedWarnings.set(key, count);
  }
  const scopedEntries = entries.map((entry) => ({ ...entry, symptoms: entry.symptoms.filter(({ key }) => {
    const chapter = copiedSymptoms.get(key);
    return chapter === undefined || (chapter !== null && entry.groupChapters.includes(chapter));
  }) }));
  return { entries: scopedEntries, sharedWarnings };
}

function matchesForTerm(phrase: string, corpus: Fragment[]) {
  const key = fold(phrase);
  // Prefer a literal spelling wherever it exists, e.g. “ho” over “hỗ”.
  if (corpus.some((fragment) => phrasePosition(fragment.literal, phrase) >= 0)) {
    return (fragment: Fragment) => phrasePosition(fragment.literal, phrase);
  }
  return (fragment: Fragment) => phrasePosition(fragment.key, key);
}

export function searchSymptoms(index: ReturnType<typeof indexSymptomGuidance>, terms: ReturnType<typeof parseSymptomQuery>['terms']) {
  const { entries, sharedWarnings } = index;
  const corpus = entries.flatMap(({ symptoms, warnings }) => [...symptoms, ...warnings]);
  const lookups = terms.map(({ label, phrase }) => {
    // Common equivalent expression; the complete literal phrase receives priority.
    const aliases = fold(phrase) === 'non oi' ? ['nôn', 'ói'].map((alias) => matchesForTerm(alias, corpus)) : [];
    return { label, exact: matchesForTerm(phrase, corpus), length: phrase.split(' ').length, aliases };
  });

  const alerts = new Map<string, { text: string; count: number; fromSourceUrgent: boolean; labels: Set<string> }>();
  const matches = entries.flatMap(({ row, symptoms, warnings }) => {
    const warningMatches: string[] = [];
    const matchedTerms: string[] = [];
    let directCount = 0;
    let phraseWeight = 0;
    let directPosition = 0;
    for (const { label, exact, length, aliases } of lookups) {
      const isExact = (fragment: Fragment) => exact(fragment) >= 0;
      const match = (fragment: Fragment) => isExact(fragment) || aliases.some((alias) => alias(fragment) >= 0);
      const exactIndex = symptoms.findIndex(isExact);
      const direct = exactIndex !== -1 || symptoms.some(match);
      let specific = false;
      let exactWarning = false;
      for (const fragment of warnings.filter(match)) {
        const count = sharedWarnings.get(fragment.key);
        if (count) {
          if (!alerts.has(fragment.key)) alerts.set(fragment.key, {
            text: fragment.text,
            count,
            fromSourceUrgent: /(?:^| )cap cuu(?: |$)/.test(fragment.key),
            labels: new Set(),
          });
          alerts.get(fragment.key)?.labels.add(label);
        } else {
          specific = true;
          exactWarning ||= isExact(fragment);
        }
      }
      if (direct) directCount += 1;
      if (specific) warningMatches.push(label);
      if (direct || specific) {
        matchedTerms.push(label);
        if (exactIndex !== -1 || exactWarning) phraseWeight += length;
        if (exactIndex !== -1) {
          // Leading mentions in the input guide are more direct than trailing mentions.
          directPosition += exact(symptoms[exactIndex]) + symptoms.slice(0, exactIndex)
            .reduce((offset, fragment) => offset + fragment.literal.length + 1, 0);
        }
      }
    }
    return matchedTerms.length ? [{ row, matchedTerms, warningMatches, directCount, phraseWeight, directPosition }] : [];
  });

  matches.sort((a, b) => Number(b.directCount > 0) - Number(a.directCount > 0)
    || b.matchedTerms.length - a.matchedTerms.length
    || b.directCount - a.directCount
    || b.phraseWeight - a.phraseWeight
    || a.directPosition - b.directPosition);

  const commonWarnings = [...alerts.values()]
    .sort((a, b) => Number(b.fromSourceUrgent) - Number(a.fromSourceUrgent)
      || b.labels.size - a.labels.size || a.text.length - b.text.length || b.count - a.count)
    .map(({ text }) => text);
  return { matches, commonWarnings };
}
