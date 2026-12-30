import { ApiFailure } from "../network/client";

// Keep transport/runtime codes available to diagnostics, never as UI copy.
export function weatherFailure(
  failure: unknown,
  say: (vi: string, en: string) => string,
): Error | undefined {
  if (!failure) return undefined;
  let text: string;
  if (failure instanceof ApiFailure) {
    const code = failure.code || "";
    if (failure.status === 401)
      text = say("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.", "Your session has expired. Please sign in again.");
    else if (failure.status === 403)
      text = say("Bạn chưa có quyền sử dụng AI thời tiết.", "You do not have permission to use Weather AI.");
    else if (failure.status === 404)
      text = say("Dịch vụ AI thời tiết chưa sẵn sàng. Vui lòng kiểm tra phiên bản Backend và thử lại.", "Weather AI is unavailable. Check the Backend version and retry.");
    else if (code === "COUNT_WEATHER_CONTINUITY_INVALID")
      text = say("Dữ liệu thời tiết chưa đủ bảy ngày liên tiếp. Vui lòng thử lại hoặc nhập dữ liệu bảy ngày.", "Seven consecutive days of weather are required. Retry or enter daily weather.");
    else if (code === "COUNT_WEATHER_UNAVAILABLE" || failure.status === 502 || failure.status === 504)
      text = say("Không lấy được dữ liệu thời tiết. Vui lòng thử lại hoặc nhập dữ liệu bảy ngày.", "Weather data could not be retrieved. Retry or enter daily weather.");
    else if (failure.status === 422 || failure.status === 400)
      text = say("Thông tin phân tích chưa hợp lệ. Kiểm tra độ tuổi, giới tính, tọa độ và dữ liệu đủ bảy ngày.", "Invalid input. Check age, gender, coordinates and all seven days of weather.");
    else if (code === "COUNT_POLICY_UNAVAILABLE")
      text = say("Chưa đọc được quyền hiển thị nhóm bệnh. Vui lòng thử lại.", "Disease visibility settings could not be read. Please retry.");
    else if (code.startsWith("COUNT_SHAP"))
      text = say("Chưa tạo được phần giải thích hợp lệ. Vui lòng thử lại; kết quả chưa được hiển thị.", "A valid explanation could not be produced. Please retry; no results are shown.");
    else if (code.startsWith("COUNT_") || failure.status === 503)
      text = say("Mô hình AI thời tiết chưa sẵn sàng hoặc không vượt qua kiểm tra tính hợp lệ. Vui lòng kiểm tra bộ mô hình trên Backend và thử lại.", "The Weather AI model is unavailable or failed validation. Check the Backend model bundle and retry.");
    else
      text = say("Không thể hoàn tất dự đoán. Vui lòng thử lại.", "The prediction could not be completed. Please retry.");
  } else if (failure instanceof TypeError)
    text = say("Không kết nối được Backend. Kiểm tra kết nối và thử lại.", "Cannot connect to the Backend. Check the connection and retry.");
  else if (failure instanceof Error && /[À-ỹ]/.test(failure.message))
    text = failure.message; // Local, parent-friendly input/GPS messages.
  else
    text = say("Dữ liệu trả về chưa hợp lệ hoặc không khớp thông tin phân tích. Vui lòng thử lại.", "The response is invalid or does not match your input. Please retry.");
  return new Error(text);
}
