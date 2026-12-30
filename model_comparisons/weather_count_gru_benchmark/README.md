# GRU Weather Count H14 — nghiên cứu độc lập

Chuỗi thời tiết thật **D−6..D**, static tại D, **một mạng GRU đa đầu ra cho 221 nhóm bệnh**. Target là số lượt bệnh viện H14 D..D+13, không phải xác suất mắc bệnh cá nhân. Không tích hợp production và không thay LightGBM M2.

Kết quả tại [reports/GRU_COMPARISON_REPORT.md](reports/GRU_COMPARISON_REPORT.md); bảng số liệu và PNG/SVG ở `reports/`, checkpoint/predictions ở `artifacts/` (ignored).

## Dữ liệu và tái sử dụng

- Cùng M2 IDs, target, Train 12.864 / Validation 2.748 / Test 2.772, purge 13 ngày.
- Tái sử dụng **loader nhãn/split** `poisson_bench.dataset.shared.M2Dataset` và **evaluator** `poisson_bench.evaluation.metrics.evaluate` qua import chỉ đọc, không copy-paste hoặc sửa benchmark cũ.
- Dùng các hàm frozen tại `weather_disease_ai_count_v2/src/prepare_weather_data.py` và `build_features.py` để đọc hourly → 13 daily current features. Không reshape 45 cột thành chuỗi giả.
- Weather `[N,7,13]`; static có 6 ý nghĩa gốc, tách 3 category IDs và 3 numeric; target/prediction `[N,221]` đúng canonical order.
- Scaler z-score và categorical mappings fit Train only, giữ nguyên cả lúc refit Train+Validation. Không copy workbook bệnh nhân hoặc tải dataset mới.
- Giữ nguyên sparse-positive/zero contract M2 và 40 ngày coverage chưa xác định. Không coi thiếu bằng chứng là không có encounter thật.

**Khác biệt biểu diễn:** GRU giữ 13 giá trị cho từng ngày, gồm mã thời tiết các ngày trước, trong khi M2 dùng thống kê tổng hợp và code tại D. Đây là so sánh cùng nguồn/split/target, không phải thí nghiệm chỉ thay thuật toán với cùng ma trận đầu vào. GRU chia sẻ tham số giữa 221 bệnh; cây dùng model riêng cho mỗi bệnh.

## Cấu trúc

```text
configs/experiment.json     đúng hai cấu hình h32/h64, protocol khóa trước Test
data/shared/               reference manifest, Train-only preprocessor
src/gru_bench/
  dataset.py               daily windows và adapter M2
  model.py                 GRU, static embeddings, Poisson means/loss
  training.py              selection, early stopping, epoch checkpoints/refit
  evaluation.py            adapter evaluator chung và normalized predictions
  runner.py                orchestration và Test boundary
  report.py                chỉ đọc kết quả đã lưu
  safety.py                hash/Git preservation
  common.py                paths, exclusive writes, provenance, offline guard
tests/                     dataset, numerical, serialization, seed/resume contracts
artifacts/runs/            native epoch checkpoints, predictions, immutable locks
reports/                   báo cáo, CSV/JSON, figures, evidence
run.py                     entry point Windows
requirements.txt           môi trường nghiên cứu riêng
```

Namespace `gru_bench` tránh xung đột với source production và `poisson_bench`. Không tạo các thư mục/package rỗng chỉ để đủ sơ đồ.

## Cài đặt — PowerShell / Anaconda PowerShell Prompt

```powershell
cd "D:\OS_C\Bài học trên trường\DoAnTotNghiep\Du_doan_benh_cho_tre\model_comparisons\weather_count_gru_benchmark"
$env:PYTHONIOENCODING='utf-8'
$env:PYTHONDONTWRITEBYTECODE='1'
$env:PIP_CACHE_DIR="$PWD\.cache\pip"

# Chỉ tạo nếu .runtime chưa tồn tại; không cài package vào Backend/benchmark cũ.
& ..\weather_count_poisson_benchmark\.runtime\Scripts\python.exe -m venv .runtime
.\.runtime\Scripts\python.exe -m pip install --only-binary=:all: -r requirements.txt
.\.runtime\Scripts\python.exe -m pip check

.\.runtime\Scripts\python.exe run.py prepare
.\.runtime\Scripts\python.exe -m pytest tests -q -p no:cacheprovider
.\.runtime\Scripts\python.exe run.py smoke --run smoke_v1
.\.runtime\Scripts\python.exe run.py full --run full_v1
.\.runtime\Scripts\python.exe run.py evaluate --run full_v1
.\.runtime\Scripts\python.exe run.py report --run full_v1
```

