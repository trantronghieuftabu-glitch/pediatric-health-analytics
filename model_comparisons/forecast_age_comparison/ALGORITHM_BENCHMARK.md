# Benchmark nhiều thuật toán — Forecast tuổi mới

Phần mở rộng trong cùng thí nghiệm. Không sửa source/kết quả `20261119_age_rules_v1`, không tạo môi trường hoặc thay production. Lượt này người dùng đã phê duyệt cài XGBoost/CatBoost vào `seasonal_backend`; toàn bộ 59 package cũ được pin và giữ nguyên phiên bản. Không có cơ chế tự cài trong script.

## Chạy với môi trường Conda hiện có

Từ repository root:

```powershell
$env:PYTHONDONTWRITEBYTECODE = '1'
& 'D:\Users\LENOVO\anaconda3\envs\seasonal_backend\python.exe' '.\model_comparisons\forecast_age_comparison\run_algorithm_benchmark.py' --run-id 'my_algorithm_run'
```

Không cần activate nếu dùng đúng đường dẫn Python. Mỗi run-id mới tạo outputs riêng, không ghi đè. `configs/algorithms.json` khóa split, grid tham số, cách chọn theo validation và tiêu chí đề xuất. Module `benchmark_models.py` quản lý thuật toán; `benchmark_evaluation.py` quản lý MASE/panel/recursion; `benchmark_reporting.py` tạo báo cáo. Các hàm features/metrics/data cũ được tái sử dụng và giữ nguyên.

Dataset cố định là `results/20261119_age_rules_v1/monthly_new.csv.gz`. Không lấy lại dữ liệu SQL hoặc chạy import. Random Forest được fit trong cùng môi trường với các thuật toán khác. Thuật toán thiếu dependency có trạng thái NOT_AVAILABLE, không cài ngầm và không tạo số đo giả.

Nếu một run đã hoàn thành các thuật toán sẵn có, rồi người dùng phê duyệt thêm thư viện, có thể dùng cùng run-id với `--resume-missing`. Script chỉ fit thuật toán còn thiếu, giữ nguyên file model trước, kiểm tra config/đầu vào/môi trường lõi và lưu provenance. Không dùng chế độ này để thay grid sau khi thấy test. Run `20261119_algorithms_v1` dùng cách này; `pre_optional_manifest.json` và `pre_optional_sources.json` ghi lại phần trước khi bổ sung.

## Kết quả

- `results/<run-id>/REPORT.md`: báo cáo và đề xuất.
- `validation_results.json`, `selected_parameters.json`: lựa chọn hoàn toàn trong train.
- `predictions_B.csv.gz`: đủ panel tuổi; `forecast_available=false` đánh dấu cohort chưa biết, actual không bị loại.
- `recursive_predictions_B.csv.gz`: origin/horizon 1–3, đúng rounding và feedback của Backend.
- `metrics.csv`, `age_metrics.csv`, `monthly_metrics.csv`, `support_metrics.csv`, `largest_errors.csv`, `recursive_metrics.csv`.
- `mase_train_scales_A.csv`, `mase_train_scales_B.csv`: mẫu số chỉ từ lịch sử train.
- `training_features.csv.gz`, `test_features.csv.gz`: bằng chứng đầu vào tổng hợp 15 feature, không có bệnh nhân/ngày sinh.
- `models/<run-id>/`: pipeline của từng thuật toán fit đến 04/2024, không refit bằng test.
- `manifest.json`: môi trường, trạng thái package, hash source/kết quả trước đó và model.

Không so nhầm one-step float với recursive integer. MASE pooled giữ mọi actual; MASE macro báo riêng số chuỗi train không có biến động nên không chia được. Các giá trị không xác định hiển thị N/A.

## Kiểm tra

```powershell
Set-Location '.\model_comparisons\forecast_age_comparison'
& 'D:\Users\LENOVO\anaconda3\envs\seasonal_backend\python.exe' -m pytest -p no:cacheprovider tests -q
```

Không import Backend hoặc kết nối DB. Biểu đồ có thể tạo riêng bằng môi trường base đã có Matplotlib, chỉ đọc CSV; không thay môi trường train.

Kiểm chứng độc lập và tạo hình (từ repository root, Matplotlib hiện cũng đã có trong seasonal_backend do phụ thuộc được duyệt):

```powershell
& 'D:\Users\LENOVO\anaconda3\envs\seasonal_backend\python.exe' '.\model_comparisons\forecast_age_comparison\verify_algorithm_benchmark.py' --run-id '20261119_algorithms_v1'
& 'D:\Users\LENOVO\anaconda3\envs\seasonal_backend\python.exe' '.\model_comparisons\forecast_age_comparison\plot_algorithm_results.py' --run-id '20261119_algorithms_v1'
```

MASE chính là pooled lag-1 scale từ train; macro MASE và số chuỗi scale=0 được báo riêng. Ngưỡng low-support chỉ dựa vào lượt train. Khuyến nghị dựa trên gate đã khóa trước test và chỉ là đề xuất nghiên cứu, không tự tích hợp model.

Trong run `20261119_algorithms_v1`, `recommendation.json` là kết luận gate tự động (chưa thay RF); `engineering_assessment.json` và mục 10 của REPORT phân tích riêng Extra Trees là ứng viên thực nghiệm ưu tiên, cùng các đánh đổi và lý do chưa tự triển khai. Đây không phải thay ngưỡng hoặc chọn lại hyperparameter sau test.
