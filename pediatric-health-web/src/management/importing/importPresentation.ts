import { ApiFailure, type Row } from "../network/client";
type Language = "vi" | "en";
const labels: Record<string, [string, string]> = {
  patient_rows: ["Tổng bản ghi đã nhập", "Imported hospital records"], periods: ["Số kỳ dữ liệu", "Observed periods"], latest_import_at: ["Lần nhập gần nhất · UTC+7", "Latest import · UTC+7"],
  total_codes: ["Mã bệnh đã nhập", "Imported disease codes"], distinct_groups: ["Nhóm bệnh", "Disease groups"], total_rows: ["Tổng số dòng", "Total rows"],
  valid_rows: ["Dòng hợp lệ", "Valid rows"], invalid_rows: ["Dòng cần kiểm tra", "Rows to review"], sheet: ["Trang tính", "Worksheet"],
  IDNHOMICD: ["Mã nhóm bệnh", "Disease group code"], TENNHOMICD: ["Nhóm bệnh", "Disease group"], MANHOMBAOCAO: ["Mã nhóm báo cáo", "Report group code"],
  TRIEUCHUNGTHUONGGAP: ["Triệu chứng thường gặp", "Common symptoms"], DAUHIEUCANDIKHAM: ["Dấu hiệu cần đi khám", "Warning signs"], CACHPHONGBENH: ["Hướng dẫn chăm sóc / phòng bệnh", "Care and prevention"],
  province_code: ["Mã tỉnh/thành", "Province code"], province_name: ["Tỉnh/thành phố", "Province"], mien_code: ["Mã miền", "Region code"], mien: ["Miền", "Region"], aliases: ["Tên gọi khác", "Aliases"],
  id: ["Mã bản ghi", "Record ID"], icd_code: ["Mã ICD", "ICD code"], disease_name: ["Tên bệnh", "Disease name"], group_id: ["Mã nhóm", "Group code"], group_name: ["Nhóm bệnh", "Disease group"], report_group_code: ["Mã nhóm báo cáo", "Report group code"], english_name: ["Tên tiếng Anh", "English name"], missing_group: ["Chưa gán nhóm", "Missing group"],
  disease_group: ["Nhóm bệnh", "Disease group"], title: ["Tiêu đề", "Title"], symptoms: ["Triệu chứng", "Symptoms"], prevention: ["Hướng dẫn chăm sóc / phòng bệnh", "Care and prevention"], warning_signs: ["Dấu hiệu cần đi khám", "Warning signs"], source: ["Nguồn dữ liệu", "Data source"],
};
export const importLabel = (key: string, language: Language) => labels[key]?.[language === "vi" ? 0 : 1] || (language === "vi" ? "Cột chưa hỗ trợ" : "Unsupported column");
export function importValue(value: unknown, language: Language) {
  if (value == null || value === "") return "—";
  if (typeof value === "boolean") return language === "vi" ? value ? "Có" : "Không" : value ? "Yes" : "No";
  if (typeof value === "number") return value.toLocaleString(language === "vi" ? "vi-VN" : "en");
  return typeof value === "string" ? value : "—";
}
export function importDate(value: unknown, language: Language) {
  if (typeof value !== "string" || !value) return "—";
  // Backend import metadata is UTC; a timestamp without an offset is UTC too.
  const parsed = new Date(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) ? value : `${value}Z`);
  return Number.isFinite(parsed.getTime()) ? new Intl.DateTimeFormat(language === "vi" ? "vi-VN" : "en-GB", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short" }).format(parsed) : "—";
}
export function importStatus(kind: string, status: Row, language: Language) {
  const keys = kind === "predict-current" ? ["patient_rows", "periods", "latest_import_at"] : kind === "disease-codes" ? ["total_codes", "distinct_groups"] : ["total_rows"];
  return keys.map((key) => ({ key, label: importLabel(key, language), value: key === "latest_import_at" ? importDate(status[key], language) : importValue(status[key], language) }));
}
const previewFields: Record<string, string[]> = {
  "parent-guide": ["IDNHOMICD", "TENNHOMICD", "MANHOMBAOCAO", "TRIEUCHUNGTHUONGGAP", "DAUHIEUCANDIKHAM", "CACHPHONGBENH"],
  "province-regions": ["province_code", "province_name", "mien_code", "mien", "aliases"],
};
const catalogFields: Record<string, string[]> = {
  "parent-guide": ["id", "disease_group", "title", "symptoms", "prevention", "warning_signs", "source"],
  "disease-codes": ["id", "icd_code", "disease_name", "group_id", "group_name", "report_group_code", "english_name", "missing_group"],
};
/** Only these catalog/guidance columns are permitted in a preview; never patient fields. */
export function importTable(kind: string, rows: Row[], preview = false) {
  const keys = (preview ? previewFields : catalogFields)[kind] || [];
  const present = keys.filter((key) => rows.some((row) => Object.hasOwn(row, key)));
  return { keys: present, rows: rows.map((row) => Object.fromEntries(present.map((key) => [key, key === "aliases" && Array.isArray(row[key]) ? (row[key] as unknown[]).filter((value) => typeof value === "string").join(", ") : ["string", "number", "boolean"].includes(typeof row[key]) ? row[key] : null]))) };
}
export function importError(error: unknown, language: Language): Error | undefined {
  if (!error) return undefined;
  const message = error instanceof ApiFailure && error.status === 403 ? ["Bạn chưa có quyền nhập dữ liệu.", "You do not have permission to import data."]
    : error instanceof ApiFailure && error.status === 409 ? ["Đang có tác vụ nhập dữ liệu. Vui lòng chờ hoàn tất.", "An import is already running. Wait until it finishes."]
      : error instanceof ApiFailure && [400, 422].includes(error.status) ? ["File hoặc cấu trúc dữ liệu chưa hợp lệ. Kiểm tra trang tính và các cột bắt buộc.", "The workbook structure is invalid. Check its worksheet and required columns."]
        : ["Không thể hoàn tất thao tác nhập. Kiểm tra kết nối và thử lại.", "Import could not complete. Check the connection and retry."];
  return new Error(message[language === "vi" ? 0 : 1]);
}