Các lệnh Python cũng chạy trong Anaconda Prompt (`cmd.exe`) với cùng đường dẫn tương đối, bỏ tiền tố `&`/`.\` nếu shell yêu cầu. Không dùng `pip` toàn cục. Runtime thực nghiệm Python 3.14.5/PyTorch 2.10.0; exact freeze và log cài đặt nằm trong `reports/audit/`.

**Không chạy lại các lệnh tạo artifact trên run đã hoàn tất.** JSON/checkpoint/CSV/report dùng exclusive creation, không ghi đè. `prepare` tạo một manifest cố định. Run full dùng đúng hai cấu hình đã khai báo, seed 42, CPU tối đa 4 threads, max 100 epoch, patience 12.

Nếu tiến trình bị gián đoạn và chắc chắn tiến trình cũ đã dừng:

```powershell
.\.runtime\Scripts\python.exe run.py resume --run full_v1
```

Resume kiểm tra source/config/data hashes, khôi phục model/optimizer/RNG và tiếp tục epoch kế tiếp, không chọn lại theo Test. Không resume run đã có final lock. Sau khi Test đã mở, mọi training/tuning khoa học tiếp bị từ chối; chỉ dùng saved predictions để phân tích. Không bỏ lock, xóa hoặc đổi run để chọn lại theo Test.

`run.py safety` dành cho snapshot bảo vệ working tree đã được tạo trước task này; khi tái lập trong workspace mới cần snapshot riêng, không dùng baseline hash của máy khác. Không copy venv sang máy khác.

## Protocol và semantics

GRU một tầng h32/h64 → ghép static dense 16 → head dense 64/dropout 0,1 → Softplus+1e−6 cho 221 Poisson means. Bias khởi tạo từ Train target mean; không nạp model cũ.

Train-only candidates, Validation NDCG@5 early stopping/selection. Sau khóa lựa chọn, fresh seed 42 refit Train+Validation đúng best epoch, không early stopping lại; preprocessing vẫn Train-only. Test chỉ mở sau final refit. Không chọn lại seed, hyperparameter hay kiến trúc sau Test.

Loss Poisson bỏ hằng log-factorial có thể âm; không nhầm với mean Poisson deviance. NDCG dùng gain tuyến tính count, stable tie order, bỏ query all-zero khỏi NDCG/Recall và đếm riêng; Precision tính cả all-zero. Các model dùng chung evaluator, không đổi định nghĩa metric cho GRU.

Normalized predictions có `query_id,disease_group_id,actual_count_h14,predicted_count_h14,model,split`. Báo cáo so sánh chỉ đọc lại predictions/metrics cũ của LightGBM/XGBoost/CatBoost và kiểm tra actual/ID parity; không retrain chúng.

## Giới hạn và safety

- Test lịch sử đã dùng: GRU Test là kiểm tra hồi cứu bổ sung, không phải holdout mới.
- Historical weather toàn D khác forecast runtime/as-of; không chứng minh dự báo prospective đầu D. Nguồn endpoint/model lịch sử UNKNOWN và tính đại diện ngoài TP.HCM chưa được xác minh.
- H14 overlap, một seed, hai cấu hình nhỏ, 40 ngày coverage chưa xác định. Không suy ra xác suất cá nhân hoặc tính ưu việt phổ quát của deep learning.
- Network bị chặn trong computation; chỉ cài dependencies qua mạng. Caches/runtime/artifacts đều trong module riêng và ignored.
- Không thay production, DB, `.env`, flags, eligibility, model M2/V3/M3 hoặc benchmark trước. Không mở/dừng app server. Bảo toàn working tree có trước bằng hash và Git status.

**COMMIT=NO · PUSH=NO · STAGE=NO. Dừng sau benchmark GRU.**

Tài liệu chính thức: [GRU](https://docs.pytorch.org/docs/2.10/generated/torch.nn.GRU.html), [PoissonNLLLoss](https://docs.pytorch.org/docs/2.10/generated/torch.nn.PoissonNLLLoss.html), [reproducibility](https://docs.pytorch.org/docs/2.10/notes/randomness.html).
