# Weather Code Categorical Experiment V1

Thí nghiệm độc lập trong Graduation, ngày báo cáo 04/11/2026 (Asia/Bangkok).
Hai cặp so sánh riêng: V3 LightGBM Binary và Count V2 LightGBM Poisson.
Không thay model hoặc luồng production.

## Phạm vi và cấu trúc

- `scripts/audit_weather_code.py`: kiểm chứng nguồn dữ liệu, native models, split/purge, aggregation, target và giá trị Weather Code.
- `scripts/train_v3_categorical.py`, `train_count_categorical.py`: cùng engine, mỗi dòng tạo Numerical đối chứng và Categorical, không ghi đè model gốc.
- `scripts/compare_models.py`: sau khi **cả hai** dòng fit xong, mở Test để đánh giá original + Numerical đối chứng + Categorical; không chọn cấu hình tại đây.
- `scripts/build_analysis.py`: tạo hình PNG/SVG và ba notebook tiếng Việt từ metric thật.
- `scripts/verify_safety.py`: xác minh hash các file đã tồn tại trước task.
- `models/experimental/`: model mới, tách `smoke` và `full`; ignored, không đưa vào Git.
- `results/audit/`: hash, audit, log; không có patient raw rows.
- `results/metrics/`: summary, delta, từng nhóm bệnh, theo mã thời tiết.
- `results/predictions/`: derived arrays chỉ phục vụ tái tính metric, ignored.
- `notebooks/`: có outputs sau khi execute từ đầu đến cuối; không tự retrain model.
- `results/REPORT.md`: kết luận và mọi giới hạn.

## Protocol

45 features giữ nguyên order. Chỉ `weather_code_current` được thêm vào `categorical_feature`;
44 cột khác xử lý giống nhau trong cặp. Mã Open-Meteo giữ nguyên integer (không pandas category remap).
Mapping tuổi/giới/mùa chỉ fit trên Train và freeze ở Validation/Test/final refit.
Mã thời tiết chưa thấy trên Train, invalid hoặc missing → `-1` ở nhánh Categorical.
Numerical giữ xử lý gốc. Không dùng thông tin target từ Test để học preprocessing.

Hai nhánh đều giữ hyperparameters gốc, seed42, cap/early stopping gốc:
V3 binary logloss, cap200/patience20; Count count-MAE, cap1000/patience50.
Số vòng của mỗi nhánh do Validation quyết định, khóa trước final Train+Validation refit.
Binary threshold0.5 cố định; không tối ưu threshold trên Test.
Preference từ Validation: macro-F1 ở Binary, MAE ở Count. Test chỉ dùng mô tả kết quả, không thay quyết định đã khóa.

Model gốc được đọc bằng reference, không copy. Các metric original trên Validation **không** được báo:
model gốc đã fit Train+Validation nên đánh giá Validation của chúng sẽ gây nhầm lẫn.

V3 thiếu original targets file tại Graduation. Presence H14 được suy từ Count H14 local đã khóa hash;
đã kiểm daily aggregate reconstruction toàn bộ Train/Validation, đối chiếu toàn221 positive fit supports của V3,
và evidence parity lịch sử. Giới hạn provenance này không bị giấu; không tuyên bố đã kiểm hash original target-file local.

## Chạy lại (PowerShell tại repository root)

Python training dùng `.venv` Backend đã có LightGBM; không import app/main và không mở DB.
Notebook/plot dependencies nằm ở venv con với `--system-site-packages`, production venv không bị pip modify.

