# So sánh trực tiếp Binary V3 và Poisson M2

**Kết quả: PASS_WITH_FINDINGS.** Hai archive gốc khớp nhãn, query IDs, 221 disease IDs và 45 features. Không huấn luyện, không đổi runtime.

## Thiết kế và nguồn

- V3: Eureka `weather_disease_ai_v3`, score gốc H14 WITH WEATHER; không dùng model categorical thực nghiệm.
- M2: Graduation `weather_disease_ai_count_v2`, archive Poisson gốc. Không cần thay bằng benchmark archive.
- Test: 2.772 contexts; Validation: 2.748. Cùng thứ tự cột canonical, cùng H14 D..D+13, không thêm hospital-history, không lọc eligibility.
- Dữ liệu là tổng lượt khám theo ngày/nhóm tuổi/giới tính/nhóm bệnh, không phải một bệnh nhân hay xác suất cá nhân.
- Binary gain = 1(count > 0); Count gain = count tuyến tính. DCG dùng 1/log2(rank+1). Không dùng gain lũy thừa.
- Score hòa được xử lý stable theo cùng disease order. Query all-zero loại khỏi NDCG/Recall/win rate; vẫn nằm trong Precision và overlap. Đây là quy ước evaluator M2 được tái sử dụng cho cả hai.
- Source hashes, 442 model hashes, feature order và prediction replay được ghi trong `data/manifest.json` và `reports/audit/identity_checks.json`.

## Test — phân tích hồi cứu

| Metric | Binary V3 | Poisson M2 | Mô hình tốt hơn |
|---|---:|---:|---|
| Binary NDCG@5 | 0.920724264 | 0.887778810 | Binary V3 |
| Count NDCG@5 | 0.602494790 | 0.767312956 | Poisson M2 |
| Precision@5 | 0.763059163 | 0.743434343 | Binary V3 |
| Recall@5 | 0.104349407 | 0.096708585 | Binary V3 |

Có 2310 query có relevance, 462 query all-zero. Không so sánh giá trị NDCG giữa hai định nghĩa để chọn model.

## Validation — archive selection Train-only

| Metric | Binary V3 | Poisson M2 | Mô hình tốt hơn |
|---|---:|---:|---|
| Binary NDCG@5 | 0.895460915 | 0.899520344 | Poisson M2 |
| Count NDCG@5 | 0.540374585 | 0.744269630 | Poisson M2 |
| Precision@5 | 0.744104803 | 0.751746725 | Poisson M2 |
| Recall@5 | 0.103061105 | 0.110125101 | Poisson M2 |

AVAILABLE_ARCHIVED_TRAIN_ONLY_SELECTION. Hai archive được sinh ở giai đoạn fit Train-only, dùng Validation để early stopping/selection. Đây không phải tập chưa từng được dùng tuning.
Archive V3 không chứa query IDs; thứ tự được truy từ producer hash-locked (`validation_ids` → `.loc[validation_ids]` → score rows), file split đã khóa, 221 ID nhúng trong NPZ, positive support từng disease và metrics trùng benchmark đã khóa. Bản Graduation có cùng SHA256 archive V3. Hash archive Validation không được ghi trực tiếp trong lock lịch sử: đây là giới hạn provenance cần giữ rõ.
Native replay Validation: NOT AVAILABLE cho V3 vì selection models không được lưu. Không dùng final-refit Train+Validation để giả lập holdout Validation; không train lại để tái tạo.

## Kiểm tra identity và baseline

| Model | Test replay max abs error | Sau cast dtype archive | Số query đổi thứ tự Top5 |
|---|---:|---:|---:|
| V3 | 2.9801606849e-08 | 0 | 0 |
| M2 | 0 | 0 | 0 |

Replay chỉ predict trên Test bằng final models gốc, không thay archive dùng để chấm điểm. V3 archive float32 có sai số lượng tử hóa so với native float64. Bốn baseline Test đều khớp với tolerance 1e-12: P@5 V3 0,763059163; P@5 M2 0,743434343; Binary NDCG V3 0,920724264; Count NDCG M2 0,767312956.

## Query thắng/hòa và overlap

| Split / định nghĩa | V3 thắng | M2 thắng | Hòa |
|---|---:|---:|---:|
| validation / Binary | 254 (11.02%) | 288 (12.50%) | 1762 (76.48%) |
| validation / Count | 405 (17.58%) | 1880 (81.60%) | 19 (0.82%) |

validation: Top5 set overlap trung bình 43.1368% trên mọi query; 50.9288% trên query có relevance; cùng tập Top5 hoàn toàn 0.3275%. Overlap không xét thứ tự.

| Split / định nghĩa | V3 thắng | M2 thắng | Hòa |
|---|---:|---:|---:|
| test / Binary | 395 (17.10%) | 113 (4.89%) | 1802 (78.01%) |
| test / Count | 548 (23.72%) | 1751 (75.80%) | 11 (0.48%) |

test: Top5 set overlap trung bình 47.6912% trên mọi query; 56.5022% trên query có relevance; cùng tập Top5 hoàn toàn 0.5411%. Overlap không xét thứ tự.


## Lượt khám thực tế được giữ trong Top5

| Split / model | TB mọi query | TB query có relevance | Micro capture share | Macro share query có relevance |
|---|---:|---:|---:|---:|
| validation / V3 | 68.445415 | 81.635417 | 28.1705% | 25.6661% |
| validation / M2 | 92.786390 | 110.667101 | 38.1887% | 33.8256% |
| test / V3 | 73.527056 | 88.232468 | 31.4541% | 28.5036% |
| test / M2 | 94.852092 | 113.822511 | 40.5767% | 33.8877% |

