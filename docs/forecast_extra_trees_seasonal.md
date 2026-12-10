# Forecast Extra Trees và Phân tích bệnh theo mùa

> Tài liệu lưu kết quả triển khai Extra Trees ban đầu. Bản 10/12/2026 dùng v028 và Forecast Worker dự đoán tự động đúng một tháng. Xem [quy trình hiện hành](sqlserver_migration/V028_DATA_LIFECYCLE.md).

Ngày hoàn thành source và kiểm thử: **21/11/2026**.

## Forecast AI

Backend đã chuyển sang artifact chính thức:
`seasonal_disease_backend/app/ml/seasonal_disease_extra_trees.joblib`.
Đây là bản sao nguyên byte của
`model_comparisons/forecast_age_comparison/models/20261119_algorithms_v1/extra_trees.joblib`.
SHA-256 khớp manifest benchmark:
`7bf8f5ff25a34289cb8b56f87fc554f7a5e35e7da9b2690fe9a14698d5529d08`.

Đã đọc REPORT/metrics/config/manifest/selected_parameters và code tạo artifact:
`run_algorithm_benchmark.py` chọn tham số bằng validation, rồi gọi
`src/benchmark_models.py::fit_model` và lưu pipeline đã fit bằng joblib. Pipeline
gồm one-hot dense cho 3 categorical và 12 numeric passthrough; 15 đầu vào tạo
244 cột mã hóa. ExtraTreesRegressor có 300 cây, min_samples_leaf=4,
max_features=0.8, seed=42, n_jobs=2. Train kết thúc 2024-04; test 2024-05–2025-04.
Không train lại, không sửa dữ liệu, split, model hoặc kết quả benchmark.

Model cũ `app/ml/seasonal_disease_forecast_model.pkl` vẫn nguyên vẹn để dự phòng;
không còn là đường nạp chính và không có fallback ngầm sang Random Forest.
Loader kiểm tra checksum artifact, estimator ExtraTrees, thứ tự 15 feature,
244 cột mã hóa và môi trường trước khi sử dụng. Metadata mới ghi rõ nguồn gốc.

### Tuổi và eligibility

- SQL đã có `patient_records.month_age`, được Import lưu từ `month_age` hoặc cột `month` của mẫu cũ
  (số tháng tuổi) của Excel. Forecast chỉ đọc trường này, ngày khám và nhóm bệnh;
  không truy vấn ngày sinh để suy tuổi.
- Nhóm tuổi đúng benchmark: 0–11; 12–71; 72–131; 132–191; từ 192 tháng. Giá trị
  thiếu, âm, không hữu hạn hoặc không nguyên là “Không rõ”; không fallback ngày.
- Với Excel train đi kèm, dùng trường `month` thô còn được bảo toàn trong kết quả
  đọc file, không dùng tuổi năm hoặc quy tắc phân nhóm của Import/Analytics.
- Tổng hợp theo tháng, nhóm bệnh và nhóm tuổi đã được đối chiếu bằng truy vấn đọc.
- Quy tắc eligibility vẫn là các tổ hợp đã xuất hiện trong dữ liệu huấn luyện.
  Cohort nay lấy đúng đến cutoff 2024-04 của Extra Trees, thay vì đưa cả tổ hợp chỉ
  xuất hiện trong các tháng test vào tập được coi là đã huấn luyện. Test đối chiếu
  mọi số đếm training với dữ liệu benchmark đã lưu PASS. Không thay kết quả test.
- Dự báo đệ quy 1–3 tháng, risk/trend/ranking, API/response và cách lưu
  `forecast_results` giữ nguyên. Giao diện Forecast không đổi. Forecast này không
  có nhánh SHAP riêng; feature importance của Extra Trees đã kiểm tra 244 giá trị
  hữu hạn, tổng bằng 1. SHAP/Count V2 và các model AI khác không sửa.

### Môi trường chạy bắt buộc

Dùng Python **3.11.x x64** và scikit-learn **1.5.2**. `seasonal_disease_backend/requirements.txt` đã thống nhất NumPy 2.1.3, pandas 2.2.3 và scikit-learn 1.5.2. Conda `seasonal_backend` hiện có không cần cài đè; `.venv` cũ tạo bằng Python 3.14 vẫn không phù hợp và cần một môi trường 3.11 mới riêng.

