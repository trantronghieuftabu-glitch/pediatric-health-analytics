# Đối chứng Count V2 trên năm nhóm bệnh

Ngày: 2026-10-22 — **PASS_WITH_FINDINGS**.

## Mục tiêu và phương pháp

So sánh Historical Mean có phân nhóm tuổi/giới và Poisson Regression với LightGBM Poisson hiện có. Historical Mean kiểm tra lợi ích so với mức đếm lịch sử; Poisson Regression kiểm tra mô hình đếm với log-link tuyến tính. Không cố tình làm yếu baseline và không retrain LightGBM.

**Đối chiếu cùng tập fit:** ba dòng Historical Mean, Poisson Regression và LightGBM TRAIN-only đều fit 12.864 query TRAIN. Bản LightGBM TRAIN-only đã lưu được chọn số vòng bằng VALIDATION; Poisson Regression cũng được chọn regularization bằng VALIDATION. **Bản final đang triển khai** fit thêm VALIDATION (15.612 query), chỉ là tham chiếu riêng; không gán toàn bộ chênh lệch của final cho thuật toán.

## Dataset, split và chống leakage

- TRAIN: 07/01/2021–14/12/2023 (12.864 query).
- VALIDATION: 28/12/2023–12/08/2024 (2.748 query), chỉ chọn một alpha chung.
- TEST: 26/08/2024–13/04/2025 (2.772 query/bệnh; 13.860 cặp cho năm bệnh).
- Giữ nguyên ID/thứ tự split, 45 features và target hospital encounter count H14 D..D+13. Missing cặp hợp lệ trong sparse target = 0.
- Recompute split/purge và H14 của năm bệnh từ daily aggregate; kiểm tra weather features từ daily weather và provenance D−6..D. Không đọc workbook bệnh nhân vào báo cáo.
- TRAIN label cuối 27/12/2023 < VALIDATION đầu 28/12/2023; VALIDATION label cuối 25/08/2024 < TEST đầu 26/08/2024.
- Cửa sổ target trong cùng split chồng lấn, không phải mẫu độc lập; TEST đã được nghiên cứu/audit trước đây, không phải holdout mới.

## Cấu hình khóa trước TEST

Historical Mean tính trung bình TRAIN theo (tuổi, giới); thiếu ô hoặc <20 query thì lùi về tuổi rồi toàn bệnh. Không smoothing/không chọn cấu hình theo TEST. Poisson Regression one-hot tuổi/giới/tháng/mùa/weather-code, scale các biến số còn lại; toàn bộ preprocessing chỉ fit TRAIN. Cùng 45 cột gốc, không thêm target/lag count.

Poisson Regression thử đúng ba alpha 0.01/0.1/1.0, chọn một alpha chung bằng macro-MAE VALIDATION; solver L-BFGS, tối đa2.000 vòng, tol1e−7, hai threads, seed42 (solver không ngẫu nhiên).
**Alpha được chọn: 0.01.** Không convergence warning; không fit/tune sau khi mở TEST.

MAE/RMSE dùng dự đoán count thực, không làm tròn. Mean Poisson Deviance dùng μ=max(prediction,1e−12) cho tất cả phương pháp; CSV ghi số điểm cần floor. Floor chỉ phục vụ domain của metric, không sửa prediction để tính MAE/RMSE.

## Kết quả TEST thật

