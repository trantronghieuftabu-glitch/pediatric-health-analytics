# So sánh LightGBM, XGBoost và CatBoost Poisson — M2

Ngày: **06/11/2026**. **PASS_WITH_FINDINGS**. Chỉ nghiên cứu offline, không thay M2 production hoặc triển khai cho Parent.

## Mục tiêu và dữ liệu chung

Cả ba dự đoán **số lượt bệnh viện H14 D..D+13**, theo cùng 221 nhóm bệnh và đúng 45 cột đầu vào. Thời tiết D/3D/7D, tuổi/giới tính/lịch gốc; `weather_code_current` Numerical. Không thêm lịch sử số lượt bệnh viện, không dùng feature M3, không download/rebuild weather riêng cho từng thuật toán.

Một adapter `src/poisson_bench/dataset/shared.py` tham chiếu các artifacts M2 đã khóa. `data/shared/manifest.json` chứa source hashes, schema, thứ tự IDs/features, mappings và split counts; không sao chép workbook bệnh nhân hoặc tạo ba bộ dataset.

| Split | Context | Vai trò |
|---|---:|---|
| Train | 12864 | Học model, mapping chỉ từ Train |
| Validation | 2748 | Early stopping và chọn 1 trong 2 trial/thuật toán bằng NDCG@5 |
| Test | 2772 | Chỉ mở sau khi khóa lựa chọn và refit xong cả 3 |

Temporal membership và purge13 ngày giữ nguyên M2. Target sparse positive; absent pair **chỉ** thành0 khi identity nằm trong universe hợp lệ và schema M2 ghi rõ `missing_valid_pair_means=0`. NaN/Inf, unknown ID, negative/fractional count hoặc duplicate không được điền0. Giữ nguyên toàn bộ context và chính sách M2 đối với **40 ngày coverage bệnh viện chưa xác định**. Khác thí nghiệm M3 trước, không loại các cửa sổ đó; đây là giả định dữ liệu chung, không chứng nhận không có lượt khám thật.

## Training và tính công bằng

Seed 42, CPU tối đa 4 threads/model, không train các thuật toán song song; tối đa 1.000 rounds, patience 50. Mỗi thuật toán có đúng 2 cấu hình độ sâu, không thử thêm dựa trên Test. Mỗi bệnh chọn iteration bằng **MAE trên expected-count scale**, rồi refit Train+Validation với iteration đã khóa, không early stopping lại. Trial toàn cục được chọn bằng Validation NDCG@5 trước khi refit, hòa xét MAE rồi tên trial. Lựa chọn thuật toán cũng được khóa bằng Validation trước Test.

- LightGBM: Poisson, depth4/leaves15 đúng cấu hình M2, thêm depth6/leaves31. Depth4 tái lập toàn bộ221 validation predictions của M2 với max error **0.000e+00**, cùng best_iteration. Original M2 không retrain/ghi đè; baseline benchmark train riêng để có cơ hội tuning giống hai thuật toán khác.
- XGBoost: `count:poisson`, CPU hist, native categorical (pandas categories cố định theo Train), depth4/6; output là Poisson mean. Native UBJSON giữ category metadata.
- CatBoost: `Poisson`, Plain CPU, depth4/6, raw category strings, `has_time=True`. Ba category chỉ6/2/2 giá trị: dùng native one-hot threshold10 để giữ thông tin nhưng giảm CPU so với CTR trong pilot. Đây là quyết định adapter trước full từ cardinality/resource profiling, không chọn bằng Test. Pilot CTR và artifact smoke cũ giữ nguyên.
- CatBoost **predict bằng `prediction_type="Exponent"`**. Custom `CountScaleMAE` tính `abs(y−exp(raw_log))`; unit/integration kiểm chứng. Probe cho thấy builtin `MAE` của Poisson đánh giá raw log-score, nên không được dùng thay thế. Numba JIT chỉ tăng tốc cùng công thức; không thay loss hoặc prediction semantics.