```powershell
$env:PYTHONIOENCODING = 'utf-8'
$env:PYTHONDONTWRITEBYTECODE = '1'
& .\seasonal_disease_backend\.venv\Scripts\python.exe .\model_comparisons\weather_code_experiment\scripts\audit_weather_code.py
& .\seasonal_disease_backend\.venv\Scripts\python.exe .\model_comparisons\weather_code_experiment\scripts\train_v3_categorical.py --smoke
& .\seasonal_disease_backend\.venv\Scripts\python.exe .\model_comparisons\weather_code_experiment\scripts\train_count_categorical.py --smoke
& .\seasonal_disease_backend\.venv\Scripts\python.exe .\model_comparisons\weather_code_experiment\scripts\train_v3_categorical.py
& .\seasonal_disease_backend\.venv\Scripts\python.exe .\model_comparisons\weather_code_experiment\scripts\train_count_categorical.py
& .\seasonal_disease_backend\.venv\Scripts\python.exe .\model_comparisons\weather_code_experiment\scripts\compare_models.py
& .\model_comparisons\weather_code_experiment\.runtime\Scripts\python.exe .\model_comparisons\weather_code_experiment\scripts\build_analysis.py
& .\seasonal_disease_backend\.venv\Scripts\python.exe -m pytest model_comparisons/weather_code_experiment/tests -q --noconftest -p no:cacheprovider
```

**Đã chạy xong:** trainer cố ý từ chối ghi đè run có manifest. Muốn nghiên cứu lặp mới phải dùng workspace/output mới;
không xóa model để chạy lại hoặc thay production. Không dùng Test để đổi recipe sau khi đã xem kết quả.

Thiết lập môi trường notebook trên bản sao mới (không cần chạy lại trên workspace hiện tại):

```powershell
& .\seasonal_disease_backend\.venv\Scripts\python.exe -m venv --system-site-packages model_comparisons/weather_code_experiment/.runtime
& .\model_comparisons\weather_code_experiment\.runtime\Scripts\python.exe -m pip install matplotlib nbclient ipykernel
& .\model_comparisons\weather_code_experiment\.runtime\Scripts\python.exe .\model_comparisons\weather_code_experiment\scripts\setup_notebook_environment.py
& .\model_comparisons\weather_code_experiment\.runtime\Scripts\python.exe -m ipykernel install --prefix model_comparisons/weather_code_experiment/.runtime --name weather-code-experiment --display-name 'Weather Code Experiment (isolated)'
& .\model_comparisons\weather_code_experiment\.runtime\Scripts\python.exe .\model_comparisons\weather_code_experiment\scripts\execute_notebooks.py
```

Dependency versions của lần chạy nằm trong `results/audit/notebook_environment.txt`; training versions trong audit/recipe.
Kernel spec chỉ nằm dưới `.runtime/share/jupyter`, không cài user-global kernel.
Venv con không tự kế thừa site-packages của một venv cha: script setup tạo `.pth`
chỉ trong `.runtime`, trỏ read-only tới packages khoa học đang dùng cho training.
Không có pip install hoặc thay file trong `.venv` Backend. Điều này cũng giữ phiên bản
NumPy/Pandas/LightGBM của training khi notebook đọc và kiểm chứng kết quả.

## Khoa học và an toàn

Test lịch sử đã xem trước, không phải holdout mới. Một seed; H14 query chồng lấn, phụ thuộc theo ngày.
Không khẳng định statistical significance hoặc tự áp dụng model mới. Count là số lượt ghi nhận bệnh viện,
không phải xác suất mắc bệnh cá nhân. Binary score không được quảng bá là xác suất bệnh cá nhân đã hiệu chuẩn.
Không đổi H14, không thêm hospital-history features, không đọc Eureka, không mở DB/Frontend/Backend demo.
Không commit/push/stage; local ignore bảo vệ `.runtime`, model và prediction arrays.

Tài liệu technical: [LightGBM categorical support](https://lightgbm.readthedocs.io/en/latest/Advanced-Topics.html#categorical-feature-support).

## Di chuyển workspace (04/11/2026)
Đã chuyển nguyên vẹn, không retrain hoặc đổi kết luận khoa học. Runtime Python và kernel được kiểm tra tại vị trí mới. Dùng `python.exe -m pip` / `-m ipykernel` thay cho console launcher `.exe` có thể còn nhúng đường dẫn cũ. `pyvenv.cfg` giữ nguyên provenance lệnh tạo môi trường.
