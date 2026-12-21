export type ReportLanguage = "vi" | "en";
export type ReportLabel = { label: string; value: string };
export type PdfScopeChoice = "all" | "page" | "first";
export type PdfKind = "summary" | "table" | "chart";
export type PdfTable = {
  title: string;
  columns: string[];
  source?: string;
  notes?: string[];
  numeric?: number[];
  filters?: ReportLabel[];
  total?: number;
  /** Offset is zero-based and only applies to the current page. */
  offset?: number;
  page: string[][];
  rows?: (limit: number, signal: AbortSignal) => Promise<string[][]>;
};
export type PdfFigure = {
  title: string;
  description: string;
  source?: string;
  images: () => Promise<Blob[]>;
};
export type PdfReport = {
  title: string;
  language: ReportLanguage;
  kind?: PdfKind;
  source?: string;
  filters?: ReportLabel[];
  metrics?: ReportLabel[];
  notes?: string[];
  tables?: PdfTable[];
  figures?: PdfFigure[];
};
export type PdfOptions = {
  landscape: boolean;
  scope: PdfScopeChoice;
  first: number;
  includeTable: boolean;
  includeSummary: boolean;
  includeFigures: boolean;
  institution: string;
  signature: boolean;
};
export const PDF_MAX_ROWS = 1000;
export const PDF_MAX_CELLS = 12000;
export const PDF_MAX_FIGURES = 18;
export const reportWord = (language: ReportLanguage, vi: string, en: string) => language === "vi" ? vi : en;
