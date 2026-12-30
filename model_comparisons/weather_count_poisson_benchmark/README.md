# Benchmark ba thuật toán Poisson cho Weather AI Count V2 (M2)

Module nghiên cứu độc lập, ngày **06/11/2026**. Không được production import; không thay M2 đang dùng, không triển khai cho Parent.

Kết quả: [reports/COMPARISON_REPORT.md](reports/COMPARISON_REPORT.md). Số liệu CSV/JSON và figures dành cho luận văn nằm trong `reports/`; checkpoints/prediction artifacts ignored trong `artifacts/`.

## Phạm vi và dataset chung

- Đúng **45 features M2**, cùng thứ tự, 221 disease group IDs, count H14 **D..D+13**.
- Giữ Weather Code Numerical; chỉ age_group, gender, season là categorical. Không thêm history encounters/M3 hoặc dữ liệu mới.
- **12.864 Train / 2.748 Validation / 2.772 Test**, split thời gian và purge13 ngày không đổi.
- Một `M2Dataset` adapter tham chiếu artifacts/hash/schema/split gốc tại `weather_disease_ai_count_v2/`; không tạo ba pipeline weather hoặc copy workbook bệnh nhân.
- Giữ đúng sparse-positive target contract M2: absent pair chỉ là0 trong universe hợp lệ, không biến NaN/unknown identity thành0. Giữ40 ngày coverage bệnh viện chưa xác định theo chính sách M2, không áp dụng exclusion của nghiên cứu M3.
- Khi training, CSV features/targets được lọc query IDs **trước pandas parsing**; không parse Test rows. Test có lock boundary riêng.

## Cấu trúc

```text
configs/                  common protocol,2 trials/algorithm
data/shared/              reference manifest/schema/hash/mapping,Train support
src/poisson_bench/
  common.py               paths,write guard,versions,network guard
  dataset/shared.py       one validated M2 adapter
  models/                 base interface + lightgbm/xgboost/catboost adapters
  evaluation/metrics.py   one evaluator for all three
  runner/                 select→lock→refit→Test,report,safety
artifacts/runs/           immutable native models,predictions,locks (ignored)
reports/                  Vietnamese report,CSV,figures,audit evidence
tests/                    data/metric failure cases and three-model integration
run.py                    Windows entry point
requirements.txt          experiment-only packages
```

Namespace `src/poisson_bench/` tránh xung đột các package `src`/`models` sẵn có của project; bên trong vẫn tách dataset/models/evaluation/runner. Không import app.main, DB hoặc Backend services.

## Protocol so sánh

- Seed42, CPU4 threads/model, max1000 vòng, patience50, hai trial depth4/depth6 cho từng algorithm. Không chạy ba thuật toán full song song.
- Từng model dừng theo **MAE ở expected-count scale**, sau đó chọn global trial bằng **Validation NDCG@5** (hòa: MAE thấp hơn, rồi trial name).
- Khóa trial và iteration từng bệnh trước Test; refit Train+Validation, không early stopping lần nữa. Chỉ mở Test sau đủ663 final models. Lựa chọn algorithm bằng Validation giữ nguyên sau Test.
- LightGBM depth4/leaves15 là đúng hyperparameters M2, kiểm tra validation predictions và best_iteration khớp gốc. Trial depth6/leaves31 là cơ hội tuning thứ hai.
- XGBoost native categorical dùng pandas categories cố định theo Train, hist CPU, `count:poisson`; UBJSON giữ category metadata.
- CatBoost dùng raw category strings, Plain/has_time; vì cardinality6/2/2, final config dùng native one-hot threshold10. Giữ45 input columns và cùng thông tin. Pilot CTR trước đó giữ riêng ở `smoke_v1` và `configs/catboost.json`; final config là `catboost_low_cardinality.json`, được chốt từ cardinality/resource profiling trước full, không từ Test.
- CatBoost predict **Exponent**. Builtin MAE của Poisson có thể đánh giá raw log-score: module có probe và custom `CountScaleMAE` lấy `exp(raw)` trước MAE. Numba chỉ tăng tốc callback này, không đổi công thức/model.

Ngân sách hai trial không chứng minh optimum cho từng thư viện; native categorical, tree geometry và regularization không có ý nghĩa hoàn toàn giống nhau dù dùng cùng dữ liệu.

## Cài và chạy trên Windows / Anaconda

Chạy trong thư mục module, chỉ cho workspace mới chưa có artifact hoàn tất:

