# LSTM Weather AI Count H14 — benchmark hồi cứu

Ngày **07/11/2026**. **PASS_WITH_FINDINGS**. Chỉ nghiên cứu offline, không thay M2 production.

## LSTM và GRU

LSTM đọc chuỗi theo thứ tự thời gian, giữ hidden state h và cell state c. Các cổng input/forget/output điều khiển thông tin vào, giữ lại và đưa ra. GRU dùng trạng thái ẩn với cổng reset/update; cả hai là mạng hồi quy, không tự bảo đảm tốt hơn cây. Thí nghiệm dùng h cuối để dự đoán, không nhầm c cuối với h. [LSTM PyTorch 2.10](https://docs.pytorch.org/docs/2.10/generated/torch.nn.LSTM.html), [GRU](https://docs.pytorch.org/docs/2.10/generated/torch.nn.GRU.html).

Đây là **một mạng multi-output với 221 đầu ra**, khác 221 model độc lập/thuật toán cây. Không Attention, Transformer, ensemble hoặc history encounters.

## Dữ liệu và tái sử dụng thật sự

Import read-only `gru_bench.dataset.SequenceDataset`, `make_windows`, `SequencePartition`, `TrainPreprocessor`. Không tái tạo weather, labels hoặc split. Train/Validation dùng trực tiếp loader GRU; Test có gate LSTM riêng rồi gọi canonical M2 loader, dùng chính hàm window/static của GRU. Không sửa globals hoặc khóa của benchmark cũ.

| Split | Context | Weather | Target |
|---|---:|---|---|
| Train | 12864 | [12864,7,13] | [12864,221] |
| Validation | 2748 | [2748,7,13] | [2748,221] |
| Test | 2772 | [2772,7,13] | [2772,221] |

Chuỗi **D−6..D**, cũ → mới. 13 daily features: `weather_code_current, temperature_mean_current, temperature_max_current, temperature_min_current, humidity_mean_current, humidity_max_current, humidity_min_current, wind_speed_mean_current, wind_speed_max_current, precipitation_sum_current, rain_sum_current, wind_gust_max_current, rain_day_current`. Static tại D: tuổi, giới, tháng, mùa, sin/cos thời điểm trong năm. Không weather D+1..D+13, không reshape giả 45 features thành chuỗi.

Tái sử dụng nguyên trạng **scaler và mappings đã fit trên 12.864 Train context của GRU**; hash kiểm tra và đối chiếu lại mean/scale/membership trong tests. Không fit preprocessing mới hoặc dùng Validation/Test để fit, kể cả lúc refit Train+Validation. Manifest mới chỉ tham chiếu artifacts nguồn bằng hash, không copy raw bệnh nhân.

Canonical 221 IDs/thứ tự, query IDs, target count **D..D+13**, temporal split và purge **13 ngày** giống M2/GRU. Giữ sparse-positive/missing-valid-pair=0 và **40 ngày coverage bệnh viện chưa xác định**; không gọi đó là zero thật đã xác minh. LSTM và GRU dùng cùng thông tin và biểu diễn. So với cây, vẫn khác biểu diễn daily sequence/aggregate và chia sẻ tham số; không quy mọi chênh lệch giữa RNN/cây cho riêng thuật toán.

## Kiến trúc và protocol

`CountLSTM` tái sử dụng backbone static/head/Softplus/Train-mean bias của `CountGRU`, chỉ thay encoder chuỗi bằng **nn.LSTM một tầng, một chiều**, hidden 32/64, không projection. Adapter lấy h từ `(h,c)` để giữ interface của backbone. GRU tạm được tạo khi gọi initializer cha rồi thay thế trước optimizer/fit; **không còn layer GRU trong mạng huấn luyện**. Với cùng seed và hidden size, khởi tạo embeddings/static/head khớp GRU; encoder LSTM có khởi tạo riêng theo seed. Không nạp weights đã học của GRU.

Static embeddings 4/2/2 + 3 numeric → dense 16; ghép hidden → dense 64/ReLU/dropout 0,1 → 221 **Softplus+1e−6** expected counts. Bias từ Train mean, floor 0,001. Output không phải raw log-score hoặc xác suất cá nhân.

| hidden_size | GRU_parameters | LSTM_parameters | additional_LSTM_parameters |
| --- | --- | --- | --- |
| 32 | 22237 | 23741 | 1504 |
| 64 | 34941 | 39997 | 5056 |

LSTM có nhiều tham số hơn GRU tại cùng hidden size; đây không phải so sánh parameter-matched. Tham số ngoài encoder giữ cùng kiến trúc.

Import **nguyên hàm GRU** `train_epoch`, `tensor_data`, `validate_training_parts`, `better`, `seed_everything`, `poisson_loss`, `predict`, `load_checkpoint`. Engine mới gộp selection/final stage và sở hữu đường dẫn/checkpoint LSTM riêng; không copy toàn bộ pipeline GRU, không sửa module cũ.

Hyperparameters kế thừa trực tiếp config GRU: seed 42, CPU 4 threads, AdamW lr 0,001, weight decay 0,0001, batch 256, gradient clip 1,0, max 100 epoch, patience 12. Poisson NLL `log_input=False`, bỏ hằng log(y!), có thể âm; không nhầm với deviance. Early stopping bằng Validation NDCG@5 (tolerance 1e−6; hòa xét MAE). Hai hidden sizes được khai báo trước. Refit mạng mới seed 42 trên Train+Validation đúng best epoch đã khóa, không early stopping lại, scaler vẫn Train-only.

Khác biệt protocol so với GRU: encoder và bộ quản lý stage/storage riêng; data, preprocessing, evaluator, optimizer update, stopping rule, budgets và seed giữ nguyên. LSTM CPU có thể dùng kernel khác GRU; không so thời gian như benchmark latency đã tối ưu. Runtime: `{'torch': '2.10.0', 'numpy': '2.3.5', 'pandas': '2.3.3', 'scipy': '1.18.1', 'scikit-learn': '1.8.0', 'matplotlib': '3.11.2'}`.

## Validation — dùng để chọn

| trial | parameters | best_epoch | epochs_ran | NDCG@5 | MAE | seconds |
| --- | --- | --- | --- | --- | --- | --- |
| lstm_h32 | 23741 | 99 | 100 | 0.693936 | 0.711740 | 42.284083 |
| lstm_h64 | 39997 | 59 | 71 | 0.703845 | 0.680232 | 34.316546 |

Chọn **lstm_h64**, best epoch **59**, trước Test. Validation là model Train-only, không lấy điểm in-sample sau refit để gọi là holdout. Curve NLL/MAE có thể chọn epoch khác; thí nghiệm giữ đúng NDCG@5 là tiêu chí chính đã khai báo.

## Test — hồi cứu bổ sung

Import evaluator `gru_bench.evaluation.evaluate` → `poisson_bench.evaluation.metrics.evaluate`. Gain tuyến tính actual H14 count, discount log2, stable canonical tie order. Query all-zero bỏ khỏi NDCG/Recall và đếm riêng; Precision tính cả all-zero. MAE/RMSE/deviance tính mọi pair. Không viết evaluator khác cho LSTM.

| algorithm | Validation_NDCG@5 | NDCG@5 | MAE | RMSE | Precision@5 | Recall@5 | Mean_Poisson_Deviance |
| --- | --- | --- | --- | --- | --- | --- | --- |
| lightgbm | 0.744270 | 0.767313 | 0.549795 | 2.518806 | 0.743434 | 0.096709 | 0.760538 |
| xgboost | 0.727851 | 0.757218 | 0.545561 | 2.462388 | 0.728139 | 0.091252 | 0.755263 |
| catboost | 0.714416 | 0.753644 | 0.573940 | 2.801007 | 0.729004 | 0.091207 | 0.944939 |
| multioutput_gru | 0.691757 | 0.705558 | 0.723454 | 3.943417 | 0.723304 | 0.096067 | 2.086954 |
| multioutput_lstm | 0.703845 | 0.731941 | 0.677098 | 3.595677 | 0.731962 | 0.097196 | 1.675099 |

Actual labels, query/disease IDs và metrics tính lại từ **bốn archive cũ đều khớp**. Không retrain model cũ. LSTM Test chỉ mở sau final refit; không đổi kiến trúc/seed/config sau Test. Đây là Test lịch sử đã được xem trong các nghiên cứu trước, không phải holdout hoàn toàn mới.

Normalized predictions NPZ/CSV.gz tại `artifacts/runs/full_v1/predictions/`: query_id, disease_group_id, actual_count_h14, predicted_count_h14, model, split. Mỗi thuật toán có 2.772×221 pair; 2.310 query có ranking relevance, 462 all-zero.

## Theo nhóm bệnh, thời gian và checkpoint

So với LightGBM: LSTM giảm MAE ở 53 nhóm, tăng ở 168, hòa 0. So với GRU: giảm 130, tăng 91, hòa 0. Xem đủ 221 nhóm trong `per_disease_comparison.csv`, support bands và danh sách tăng/giảm; không chỉ báo nhóm tốt. Ví dụ plot giữ cố định nhóm 169/cohort C00 như benchmark trước.

| stage | epochs | seconds |
| --- | --- | --- |
| lstm_h32 selection | 100 | 42.284083 |
| lstm_h64 selection | 71 | 34.316546 |
| final Train+Validation refit | 59 | 25.942401 |

Timer selection gồm train+Validation inference/evaluator, chưa gồm ghi checkpoint; final timer đo training. Test load+inference 0.029398 giây cho toàn bộ context, không phải online latency tối ưu.

| run | scope | candidate_networks | refit_networks | epoch_checkpoints |
| --- | --- | --- | --- | --- |
| full_v1 | full | 2 | 1 | 230 |
| smoke_v1 | smoke | 2 | 1 | 9 |

Full có **2 candidate networks +1 final refit network**, mỗi mạng 221 outputs. Epoch checkpoints là các trạng thái của những mạng đó, không phải model độc lập mới. Resume kiểm tra recipe/source/config và khôi phục model, optimizer, RNG, epoch-seeded shuffle. Test có controlled interruption rồi so toàn bộ weights ở epoch cuối với chạy liên tục; không ghi đè checkpoint cũ. Chỉ một seed; same-seed repeatability không chứng minh ổn định giữa seed/platform.

## Kết luận và giới hạn

**Giữ LightGBM M2: LSTM chưa vượt chỉ số chính trên Validation trong ngân sách đã khai báo.** Kết quả thấp hơn LightGBM vẫn là phát hiện hợp lệ. Không tuyên bố deep learning tốt hơn vì tên kiến trúc, không tuning tiếp theo Test và không triển khai LSTM.

1. Một seed, hai cấu hình nhỏ, không equal-parameter budget; không kết luận LSTM/GRU luôn tốt hoặc kém hơn trong mọi bài toán.
2. Historical weather chứa trọn D còn target cũng bắt đầu D. Không có issued-at để chứng nhận khả dụng đầu ngày; forecast runtime có distribution shift. Không khẳng định hiệu quả dự báo thực tế đầu D.
3. Nguồn endpoint/model weather lịch sử còn UNKNOWN, miền dữ liệu chủ yếu bệnh viện/TP.HCM; chưa có dữ liệu mới hoặc external validation ngoài vùng.
4. H14 chồng lấp, context/bệnh phụ thuộc, 40 ngày coverage chưa xác định giữ nguyên. Count không phải xác suất cá nhân, số trẻ duy nhất hoặc incidence cộng đồng.
5. Test lịch sử đã dùng; chênh lệch mô tả không tự tạo ý nghĩa thống kê. Mạng chia sẻ đầu ra và Poisson loss không reweight có thể ưu tiên các bệnh count lớn.

## Evidence và safety

Tests/logs/hash audit trong `reports/audit/`, tổng hợp `completion.json`, preservation `safety_closure.json`; exact environment freeze có trong audit. Chỉ tạo file trong module LSTM. Không sửa production/DB/.env, M2/M3/V3, GRU/Poisson, raw data, flags hoặc eligibility; không mở/dừng app server.

**COMMIT=NO · PUSH=NO · STAGE=NO. Dừng sau benchmark LSTM.**
