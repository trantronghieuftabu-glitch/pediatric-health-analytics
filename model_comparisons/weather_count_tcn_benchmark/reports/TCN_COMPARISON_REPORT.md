# TCN Weather AI Count H14 — benchmark hồi cứu

Ngày **07/11/2026**. **PASS_WITH_FINDINGS**. Chỉ nghiên cứu offline; không thay LightGBM M2 production.

## TCN là gì?

TCN dùng tích chập theo trục thời gian thay vì cập nhật trạng thái ẩn tuần tự như GRU/LSTM. Dilation mở rộng khoảng ngày nhìn lại; causal convolution chỉ dùng vị trí hiện tại và quá khứ. Khái niệm tham khảo [Bai, Kolter, Koltun (2018)](https://arxiv.org/abs/1803.01271); mạng nhỏ ở đây không sao chép đầy đủ residual/weight-normalized architecture của bài báo và không kế thừa claim chất lượng của họ.

Đây là **một mạng multi-output với 221 expected counts**, còn ba thuật toán cây dùng 221 model độc lập mỗi thuật toán. Count H14 D..D+13 không phải xác suất cá nhân, số trẻ duy nhất hoặc incidence cộng đồng.

## Dataset và tái sử dụng

Import read-only SequenceDataset/make_windows/SequencePartition từ GRU, preprocessing từ LSTM (tham chiếu nguyên scaler GRU Train-only). Không tạo daily weather, labels, split hay normalization mới. Cùng raw M2, canonical IDs và thứ tự, sáu ý nghĩa static tại D, Weather Code Numerical.

| Split | Context | Weather | Target |
|---|---:|---|---|
| Train | 12864 | [12864,7,13] | [12864,221] |
| Validation | 2748 | [2748,7,13] | [2748,221] |
| Test | 2772 | [2772,7,13] | [2772,221] |

Chuỗi thật **D−6..D**, không reshape giả 45 features. Thứ tự 13 daily features và static, split membership paths/hashes, source hashes và dimensions có trong `data/shared/manifest.json` cùng manifest nguồn. Temporal purge 13 ngày và sparse-positive/missing-valid-pair=0 giữ nguyên. **40 ngày coverage bệnh viện chưa xác định** không được chứng nhận là zero thật. Không parse/copy workbook bệnh nhân; snapshot có thể hash file như byte.

Scaler/mappings và mean target khởi tạo bias lấy nguyên trạng từ **12.864 Train context của GRU**. Kiểm tra membership/hash và recompute Train statistics trong unit tests. Không fit preprocessing bằng Validation/Test hoặc Train+Validation khi refit. TCN, GRU và LSTM có cùng thông tin/biểu diễn; so với cây vẫn khác sequence/aggregate và chia sẻ tham số.

## Kiến trúc thực tế và tính causal

`[B,7,13] → transpose [B,13,7] → left-pad2 → Conv1d(13,C,k3,d1) → ReLU → left-pad4 → Conv1d(C,C,k3,d2) → ReLU → lấy vị trí D`.

Hai cấu hình **tcn_c32/tcn_c64**, không residual, không pooling thời gian, không BatchNorm/normalization trộn timestep, không Attention/Transformer/ensemble. Độ dài chuỗi giữ nguyên ở từng lớp. Receptive field **1+(3−1)×1+(3−1)×2=7**; vị trí D dùng đúng bảy ngày thực, không cần giá trị padding trước D−6. Kiểm thử gradient support xác nhận đúng bảy timestep và zero gradient ngoài vùng; thay future timestep không đổi prefix output cả train/eval mode.

PyTorch Conv1d nhận [N,C,L]; code dùng transpose, không reshape làm lệch feature/ngày. F.pad chỉ `(past,0)`, Conv1d padding=0. [Conv1d docs](https://docs.pytorch.org/docs/2.10/generated/torch.nn.Conv1d.html), [pad docs](https://docs.pytorch.org/docs/2.10/generated/torch.nn.functional.pad.html).

Static/head được tái sử dụng từ CountGRU: embeddings 4/2/2 + 3 numeric → dense16; ghép C channels tại D → dense64/ReLU/dropout0,1 → 221 **Softplus+1e−6** means. Initializer cha tạo GRU tạm rồi được thay trước optimizer/fit; không còn GRU/LSTM trong mạng huấn luyện, không nạp learned weights cũ. Static/head initial weights khớp cùng seed/width; temporal convolution có khởi tạo riêng.

| width | GRU_parameters | LSTM_parameters | TCN_parameters |
| --- | --- | --- | --- |
| 32 | 22237 | 23741 | 22109 |
| 64 | 34941 | 39997 | 34685 |

Đây là cùng width/budget, không equal-parameter hay equal-compute. Không suy ra kiến trúc nào tối ưu phổ quát từ khác biệt này.

## Training, selection và refit

Import nguyên các hàm shared `train_epoch`, `tensor_data`, `validate_training_parts`, `better`, seed/loss/predict/checkpoint reader và evaluator. Outer session/checkpoint storage và Test gate là TCN-local vì workflow cũ gắn model/path riêng; không sửa hoặc monkeypatch globals benchmark cũ, không copy toàn bộ project.

Seed42, CPU tối đa4 threads, AdamW lr0,001, weight decay0,0001, batch256, clip1,0, max100 epoch, patience12. Loss Poisson NLL `log_input=False/full=False` bỏ hằng log(y!), có thể âm; khác mean Poisson deviance. Epoch/config chọn bằng Validation NDCG@5, tolerance1e−6 và MAE tie-break như GRU/LSTM. Hai cấu hình được chốt trước Test.

Sau khóa lựa chọn, fresh model seed42 refit Train+Validation đúng best epoch, không early stopping lại; preprocessing vẫn Train-only. Checkpoint mỗi epoch dùng tên mới, chứa model/optimizer/RNG/history; controlled-interruption test so toàn bộ weights và RNG với chạy liên tục. Không ghi đè artifact cũ. Runtime `{'torch': '2.10.0', 'numpy': '2.3.5', 'pandas': '2.3.3', 'scipy': '1.18.1', 'scikit-learn': '1.8.0', 'matplotlib': '3.11.2'}`.

Khác biệt đã khai báo trước Test: encoder hai Conv/ReLU, receptive field7, và quản lý session/storage riêng. Không đổi dữ liệu, loss, evaluator hoặc optimizer hyperparameters.

## Validation — dùng để chọn

| trial | parameters | best_epoch | epochs_ran | NDCG@5 | MAE | seconds |
| --- | --- | --- | --- | --- | --- | --- |
| tcn_c32 | 22109 | 56 | 68 | 0.690360 | 0.732420 | 26.702943 |
| tcn_c64 | 34685 | 36 | 48 | 0.693362 | 0.715538 | 21.073210 |

Chọn **tcn_c64**, best epoch **36** trước Test. Candidate chạm cap100: **không có**; không tự kéo dài budget sau Test hoặc gọi đó là hội tụ tối ưu. Validation là model Train-only, không dùng điểm in-sample sau refit làm holdout.

## Test — hồi cứu bổ sung

Evaluator giữ linear gain actual count, discount log2, stable canonical tie order; all-zero loại khỏi NDCG/Recall, Precision tính cả all-zero, count errors tính mọi query×disease pair. Chỉ mở Test sau final refit. Không tuning/đổi seed/config sau Test.

| algorithm | Validation_NDCG@5 | NDCG@5 | MAE | RMSE | Precision@5 | Recall@5 | Mean_Poisson_Deviance |
| --- | --- | --- | --- | --- | --- | --- | --- |
| lightgbm | 0.744270 | 0.767313 | 0.549795 | 2.518806 | 0.743434 | 0.096709 | 0.760538 |
| xgboost | 0.727851 | 0.757218 | 0.545561 | 2.462388 | 0.728139 | 0.091252 | 0.755263 |
| catboost | 0.714416 | 0.753644 | 0.573940 | 2.801007 | 0.729004 | 0.091207 | 0.944939 |
| multioutput_gru | 0.691757 | 0.705558 | 0.723454 | 3.943417 | 0.723304 | 0.096067 | 2.086954 |
| multioutput_lstm | 0.703845 | 0.731941 | 0.677098 | 3.595677 | 0.731962 | 0.097196 | 1.675099 |
| multioutput_tcn | 0.693362 | 0.725901 | 0.664712 | 3.444259 | 0.724531 | 0.096142 | 1.730727 |

Actual labels, query/disease IDs và metrics tính lại từ **năm archive cũ đều khớp**. Không retrain năm thuật toán trước. Test có 2310 query ranking hợp lệ và 462 all-zero. Test lịch sử đã được xem nhiều lần: đây không phải holdout mới hoặc bằng chứng tổng quát hóa tương lai.

Normalized NPZ/CSV.gz trong `artifacts/runs/full_v1/predictions/` có query_id, disease_group_id, actual_count_h14, predicted_count_h14, model, split; mỗi thuật toán có 2.772×221 pair. CSV/JSON/figures trong reports phục vụ luận văn, không có dữ liệu nhận dạng bệnh nhi.

## Theo 221 nhóm bệnh, chi phí và checkpoint

- So với LightGBM: giảm MAE 40 nhóm, tăng 181, hòa 0.
- So với GRU: giảm MAE 99 nhóm, tăng 122, hòa 0.
- So với LSTM: giảm MAE 96 nhóm, tăng 125, hòa 0.

Xem đủ 221 nhóm trong `per_disease_comparison.csv`, support bands, danh sách tăng/giảm; không chỉ chọn nhóm tốt. Time-series giữ cố định nhóm169/cohortC00 như các benchmark trước, không chọn theo sai số TCN. Số nhóm giảm MAE không thay thế chỉ số chính NDCG@5.

| stage | epochs | seconds |
| --- | --- | --- |
| tcn_c32 selection | 68 | 26.702943 |
| tcn_c64 selection | 48 | 21.073210 |
| final Train+Validation refit | 36 | 14.018798 |

Timer selection gồm train và Validation inference/evaluator, chưa gồm ghi checkpoint; refit timer là training. Test load+inference 0.028653 giây cho toàn bộ context, không phải online latency tối ưu.

| run | scope | candidate_networks | refit_networks | epoch_checkpoints |
| --- | --- | --- | --- | --- |
| full_v1 | full | 2 | 1 | 152 |
| smoke_v1 | smoke | 2 | 1 | 8 |

Full có **2 candidate networks +1 final refit network**, mỗi mạng 221 outputs. Checkpoint mỗi epoch là trạng thái của những mạng đó, không phải mạng độc lập. Smoke/unit fits là technical validation riêng; một seed chỉ chứng minh repeatability trong môi trường đã dùng, không phải multi-seed robustness.

## Kết luận và giới hạn

**Giữ LightGBM M2: TCN chưa vượt NDCG@5 trên Validation trong ngân sách này.** Kết quả thấp hơn cây vẫn là phát hiện hợp lệ. Không train thêm tùy tiện để vượt Test và không triển khai model mới.

1. **Causal convolution không đồng nghĩa prospective forecast**: historical weather gồm toàn D, target cũng bắt đầu D, không có issued-at chứng minh khả dụng đầu ngày. Runtime forecast có distribution shift; không khẳng định hiệu quả thực tế đầu D.
2. Endpoint/model historical gốc còn UNKNOWN. Dữ liệu chủ yếu bệnh viện/TP.HCM; chưa có external validation ngoài vùng hoặc dữ liệu mới để chứng minh tổng quát hóa.
3. Giữ 40 ngày coverage chưa rõ, H14 windows chồng lấp, context/bệnh phụ thuộc. Không tự sửa labels/zero policy.
4. Một seed, hai cấu hình nhỏ, khác số tham số và cấu trúc encoder. TCN/GRU/LSTM chia sẻ 221 outputs, cây là model riêng từng bệnh. Không có claim ý nghĩa thống kê chỉ từ một lần chạy.
5. Test đã dùng trong các nghiên cứu trước; loss đa đầu ra không reweight có thể ưu tiên bệnh count lớn. Đây là so sánh hồi cứu có giới hạn, không chứng nhận xác suất bệnh cá nhân.

## Evidence và safety closure

Tests/logs/manifest/hash checks trong `reports/audit/`; tổng hợp `completion.json`, preservation `safety_closure.json`. Chỉ ghi file trong module TCN. Không sửa production, DB/.env, flags/eligibility, M2/M3/V3, Poisson/GRU/LSTM, raw data. Không mở/dừng app server.

**COMMIT=NO · PUSH=NO · STAGE=NO. Dừng sau benchmark TCN.**
