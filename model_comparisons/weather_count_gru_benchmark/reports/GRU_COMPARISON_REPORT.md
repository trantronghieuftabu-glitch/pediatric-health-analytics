# GRU 7 ngày cho Weather AI Count V2 — so sánh hồi cứu

Ngày **06/11/2026**. **PASS_WITH_FINDINGS**. Module nghiên cứu offline, không tích hợp production.

## GRU làm gì?

GRU đọc chuỗi từ ngày cũ đến mới, dùng trạng thái ẩn để giữ thông tin của những ngày trước. Thí nghiệm này dùng **một mạng chia sẻ** bộ mã hóa thời tiết cho **221 đầu ra**, mỗi đầu ra là số lượt bệnh viện kỳ vọng trong H14, không phải xác suất mắc bệnh cá nhân. Ba thuật toán cây trước dùng 221 model độc lập mỗi thuật toán. Xem [GRU PyTorch 2.10](https://docs.pytorch.org/docs/2.10/generated/torch.nn.GRU.html).

## Dữ liệu và cửa sổ

Đọc cùng raw hourly M2 `weather_disease_ai_count_v2/data/raw/weather/weather_hcm_history.csv`. Tái sử dụng trực tiếp hàm frozen `read_weather_hourly`, `build_daily_weather`, `build_weather_features`; không tạo pipeline weather khác hoặc tải dataset mới. Có 1.581 ngày đủ 24 giờ/ngày. Chuỗi thật **D−6..D**, không reshape giả vector 45 features, không có D+1..D+13.

13 biến/ngày theo thứ tự đã audit:

`weather_code_current, temperature_mean_current, temperature_max_current, temperature_min_current, humidity_mean_current, humidity_max_current, humidity_min_current, wind_speed_mean_current, wind_speed_max_current, precipitation_sum_current, rain_sum_current, wind_gust_max_current, rain_day_current`

Daily gồm nhiệt độ/độ ẩm mean/max/min, gió mean/max, lượng mưa tổng, gust max, ngày có mưa và weather code mode (hòa lấy mã nhỏ hơn), rounding theo M2. Có kiểm thử độc lập từ raw hourly cho mọi ngày và đối chiếu với current features ở toàn bộ context M2.

Static tại D: age_group, gender, month, season, day_of_year_sin/cos. Ba categorical dùng embedding; month/sin/cos là numeric. Weather Code vẫn là số. Không có history encounters trong input.

| Split | Context | Weather tensor | Target |
|---|---:|---|---|
| Train | 12864 | [12864,7,13] | [12864,221] |
| Validation | 2748 | [2748,7,13] | [2748,221] |
| Test | 2772 | [2772,7,13] | [2772,221] |

Cùng canonical IDs/thứ tự và target H14 **D..D+13**. Dùng `poisson_bench.dataset.shared.M2Dataset`, không copy-paste loader nhãn. Split và purge 13 ngày giữ nguyên; không đổi chính sách sparse-positive/missing-valid-pair=0 của M2. Giữ **40 ngày coverage bệnh viện chưa xác định**, không khẳng định đó là zero thật. Không mở workbook bệnh nhân.

Scaler z-score fit trên toàn bộ timestep của Train context (ngày lặp giữa các cửa sổ được giữ theo trọng số context). Mapping và target mean khởi tạo bias chỉ từ Train. **Không refit scaler trên Validation/Test**, kể cả khi final refit Train+Validation. Manifest/hash tại `data/shared/`; không lưu bản sao raw bệnh nhân.

**So sánh cùng nguồn, nhãn, IDs và split; không phải ablation chỉ thay thuật toán.** GRU giữ thứ tự và giá trị từng ngày, gồm weather code của 7 ngày; M2 chỉ có code tại D và các thống kê tổng hợp 3D/7D. GRU còn chia sẻ tham số giữa bệnh. Vì vậy chênh lệch không được quy hoàn toàn cho riêng kiến trúc GRU.

## Kiến trúc và protocol đã khóa

Seed 42, CPU 4 threads; device CPU để kiểm soát tài nguyên, không dùng môi trường production. PyTorch 2.10.0.

- GRU một tầng, unidirectional, hidden 32 hoặc 64; không Attention/Transformer/LSTM/ensemble.
- Embedding tuổi/giới/mùa 4/2/2 chiều + 3 numeric → dense 16.
- Ghép hidden GRU + static → dense 64, ReLU, dropout 0.1 → 221 đầu ra.
- **Softplus + 1e-06** cho Poisson mean dương, không phải raw log-score. Bias ban đầu từ Train mean với floor 0.001.
- AdamW, lr 0.001, weight decay 0.0001, batch 256, gradient clip 1.0.
- Tối đa 100 epoch, patience 12, chọn epoch theo Validation NDCG@5 (tolerance 1e−6, hòa xét MAE). Hai trial được khai báo trước; không chọn seed/config sau Test.
- Loss `PoissonNLLLoss(log_input=False, full=False)`: mean λ−y·log(λ+eps), bỏ hằng log(y!), nên loss có thể âm. Không nhầm với mean Poisson deviance. [Loss docs](https://docs.pytorch.org/docs/2.10/generated/torch.nn.PoissonNLLLoss.html).
- Sau selection, mạng mới seed 42 refit Train+Validation đúng best epoch đã khóa, không early stopping lại. Epoch checkpoints lưu riêng, không ghi đè; resume khôi phục optimizer, RNG và shuffle theo epoch.

## Validation — dùng để chọn

| trial | parameters | best_epoch | epochs_ran | NDCG@5 | MAE | seconds |
| --- | --- | --- | --- | --- | --- | --- |
| gru_h32 | 22237 | 12 | 24 | 0.648429 | 0.683907 | 14.667347 |
| gru_h64 | 34941 | 70 | 82 | 0.691757 | 0.698395 | 60.378897 |

Chọn **gru_h64**, best epoch **70** trước Test. Tại epoch đó: Train Poisson NLL không hằng=-1.069476, Validation NLL=-0.789715. Validation trong bảng là model Train-only; không báo Validation in-sample sau refit như holdout.

## Test — kiểm tra hồi cứu bổ sung

Tái sử dụng trực tiếp `poisson_bench.evaluation.metrics.evaluate`: gain tuyến tính actual count, discount log2, stable tie theo thứ tự 221 IDs. Query all-zero loại khỏi NDCG/Recall, Precision tính cả all-zero; MAE/RMSE/deviance tính mọi pair. Prediction floor trong metric deviance giống benchmark cũ. Không dùng định nghĩa evaluator mới.

| algorithm | Validation_NDCG@5 | NDCG@5 | MAE | RMSE | Precision@5 | Recall@5 | Mean_Poisson_Deviance |
| --- | --- | --- | --- | --- | --- | --- | --- |
| lightgbm | 0.744270 | 0.767313 | 0.549795 | 2.518806 | 0.743434 | 0.096709 | 0.760538 |
| xgboost | 0.727851 | 0.757218 | 0.545561 | 2.462388 | 0.728139 | 0.091252 | 0.755263 |
| catboost | 0.714416 | 0.753644 | 0.573940 | 2.801007 | 0.729004 | 0.091207 | 0.944939 |
| multioutput_gru | 0.691757 | 0.705558 | 0.723454 | 3.943417 | 0.723304 | 0.096067 | 2.086954 |

Test có 2310 query ranking hợp lệ và 462 query all-zero, giống ba thuật toán cũ. Kiểm tra actual matrix, query/disease IDs và tái tính metrics từ ba archive cũ đều khớp. Không retrain LightGBM/XGBoost/CatBoost. Test chỉ mở sau khi final refit xong và khóa lựa chọn; không train/tune lại sau Test.

Normalized predictions NPZ/CSV.gz tại `artifacts/runs/full_v1/predictions/`, có query_id, disease_group_id, actual_count_h14, predicted_count_h14, model, split. Các CSV/JSON ở `reports/` phục vụ luận văn; không có dữ liệu nhận dạng bệnh nhân.

## Theo nhóm bệnh và chi phí

So với LightGBM, GRU giảm MAE ở **53** nhóm, tăng ở **168**, hòa 0. Báo đủ 221 nhóm trong `per_disease_vs_LightGBM.csv`, không loại nhóm kém hoặc chỉ chọn ví dụ đẹp. Biểu đồ thời gian dùng cố định nhóm 169/cohort C00, không chọn theo sai số. Đếm số nhóm cải thiện không thay thế chỉ số chính NDCG@5.

| phase | seconds | epochs |
| --- | --- | --- |
| gru_h32 selection | 14.667347 | 24 |
| gru_h64 selection | 60.378897 | 82 |
| final Train+Validation refit | 50.968570 | 70 |

Thời gian selection gồm train + Validation inference/metric mỗi epoch, chưa gồm ghi checkpoint. Refit timer đo training; Test load+inference 0.039026 giây cho toàn bộ 2.772 context. Không coi đây là online latency tối ưu. CPU budget nhỏ và tuning hai trial không chứng minh optimum của deep learning.

| run | scope | candidate_networks | final_refit_networks | epoch_checkpoints |
| --- | --- | --- | --- | --- |
| full_v1 | full | 2 | 1 | 176 |
| smoke_v1 | smoke | 2 | 1 | 9 |

Full experiment huấn luyện **2 mạng candidate + 1 mạng final refit**, mỗi mạng có 221 outputs; checkpoint theo epoch không phải 221 mạng riêng. Smoke và unit fits là kiểm chứng kỹ thuật riêng, không trộn vào kết quả full. Repeated-seed và resume tests PASS không chứng minh ổn định qua nhiều seed hoặc giữa CPU/GPU. [Giới hạn tái lập PyTorch](https://docs.pytorch.org/docs/2.10/notes/randomness.html).

## Kết luận và giới hạn

**Tiếp tục giữ LightGBM M2. GRU chưa vượt LightGBM theo chỉ số chính trên Validation; không có cơ sở thay model hiện hành.** Kết quả âm là phát hiện nghiên cứu hợp lệ; không tuyên bố GRU tốt hơn vì là Deep Learning. Chênh lệch Test chỉ mô tả, không đổi lựa chọn và không công bố ý nghĩa thống kê từ một seed.

1. Test lịch sử đã được xem ở các nghiên cứu trước: đây là kiểm tra hồi cứu bổ sung, không phải holdout hoàn toàn mới.
2. Weather historical dùng toàn D trong khi target cũng bắt đầu D. Không có issued-at để chứng minh khả dụng ở đầu ngày; runtime forecast có distribution shift. Không chứng nhận hiệu quả dự báo prospective từ kết quả này.
3. Nguồn endpoint/model weather gốc còn UNKNOWN; dữ liệu chủ yếu bệnh viện/TP.HCM, không có validation ngoài vùng hoặc dữ liệu mới để chứng minh tổng quát hóa tương lai. Xem [weather audit](../../weather_history_audit/REPORT.md).
4. H14 chồng lấp, context/bệnh phụ thuộc; 40 ngày coverage chưa xác định được giữ theo contract M2. Count không phải số trẻ duy nhất, incidence hay xác suất cá nhân.
5. Một seed và tối đa hai cấu hình nhỏ. Loss đa đầu ra chia sẻ tham số có thể ưu tiên bệnh có count lớn; không tự thêm reweighting hoặc tuning sau khi xem Test.

## Bằng chứng và safety

Tests/logs/provenance trong `reports/audit/`; kết quả tổng hợp tại `completion.json`, hash preservation tại `safety_closure.json`. Chỉ tạo file trong module GRU. Không sửa production, DB, .env, flags, eligibility, M2/V3/M3 hoặc benchmark Poisson; không mở/dừng app server.

**COMMIT=NO · PUSH=NO · STAGE=NO. Không triển khai GRU, không thay LightGBM.**