Đây là ngân sách tuning nhỏ được khai báo trước, không phải tìm optimum cho từng thư viện. Cùng thông tin đầu vào không có nghĩa cùng cấu trúc cây, regularization, category algorithm hoặc chi phí mỗi vòng. Config thực tế: `configs/*.json`, recipe/iterations/hash trong `artifacts/runs/full_v1/`; exact package freeze trong `reports/audit/requirements_final_frozen.txt`.

## Kết quả Validation — dùng để chọn

| algorithm | trial | NDCG@5 | MAE | RMSE | seconds |
| --- | --- | --- | --- | --- | --- |
| lightgbm | m2_depth4 | 0.744270 | 0.649844 | 3.007214 | 117.733242 |
| lightgbm | depth6 | 0.730717 | 0.669134 | 3.166956 | 171.410576 |
| xgboost | depth4 | 0.727851 | 0.650411 | 2.989934 | 149.128649 |
| xgboost | depth6 | 0.711869 | 0.674228 | 3.168582 | 236.414181 |
| catboost | depth4 | 0.709236 | 0.670906 | 3.006704 | 387.477076 |
| catboost | depth6 | 0.714416 | 0.675251 | 3.149849 | 809.856286 |

Đề xuất được khóa **trước Test: lightgbm**, trial m2_depth4. Validation ở bảng là model Train-only; không dùng điểm Validation in-sample của model đã refit như holdout.

## Kết quả Test — đánh giá mô tả cuối

NDCG@5 dùng **gain tuyến tính count**, discount `1/log2(rank+1)`, stable tie-break theo đúng221 disease IDs M2. Query không có relevance bỏ khỏi NDCG/Recall và báo riêng; MAE/RMSE/deviance tính mọi pair. Precision@5 dùng relevance `actual>0`, tính cả query all-zero; khác chỉ số Top5-overlap, không đổi tên hai khái niệm này. Poisson deviance clip prediction tối thiểu1e−15 chỉ khi tính metric.

| algorithm | NDCG@5 | MAE | RMSE | Precision@5 | Recall@5 | Mean_Poisson_Deviance |
| --- | --- | --- | --- | --- | --- | --- |
| lightgbm | 0.767313 | 0.549795 | 2.518806 | 0.743434 | 0.096709 | 0.760538 |
| xgboost | 0.757218 | 0.545561 | 2.462388 | 0.728139 | 0.091252 | 0.755263 |
| catboost | 0.753644 | 0.573940 | 2.801007 | 0.729004 | 0.091207 | 0.944939 |
| M2_original_reference | 0.767313 | 0.549795 | 2.518806 | 0.743434 | 0.096709 | 0.760538 |

Test có **2310** query hợp lệ cho ranking và **462** query không relevance, giống nhau ở cả3 thuật toán. Mỗi thuật toán có2.772×221 dự đoán, đã kiểm tra finite/nonnegative/đúng shape và identity. File chuẩn hóa CSV.gz có `query_id,disease_group_id,actual_count_h14,predicted_count_h14,model,split` trong artifacts. M2_original_reference là archive gốc đã đối chiếu actual/IDs, **không phải model thứ tư được train trong benchmark**.

Khuyến nghị vẫn **lightgbm** theo Validation; Test NDCG=0.767313, MAE=0.549795. Không điều chỉnh hyperparameter, ranking hoặc chọn lại model sau Test.

## Theo nhóm bệnh, ổn định và chi phí

So với LightGBM benchmark được chọn: XGBoost cải thiện MAE ở 120 nhóm, suy giảm 101, hòa 0; CatBoost cải thiện 147, suy giảm 74, hòa 0. Xem `test_per_disease.csv`, `per_disease_deltas.csv`, danh sách tăng/giảm và `support_bands.csv`. Không chỉ báo các nhóm tốt hoặc loại nhóm hiếm.

| algorithm | selection_seconds | refit_seconds | recorded_refit_seconds_partial | refit_models_missing_timer | test_inference_including_model_load_seconds | selected_trial | best_iteration_median | at_iteration_cap |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| lightgbm | 289.143818 | None | 0.000000 | 221 | 5.207955 | m2_depth4 | 395.000000 | 74 |
| xgboost | 385.542830 | None | 0.000000 | 221 | 3.918789 | depth4 | 242.000000 | 64 |
| catboost | 1197.333362 | None | 481.276105 | 70 | 1.275757 | depth6 | 512.000000 | 90 |

