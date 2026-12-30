# Count V2 + lịch sử lượt bệnh viện 14 ngày — V1

Ngày: 04/11/2026. **PASS_WITH_FINDINGS**. Chỉ nghiên cứu offline; không tích hợp production.

## Thiết kế và dữ liệu

- M2 gốc: tham chiếu nguyên 221 model Poisson, 45 đặc trưng. M3: 221 model riêng, thêm đúng `hospital_encounters_previous_14d` (46 cột). Weather Code Numerical ở mọi model, categorical chỉ indices 0, 1, 3.
- Đối chứng `M2_matched_45`: 221 model experimental khác, chỉ vì dữ liệu Train hợp lệ ít hơn bản gốc; không thay thế M2 gốc. Cùng params/seed42/stopping và contexts với M3.
- Daily source 148,760 dòng, 2021-01-01..2025-04-26. Có 40 ngày không có bản ghi toàn viện: coi là UNKNOWN, không coi là 0. Loại context nếu D−14..D+13 chứa ngày unknown/ngoài coverage.
- Train 12864 → 11436; Validation 2748; Test 2772. 1428 context bị loại chỉ ở Train. Giữ nguyên membership/split và purge 13 ngày, không di chuyển query giữa splits.
- Tái dựng độc lập 3,747,276 target từ daily D..D+13: sai số tối đa 0. Không dùng target H14 để tạo feature lịch sử.
- M2 original dự đoán Test khớp archive gốc (xem `audit/evaluation.json`). Tập 221 và context/target/definitions khi đánh giá giống nhau cho tất cả phương pháp.

## Protocol đã khóa trước Test

Cấu hình Poisson gốc: seed42, max1000 cây, patience50 theo MAE Validation; refit Train+Validation với iteration khóa từng model. Mapping chỉ học Train. Smoke 3 nhóm theo support Train: 32, 279, 60, sau đó đủ 221 nhóm. Không tìm 7/28 ngày, không Deep Learning, không chọn lại bằng Test. Native model reload và hash đã kiểm tra. Partition `validation_selection` dùng score từ model selection chưa refit; không báo dự đoán Validation của model final đã học Validation như score holdout.

## Kết quả Test

Precision@5: relevance count>0, mẫu số 5 và tính cả query không relevance. Recall/NDCG bỏ query không relevance (số lượng ghi trong summary). NDCG gain tuyến tính số lượt, tie theo manifest order. Count metrics tính mọi context×221; Poisson deviance clip prediction tối thiểu 1e−15 (baseline lịch sử có thể bằng0).

| model | Precision@5 | Recall@5 | NDCG@5 | MAE | RMSE | Mean_Poisson_Deviance |
| --- | --- | --- | --- | --- | --- | --- |
| M2_original_45 | 0.743434 | 0.096709 | 0.767313 | 0.549795 | 2.518806 | 0.760538 |
| M2_matched_45 | 0.725685 | 0.090459 | 0.743753 | 0.542497 | 2.389901 | 0.726168 |
| M3_history_46 | 0.763853 | 0.103766 | 0.837052 | 0.444269 | 1.654771 | 0.580672 |
| Naive_previous14 | 0.742641 | 0.096372 | 0.803264 | 0.503191 | 1.789055 | 5.557901 |

Delta M3 − tham chiếu (NDCG dương tốt; MAE âm tốt):

| reference | Precision@5 | Recall@5 | NDCG@5 | MAE | RMSE | Mean_Poisson_Deviance |
| --- | --- | --- | --- | --- | --- | --- |
| M2_original_45 | 0.020418 | 0.007057 | 0.069739 | -0.105526 | -0.864035 | -0.179866 |
| M2_matched_45 | 0.038167 | 0.013307 | 0.093299 | -0.098228 | -0.735129 | -0.145496 |

So với đối chứng matched: 118 nhóm giảm MAE, 85 tăng MAE, 18 hòa. Không suy ra lợi ích đồng đều. Chi tiết trong `metrics/per_disease_deltas.csv`, `most_improved.csv`, `most_degraded.csv`, `support_bands.csv`. Naive_previous14 chỉ lặp tổng lịch sử làm dự đoán H14, không fit.

## SHAP

