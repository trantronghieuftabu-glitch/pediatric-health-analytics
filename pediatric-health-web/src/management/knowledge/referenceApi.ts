import { gateway, type Row, type Query } from "../network/client";
export interface Selector {
  disease_group_id: string;
  factor_type: string;
  factor_key: string;
  factor_value: string | null;
}
export interface ReferenceTopic extends Row, Selector {
  id: number;
  disease_name: string;
  title: string;
  note: string;
  archived: boolean;
  version: number;
  enabled?: boolean;
  visibility_version?: number;
  bibliography_ready?: boolean;
  documents_on?: number;
  documents_off?: number;
  documents_total?: number;
  documents_visible_to_parent?: number | null;
  bibliography_paused?: boolean | null;
  documents?: Document[];
  providers?: {
    provider_id: string;
    enabled: boolean;
    configured: boolean;
    reason_code?: string | null;
  }[];
  parent_references?: { source_id: number }[];
  discovery?: Row;
}
export interface Document extends Row {
  organization?: string;
  policy_decision?: string;
  policy_reason_code?: string;
  source_id: number;
  disease_name: string;
  title: string;
  provider_id: string;
  journal: string | null;
  external_id?: string;
  pmid?: string | null;
  doi?: string | null;
  publication_year: number | null;
  original_url: string | null;
  version: number | null;
  visible: boolean;
  deleted: boolean;
  added: boolean;
}
export interface ReferenceOptions {
  disease_groups: { id: string; name: string }[];
  explanation_factors: {
    type: string;
    key: string;
    label_vi: string;
    values: string[];
  }[];
}
export interface ReferenceTopicSummary {
  total: number;
  with_documents: number;
  without_documents: number;
}
export const topicRoot = "/api/medical-knowledge/reference-topics";
export const referenceOptions = (signal: AbortSignal) =>
  gateway.send<ReferenceOptions>("/api/medical-knowledge/options", { signal });
export const topicList = (query: Query, signal: AbortSignal) =>
  gateway.send<{ items: ReferenceTopic[]; total: number; summary?: ReferenceTopicSummary }>(topicRoot, {
    query,
    signal,
  });
export const topicById = (id: number, signal: AbortSignal) =>
  gateway.send<ReferenceTopic>(topicRoot + "/" + id, { signal });
export function httpsArticle(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}