```powershell
cd "D:\OS_C\Bài học trên trường\DoAnTotNghiep\Du_doan_benh_cho_tre\model_comparisons\weather_count_poisson_benchmark"
$env:PYTHONIOENCODING='utf-8'
$env:PYTHONDONTWRITEBYTECODE='1'
$env:PIP_CACHE_DIR="$PWD\.cache\pip"

# Chỉ tạo nếu .runtime chưa tồn tại; không dùng pip môi trường Backend.
& ..\..\seasonal_disease_backend\.venv\Scripts\python.exe -m venv .runtime
.\.runtime\Scripts\python.exe -m pip install --only-binary=:all: -r requirements.txt
.\.runtime\Scripts\python.exe -m pip check

.\.runtime\Scripts\python.exe run.py prepare
.\.runtime\Scripts\python.exe run.py smoke --run smoke_final_encoding
.\.runtime\Scripts\python.exe run.py stability --run smoke_final_encoding
.\.runtime\Scripts\python.exe -m pytest tests -q -p no:cacheprovider
.\.runtime\Scripts\python.exe run.py full --run full_v1
.\.runtime\Scripts\python.exe run.py evaluate --run full_v1
.\.runtime\Scripts\python.exe run.py report --run full_v1
.\.runtime\Scripts\python.exe run.py safety
```

Runtime đã dùng Python3.14.5; các phiên bản NumPy/pandas/LightGBM khớp M2. Exact environment freeze: `reports/audit/requirements_final_frozen.txt`. pip/Numba/Matplotlib caches đều đặt trong module. Không cài package vào production environment.

**Không chạy lại các lệnh tạo artifact trên run đã hoàn tất.** Scripts từ chối ghi đè manifest, model, prediction hoặc report. Sau khi Test đã mở, benchmark từ chối training/tuning khoa học tiếp, kể cả run ID mới; chỉ phân tích kết quả đã lưu. Muốn lặp độc lập trong nhiệm vụ sau cần workspace nghiên cứu mới, không xóa/bỏ lock để chọn lại theo Test. Không copy venv Windows sang chỗ mới; tạo runtime riêng khi cần tái lập.

Có thể đọc CSV/JSON và figures để làm luận văn mà không chạy lại training. Chạy `report` không train hoặc đọc lại original Test; chỉ dùng saved predictions.

Nếu tiến trình bị gián đoạn **sau selection lock, trước Test**, `run.py resume-final --run full_v1` xác minh hash/config/source khoa học và checkpoint trước khi chỉ refit các file còn thiếu. Không ghi đè checkpoint hiện có. Từ chối recovery sau khi Test đã mở; timer lịch sử không kịp lưu được để NULL. Lần chạy hiện tại đã cần recovery này; nguyên nhân tiến trình biến mất không xác định, không có traceback. Không gọi recovery khi tiến trình gốc còn chạy.

## Metrics và output

NDCG@5: gain tuyến tính actual count, discount `1/log2(rank+1)`, stable disease order. Query all-zero bị loại khỏi NDCG/Recall (ghi số lượng), không gán NDCG0 giả. Precision@5 dùng actual>0 và tính cả all-zero queries; không nhầm với Top5-overlap hoặc count-capture.

MAE/RMSE/deviance tính trên mọi query×221. Output NPZ giữ identity/order; CSV.gz chuẩn hóa có:

`query_id, disease_group_id, actual_count_h14, predicted_count_h14, model, split`.

Normalized Test output của từng algorithm ở `artifacts/runs/full_v1/predictions/`; Validation trial predictions cũng lưu NPZ. `M2_original_reference` trong report là archive gốc được kiểm tra IDs/actual, không phải một model family thứ tư train lại.

## Giới hạn và safety

- Weather lịch sử toàn D và forecast runtime khác về as-of/provider; endpoint/model gốc vẫn UNKNOWN theo [weather audit](../weather_history_audit/REPORT.md).
- Dữ liệu chủ yếu bệnh viện/TP.HCM; không chứng nhận dự báo đầu ngày hoặc ngoài vùng. Count không phải xác suất cá nhân, số trẻ duy nhất hoặc incidence cộng đồng.
- Giữ40 ngày coverage chưa xác định; Test lịch sử đã dùng, một seed, H14 overlaps. Same-seed repeatability không phải external validation hay ý nghĩa thống kê.
- Network bị chặn trong computation; source/model/data hashes và Git state kiểm tra trước/sau. Không mở/dừng server; không sửa DB/.env/flags/eligibility/Frontend/Backend hoặc nghiên cứu cũ.
- Artifacts và runtime ignored; không stage dữ liệu, model hoặc secrets. **COMMIT/PUSH/STAGE=NO.**

Tài liệu chính thức tham khảo: [LightGBM Poisson](https://lightgbm.readthedocs.io/en/stable/Parameters.html), [XGBoost Poisson](https://xgboost.readthedocs.io/en/stable/parameter.html), [XGBoost categorical](https://xgboost.readthedocs.io/en/stable/tutorials/categorical.html), [CatBoost Poisson](https://catboost.ai/docs/en/concepts/loss-functions-regression), [CatBoost custom metric](https://catboost.ai/docs/en/concepts/python-usages-examples).
