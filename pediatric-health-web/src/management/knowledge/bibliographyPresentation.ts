import { ApiFailure } from "../network/client";
import type { ReferenceTopic } from "./referenceApi";

type Language = "vi" | "en";
type Copy = readonly [string, string];
const local = (pair: Copy, language: Language) => pair[language === "vi" ? 0 : 1];

const factors: Record<string, Copy> = {
  humidity: ["Độ ẩm", "Humidity"], temperature: ["Nhiệt độ", "Temperature"],
  wind: ["Tốc độ gió", "Wind speed"], precipitation: ["Lượng mưa", "Precipitation"],
  weather_condition: ["Điều kiện thời tiết", "Weather conditions"],
  age_group: ["Nhóm tuổi", "Age group"], gender: ["Giới tính", "Sex"],
  time_of_year: ["Thời điểm trong năm", "Time of year"],
};
const values: Record<string, Copy> = {
  "Dưới 1 tuổi": ["Dưới 1 tuổi", "Under 1 year"], "1-5 tuổi": ["1–5 tuổi", "1–5 years"],
  "6-10 tuổi": ["6–10 tuổi", "6–10 years"], "11-15 tuổi": ["11–15 tuổi", "11–15 years"],
  "Trên 15 tuổi": ["Trên 15 tuổi", "Over 15 years"], "Không rõ": ["Không rõ", "Unknown"],
  Nam: ["Nam", "Male"], Nữ: ["Nữ", "Female"],
};
export function factorName(key: string, language: Language) {
  return local(factors[key] ?? ["Yếu tố chưa xác định", "Unknown factor"], language);
}
export function factorValueName(value: string, language: Language) {
  return local(values[value] ?? ["Giá trị chưa xác định", "Unknown value"], language);
}
export function diseaseGroupName(name: string, language: Language) {
  const [vi, ...english] = name.split(" - ");
  return (language === "en" ? english.join(" - ").trim() : vi.trim()) || vi.trim() || name;
}
export function topicFactor(topic: ReferenceTopic, language: Language) {
  return [factorName(topic.factor_key, language),
    topic.factor_value ? factorValueName(topic.factor_value, language) : ""].filter(Boolean).join(" · ");
}
export function topicDocumentTotal(topic: ReferenceTopic) {
  return topic.documents_total ?? (topic.documents_on !== undefined && topic.documents_off !== undefined
    ? topic.documents_on + topic.documents_off : topic.documents?.length);
}