| ID | Mô hình | N | MAE | RMSE | Poisson deviance* |
|---|---|---:|---:|---:|---:|
| 169 | Historical Mean (TRAIN) | 2772 | 13.589880 | 26.221527 | 9.687461 |
| 170 | Historical Mean (TRAIN) | 2772 | 5.543227 | 11.328110 | 4.310651 |
| 165 | Historical Mean (TRAIN) | 2772 | 5.310750 | 10.698100 | 4.712679 |
| 6 | Historical Mean (TRAIN) | 2772 | 4.315750 | 7.707883 | 3.355665 |
| 176 | Historical Mean (TRAIN) | 2772 | 2.521288 | 5.487395 | 2.223625 |
| 169 | Poisson Regression (TRAIN) | 2772 | 19.314767 | 34.238730 | 25.180040 |
| 170 | Poisson Regression (TRAIN) | 2772 | 7.037809 | 13.603609 | 8.720970 |
| 165 | Poisson Regression (TRAIN) | 2772 | 6.707371 | 12.407075 | 9.352337 |
| 6 | Poisson Regression (TRAIN) | 2772 | 6.024460 | 10.852749 | 7.851304 |
| 176 | Poisson Regression (TRAIN) | 2772 | 3.004454 | 6.446051 | 4.047047 |
| 169 | LightGBM Poisson TRAIN-only | 2772 | 14.552557 | 26.663080 | 11.007680 |
| 170 | LightGBM Poisson TRAIN-only | 2772 | 5.519227 | 11.360833 | 4.193595 |
| 165 | LightGBM Poisson TRAIN-only | 2772 | 5.437292 | 10.506998 | 4.421021 |
| 6 | LightGBM Poisson TRAIN-only | 2772 | 4.806225 | 8.734814 | 4.113856 |
| 176 | LightGBM Poisson TRAIN-only | 2772 | 2.469153 | 5.594679 | 2.340911 |
| 169 | LightGBM final (TRAIN+VAL) | 2772 | 12.582123 | 23.232310 | 7.918673 |
| 170 | LightGBM final (TRAIN+VAL) | 2772 | 4.815594 | 9.670919 | 3.066222 |
| 165 | LightGBM final (TRAIN+VAL) | 2772 | 4.946395 | 9.470102 | 3.473761 |
| 6 | LightGBM final (TRAIN+VAL) | 2772 | 4.322440 | 7.938712 | 3.225438 |
| 176 | LightGBM final (TRAIN+VAL) | 2772 | 2.413011 | 5.270995 | 2.106387 |

*Deviance có floor đã mô tả; không gọi là accuracy. Số đầy đủ, input/model/query hashes, lựa chọn alpha và replay evidence nằm trong metrics.csv, audit.json, protocol_lock.json, summary.json.

![So sánh trên cùng TEST](comparison.png)

## Tổng hợp và nhận xét

Macro là trung bình cộng năm metric theo bệnh, trọng số mỗi bệnh1/5. RMSE macro là trung bình năm RMSE; pooled RMSE tính trên13.860 cặp được ghi riêng trong summary.json, không trộn hai định nghĩa.

| Mô hình | Macro MAE | Macro RMSE | Macro deviance |
|---|---:|---:|---:|
| Historical Mean (TRAIN) | 6.256179 | 12.288603 | 4.858016 |
| Poisson Regression (TRAIN) | 8.417772 | 15.509643 | 11.030339 |
| LightGBM Poisson TRAIN-only | 6.556891 | 12.572081 | 5.215413 |
| LightGBM final (TRAIN+VAL) | 5.815912 | 11.116608 | 3.958096 |

**Kết luận cần giữ khi bảo vệ:** cùng tập fit TRAIN, Historical Mean tốt hơn LightGBM TRAIN-only ở cả ba metric macro; vì vậy thực nghiệm này không chứng minh LightGBM luôn tốt hơn phương pháp đơn giản. LightGBM TRAIN-only tốt hơn Poisson Regression ở cả ba metric trên đủ năm bệnh. LightGBM final có macro tốt nhất, nhưng đã học thêm VALIDATION. Riêng ID6, final vẫn kém Historical Mean ở MAE (4,322440 so với 4,315750) và RMSE (7,938712 so với 7,707883), dù deviance tốt hơn. Không xóa hoặc làm nhẹ các kết quả này.

Alpha Poisson Regression được chọn là giá trị nhỏ nhất trong lưới đã khai báo. Lưới chỉ gồm ba giá trị, không chứng minh cấu hình tối ưu toàn cục. Không mở rộng lưới hoặc sửa preprocessing sau khi nhìn kết quả TEST.