Micro share = tổng count Top5 / tổng count 221 disease trên mọi query; macro share là trung bình tỷ lệ theo query có relevance. Các cửa sổ H14 chồng lấn: tổng này không phải lượt khám hoặc trẻ duy nhất toàn kỳ.

## Ví dụ thực tế — hai mục tiêu khác nhau

Query `Q20240919_C10`: 2024-09-19, Trên 15 tuổi, Nam. Chọn query đầu tiên theo thứ tự canonical mà V3 thắng Binary và M2 thắng Count (nếu có), không phải lựa chọn ca đại diện thống kê.

| Model | Hạng | ID | Nhóm bệnh | Actual H14 | Có lượt khám |
|---|---:|---:|---|---:|---:|
| V3 | 1 | 99 | Tổn thương chảy máu, bệnh khác của máu và cơ quan tạo máu - Haemorrhagic conditions and other diseases of blood, blood | 1 | 1 |
| V3 | 2 | 87 | Bệnh bạch cầu - Leukaemia | 2 | 1 |
| V3 | 3 | 32 | Sốt virut khác do tiết túc truyền và sốt virus xuất huyết - Other arthropod | 0 | 0 |
| V3 | 4 | 212 | Bệnh cầu thận khác - Other glomerular diseases | 2 | 1 |
| V3 | 5 | 124 | Động kinh - Epilepsy | 0 | 0 |
| M2 | 1 | 169 | Các bệnh viêm phổi - Pneumonia | 0 | 0 |
| M2 | 2 | 98 | Thiếu máu khác - Other anaemias | 1 | 1 |
| M2 | 3 | 87 | Bệnh bạch cầu - Leukaemia | 2 | 1 |
| M2 | 4 | 99 | Tổn thương chảy máu, bệnh khác của máu và cơ quan tạo máu - Haemorrhagic conditions and other diseases of blood, blood | 1 | 1 |
| M2 | 5 | 274 | Gãy các phần khác của chi do lao động và giao thông - Fracture of other lim bones | 4 | 1 |

Binary NDCG: V3 0.699215, M2 0.660840. Count NDCG: V3 0.366237, M2 0.423204.
Một nhóm có 1 lượt và một nhóm có nhiều lượt đều nhận gain=1 khi chấm binary; Count NDCG ưu tiên số lượt nhiều hơn bằng gain tuyến tính. Vì vậy thứ tự tốt theo mục tiêu này có thể kém theo mục tiêu kia.

## Kết luận theo mục tiêu

1. **Ưu tiên nhóm có xuất hiện lượt khám:** đọc Binary NDCG@5, Precision@5 và Recall@5 trong cùng split. Không dùng accuracy/F1 để thay thế kết luận ranking.
2. **Ưu tiên nhóm theo số lượt khám:** đọc Count NDCG@5 và capture share. Không dùng chênh lệch Binary NDCG với Count NDCG như một phép so thắng thua.

Kết luận từ Test trong bảng trên chỉ áp dụng cho hai model gốc và bộ dữ liệu này. Không có mô hình tốt hơn tuyệt đối. Hai recipe còn khác early stopping/selection và số vòng: V3 binary logloss tối đa 200/patience20; M2 Poisson selection theo count error, tối đa 1000/patience50. Đây không phải ablation chỉ thay objective.
Validation M2 cao hơn cả Binary NDCG, Precision và Recall, trong khi Test V3 cao hơn các metric này. Vì vậy ưu thế Binary V3 trên Test không phải ưu thế ổn định trên mọi giai đoạn.

Test Binary NDCG@5: **V3 cao hơn** (0.920724264); kết luận giới hạn theo relevance này.

Test Count NDCG@5: **M2 cao hơn** (0.767312956); kết luận giới hạn theo relevance này.

## Giới hạn khoa học

- Historical weather có đầy đủ ngày D; offline không chứng minh parity với thời tiết thực tại thời điểm dự báo trong ngày.
- Dữ liệu thời tiết TP.HCM; không chứng minh khả năng ngoại suy tỉnh khác hoặc incidence cộng đồng.
- 40 ngày coverage bệnh viện chưa rõ được giữ nguyên theo sparse-zero contract; zero ghi nhận không chứng minh không có bệnh.
- Test đã được mở nhiều lần; nghiên cứu hồi cứu, không tuning/chọn lại hyperparameter theo Test, không tuyên bố holdout mới hay độ chính xác lâm sàng.
- Anchor H14 chồng lấn nên query không độc lập; win rates mang tính mô tả, không kèm p-value hoặc suy luận độc lập giả.
- Count H14 là lượt bệnh viện của nhóm tuổi/giới tính, không xác suất trẻ mắc bệnh, mức độ nặng hay ưu tiên điều trị.
- Validation provenance dựa trên archive và bằng chứng producer/lock; thiếu native Train-only models V3 nên không replay đầy đủ selection.

## Biểu đồ

![NDCG cùng định nghĩa](figures/ndcg_comparison.png)

![Query wins](figures/query_win_rates.png)

## Safety closure

Không fit/train, không download, không backend/frontend, không DB/.env/flags/eligibility/runtime change. Chỉ ghi dưới thư mục nghiên cứu này. Không đổi Binary V3 hoặc Count V2 đang phục vụ. Kiểm tra bảo toàn cuối cùng: `reports/audit/safety_after.json`.

Kiểm chứng cuối: **36 targeted tests PASS**. Đối chiếu 65.346 file Graduation và 492 file trong thư mục V3 Eureka: không sửa/mất/thêm file ngoài module nghiên cứu (loại trừ môi trường công cụ/cache được liệt kê trong safety JSON). Git status có trước giữ nguyên, index trống. Hai biểu đồ đã được mở kiểm tra trực quan.

COMMIT = NO; PUSH = NO; STAGE = NO.
