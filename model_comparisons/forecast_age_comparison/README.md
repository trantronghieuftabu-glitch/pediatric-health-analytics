# Forecast AI — Thí nghiệm cách phân nhóm tuổi

Nghiên cứu offline, không thay model production hoặc kết nối Database. Chỉ dùng thư viện có sẵn trong môi trường Python Backend; không cài dependency mới.

## Cấu trúc

- `configs/experiment.json`: input, cutoff thời gian, Random Forest và chính sách tuổi.
- `src/data.py`: đọc Excel chỉ đọc, audit tuổi, ánh xạ bệnh theo danh mục hiện có.
- `src/features.py`: cohort quá khứ và 15 đặc trưng lag/calendar tương đương notebook.
- `src/training.py`: hai đối chứng cùng Random Forest 300 cây, giới hạn 2 threads.
- `src/evaluation.py`: baseline, tổng hợp nhóm bệnh–tháng và các chỉ số.
- `src/reporting.py`: báo cáo tiếng Việt và biểu đồ khoa học.
- `run_experiment.py`: điều phối, lưu artifact và kiểm tra hash nguồn.
- `verify_results.py`: tính lại metrics độc lập bằng công thức số học, đối soát tổng lượt và kiểm tra hashes.
- `tests/`: test nhỏ cho quy tắc tuổi, tính đúng chỉ số, bảo toàn dữ liệu và chống rò rỉ tương lai.
- `results/<run-id>/`: audit, predictions tổng hợp, metrics, cấu hình, manifests, figures và **REPORT.md**.
- `models/<run-id>/`: model đối chứng và candidate, được Git ignore; không dùng trực tiếp trong Backend.

## Chạy lại từ repository root bằng PowerShell

```powershell
$env:PYTHONDONTWRITEBYTECODE = '1'
& '.\seasonal_disease_backend\.venv\Scripts\python.exe' '.\model_comparisons\forecast_age_comparison\run_experiment.py'
```

Mỗi lần chạy tạo run-id UTC mới, không ghi đè kết quả trước. Có thể đặt tên bằng `--run-id my_run_01` (chỉ chữ, số, `_`, `-`). Run đã tồn tại sẽ bị từ chối. Đọc `results/latest_run.txt` để tìm báo cáo mới nhất. Phải giữ nguyên input/hash và phiên bản thư viện trong manifest nếu muốn tái lập kết quả.

Kiểm chứng kết quả mới nhất, không train lại:

```powershell
& '.\seasonal_disease_backend\.venv\Scripts\python.exe' '.\model_comparisons\forecast_age_comparison\verify_results.py'
```

Chạy test từ thư mục thí nghiệm:

```powershell
Set-Location '.\model_comparisons\forecast_age_comparison'
& '..\..\seasonal_disease_backend\.venv\Scripts\python.exe' -m pytest -p no:cacheprovider tests -q
```

## Cách đọc kết quả

So sánh công bằng là **rf_old_rule vs rf_new_rule** trên holdout thời gian giống nhau, sau khi cộng các tầng tuổi thành nhóm bệnh–tháng. Không so trực tiếp tầng tuổi cùng tên giữa hai quy tắc khác nhau.

Model `.pkl` production đã học toàn bộ giai đoạn; điểm của nó là **IN_SAMPLE**, không được xếp chung như kiểm thử độc lập. Có thêm phép kiểm tra nhãn nguyên trạng và adapter đã sửa. Candidate refit toàn dữ liệu là artifact nghiên cứu; điểm holdout chỉ thuộc model fit đến cutoff.

Không đưa ra accuracy mới cho năm 2026, không dự báo xác suất bệnh cá nhân. Không có raw patient rows/ngày sinh được xuất. Các CSV chỉ chứa số liệu tổng hợp. Các giá trị tuổi lớn/mâu thuẫn được báo cáo, không tự xóa.

Không sửa Backend, SQL Server, SQLite, Count V2, frontend, `.env`, mapping ICD hoặc file Excel gốc. Không tự tích hợp mô hình tốt hơn vào production.
