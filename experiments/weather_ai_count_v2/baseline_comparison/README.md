# Count V2 baseline comparison

Khu vực thực nghiệm duy nhất cho đối chứng năm bệnh demo. Không phải source
production, không đưa baseline vào runtime bundle/API và không retrain LightGBM.
Repo chưa có experiments riêng cho Count V2, nên dùng đúng đường dẫn được yêu cầu.

Từ repo root, dùng môi trường đã cài:

```powershell
$env:PYTHONDONTWRITEBYTECODE = '1'
$env:PYTHONIOENCODING = 'utf-8'
.\seasonal_disease_backend\.venv\Scripts\python.exe .\experiments\weather_ai_count_v2\baseline_comparison\run_comparison.py
```

Entrypoint từ chối ghi đè mọi output hiện hữu. Để tái lập sau khi đã có kết quả,
chọn một thư mục **mới ngoài repo**, ví dụ:

```powershell
.\seasonal_disease_backend\.venv\Scripts\python.exe .\experiments\weather_ai_count_v2\baseline_comparison\run_comparison.py --output-dir "$env:TEMP\count-baseline-repeat-20261022-01"
```

Không xóa lock/kết quả hoặc đổi alpha sau khi nhìn TEST. Cấu hình và code hashes
được lưu trước khi đọc TEST targets. Đầu vào là aggregate dataset Count V2 đã có,
không phải DB runtime. Script chặn kết nối DB/network và LightGBM training.

Baseline chỉ fit TRAIN. Ba alpha Poisson Regression được chọn trên VALIDATION.
LightGBM TRAIN-only đã lưu là đối chiếu cùng lượng dữ liệu; final model đã học
TRAIN+VALIDATION được báo cáo riêng và được xác minh byte-identical với runtime.
Việc thêm dòng TRAIN-only là để tránh gán lợi thế thêm dữ liệu của final cho thuật
toán. Không train thêm một LightGBM nào.

MAE/RMSE dùng prediction thực không làm tròn; Poisson deviance dùng floor1e−12
được khai báo cho mọi phương pháp và ghi số điểm floor trong CSV. TEST đã từng
được xem trong nghiên cứu cũ; kết quả mô tả, không phải final unseen holdout mới.

Đọc `REPORT.md`, `metrics.csv`, `summary.json`, `audit.json`, `protocol_lock.json`,
`safety_closure.json`; `comparison.png` và bản vector `comparison.svg` là cùng một
biểu đồ ba panel. Biểu đồ dùng React/Recharts/esbuild/Chrome đã cài, không cài thêm
package, không mở frontend/backend production. Bundle/profile/cache biểu đồ và
predictions NPZ ở thư mục temp riêng ngoài repo, đường dẫn ghi trong summary.

Tests (redirect pytest temp/cache ra ngoài repo):

```powershell
.\seasonal_disease_backend\.venv\Scripts\python.exe -m pytest .\experiments\weather_ai_count_v2\baseline_comparison\test_comparison.py .\weather_disease_ai_count_v2\tests\test_dataset_contract.py .\weather_disease_ai_count_v2\tests\test_phase2_final_artifacts.py -q -p no:cacheprovider --basetemp "$env:TEMP\count-baseline-tests-new"
```

Không có patient-level data, model baseline hoặc cache trong thư mục này. Không
stage/commit/push. Không đổi `.env`, flags, eligibility, database,45 features,H14,
Forecast hoặc Eureka. Các sửa đổi working tree trước task được giữ nguyên.

## Kết quả validation ngày 22/10/2026

39 tests PASS: baseline/metric checks, replay toàn bộ 20 dòng metric từ predictions,
kiểm tra protocol/hash/export chart và regression dataset/final LightGBM artifacts.
`git diff --check` PASS. Không fit lại sau TEST; không có convergence warning.

Đúng 13 file mới, tất cả dưới `experiments/weather_ai_count_v2/baseline_comparison/`:

```text
README.md
config.json
run_comparison.py
render_chart.mjs
test_comparison.py
protocol_lock.json
audit.json
metrics.csv
summary.json
comparison.png
comparison.svg
REPORT.md
safety_closure.json
```

REPORT.md có phần diễn giải biên tập sau khi xuất bảng, giữ mọi kết quả bất lợi;
metric, cấu hình, protocol lock và runner không thay đổi sau khi mở TEST. Chạy lại
script tái lập bảng/chỉ số/biểu đồ; không yêu cầu prose biên tập hoặc Chrome-generated
SVG IDs giống từng byte giữa các phiên bản môi trường.
