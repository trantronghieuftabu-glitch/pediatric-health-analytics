# LSTM Weather Count H14 — benchmark độc lập

So sánh LSTM với GRU, LightGBM, XGBoost và CatBoost trên nguồn M2. **Không tích hợp production, không thay model hiện hành.** Kết quả ở [reports/LSTM_COMPARISON_REPORT.md](reports/LSTM_COMPARISON_REPORT.md).

## Cách tái sử dụng

- `dataset.py` import loader/window/partition/preprocessor GRU. Không tạo lại daily weather, labels, split hoặc scaler. `data/shared/manifest.json` là reference manifest với hash nguồn.
- LSTM và GRU cùng tensor `[N,7,13]`, static sáu ý nghĩa tại D, target `[N,221]`, canonical IDs và Train/Validation/Test 12.864/2.748/2.772, purge 13 ngày.
- Dùng nguyên scaler/mappings đã fit Train của GRU; không refit trên Validation/Test hoặc lúc Train+Validation final fit.
- `model.py` kế thừa static/head/Softplus/Train-bias từ `CountGRU`, thay temporal encoder bằng adapter `nn.LSTM` một tầng, một chiều. Adapter lấy **h**, không lấy nhầm cell state **c**. GRU tạm do initializer cha tạo ra được thay trước optimizer/fit; mạng thực không còn layer GRU. Không nạp weights đã học của GRU.
- `training.py` dùng một engine selection/final stage, import trực tiếp hàm GRU `train_epoch`, `tensor_data`, `validate_training_parts`, `better`. Dùng nguyên seed/loss/predict/checkpoint reader. Không copy toàn bộ workflow GRU và không monkeypatch globals module cũ.
- `evaluation.py` import evaluator GRU → evaluator Poisson; chỉ projection/write artifacts là LSTM-local.
- Test gate/storage/recipe/source hashes là của LSTM, không giả family GRU hoặc ghi vào thư mục cũ. Bốn benchmark cũ chỉ được đọc, không train lại.

## Cấu trúc

```text
configs/experiment.json     kế thừa config GRU, chỉ thay family/tên hai trial
data/shared/manifest.json   tham chiếu dataset/preprocessor/source bằng hash
src/lstm_bench/
  common.py                write boundary và protocol
  dataset.py               read-only GRU adapter + LSTM Test gate
  model.py                 LSTM temporal encoder trên backbone chung
  training.py              một engine checkpoint/resume cho hai stage
  evaluation.py            evaluator chung + normalized predictions
  runner.py                chuẩn bị/smoke/full/khóa/refit/Test
  report.py                báo cáo, CSV và PNG/SVG từ saved artifacts
  safety.py                preservation của working tree/artifacts có trước
tests/                     parity, numerical, isolation, resume và safety
artifacts/runs/            checkpoint từng epoch, predictions, locks (ignored)
reports/                   báo cáo tiếng Việt, CSV/JSON, figures và evidence
run.py                     entry point Windows
requirements.txt           tham chiếu pinned requirements GRU; runtime mới riêng
```

## Chạy Windows / Anaconda PowerShell Prompt

```powershell
cd "D:\OS_C\Bài học trên trường\DoAnTotNghiep\Du_doan_benh_cho_tre\model_comparisons\weather_count_lstm_benchmark"
$env:PYTHONIOENCODING='utf-8'
$env:PYTHONDONTWRITEBYTECODE='1'
$env:PIP_CACHE_DIR="$PWD\.cache\pip"

# Chỉ tạo nếu chưa có .runtime. Không cài package vào môi trường GRU/Backend.
& ..\weather_count_gru_benchmark\.runtime\Scripts\python.exe -m venv .runtime
.\.runtime\Scripts\python.exe -m pip install --only-binary=:all: -r requirements.txt
.\.runtime\Scripts\python.exe -m pip check

.\.runtime\Scripts\python.exe run.py prepare
.\.runtime\Scripts\python.exe -m pytest tests -q -p no:cacheprovider
.\.runtime\Scripts\python.exe run.py smoke --run smoke_v1
.\.runtime\Scripts\python.exe run.py full --run full_v1
.\.runtime\Scripts\python.exe run.py evaluate --run full_v1
.\.runtime\Scripts\python.exe run.py report --run full_v1
```

Trong Anaconda Prompt (`cmd.exe`), chạy cùng executable/lệnh Python; dùng cú pháp môi trường tương ứng shell. Runtime mới dùng Python 3.14.5, pinned PyTorch 2.10.0 và các dependency giống GRU. Freeze thực tế ở `reports/audit/`.

Không chạy lại lệnh tạo artifact trên run hoàn tất. Tất cả checkpoint/JSON/CSV/report dùng exclusive creation. Nếu bị gián đoạn và đã xác nhận tiến trình cũ dừng:

```powershell
.\.runtime\Scripts\python.exe run.py resume --run full_v1
```

Resume kiểm tra config/recipe/source/data hashes, khôi phục optimizer/model/RNG và shuffle theo epoch; không ghi đè checkpoint cũ. Không resume run đã có final lock, không chạy thêm training sau khi Test đã mở. Không xóa/bỏ lock hoặc đổi run để chọn lại theo Test. Chỉ phân tích saved predictions sau Test.

`run.py safety` sử dụng snapshot của working tree trước task này; workspace tái lập khác cần baseline riêng. Không copy venv Windows sang máy khác.

## Protocol và giới hạn

Hai cấu hình h32/h64, seed 42, CPU 4 threads, AdamW lr 0,001/weight decay 0,0001, batch 256, gradient clip 1,0, max 100 epoch/patience 12; head 64/dropout 0,1. Config kế thừa GRU trực tiếp, không đổi hyperparameter theo Test.

Chọn epoch/config bằng Validation NDCG@5, refit mạng mới Train+Validation đúng best epoch đã khóa, không early stopping lại; scaler vẫn Train-only. Softplus+1e−6 trả expected count dương; loss Poisson bỏ hằng log-factorial có thể âm, khác deviance.

Evaluator giữ gain tuyến tính count, stable disease tie order; all-zero queries loại khỏi NDCG/Recall, Precision tính cả all-zero. Normalized predictions gồm `query_id,disease_group_id,actual_count_h14,predicted_count_h14,model,split`.

So LSTM/GRU dùng cùng biểu diễn, nhưng LSTM nhiều tham số hơn tại cùng hidden size. So với cây còn khác biểu diễn sequence/aggregate và chia sẻ tham số. Một seed/hai cấu hình không chứng minh tính ưu việt phổ quát.

Giữ 40 ngày coverage chưa rõ theo M2. Test lịch sử đã được xem, đây là kiểm tra hồi cứu bổ sung. Weather toàn D khác forecast runtime/as-of, nguồn endpoint/model lịch sử còn UNKNOWN; không chứng nhận dự báo đầu D hoặc tổng quát hóa ngoài TP.HCM. Count không phải xác suất cá nhân.

Network bị chặn khi computation; chỉ cài dependencies qua mạng. Không sửa production, DB, `.env`, M2/M3/V3, GRU/Poisson, raw data, flags hoặc eligibility. Không mở/dừng app server.

**COMMIT=NO · PUSH=NO · STAGE=NO. Dừng sau benchmark LSTM.**

Tham khảo chính thức: [LSTM](https://docs.pytorch.org/docs/2.10/generated/torch.nn.LSTM.html), [GRU](https://docs.pytorch.org/docs/2.10/generated/torch.nn.GRU.html), [reproducibility](https://docs.pytorch.org/docs/2.10/notes/randomness.html).