Native Poisson TreeSHAP cho 221 model, 12 query rải đều Test/model. Max |base+ΣSHAP−raw_log_count| = 6.040e-14; max |exp(base+ΣSHAP)−predicted_count| = 6.821e-13. SHAP ở **log-count**, không phải số lượt tăng/giảm trực tiếp, không phải xác suất, không chứng minh causal hay exact rank movement. Ví dụ cố định query giữa Test, chọn nhóm dự đoán lớn nhất, không chọn theo sai số nhỏ nhất.

## Thời gian

Train cả hai bộ đối chứng+M3 (selection + refit): 497.80s. Chi tiết `metrics/timing.json` và selection records. Inference bao gồm đọc 221 model và chuẩn bị frame; không coi là đo latency production tối ưu. Không đo lại training M2 gốc.

## Giới hạn bắt buộc

1. Chưa có ingestion timestamp/reporting latency. **Giả định** mọi bản ghi D−1 có sẵn tại D; không chứng minh triển khai thực tế chống leakage theo thời gian nhận dữ liệu. Nếu nhập liệu trễ thì phải thiết kế lag khác trong task riêng.
2. Ở ngày có global observations, absent disease/age/sex row được hiểu là0 theo contract sparse complete-export hiện hành. Không thể chứng nhận độc lập export đầy đủ; 40 ngày hoàn toàn không có dòng đã được loại, không zero-fill. Dữ liệu thống kê là lượt bệnh viện, không tỷ lệ mắc bệnh cộng đồng.
3. Mô phỏng cập nhật mỗi ngày bằng quan sát thực tế đến D−1, kể cả quan sát trong Validation/Test đã xảy ra trước D. **Không** phải dự báo một lần toàn giai đoạn. Prior observations ở purge ngày hợp lệ cho rolling scenario, không đưa future labels vào feature.
4. Thời tiết toàn ngày D giữ nguyên protocol gốc; không khẳng định biết sẵn thời tiết cả ngày tại buổi sáng D. Không xác nhận năng lực dự báo realtime nếu thiếu weather forecast as-of tương ứng.
5. H14 overlaps; các query phụ thuộc. Test lịch sử đã dùng trong nhiều nghiên cứu, chỉ một seed, chưa external/forward validation. Không công bố ý nghĩa thống kê hoặc suy rộng vận hành từ các delta mô tả này.
6. M2 gốc học thêm 1.428 context đầu/lỗ dữ liệu; vì vậy có matched45 riêng để phân biệt hiệu quả feature và hiệu quả thay tập Train. Test không đổi, so sánh gốc vẫn được báo minh bạch.

## Artifacts và tái lập

4 notebook tiếng Việt chỉ phân tích, không tự train; PNG/SVG trong `figures/`. Models/predictions/data cache ignored. Scripts guard không ghi đè manifest hoàn tất. `audit/` lưu source hashes, exclusions, boundary checks, relocation evidence, tests, notebook execution và safety closure. Weather Code cũ được bảo toàn, không retrain hoặc đổi kết luận PASS_WITH_FINDINGS.

Kết luận khoa học: M3 tăng NDCG@5 và giảm MAE so với cả M2 gốc lẫn đối chứng matched. Có bằng chứng lợi ích hồi cứu của feature lịch sử trong protocol này. M3 có NDCG@5 không thấp hơn naive lịch sử trong lần đánh giá này. Lợi ích quan sát chỉ có giá trị trong protocol hồi cứu và các giả định đã nêu, chưa đủ bằng chứng triển khai production. Không tự bật model/flag, không production integration. COMMIT/PUSH/STAGE = NO.

## Validation thực tế

- Sliding-window tests: **16 PASS** (9,73s); kiểm tra leakage, model/config, metrics gốc và log-space additivity.
- Weather Code path/artifact regression: **8 PASS** (9,44s), không retrain hoặc đổi kết quả.
- 4 notebook mới và 3 notebook Weather Code cũ: **PASS**. Notebook cũ chạy trong bộ nhớ, không ghi lại outputs.
- Compile và whitespace/diff checks: PASS. Figures đã mở kiểm tra trực quan.
- Safety: hash 57.624 file được bảo vệ; scientific artifacts cũ giữ nguyên. Xem `audit/safety_closure.json` và relocation verification.
- Không mở/dừng app server; kernel kiểm thử do nbclient quản lý và tự đóng. Không cài thêm package.