Giá trị thời gian là đo thật, gồm overhead lưu/hash ở selection và load model trong batch inference; không phải online latency tối ưu. Tiến trình đầu bị gián đoạn sau512 final checkpoint, không có traceback nên nguyên nhân UNKNOWN. Recovery chỉ kiểm tra/load checkpoint hiện có và refit151 CatBoost còn thiếu, giữ nguyên selection/config/source huấn luyện và chưa mở Test. Không ghi đè model. Các timer refit chưa kịp lưu được ghi NULL, không bịa thời gian0; cột partial chỉ cộng timer còn ghi nhận được. Selection seconds là tổng timer từng model, không gồm overhead đánh giá toàn trial. Log ban đầu vẫn giữ nguyên. Selection và các refit mới được so prediction trước/sau native save/reload. Với512 checkpoint khôi phục, recovery kiểm tra schema, tree count và prediction hợp lệ; không còn prediction trong RAM trước lần lưu ban đầu để đo lại chênh lệch đó. Trường reload_max_error=0 của record recovered không được xem là phép đo lại pre-save parity. Tests có repeated same-seed synthetic refits; `stability.json` ghi9 repeated real-data refits trước Test với max error0. Chỉ một seed42 và hai trial: không chứng minh ổn định giữa seed hoặc tổng quát hóa tương lai.

Models thực đã lưu theo từng run:

| run | selection_models | final_models | scope |
| --- | --- | --- | --- |
| full_v1 | 1326 | 663 | full_221 |
| smoke_final_encoding | 18 | 9 | smoke_3 |
| smoke_v1 | 18 | 9 | smoke_3 |

Full run có **1.326 model selection (3×2×221) + 663 model final (3×221)**. Smoke/pilot/resource-profile và synthetic unit fits là validation kỹ thuật riêng, không trộn vào metrics full hoặc ngân sách lựa chọn full. Original M2 không bị thay đổi.

## Giới hạn khoa học

1. Weather historical toàn ngày D, runtime là forecast tại thời điểm request; không có issued-at đầy đủ. Vì target gồm D, kết quả hồi cứu không chứng nhận dự báo sớm H14 tại đầu D.
2. Nguồn endpoint/model weather lịch sử còn UNKNOWN; miền dữ liệu chủ yếu bệnh viện/TP.HCM, không suy ra chất lượng toàn quốc. Xem [weather audit](../../weather_history_audit/REPORT.md).
3. Giữ zero contract M2 ở40 ngày thiếu bằng chứng coverage; không chứng minh zero là không có encounter thật. Đây là giới hạn chung, không tự sửa labels trong benchmark.
4. H14 chồng lấp, context và nhóm bệnh phụ thuộc. Test lịch sử đã được dùng trong các nghiên cứu trước; không gọi đây là holdout hoàn toàn mới hoặc công bố ý nghĩa thống kê từ một lần chạy.
5. Equal two-trial budget không bảo đảm tối ưu cho từng algorithm. Không chọn model chỉ vì Test; không khẳng định mọi nhóm đều cải thiện. Count không phải xác suất mắc bệnh, số trẻ duy nhất hoặc nguy cơ cá nhân.

## Bằng chứng kỹ thuật và safety

Tests/logs tại `reports/audit/`; dataset manifest/checks, synthetic tests cho cả3, real-data smoke, native serialization, invalid inputs và Test boundary đều được kiểm chứng. Báo cáo kết quả tests cuối trong `reports/audit/completion.json`.

Chỉ tạo file trong `model_comparisons/weather_count_poisson_benchmark/`. Không sửa production frontend/backend, DB, `.env`, flags, eligibility, model M2/V3, nghiên cứu M3/Weather Code hoặc dữ liệu gốc; không mở/dừng server. So hash trước/sau và Git index trong `reports/audit/safety_closure.json`.

**COMMIT=NO · PUSH=NO · STAGE=NO. Không triển khai model được đề xuất.**
