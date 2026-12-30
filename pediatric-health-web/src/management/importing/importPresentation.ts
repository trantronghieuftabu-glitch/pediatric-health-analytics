import { ApiFailure, type Row } from "../network/client";
type Language = "vi" | "en";
const labels: Record<string, [string, string]> = {
  patient_rows: ["Tổng bản ghi đã nhập", "Imported hospital records"], periods: ["Số kỳ dữ liệu", "Observed periods"], latest_import_at: ["Lần nhập gần nhất · UTC+7", "Latest import · UTC+7"],
  total_codes: ["Mã bệnh đã nhập", "Imported disease codes"], distinct_groups: ["Nhóm bệnh", "Disease groups"], total_rows: ["Tổng số dòng", "Total rows"],
  valid_rows: ["Dòng hợp lệ", "Valid rows"], invalid_rows: ["Dòng cần kiểm tra", "Rows to review"], sheet: ["Trang tính", "Worksheet"],
  current_rows: ["Dòng hiện tại", "Current rows"], added_rows: ["Dòng thêm", "Rows added"], updated_rows: ["Dòng cập nhật", "Rows updated"], removed_rows: ["Dòng loại khỏi bộ hiện hành", "Rows removed from current data"],
  dependent_rows: ["Bản ghi phụ thuộc bị ảnh hưởng", "Affected dependent records"], from_period: ["Từ kỳ", "From period"], to_period: ["Đến kỳ", "To period"],
  unmapped_icd_rows: ["Lượt chưa ánh xạ ICD", "Encounters with unmapped ICD"], unknown_age_rows: ["Lượt chưa rõ tháng tuổi", "Encounters with unknown age"], unknown_province_rows: ["Lượt chưa rõ tỉnh", "Encounters with unknown province"],
  unknown_gender_rows: ["Lượt có giới tính cần kiểm tra", "Encounters with gender to review"],
  unmapped_icd_percent: ["Tỷ lệ chưa ánh xạ ICD (%)", "Unmapped ICD share (%)"],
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
export function importFileSize(bytes: number, language: Language) {
  const scales = [
    { unit: "gigabyte", divisor: 1_000_000_000 },
    { unit: "megabyte", divisor: 1_000_000 },
    { unit: "kilobyte", divisor: 1_000 },
  ];
  const { unit, divisor } = scales.find(scale => bytes >= scale.divisor) ?? { unit: "byte", divisor: 1 };
  return new Intl.NumberFormat(language === "vi" ? "vi-VN" : "en", {
    style: "unit", unit, unitDisplay: "short", maximumFractionDigits: 1,
  }).format(bytes / divisor);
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
// v028 returns human-readable messages. Localize the known messages without
// displaying arbitrary server text or altering the preview data.
const importMessages = new Map([
  ["Workbook này sẽ thay thế toàn bộ. Các dòng cũ không có trong file mới sẽ không còn trong bộ dữ liệu hiện hành.", "This workbook replaces the full dataset. Existing rows absent from it will be removed from the current data."],
  ["Các dòng không hợp lệ sẽ không được lưu.", "Invalid rows will not be saved."],
  ["Một số lượt khám không ánh xạ được ICD và sẽ nằm trong nhóm Không rõ.", "Some encounters have unmapped ICD codes and will be assigned to the Unknown group."],
  ["Một số lượt khám chưa xác định được tỉnh.", "Some encounters have no recognized province."],
  ["Một số lượt khám có giới tính thiếu hoặc chưa chuẩn hóa.", "Some encounters have missing or unstandardized gender values."],
  ["Danh mục có nhóm mới. Kiểm tra tương thích riêng với danh mục Extra Trees và Count V2.", "The catalog contains new groups. Check compatibility with the Extra Trees and Count V2 catalogs separately."],
  ["Kết quả Forecast đã lưu sẽ cần cập nhật nếu dữ liệu thay đổi.", "Saved forecasts will need to be updated if the data changes."],
  ["Dữ liệu đã được cập nhật. Không thể cập nhật bản Excel lưu kèm.", "Data was updated. The archived workbook could not be updated."],
  ["Dữ liệu đã được cập nhật. Metadata tệp cục bộ chưa cập nhật.", "Data was updated. The local workbook metadata could not be updated."],
  ["JSON đã được cập nhật nhưng không thể xác nhận nhật ký SQL hoặc phục hồi. Cần đối chiếu trạng thái trước khi nhập lại.", "The JSON was updated, but the SQL log or recovery could not be confirmed. Verify the current data before importing again."],
  ["Đang có lần Import, xem trước hoặc Forecast khác. Vui lòng thử lại.", "Another import, preview, or forecast is running. Try again when it finishes."],
  ["Kho dữ liệu tạm thời không truy cập được. Hãy kiểm tra trạng thái trước khi thử lại.", "The data store is temporarily unavailable. Check the current data before retrying."],
  ["Không thể hoàn thành thao tác với tệp Import. Hãy kiểm tra trạng thái dữ liệu trước khi thử lại.", "The workbook operation could not be completed. Check the current data before retrying."],
  ["Tệp Excel vượt giới hạn 64 MiB.", "The Excel workbook exceeds 64 MiB."],
  ["Tệp Excel vượt giới hạn kích thước hoặc số thành phần sau giải nén.", "The Excel workbook exceeds the unpacked size or component limit."],
  ["Không đọc được cấu trúc workbook Excel.", "The Excel workbook structure could not be read."],
  ["Workbook hoặc dữ liệu hiện hành đã thay đổi. Vui lòng xem trước lại.", "The workbook or the current data has changed. Preview the workbook again."],
  ["Cần xác nhận thay thế bộ dữ liệu hiện hành.", "Confirm replacement of the current dataset."],
  ["Danh mục thay đổi định danh hoặc xóa mã ICD đang có lượt khám. Cần chuyển đổi có kiểm soát.", "The catalog changes identifiers or removes ICD codes linked to encounters. A controlled migration is required."],
  ["Danh mục làm mất liên kết của nhóm bệnh đang có lượt khám, hướng dẫn hoặc dự báo.", "The catalog would break links to disease groups used by encounter records, guidance, or forecasts."],
  ["Một nhóm có nhiều nội dung hướng dẫn hoặc định danh khác nhau.", "A disease group has conflicting guidance or identifiers."],
  ["ID nhóm trong hướng dẫn không ánh xạ duy nhất.", "A group ID in the guidance does not map uniquely."],
  ["Mã nhóm báo cáo trong hướng dẫn không ánh xạ duy nhất.", "A reporting group code in the guidance does not map uniquely."],
  ["Workbook thiếu nội dung hướng dẫn của nhóm đang sử dụng. Hãy giữ các nhóm cần tiếp tục hiển thị.", "The workbook omits guidance for a group currently in use. Keep all groups that should continue to be displayed."],
  ["Tên nhóm hướng dẫn không khớp với ID hoặc mã báo cáo trong danh mục.", "The guidance group name does not match the ID or report code in the catalog."],
  ["Một mã tỉnh có nhiều tên, miền hoặc alias khác nhau.", "A province code has conflicting names, regions, or aliases."],
  ["Tên tỉnh hoặc alias chỉ được dùng cho một mã tỉnh.", "Each province name or alias must belong to only one province code."],
  ["Workbook bỏ mã tỉnh đang có lượt khám.", "The workbook removes a province code linked to encounters."],
  ["Workbook đổi tên của mã tỉnh đang có lượt khám.", "The workbook renames a province linked to encounters."],
  ["Workbook đổi mã của tỉnh đang có lượt khám.", "The workbook changes the code of a province linked to encounters."],
  ["Tệp danh mục phải tách riêng khỏi dữ liệu bệnh viện. Hãy bỏ trang bệnh nhân và cột ngày sinh.", "Catalog workbooks must be separate from hospital data. Remove the patient worksheet and birth date column."],
  ["Không đọc được cấu trúc workbook Excel.", "The Excel workbook could not be read."],
  ["Chỉ hỗ trợ file .xlsx.", "Only .xlsx workbooks are supported."],
]);

function importMessage(message: string, language: Language): string | undefined {
  const english = importMessages.get(message);
  if (english) return language === "en" ? english : message
    .replace(/\bWorkbook|\bworkbook|\bfile/g, word => word === "Workbook" ? "Tệp" : "tệp")
    .replace("lần Import", "lần nhập").replace("Forecast", "dự đoán").replace("tệp Import", "tệp nhập")
    .replace("Metadata", "Thông tin").replace(/\balias\b/g, "tên gọi khác");

  const missingPeriods = /^Dữ liệu thiếu các kỳ liền trước kỳ dự báo: (\d{4}-(?:0[1-9]|1[0-2])(?:, \d{4}-(?:0[1-9]|1[0-2]))*)$/.exec(message);
  if (missingPeriods) return language === "vi" ? message
    : `Data is missing for periods immediately before the forecast: ${missingPeriods[1]}`;
  const rowConflict = /^Dòng (\d+): (một mã ICD có nhiều ánh xạ khác nhau\.|tên và ID nhóm bệnh không ánh xạ duy nhất\.)$/.exec(message);
  if (rowConflict) {
    if (language === "vi") return message;
    const detail = rowConflict[2].startsWith("một mã ICD")
      ? "An ICD code has conflicting mappings." : "The disease group name and ID do not map uniquely.";
    return `Row ${rowConflict[1]}: ${detail}`;
  }
  if (message.startsWith("Đang import ") && message.endsWith("Vui lòng chờ import hiện tại hoàn tất.")) {
    return language === "vi" ? "Đang có tác vụ nhập dữ liệu. Vui lòng chờ hoàn tất."
      : "An import job is active. Wait until it completes.";
  }
}

export function importWarning(warning: string, language: Language) {
  return importMessage(warning, language) ?? (language === "vi"
    ? "Máy chủ trả về cảnh báo. Hãy đối chiếu trạng thái dữ liệu trước khi tiếp tục."
    : "The server returned a warning. Verify the current data before continuing.");
}

export function importError(error: unknown, language: Language, operation: "import" | "read" = "import"): Error | undefined {
  if (!error) return undefined;
  const status = error instanceof ApiFailure ? error.status : undefined;
  const detail = error instanceof ApiFailure ? importMessage(error.message, language) : undefined;
  if (detail) return new Error(detail);
  const message = status === 403 ? ["Bạn chưa có quyền truy cập chức năng nhập dữ liệu.", "You do not have access to data import."]
    : operation === "read" ? ["Không tải được dữ liệu nhập. Kiểm tra kết nối và thử lại.", "Could not load import data. Check the connection and retry."]
    : status === 409 ? ["Không thể tiếp tục nhập. Kiểm tra tác vụ hiện hành và thử xem trước lại.", "Import cannot continue. Check for active jobs and preview the workbook again."]
      : status === 400 || status === 422 ? ["Tệp hoặc cấu trúc dữ liệu chưa hợp lệ. Kiểm tra trang tính và các cột bắt buộc.", "The workbook structure is invalid. Check its worksheet and required columns."]
        : ["Không thể hoàn tất thao tác nhập. Kiểm tra kết nối và thử lại.", "Import could not complete. Check the connection and retry."];
  return new Error(message[language === "vi" ? 0 : 1]);
}
