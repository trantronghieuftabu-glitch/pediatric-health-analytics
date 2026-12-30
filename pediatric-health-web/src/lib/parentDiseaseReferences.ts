import { request } from './api';

export interface ParentDiseaseReference {
  id: number;
  disease_group_id: string;
  title: string;
  url: string;
  organization: string;
  description: string | null;
}

export function getParentDiseaseReferences(groupId: string, signal?: AbortSignal) {
  return request<ParentDiseaseReference[]>(`/api/public/parent-disease-references/${encodeURIComponent(groupId)}`, {
    skipAuth: true, signal,
  });
}
