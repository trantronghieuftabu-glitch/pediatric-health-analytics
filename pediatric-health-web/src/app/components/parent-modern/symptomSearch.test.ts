import { expect, it } from 'vitest';
import { indexSymptomGuidance, parseSymptomQuery, searchSymptoms } from './symptomSearch';
import type { DiseaseKnowledgeRow } from '@/lib/api';

function guide(id: number, code: string, symptoms: string, warning_signs?: string): DiseaseKnowledgeRow {
  return { id, disease_group: `Nhóm ${id}`, title: `Nhóm ${id}`, report_group_code: code, symptoms, warning_signs };
}

it('keeps distinct positive terms and matches complete words across comma-separated symptoms', () => {
  const rows = [guide(1, 'R05', 'Ho; hỗ trợ hô hấp.'), guide(2, 'G01', 'Cần hỗ trợ; hoa mắt.'),
    guide(3, 'J00', 'Ho và SỐT.'), guide(4, 'J20', 'Không sốt.')];
  const query = parseSymptomQuery(' sot , HO, sốt, không sổ mũi ');
  expect(query.hasUnsupported).toBe(true);
  const { matches } = searchSymptoms(indexSymptomGuidance(rows), query.terms);
  expect(matches.map(({ row }) => row.id)).toEqual([3, 1]);
  expect(matches[0].matchedTerms).toEqual(['sot', 'HO']);
});

it('compares a complete phrase before its equivalent single words and distinguishes nausea', () => {
  const rows = [guide(1, 'R11', 'Nôn liên tục.'), guide(2, 'J00', 'Buồn nôn.'), guide(3, 'K50', 'Nôn ói.')];
  const { matches } = searchSymptoms(indexSymptomGuidance(rows), parseSymptomQuery('non oi').terms);
  expect(matches.map(({ row }) => row.id)).toEqual([3, 1]);
});

it('suppresses copied descriptions outside the chapter that uses them most', () => {
  const copied = 'Ho, sốt và mệt mỏi.';
  const rows = [guide(1, 'S01', copied), guide(2, 'N04', copied), guide(3, 'A01', copied), guide(4, 'B02', copied),
    guide(5, 'P20-P21', 'Có thể sốt nhẹ.'), guide(6, 'O01-O03', 'Sốt.'), guide(7, 'V01-Y98', 'Sốt.'),
    guide(8, 'S01,Z21', 'Sốt.')];
  const { matches } = searchSymptoms(indexSymptomGuidance(rows), parseSymptomQuery('sốt').terms);
  expect(matches.map(({ row }) => row.id)).toEqual([8, 3, 4, 5]);
});