Từ thư mục source, xem README để tạo môi trường/khóa riêng và cấu hình SQL Server đúng schema. Khi đủ điều kiện, chạy trong thư mục Backend:

```powershell
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Gói source công khai không kèm model hoặc workbook bệnh viện. Chỉ cấp artifact/tham chiếu train sau khi xác minh quyền sử dụng và hash; metadata không thay trọng số model. Không khẳng định clean clone có thể dự báo khi thiếu những tài nguyên này. Không đổi pickle, retrain, fallback sang model cũ hoặc đưa dữ liệu thật lên GitHub.

## Phân tích bệnh theo mùa

Mở rộng chính `SeasonStudy`, giữ hệ thống giao diện/token và Recharts hiện có.
Giữ so sánh nhóm bệnh giữa mùa, phân bố nhóm bệnh với các chế độ biểu đồ cũ,
so sánh cùng tháng qua năm, heatmap và bảng chi tiết/tháng đỉnh.

Ba biểu đồ mới cùng với so sánh nhóm bệnh cũ đáp ứng bốn câu hỏi:

| Biểu đồ | Ý nghĩa |
|---|---|
| Xu hướng tháng, mỗi đường một năm | Xác định tháng tăng/giảm và so sánh các năm |
| Tổng lượt và tỷ trọng theo mùa | So sánh khối lượng và tỷ trọng trong phạm vi đang lọc |
| Top nhóm bệnh theo mùa (giữ lại) | Nhìn nhóm bệnh phổ biến và khác biệt mùa mưa/mùa khô |
| Phân bố nhóm tuổi theo mùa | So sánh các nhóm tuổi đã ghi nhận, gồm cả không rõ/trên 15 |

Nguồn duy nhất là `monthly_statistics` thuộc `predict_current`. API mới
`GET /api/dashboard/seasonal-profile` yêu cầu quyền `feature.seasonal`, chỉ chạy
**một SELECT có GROUP BY**, rồi tạo các tổng hợp nhỏ trong Backend. Không tải
`patient_records` về Frontend. Một lần đọc tránh trộn tổng tháng/tuổi và nhóm bệnh
từ hai lần đọc khác nhau trong lúc Import thay snapshot.

Mùa giữ nguyên: khô tháng 12/1–4, mưa tháng 5–11; nhóm tuổi dùng `age_group` đã
lưu của Analytics, không áp dụng quy tắc tuổi mới của Forecast sang Analytics.
Không tự suy diễn lại tuổi, mùa hoặc thay dữ liệu. Dữ liệu mùa/tháng không khớp
được trả lỗi rõ ràng thay vì dựng biểu đồ sai.

- **Mùa:** áp dụng cho toàn bộ dữ liệu và biểu đồ. Có “Tất cả mùa” làm mặc định
  để so sánh, đồng thời giữ lựa chọn mùa mưa/khô và các lựa chọn đã lưu hợp lệ.
- **Top N:** chỉ giới hạn nhóm bệnh/tháng đỉnh. Tổng lượt, tỷ trọng, xu hướng
  tháng và nhóm tuổi không bị cắt theo Top N. Có chú thích phạm vi ngay bộ lọc.
- **Tháng so sánh:** chỉ tác động biểu đồ cùng tháng qua các năm; chỉ cho chọn
  tháng thuộc mùa đang lọc. Không phát sinh request khi đổi tháng hoặc mở heatmap.
- Giữ lựa chọn chế độ biểu đồ, refresh/reset và bảng chi tiết. Mỗi mùa/Top dùng
  một request chung; không cần thêm 12 requests để nạp heatmap.
- Tháng chưa quan sát là khoảng trống; zero đã quan sát giữ zero. Giá trị mùa
  nằm ngoài filter là null, không giả làm zero. Trung bình đỉnh tháng chỉ chia
  theo các năm có quan sát tháng đó, giữ sparse zero của nhóm bệnh vắng mặt.
- Loading, empty, error/retry và loại bỏ kết quả cũ khi đổi filter dùng cơ chế
  hiện có. Bố cục responsive và màu/tooltip/chú giải dùng component/token hiện có.

Xem [kết quả kiểm tra phiên bản hiện tại](../GRADUATION_FINAL_SYSTEM_AUDIT.md).
