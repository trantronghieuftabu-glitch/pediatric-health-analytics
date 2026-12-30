# TCN Weather Count H14 — nghiên cứu độc lập

TCN causal dùng **hai Conv1d**, kernel3, dilation1/2, padding quá khứ2/4, receptive field **7 ngày**. Một mạng dự đoán 221 expected counts H14 D..D+13, không phải xác suất cá nhân. Không triển khai vào Parent/Admin và không thay LightGBM M2.

Kết quả: [reports/TCN_COMPARISON_REPORT.md](reports/TCN_COMPARISON_REPORT.md). CSV/JSON và PNG/SVG ở `reports/`; native checkpoints/predictions ở `artifacts/` (ignored).

## Tái sử dụng và cấu trúc

`dataset.py` import GRU SequenceDataset/window/partition, LSTM preprocessing (tham chiếu nguyên scaler GRU Train-only). Không xây daily weather, labels, split hoặc scaler mới. `data/shared/manifest.json` chỉ tham chiếu nguồn, hashes, order, dimensions và split membership.

Weather `[N,7,13]` thật D−6..D, static sáu ý nghĩa tại D, targets `[N,221]`; cùng IDs, labels và 12.864/2.748/2.772 contexts, purge13 ngày. Weather Code Numerical, giữ40 ngày coverage chưa rõ theo M2. Không history encounters hoặc weather D+1..D+13.

`model.py` thay temporal encoder trên backbone static/head/Softplus/Train-bias GRU. Initializer cha tạo GRU tạm rồi thay trước optimizer/fit; mạng thực không có GRU/LSTM. Không dùng learned weights cũ. TCN có hai Conv/ReLU, không residual, không pooling/normalization trộn thời gian. `[B,T,F]` được transpose thành `[B,F,T]`, pad chỉ bên trái. Chỉ đọc timestep D.

`training.py` import nguyên hàm shared train_epoch, tensor_data, stopping/validation helpers, seed/loss/predict/checkpoint reader. Session và storage mới vì workflow cũ gắn model/path riêng; không copy cả GRU/LSTM, không sửa hoặc monkeypatch globals cũ. Evaluator import nguyên từ chuỗi LSTM→GRU→Poisson.

```text
configs/experiment.json    inherited GRU protocol + đúng tcn_c32/tcn_c64
data/shared/manifest.json  source hashes, feature/ID order, dimensions, membership
src/tcn_bench/
  common.py               TCN write boundary, protocol, offline guard
  dataset.py              canonical sequence adapter và Test gate riêng
  model.py                causal Conv1d encoder và shared backbone
  training.py             session state/checkpoint/resume
  evaluation.py           shared evaluator + normalized artifacts
  runner.py               prepare/smoke/select/lock/refit/Test
  report.py               báo cáo và biểu đồ từ saved outputs
  safety.py               content/Git preservation
tests/                    causality/RF, data parity, numerical, resume, safety
artifacts/runs/           epoch checkpoints, locks, NPZ/CSV predictions
reports/                  báo cáo tiếng Việt, CSV/JSON, figures và audit evidence
run.py                    entry point Windows
requirements.txt          pinned requirements tham chiếu GRU, runtime mới riêng
```

## Cài và chạy Windows / Anaconda PowerShell Prompt

```powershell
cd "D:\OS_C\Bài học trên trường\DoAnTotNghiep\Du_doan_benh_cho_tre\model_comparisons\weather_count_tcn_benchmark"
$env:PYTHONIOENCODING='utf-8'
$env:PYTHONDONTWRITEBYTECODE='1'
$env:PIP_CACHE_DIR="$PWD\.cache\pip"

# Chỉ tạo nếu .runtime chưa tồn tại; không cài package vào environment cũ.
& ..\weather_count_lstm_benchmark\.runtime\Scripts\python.exe -m venv .runtime
.\.runtime\Scripts\python.exe -m pip install --only-binary=:all: -r requirements.txt
.\.runtime\Scripts\python.exe -m pip check
.\.runtime\Scripts\python.exe run.py prepare
.\.runtime\Scripts\python.exe -m pytest tests -q -p no:cacheprovider
.\.runtime\Scripts\python.exe run.py smoke --run smoke_v1
.\.runtime\Scripts\python.exe run.py full --run full_v1
.\.runtime\Scripts\python.exe run.py evaluate --run full_v1
.\.runtime\Scripts\python.exe run.py report --run full_v1
```

Trong Anaconda Prompt `cmd.exe`, dùng cùng executable/lệnh Python và cú pháp env của shell đó. Runtime Python3.14.5/PyTorch2.10.0 mới riêng; exact freeze nằm trong audit. Không copy venv Windows sang máy khác.

Không chạy lại lệnh tạo artifact trên run đã hoàn tất. Outputs dùng exclusive creation, không ghi đè. Nếu gián đoạn và tiến trình cũ đã dừng:

```powershell
.\.runtime\Scripts\python.exe run.py resume --run full_v1
```

Resume kiểm tra config/source/data hashes và khôi phục model/optimizer/RNG, shuffle theo epoch. Không resume final run đã hoàn tất, không fit/tune sau Test; không bỏ lock hoặc đổi run để chọn lại theo Test. Sau Test chỉ phân tích predictions đã lưu. `run.py safety` sử dụng snapshot trước task này; workspace mới cần baseline riêng.

## Protocol và metrics

Đúng hai configurations32/64 channels, seed42, CPU4 threads, AdamW lr0,001/weight decay0,0001, batch256, clipping1,0, max100 epoch/patience12. Static encoder16, head64/ReLU/dropout0,1; outputs Softplus+1e−6. Chọn bằng Validation NDCG@5, tolerance1e−6/MAE tie-break như cũ. Fresh refit Train+Validation theo best epoch đã khóa; preprocessing vẫn Train-only.

Poisson NLL bỏ hằng log(y!) có thể âm; không nhầm với deviance. NDCG gain tuyến tính count, stable canonical tie-break; all-zero bỏ khỏi NDCG/Recall, Precision tính cả all-zero. CSV.gz chuẩn hóa gồm query_id, disease_group_id, actual_count_h14, predicted_count_h14, model, split. Năm model cũ chỉ đọc archive, không train lại.

## Giới hạn và safety

Causal convolution là tính chất nội bộ encoder, **không chứng minh forecast prospective**: weather historical toàn D khác forecast/as-of runtime; nguồn endpoint/model còn UNKNOWN, chủ yếu bệnh viện/TP.HCM,40 ngày coverage chưa rõ. Test lịch sử đã dùng nhiều lần. Một seed/hai cấu hình, H14 overlap, khác parameter/compute budgets; không claim ý nghĩa thống kê hoặc tổng quát hóa chỉ từ một lần chạy.

TCN/GRU/LSTM dùng cùng sequence, nhưng so với cây còn khác representation và parameter sharing. Không kết luận deep learning tốt hơn chỉ vì kiến trúc. Không mở thêm nghiên cứu khi hoàn tất.

Network bị chặn khi computation; chỉ cài dependencies qua mạng. Chỉ ghi trong TCN; không sửa production/DB/.env, flags/eligibility, M2/M3/V3, Poisson/GRU/LSTM hoặc raw data. Không mở/dừng app server.

**COMMIT=NO · PUSH=NO · STAGE=NO.**

Tham khảo: [Conv1d](https://docs.pytorch.org/docs/2.10/generated/torch.nn.Conv1d.html), [pad](https://docs.pytorch.org/docs/2.10/generated/torch.nn.functional.pad.html), [TCN paper](https://arxiv.org/abs/1803.01271).