Đối chiếu thuật toán cùng TRAIN (LightGBM TRAIN-only so với hai baseline):
- **169 — Các bệnh viêm phổi - Pneumonia:** so Historical Mean (TRAIN): tốt hơn ở không metric nào; kém hơn ở MAE, RMSE, mean_poisson_deviance; so Poisson Regression (TRAIN): tốt hơn ở MAE, RMSE, mean_poisson_deviance; kém hơn ở không metric nào.
- **170 — Viêm phế quản và viêm tiểu phế quản cấp - Acute bronchitis and acute bronchiolitis:** so Historical Mean (TRAIN): tốt hơn ở MAE, mean_poisson_deviance; kém hơn ở RMSE; so Poisson Regression (TRAIN): tốt hơn ở MAE, RMSE, mean_poisson_deviance; kém hơn ở không metric nào.
- **165 — Viêm họng và viêm amidan cấp - Acute pharyngitis and acute tonsillitis:** so Historical Mean (TRAIN): tốt hơn ở RMSE, mean_poisson_deviance; kém hơn ở MAE; so Poisson Regression (TRAIN): tốt hơn ở MAE, RMSE, mean_poisson_deviance; kém hơn ở không metric nào.
- **6 — Các bệnh nhiễm khuẩn ruột khác - Other intestinal infectious diseases:** so Historical Mean (TRAIN): tốt hơn ở không metric nào; kém hơn ở MAE, RMSE, mean_poisson_deviance; so Poisson Regression (TRAIN): tốt hơn ở MAE, RMSE, mean_poisson_deviance; kém hơn ở không metric nào.
- **176 — Hen - Asthma:** so Historical Mean (TRAIN): tốt hơn ở MAE; kém hơn ở RMSE, mean_poisson_deviance; so Poisson Regression (TRAIN): tốt hơn ở MAE, RMSE, mean_poisson_deviance; kém hơn ở không metric nào.

Ưu điểm của LightGBM là mô tả được quan hệ phi tuyến/tương tác, nhưng lợi thế này phải được đối chiếu với metric thật ở từng bệnh. Poisson Regression đơn giản, ít tham số và dễ kiểm tra; không dùng kết quả thua/thắng để suy ra quan hệ nhân quả. Historical Mean rẻ, minh bạch và vẫn có thể tốt hơn khi dữ liệu thay đổi theo thời gian. Giữ toàn bộ kết quả bất lợi trong bảng.

## Đoạn dùng trong luận văn

“Thực nghiệm đối chứng được thực hiện trên năm nhóm bệnh demo (ID 169, 170, 165, 6, 176), với target là số lượt encounter bệnh viện trong 14 ngày, giữ nguyên 45 đặc trưng và split thời gian có purge 13 ngày. Các mô hình được đánh giá trên cùng 2.772 context TEST mỗi bệnh. Trong điều kiện cùng học TRAIN, macro-MAE của Historical Mean, Poisson Regression và LightGBM Poisson TRAIN-only lần lượt là 6,2562; 8,4178 và 6,5569. Như vậy LightGBM tốt hơn hồi quy Poisson tuyến tính trên cấu hình khảo sát, nhưng không tốt hơn trung bình lịch sử về metric macro. LightGBM final đạt macro-MAE 5,8159; tuy nhiên model này đã học thêm VALIDATION, nên không thể quy toàn bộ cải thiện cho thuật toán. Kết quả ủng hộ việc duy trì baseline đơn giản khi đánh giá mô hình, không chứng minh LightGBM ưu việt trên toàn bộ 221 bệnh hoặc có độ tin cậy lâm sàng.”

## Giới hạn và khả năng tái lập

- Năm bệnh không phải mẫu ngẫu nhiên/đại diện221 bệnh; không suy rộng hoặc tuyên bố ý nghĩa thống kê.
- Target đếm lượt bệnh viện, không phải số trẻ duy nhất, incidence cộng đồng hoặc xác suất cá nhân.
- H14 overlap tạo phụ thuộc; không dùng số query như kích thước mẫu độc lập cho kiểm định.
- Weather lịch sử ở HCM, current weather dùng toàn ngày D; không giả định sẵn có đầu ngày hoặc dùng dữ liệu weather tương lai.
- TEST lịch sử đã xem; không dùng kết quả lần này để sửa recipe/model/baseline hoặc lựa chọn bệnh.
- Bản final có thêm dữ liệu fit nên không phải phép cô lập tác động thuật toán so với baseline TRAIN-only.
- Không có ablation nên không kết luận thời tiết gây cải thiện; không khẳng định clinical reliability.
- Không bắt buộc mở thêm thuật toán hoặc retrain để dùng bảng này trong luận văn. Nếu cần kết luận cho221 nhóm/external validation thì đó là phạm vi nghiên cứu khác.

Xem README.md để chạy và verify; không overwrite kết quả đã có. Dữ liệu/predictions trung gian ở thư mục tạm riêng ngoài repo; không đưa lên Git.