const states: Record<string, Copy> = {
  PENDING: ["Đang chờ", "Queued"], RUNNING: ["Đang tìm", "Searching"],
  SUCCEEDED: ["Đã hoàn thành", "Completed"], NO_RESULT: ["Không có kết quả", "No results"],
  FAILED: ["Không thành công", "Failed"], SEARCH_COMPLETE: ["Đã tìm xong", "Search completed"],
  NCBI_EMAIL_REQUIRED: ["Thiếu email cấu hình NCBI", "NCBI contact email is missing"],
  NCBI_TOOL_INVALID: ["Cấu hình NCBI chưa hợp lệ", "Invalid NCBI configuration"],
  PROVIDER_DISABLED: ["Nguồn đã tắt", "Source disabled"],
  PROVIDER_CONFIGURATION_REQUIRED: ["Nguồn cần được cấu hình", "Source configuration required"],
  PROVIDER_UNAVAILABLE: ["Nguồn tạm thời không khả dụng", "Source temporarily unavailable"],
  NO_ENABLED_PROVIDERS: ["Chưa bật nguồn nào", "No sources enabled"],
  NO_SAFE_QUERY_CONTEXT: ["Thiếu thông tin để tìm đúng chủ đề", "Insufficient context to search this topic"],
  SEARCH_BUDGET_EXHAUSTED: ["Đã hết thời gian tìm kiếm", "Search time limit reached"],
  RETRY_BUDGET_EXHAUSTED: ["Đã hết số lần thử", "Retry limit reached"],
  DISCOVERY_FAILED: ["Không thể tìm tài liệu", "Document discovery failed"],
  ACTIVE_JOB: ["Chủ đề này đang được tìm nguồn.", "This topic is already being searched."],
  COOLDOWN: ["Chưa đến lần thử tiếp theo.", "The retry window is not open."],
  TOPIC_ARCHIVED: ["Chủ đề đã lưu trữ. Hãy mở lại trước khi tìm nguồn.", "Reopen this archived topic before searching."],
  PUBMED_NOT_READY: ["PubMed chưa sẵn sàng", "PubMed is unavailable"],
  WHO_NOT_READY: ["WHO chưa sẵn sàng", "WHO is unavailable"],
  BIBLIOGRAPHY_SCHEMA_UPGRADE_REQUIRED: ["Cần áp dụng migration v023 để quản lý tài liệu.", "Migration v023 is required to manage references."],
  BIBLIOGRAPHY_CONFLICT: ["Trạng thái đã thay đổi. Hãy tải lại trước khi lưu.", "The state changed. Refresh before saving."],
  TOPIC_CONFLICT: ["Chủ đề hoặc tài liệu đã thay đổi. Hãy tải lại rồi thử lại.", "The topic or document changed. Refresh and try again."],
  REFERENCE_DISCOVERY_UNAVAILABLE: ["Dịch vụ tài liệu tham khảo tạm thời không khả dụng.", "The reference service is temporarily unavailable."],
};
export function bibliographyState(code: unknown, language: Language) {
  if (typeof code !== "string" || !code) return "—";
  return local(states[code] ?? ["Chưa xác định", "Unknown"], language);
}
export function bibliographyProvider(provider: string, language: Language) {
  return provider === "PUBMED" ? "PubMed" : provider === "WHO" ? "WHO"
    : local(["Nguồn thủ công cũ", "Legacy manual source"], language);
}
export function referenceError(error: unknown, language: Language): Error | undefined {
  if (!error) return undefined;
  if (!(error instanceof ApiFailure)) return error instanceof Error ? error : new Error(local(["Không thể hoàn tất thao tác.", "The operation could not be completed."], language));
  const specific: Record<string, Copy> = {
    "Topic canonical đã tồn tại.": ["Đã có chủ đề cho nhóm bệnh và yếu tố này.", "A topic already exists for this disease group and factor."],
    "Tài liệu chưa đủ điều kiện hiển thị cho phụ huynh.": ["Tài liệu chưa đủ điều kiện hiển thị cho phụ huynh.", "This document is not eligible to appear to parents."],
    "Tài liệu không đáp ứng yêu cầu của topic hiện tại.": ["Tài liệu không phù hợp với chủ đề này.", "This document does not meet the requirements for this topic."],
    "Tài liệu đã thay đổi. Hãy làm mới dữ liệu.": ["Tài liệu đã thay đổi. Hãy làm mới dữ liệu.", "The document changed. Refresh before continuing."],
    "Tài liệu không tồn tại.": ["Tài liệu không còn tồn tại.", "The document no longer exists."],
    "Topic không tồn tại trong danh mục đang triển khai.": ["Không tìm thấy chủ đề trong danh mục.", "The topic is not in the active catalog."],
  };
  const message = specific[error.message] ?? states[error.code ?? ""] ?? (
    error.status === 403 ? ["Bạn chưa có quyền thực hiện thao tác này.", "You do not have permission for this operation."]
    : error.status === 422 ? ["Kiểm tra lại thông tin chủ đề hoặc tài liệu.", "Check the topic or document details."]
    : ["Không thể hoàn tất thao tác. Vui lòng thử lại.", "Could not complete the operation. Try again."]
  );
  return new Error(local(message, language));
}
export async function referenceMutation<T>(task: () => Promise<T>, language: Language) {
  try { return await task(); } catch (error) { throw referenceError(error, language); }
}

const reasons: Record<string,[string,string]> = {
  DIRECT_PEDIATRIC_TOPIC_STUDY:["Đúng chủ đề và đối tượng trẻ em","Direct pediatric topic study"],
  MANUAL_TOPIC_ATTESTED:["Người thêm đã xác nhận phù hợp chủ đề","Topic relevance confirmed by submitter"],
  PEDIATRIC_POPULATION_UNCONFIRMED:["Chưa xác nhận đối tượng trẻ em","Pediatric population not confirmed"],
  DEMOGRAPHIC_VALUE_UNCONFIRMED:["Chưa xác nhận đúng nhóm tuổi/giới tính","Selected age or gender not confirmed"],
  DIRECT_DISEASE_FACTOR_RELATION_UNCONFIRMED:["Chưa đủ bằng chứng về quan hệ bệnh–yếu tố","Direct disease–factor relationship not confirmed"],
  ADULT_ONLY_POPULATION:["Nghiên cứu chỉ trên người lớn","Adults-only study"],
  KNOWN_WITHDRAWAL_OR_CONCERN:["Có thông tin rút bài hoặc cảnh báo","Known withdrawal or concern"],
  INVALID_PROVENANCE:["Nguồn gốc chưa hợp lệ","Invalid provenance"],
  STUDY_METADATA_MISSING:["Thiếu thông tin nghiên cứu","Study metadata missing"],
};
export function bibliographyReason(code: string | undefined, language: "vi"|"en") {
  return reasons[code || ""]?.[language==="vi"?0:1] || (language==="vi"?"Chưa xác nhận đủ điều kiện":"Eligibility not established");
}
export function bibliographyTime(value: unknown, language: "vi"|"en") {
  if(typeof value!=="string")return "—";
  const date=new Date(/[zZ]|[+-]\d\d:\d\d$/.test(value)?value:value+"Z");
  return Number.isFinite(date.getTime())?new Intl.DateTimeFormat(language==="vi"?"vi-VN":"en-GB",{timeZone:"Asia/Ho_Chi_Minh",dateStyle:"short",timeStyle:"short"}).format(date):"—";
}
