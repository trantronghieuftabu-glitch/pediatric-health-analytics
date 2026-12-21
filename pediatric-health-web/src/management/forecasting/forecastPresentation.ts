import type { ForecastAccuracy } from "./forecastApi";
import { reportWord, type ReportLanguage } from "../reporting/pdfTypes";

export function forecastEvaluationPresentation(data: ForecastAccuracy, language: ReportLanguage) {
  const word = (vi: string, en: string) => reportWord(language, vi, en);
  const format = new Intl.NumberFormat(language === "vi" ? "vi-VN" : "en-GB", { maximumFractionDigits: 1 });
  const { total_actual, total_error, overall_accuracy_percent } = data.overall;
  const unavailable = word("Không tính được khi lượt thực tế bằng 0", "Undefined when actual encounters are zero");
  const wape = total_actual > 0 ? (total_error / total_actual) * 100 : null;
  const accuracyText = (value: number | null) => value == null ? word("Không xác định", "Undefined") : `${format.format(value)}%`;
  const notes = [
    word("WAPE theo nhóm bệnh bằng tổng sai số tuyệt đối chia cho tổng lượt thực tế. Độ chính xác theo quy ước của hệ thống bằng 100% trừ WAPE.",
      "WAPE across disease groups is the sum of absolute errors divided by total actual encounters. The system's accuracy score is 100% minus WAPE."),
    word("Độ chính xác âm cho biết tổng sai số lớn hơn tổng lượt thực tế. Dấu gạch ngang ở cột độ chính xác theo nhóm biểu thị tỷ lệ không xác định khi lượt thực tế bằng 0.",
      "Negative accuracy means total error exceeded total actual encounters. A dash in the group accuracy column means the rate is undefined because actual encounters are zero."),
    word("Phạm vi đánh giá chỉ gồm các tổ hợp nhóm bệnh và độ tuổi có dự báo. Chỉ lập báo biểu khi API trả về số liệu thực tế của kỳ.",
      "The evaluation covers only disease and age combinations with a forecast. A report requires actual observations for the period."),
  ];
  return {
    wape: wape === null ? unavailable : accuracyText(wape),
    accuracy: overall_accuracy_percent === null ? unavailable : accuracyText(overall_accuracy_percent),
    accuracyText,
    notes,
  };
}
