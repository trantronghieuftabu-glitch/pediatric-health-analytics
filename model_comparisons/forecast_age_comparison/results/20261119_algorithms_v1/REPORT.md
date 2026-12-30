# Benchmark thuật toán Forecast AI — cùng dữ liệu tuổi mới

Run `20261119_algorithms_v1`. Nghiên cứu offline; chưa tích hợp model vào production.

## 1. Dữ liệu, môi trường và tính công bằng

Đọc trực tiếp `model_comparisons\forecast_age_comparison\results\20261119_age_rules_v1\monthly_new.csv.gz` của rf_new_rule. SHA-256 `65c1ab5bc28154f900885e49b7242bcb5ef50c4cb5ddedbb1398e978f4ddee6f`. Giữ 257.771 lượt, 52 kỳ, 236 nhóm bệnh; tuổi ưu tiên Excel month, các mốc 0–11 / 12–71 / 72–131 / 132–191 / từ 192, thiếu/sai và ICD/cohort giữ nguyên thí nghiệm trước.

Môi trường `D:\Users\LENOVO\anaconda3\envs\seasonal_backend\python.exe`; Python 3.11.15, sklearn 1.5.2, NumPy 2.1.3, pandas 2.2.3. Không tạo môi trường. XGBoost/CatBoost và phụ thuộc được cài sau phê duyệt của người dùng; 59 package cũ được pin và giữ nguyên phiên bản, pip check PASS. Có snapshot/installation report trong run. Giới hạn CPU/OpenMP/BLAS 2 threads trong tiến trình nghiên cứu.

| Thuật toán | Trạng thái | Phiên bản/lý do |
|---|---|---|
| Random Forest tuổi mới | AVAILABLE | 1.5.2 |
| Extra Trees | AVAILABLE | 1.5.2 |
| HistGradientBoosting | AVAILABLE | 1.5.2 |
| LightGBM | AVAILABLE | 4.7.0 |
| XGBoost | AVAILABLE | 3.2.0 |
| CatBoost | AVAILABLE | 1.2.10 |

Giữ nguyên 15 feature gốc. Mọi thuật toán nhận cùng one-hot dense cho 3 categorical và 12 numeric passthrough, encoder chỉ fit trên train. One-hot có thể tạo nhiều cột máy học nhưng không bổ sung thông tin/feature nghiệp vụ, không áp đặt thứ tự cho tên bệnh. Dense thay sparse để HistGradientBoosting dùng được; đổi biểu diễn, không đổi giá trị.

CatBoost Poisson dùng đầu ra Exponent (số lượt), không chấm log-count; đã kiểm tra đối chiếu exp(RawFormulaVal) bằng test. Xem [tài liệu CatBoost predict](https://catboost.ai/docs/en/concepts/python-reference_catboostregressor_predict). CatBoost predict giới hạn thread_count=2 riêng vì mặc định của predict có thể dùng mọi core.

RF được fit lại trong cùng môi trường benchmark, không nạp pickle sklearn 1.8 vào sklearn 1.5. Chênh lệch nhỏ với RF lần trước có thể do thư viện/biểu diễn số học; tập feature gốc, cutoff và actual được đối chiếu riêng. Thời gian không phải benchmark máy chủ production.

## 2. Chia thời gian và chọn tham số

Validation: fit đến 2023-10, chấm 2023-11–2024-04. Chọn cấu hình bằng trung bình 4 tỷ số RMSE/WAPE so naive ở cấp A/B. Sau đó khóa tham số, fit lại đến 2024-04; test 2024-05–2025-04. Không early-stop bằng test; HistGradientBoosting tắt random internal validation. RF 300 cây/leaf=2/seed=42 cố định làm đối chứng; các grid khác nằm trong config trước khi chấm test.

Cohort trước cutoff: 753 tổ hợp; 29.367 dòng train và 9.036 dòng feature test như rf_new_rule. Có 1649 lượt test thuộc cohort mới: actual vẫn giữ, phần không có dự báo được tính thiếu dự báo, không loại khỏi mẫu số.

Chi tiết từng cấu hình và score validation: `validation_results.json`; cấu hình đã chọn: `selected_parameters.json`. Test dùng để so sánh/đề xuất thuật toán, không chỉnh hyperparameter sau khi thấy test; model được chọn vẫn cần một giai đoạn actual độc lập mới để nghiệm thu cuối.

## 3. Định nghĩa chỉ số và MASE

A = nhóm bệnh × tháng (2.832 quan sát); B = nhóm bệnh × nhóm tuổi × tháng (16.992 quan sát, đủ 6 nhãn kể cả Không rõ). Actual tổng giống nhau ở A/B và giữa mọi thuật toán. MAE/RMSE/Bias đơn vị lượt, WAPE/Bias_pct đơn vị %. R² không phải Accuracy. Dự báo âm clip về 0 đồng nhất.

Với mỗi chuỗi i: q_i = mean(|y_i,t − y_i,t−1|) trên lịch sử train đến 04/2024, không dùng test. MASE_pooled = MAE_test / mean_i(q_i), giữ cả chuỗi q_i=0 trong panel; MASE_macro = mean_i(MAE_i/q_i) chỉ trên chuỗi q_i>0. Nếu mẫu số pooled=0 thì N/A. Mọi dòng ghi số chuỗi scale=0, actual và MAE của chúng; không âm thầm bỏ các chuỗi này khỏi MAE/RMSE/WAPE/Bias.

MASE theo tháng dùng cùng scale train; bảng tuổi/support dùng scale train của đúng tập con. MASE<1 là tốt hơn mức biến động naive *trong train*, không tự động chứng minh vượt naive trên test. File `mase_train_scales_A.csv`/`B.csv` chứa toàn bộ mẫu số và train_count.

## 4. One-step: kết quả chính

Mỗi tháng chỉ dùng actual đã quan sát đến tháng trước, không refit trong test. So sánh float chưa làm tròn như lần trước.

### A — Nhóm bệnh × tháng

| model | mae | rmse | r2 | wape_pct | bias | mase_pooled | mase_macro |
|---|---|---|---|---|---|---|---|
| Lặp tháng trước | 6.5537 | 21.5672 | 0.9357 | 24.0567 | 0.7952 | 1.2151 | 1.6714 |
| Random Forest tuổi mới | 6.3268 | 22.3947 | 0.9307 | 23.2240 | 0.7302 | 1.1730 | 1.6219 |
| Extra Trees | 6.1383 | 21.5090 | 0.9361 | 22.5319 | 0.5371 | 1.1381 | 1.6942 |
| HistGradientBoosting | 6.5608 | 23.4994 | 0.9237 | 24.0831 | 0.7301 | 1.2164 | 2.0716 |
| LightGBM | 6.5114 | 24.2624 | 0.9187 | 23.9015 | 0.3533 | 1.2073 | 1.8219 |
| XGBoost | 6.1707 | 21.2483 | 0.9376 | 22.6511 | 0.0606 | 1.1441 | 1.8546 |
| CatBoost | 6.3115 | 21.5832 | 0.9356 | 23.1679 | 0.7218 | 1.1702 | 2.0990 |

### B — Nhóm bệnh × nhóm tuổi × tháng

| model | mae | rmse | r2 | wape_pct | bias | mase_pooled | mase_macro |
|---|---|---|---|---|---|---|---|
| Lặp tháng trước | 1.4667 | 6.5793 | 0.9245 | 32.3029 | 0.1325 | 1.2702 | 1.5119 |
| Random Forest tuổi mới | 1.4660 | 6.8894 | 0.9172 | 32.2879 | 0.1217 | 1.2696 | 1.6606 |
| Extra Trees | 1.4146 | 6.4100 | 0.9283 | 31.1555 | 0.0895 | 1.2251 | 1.7071 |
| HistGradientBoosting | 1.5491 | 7.9105 | 0.8908 | 34.1179 | 0.1217 | 1.3415 | 2.1344 |
| LightGBM | 1.4752 | 7.7165 | 0.8961 | 32.4906 | 0.0589 | 1.2776 | 1.8540 |
| XGBoost | 1.4300 | 6.6166 | 0.9236 | 31.4952 | 0.0101 | 1.2384 | 1.8841 |
| CatBoost | 1.4638 | 6.9407 | 0.9160 | 32.2400 | 0.1203 | 1.2677 | 2.1649 |

### Bỏ tháng 04/2025 có thể chưa đầy đủ

| model | level | mae | rmse | wape_pct | bias | mase_pooled |
|---|---|---|---|---|---|---|
| Lặp tháng trước | A | 6.1545 | 19.9768 | 21.8003 | -0.0520 | 1.1411 |
| Lặp tháng trước | B | 1.4170 | 6.2274 | 30.1154 | -0.0087 | 1.2271 |
| Random Forest tuổi mới | A | 5.9254 | 21.1607 | 20.9887 | -0.0503 | 1.0986 |
| Random Forest tuổi mới | B | 1.4232 | 6.6764 | 30.2485 | -0.0084 | 1.2326 |
| Extra Trees | A | 5.7575 | 20.6058 | 20.3942 | -0.2288 | 1.0675 |
| Extra Trees | B | 1.3731 | 6.2357 | 29.1829 | -0.0381 | 1.1891 |
| HistGradientBoosting | A | 6.2309 | 22.2849 | 22.0710 | -0.0290 | 1.1553 |
| HistGradientBoosting | B | 1.5199 | 7.6309 | 32.3020 | -0.0048 | 1.3162 |
| LightGBM | A | 6.0865 | 21.4217 | 21.5594 | -0.5098 | 1.1285 |
| LightGBM | B | 1.4249 | 6.9892 | 30.2842 | -0.0850 | 1.2340 |
| XGBoost | A | 5.8007 | 20.1795 | 20.5472 | -0.7509 | 1.0755 |
| XGBoost | B | 1.3907 | 6.4282 | 29.5567 | -0.1252 | 1.2044 |
| CatBoost | A | 5.9332 | 20.4996 | 21.0166 | -0.0530 | 1.1001 |
| CatBoost | B | 1.4238 | 6.7855 | 30.2598 | -0.0088 | 1.2330 |

## 5. Chất lượng theo tháng, tuổi, sai số lớn và nhóm ít lượt

| model | age_group | actual_total | mae | rmse | wape_pct | bias | mase_pooled |
|---|---|---|---|---|---|---|---|
| Lặp tháng trước | 1-5 tuổi | 36078.0000 | 3.4636 | 11.5162 | 27.1883 | 0.4241 | 1.0889 |
| Lặp tháng trước | 11-15 tuổi | 8219.0000 | 1.3538 | 3.1838 | 46.6480 | 0.0763 | 1.5446 |
| Lặp tháng trước | 6-10 tuổi | 14123.0000 | 2.0258 | 6.8417 | 40.6217 | 0.1098 | 1.3978 |
| Lặp tháng trước | Dưới 1 tuổi | 18695.0000 | 1.9393 | 8.3734 | 29.3768 | 0.1843 | 1.4323 |
| Lặp tháng trước | Không rõ | 0.0000 | 0.0000 | 0.0000 | N/A | 0.0000 | 0.0000 |
| Lặp tháng trước | Trên 15 tuổi | 36.0000 | 0.0177 | 0.2109 | 138.8889 | 0.0007 | 0.2655 |
| Random Forest tuổi mới | 1-5 tuổi | 36078.0000 | 3.3953 | 11.7498 | 26.6517 | 0.2656 | 1.0674 |
| Random Forest tuổi mới | 11-15 tuổi | 8219.0000 | 1.3239 | 3.1021 | 45.6166 | 0.1817 | 1.5105 |
| Random Forest tuổi mới | 6-10 tuổi | 14123.0000 | 2.0281 | 6.8087 | 40.6693 | 0.2983 | 1.3994 |
| Random Forest tuổi mới | Dưới 1 tuổi | 18695.0000 | 2.0285 | 9.5233 | 30.7289 | -0.0260 | 1.4982 |
| Random Forest tuổi mới | Không rõ | 0.0000 | 0.0022 | 0.0519 | N/A | 0.0022 | 1.6718 |
| Random Forest tuổi mới | Trên 15 tuổi | 36.0000 | 0.0180 | 0.2270 | 141.9422 | 0.0085 | 0.2714 |
| Extra Trees | 1-5 tuổi | 36078.0000 | 3.2206 | 10.7159 | 25.2807 | 0.2479 | 1.0125 |
| Extra Trees | 11-15 tuổi | 8219.0000 | 1.3042 | 3.1028 | 44.9381 | 0.1507 | 1.4880 |
| Extra Trees | 6-10 tuổi | 14123.0000 | 1.9992 | 6.7381 | 40.0878 | 0.2264 | 1.3794 |
| Extra Trees | Dưới 1 tuổi | 18695.0000 | 1.9456 | 8.7541 | 29.4730 | -0.0950 | 1.4370 |
| Extra Trees | Không rõ | 0.0000 | 0.0020 | 0.0634 | N/A | 0.0020 | 1.5263 |
| Extra Trees | Trên 15 tuổi | 36.0000 | 0.0160 | 0.1829 | 125.9309 | 0.0052 | 0.2408 |
| HistGradientBoosting | 1-5 tuổi | 36078.0000 | 3.7966 | 14.9733 | 29.8021 | 0.4315 | 1.1936 |
| HistGradientBoosting | 11-15 tuổi | 8219.0000 | 1.3350 | 3.1840 | 46.0007 | 0.1813 | 1.5232 |
| HistGradientBoosting | 6-10 tuổi | 14123.0000 | 2.0041 | 6.9810 | 40.1873 | 0.1855 | 1.3829 |
| HistGradientBoosting | Dưới 1 tuổi | 18695.0000 | 2.1314 | 9.6100 | 32.2874 | -0.0836 | 1.5742 |
| HistGradientBoosting | Không rõ | 0.0000 | 0.0060 | 0.0423 | N/A | 0.0060 | 4.5726 |
| HistGradientBoosting | Trên 15 tuổi | 36.0000 | 0.0215 | 0.1653 | 168.9535 | 0.0094 | 0.3230 |
| LightGBM | 1-5 tuổi | 36078.0000 | 3.4703 | 13.9726 | 27.2409 | 0.2917 | 1.0910 |
| LightGBM | 11-15 tuổi | 8219.0000 | 1.2964 | 3.0530 | 44.6685 | 0.0859 | 1.4791 |
| LightGBM | 6-10 tuổi | 14123.0000 | 1.8941 | 6.0476 | 37.9821 | 0.0118 | 1.3070 |
| LightGBM | Dưới 1 tuổi | 18695.0000 | 2.1687 | 10.7758 | 32.8524 | -0.0468 | 1.6017 |
| LightGBM | Không rõ | 0.0000 | 0.0042 | 0.0378 | N/A | 0.0042 | 3.2120 |
| LightGBM | Trên 15 tuổi | 36.0000 | 0.0176 | 0.1513 | 138.1943 | 0.0065 | 0.2642 |
| XGBoost | 1-5 tuổi | 36078.0000 | 3.2832 | 11.0630 | 25.7717 | 0.1850 | 1.0322 |
| XGBoost | 11-15 tuổi | 8219.0000 | 1.2962 | 3.0410 | 44.6631 | 0.1132 | 1.4789 |
| XGBoost | 6-10 tuổi | 14123.0000 | 1.9171 | 6.2381 | 38.4433 | 0.0673 | 1.3228 |
| XGBoost | Dưới 1 tuổi | 18695.0000 | 2.0602 | 9.5968 | 31.2082 | -0.3163 | 1.5216 |
| XGBoost | Không rõ | 0.0000 | 0.0027 | 0.0282 | N/A | 0.0027 | 2.0327 |
| XGBoost | Trên 15 tuổi | 36.0000 | 0.0208 | 0.1698 | 163.4271 | 0.0087 | 0.3124 |
| CatBoost | 1-5 tuổi | 36078.0000 | 3.4277 | 12.4138 | 26.9060 | 0.4235 | 1.0776 |
| CatBoost | 11-15 tuổi | 8219.0000 | 1.3275 | 3.0404 | 45.7417 | 0.1551 | 1.5146 |
| CatBoost | 6-10 tuổi | 14123.0000 | 1.9319 | 5.9421 | 38.7401 | 0.1733 | 1.3331 |
| CatBoost | Dưới 1 tuổi | 18695.0000 | 2.0692 | 9.5059 | 31.3451 | -0.0447 | 1.5282 |
| CatBoost | Không rõ | 0.0000 | 0.0059 | 0.0375 | N/A | 0.0059 | 4.4929 |
| CatBoost | Trên 15 tuổi | 36.0000 | 0.0208 | 0.1538 | 163.7941 | 0.0088 | 0.3131 |

Tất cả chỉ số theo từng tháng: `monthly_metrics.csv` (A/B). Theo tuổi: `age_metrics.csv`. Sai số lớn nhất theo từng model/cấp: `largest_errors.csv`; P95/P99/max có trong `metrics.csv`.

| model | level | monthly_WAPE_std | worst_month | worst_WAPE | worst_RMSE |
|---|---|---|---|---|---|
| CatBoost | A | 12.2784 | 2025-04 | 63.9807 | 32.5927 |
| CatBoost | B | 11.3955 | 2025-04 | 69.8079 | 9.1184 |
| Extra Trees | A | 12.3355 | 2025-04 | 63.0879 | 29.6828 |
| Extra Trees | B | 11.4004 | 2025-04 | 68.5787 | 8.0833 |
| HistGradientBoosting | A | 11.6795 | 2025-04 | 62.2548 | 36.1859 |
| HistGradientBoosting | B | 10.7833 | 2025-04 | 68.5696 | 10.5052 |
| LightGBM | A | 13.6582 | 2025-04 | 68.3348 | 44.9022 |
| LightGBM | B | 13.1070 | 2025-04 | 74.3506 | 13.3116 |
| Lặp tháng trước | A | 13.0768 | 2025-04 | 66.8651 | 34.5243 |
| Lặp tháng trước | B | 12.8196 | 2025-04 | 73.8027 | 9.6364 |
| Random Forest tuổi mới | A | 12.9248 | 2025-04 | 65.6317 | 33.0567 |
| Random Forest tuổi mới | B | 11.8035 | 2025-04 | 70.9789 | 9.1251 |
| XGBoost | A | 12.1751 | 2025-04 | 62.5655 | 30.6363 |
| XGBoost | B | 11.3214 | 2025-04 | 68.2707 | 8.4156 |

Độ lệch chuẩn WAPE tháng mô tả biến động lỗi, không phải độ bất định từ nhiều seed. `stability.csv` có cả bản bỏ tháng cuối để tránh coi thiếu nguồn là model không ổn định.

| model | level | abs_error_p95 | abs_error_p99 | abs_error_max | mase_series_zero | zero_scale_actual |
|---|---|---|---|---|---|---|
| Lặp tháng trước | A | 27.0000 | 105.0700 | 364.0000 | 12 | 1594.0000 |
| Lặp tháng trước | B | 6.0000 | 22.0900 | 205.0000 | 663 | 1649.0000 |
| Random Forest tuổi mới | A | 25.0292 | 103.4493 | 376.0000 | 12 | 1594.0000 |
| Random Forest tuổi mới | B | 6.0195 | 23.3732 | 193.4613 | 663 | 1649.0000 |
| Extra Trees | A | 24.3083 | 92.7858 | 376.0000 | 12 | 1594.0000 |
| Extra Trees | B | 5.8834 | 22.0951 | 197.9473 | 663 | 1649.0000 |
| HistGradientBoosting | A | 23.2975 | 94.1630 | 408.3117 | 12 | 1594.0000 |
| HistGradientBoosting | B | 5.9799 | 23.9130 | 317.7355 | 663 | 1649.0000 |
| LightGBM | A | 24.2206 | 100.2813 | 586.9415 | 12 | 1594.0000 |
| LightGBM | B | 5.9138 | 22.3502 | 408.2340 | 663 | 1649.0000 |
| XGBoost | A | 24.5321 | 96.2842 | 376.0000 | 12 | 1594.0000 |
| XGBoost | B | 5.8918 | 22.7266 | 204.5275 | 663 | 1649.0000 |
| CatBoost | A | 24.6185 | 97.8720 | 376.0000 | 12 | 1594.0000 |
| CatBoost | B | 5.9243 | 21.6040 | 190.3930 | 663 | 1649.0000 |

Support chia theo số lượt train: 0, 1–10, 11–50, 51–200, >200. Ở A là support nhóm bệnh; ở B là support từng ô bệnh-tuổi. Chỉ dùng train để xác định bucket; giữ nguyên mọi actual test. Chi tiết: `support_metrics.csv`.

| model | support | actual_total | mae | wape_pct | mase_pooled |
|---|---|---|---|---|---|
| Lặp tháng trước | zero | 1594.0000 | 5.0556 | 45.6713 | N/A |
| Lặp tháng trước | 1-10 | 138.0000 | 0.2901 | 136.2319 | 1.6469 |
| Lặp tháng trước | 11-50 | 709.0000 | 1.1233 | 95.0635 | 1.4652 |
| Random Forest tuổi mới | zero | 1594.0000 | 11.0694 | 100.0000 | N/A |
| Random Forest tuổi mới | 1-10 | 138.0000 | 0.3362 | 157.8449 | 1.9082 |
| Random Forest tuổi mới | 11-50 | 709.0000 | 1.0504 | 88.8947 | 1.3701 |
| Extra Trees | zero | 1594.0000 | 11.0694 | 100.0000 | N/A |
| Extra Trees | 1-10 | 138.0000 | 0.3678 | 172.7223 | 2.0880 |
| Extra Trees | 11-50 | 709.0000 | 1.0612 | 89.8080 | 1.3842 |
| HistGradientBoosting | zero | 1594.0000 | 11.0694 | 100.0000 | N/A |
| HistGradientBoosting | 1-10 | 138.0000 | 0.5300 | 248.8688 | 3.0086 |
| HistGradientBoosting | 11-50 | 709.0000 | 1.1465 | 97.0201 | 1.4954 |
| LightGBM | zero | 1594.0000 | 11.0694 | 100.0000 | N/A |
| LightGBM | 1-10 | 138.0000 | 0.4204 | 197.4194 | 2.3866 |
| LightGBM | 11-50 | 709.0000 | 1.0766 | 91.1050 | 1.4042 |
| XGBoost | zero | 1594.0000 | 11.0694 | 100.0000 | N/A |
| XGBoost | 1-10 | 138.0000 | 0.4366 | 205.0138 | 2.4784 |
| XGBoost | 11-50 | 709.0000 | 1.0919 | 92.4072 | 1.4243 |
| CatBoost | zero | 1594.0000 | 11.0694 | 100.0000 | N/A |
| CatBoost | 1-10 | 138.0000 | 0.5510 | 258.7292 | 3.1278 |
| CatBoost | 11-50 | 709.0000 | 1.1221 | 94.9595 | 1.4636 |

## 6. Nhiều bước đúng cơ chế Backend

Backend hỗ trợ horizon 1–3: clip rồi np.round từng ô tuổi thành integer, đưa chính dự báo integer vào lag kỳ sau. Benchmark tái hiện đúng, không lấy actual tương lai. Mỗi origin chỉ biết actual đến origin; origin lăn qua test là hợp lệ, model vẫn cố định. Baseline nhiều bước giữ nguyên mức tháng origin, không nhìn actual tháng giữa.

Bảng recursive chấm đầu ra đã làm tròn; không trộn với bảng one-step float. H1 có 12 origin; H2 11, H3 10 vì chưa có actual ngoài 04/2025. Cùng tập origin/target giữa các model ở mỗi horizon; không diễn giải khác biệt H1/H3 thuần túy là suy giảm theo horizon vì tập tháng khác nhau.

| model | horizon | level | n | mae | rmse | wape_pct | bias | mase_pooled |
|---|---|---|---|---|---|---|---|---|
| CatBoost | 1 | A | 2832 | 6.1981 | 21.6009 | 22.7515 | 0.4389 | 1.1492 |
| CatBoost | 1 | B | 16992 | 1.4201 | 6.9480 | 31.2776 | 0.0732 | 1.2299 |
| CatBoost | 2 | A | 2596 | 7.3317 | 24.4383 | 27.0682 | 0.1606 | 1.3593 |
| CatBoost | 2 | B | 15576 | 1.6043 | 7.8297 | 35.5386 | 0.0268 | 1.3894 |
| CatBoost | 3 | A | 2360 | 7.5322 | 24.7848 | 28.1832 | 0.3161 | 1.3965 |
| CatBoost | 3 | B | 14160 | 1.6840 | 7.9104 | 37.8070 | 0.0527 | 1.4584 |
| Extra Trees | 1 | A | 2832 | 6.0809 | 21.4948 | 22.3212 | 0.3972 | 1.1274 |
| Extra Trees | 1 | B | 16992 | 1.3922 | 6.4106 | 30.6632 | 0.0662 | 1.2057 |
| Extra Trees | 2 | A | 2596 | 7.3005 | 24.9824 | 26.9530 | 0.3898 | 1.3536 |
| Extra Trees | 2 | B | 15576 | 1.5806 | 7.4954 | 35.0139 | 0.0650 | 1.3689 |
| Extra Trees | 3 | A | 2360 | 7.5030 | 25.7039 | 28.0738 | 0.5987 | 1.3911 |
| Extra Trees | 3 | B | 14160 | 1.6461 | 7.7052 | 36.9556 | 0.0998 | 1.4256 |
| HistGradientBoosting | 1 | A | 2832 | 6.4460 | 23.5003 | 23.6614 | 0.4862 | 1.1951 |
| HistGradientBoosting | 1 | B | 16992 | 1.5071 | 7.9123 | 33.1933 | 0.0810 | 1.3052 |
| HistGradientBoosting | 2 | A | 2596 | 7.7146 | 27.3995 | 28.4818 | 0.6506 | 1.4303 |
| HistGradientBoosting | 2 | B | 15576 | 1.7567 | 9.5690 | 38.9149 | 0.1084 | 1.5214 |
| HistGradientBoosting | 3 | A | 2360 | 8.0220 | 27.7941 | 30.0160 | 0.7924 | 1.4873 |
| HistGradientBoosting | 3 | B | 14160 | 1.8356 | 9.6192 | 41.2094 | 0.1321 | 1.5896 |
| LightGBM | 1 | A | 2832 | 6.4410 | 24.2750 | 23.6432 | 0.1317 | 1.1942 |
| LightGBM | 1 | B | 16992 | 1.4462 | 7.7176 | 31.8505 | 0.0220 | 1.2524 |
| LightGBM | 2 | A | 2596 | 7.5489 | 25.7051 | 27.8703 | -0.4310 | 1.3996 |
| LightGBM | 2 | B | 15576 | 1.6304 | 8.1976 | 36.1160 | -0.0718 | 1.4119 |
| LightGBM | 3 | A | 2360 | 7.7250 | 25.5000 | 28.9046 | -0.7894 | 1.4323 |
| LightGBM | 3 | B | 14160 | 1.6639 | 8.0044 | 37.3551 | -0.1316 | 1.4410 |
| Lặp tháng trước | 1 | A | 2832 | 6.5537 | 21.5672 | 24.0567 | 0.7952 | 1.2151 |
| Lặp tháng trước | 1 | B | 16992 | 1.4667 | 6.5793 | 32.3029 | 0.1325 | 1.2702 |
| Lặp tháng trước | 2 | A | 2596 | 8.5116 | 29.8016 | 31.4243 | 1.0932 | 1.5781 |
| Lặp tháng trước | 2 | B | 15576 | 1.7811 | 8.7571 | 39.4539 | 0.1822 | 1.5424 |
| Lặp tháng trước | 3 | A | 2360 | 9.3674 | 34.9580 | 35.0499 | 1.8665 | 1.7368 |
| Lặp tháng trước | 3 | B | 14160 | 1.9416 | 10.0350 | 43.5892 | 0.3111 | 1.6814 |
| Random Forest tuổi mới | 1 | A | 2832 | 6.2797 | 22.3900 | 23.0509 | 0.6137 | 1.1643 |
| Random Forest tuổi mới | 1 | B | 16992 | 1.4461 | 6.8927 | 31.8492 | 0.1023 | 1.2523 |
| Random Forest tuổi mới | 2 | A | 2596 | 7.8490 | 27.9276 | 28.9782 | 0.8297 | 1.4553 |
| Random Forest tuổi mới | 2 | B | 15576 | 1.6785 | 8.5293 | 37.1813 | 0.1383 | 1.4536 |
| Random Forest tuổi mới | 3 | A | 2360 | 8.5347 | 32.0043 | 31.9344 | 1.2093 | 1.5824 |
| Random Forest tuổi mới | 3 | B | 14160 | 1.8145 | 9.5761 | 40.7369 | 0.2016 | 1.5714 |
| XGBoost | 1 | A | 2832 | 6.0960 | 21.2485 | 22.3769 | -0.1540 | 1.1303 |
| XGBoost | 1 | B | 16992 | 1.3988 | 6.6182 | 30.8071 | -0.0257 | 1.2114 |
| XGBoost | 2 | A | 2596 | 7.2989 | 24.7673 | 26.9473 | -0.4908 | 1.3533 |
| XGBoost | 2 | B | 15576 | 1.5962 | 7.8479 | 35.3580 | -0.0818 | 1.3823 |
| XGBoost | 3 | A | 2360 | 7.5301 | 24.7579 | 28.1753 | -0.5140 | 1.3961 |
| XGBoost | 3 | B | 14160 | 1.6665 | 7.9316 | 37.4122 | -0.0857 | 1.4432 |

![So sánh thuật toán](algorithm_comparison.png)

## 7. Hiệu năng và triển khai

| model | train_seconds | predict_seconds | predict_ms_per_1000_rows | recursive_predict_seconds | artifact_mb |
|---|---|---|---|---|---|
| Lặp tháng trước | 0.0000 | 0.0406 | 2.3912 | 0.2461 | 0.0000 |
| Random Forest tuổi mới | 83.7316 | 0.4038 | 44.6862 | 2.4342 | 43.5643 |
| Extra Trees | 151.3566 | 0.2313 | 25.6018 | 1.5935 | 44.0882 |
| HistGradientBoosting | 5.1335 | 0.2019 | 22.3468 | 0.5918 | 0.1787 |
| LightGBM | 0.7012 | 0.0822 | 9.0963 | 0.3130 | 0.2599 |
| XGBoost | 2.7574 | 0.0465 | 5.1433 | 0.1735 | 0.1481 |
| CatBoost | 2.7341 | 0.0244 | 2.6981 | 0.1457 | 0.1172 |

Train_seconds gồm fit encoder+model cho lần fit cuối đến 04/2024; thời gian thử validation tách trong timings.csv. Predict_seconds chỉ transform+predict khi feature/model đã có RAM, không tính IO/SQL/UI. Baseline không có fit (0 giây), inference đo thao tác dịch lịch sử; số dòng/workload có trong timings.csv. Không phải đo HTTP production.

Joblib lưu pipeline đầy đủ, không cần module custom model. Phải dùng môi trường/version phù hợp khi nạp; nếu Backend chạy sklearn khác phiên bản cần nghiệm thu tương thích hoặc refit trong runtime đích. Thư viện chưa có không được coi là đã triển khai được. Không overwrite model production hoặc đổi contract tuổi mới vào Backend ở nhiệm vụ này.

## 8. Đề xuất dựa trên nhiều tiêu chí

Các gate đã ghi trong config trước khi test: WAPE A/B cải thiện ≥3% so RF; RMSE A/B và bản bỏ tháng cuối không xấu hơn 2%; H3 WAPE/RMSE không xấu hơn 5%; MASE pooled của nhóm bệnh support≤50 không xấu hơn 10%. Sau gate, xếp theo trung bình tỷ số WAPE/RMSE A/B so RF. Không chọn bằng một metric riêng lẻ.

| Model | Qua mọi gate | Điểm tỷ số (thấp tốt) | Gate chưa đạt |
|---|---|---|---|
| Extra Trees | False | 0.9565 | A_WAPE_improves_3pct |
| HistGradientBoosting | False | 1.0728 | A_WAPE_improves_3pct, A_RMSE_stable, A_without_Apr_RMSE, B_WAPE_improves_3pct, B_RMSE_stable, B_without_Apr_RMSE |
| LightGBM | False | 1.0597 | A_WAPE_improves_3pct, A_RMSE_stable, B_WAPE_improves_3pct, B_RMSE_stable, B_without_Apr_RMSE |
| XGBoost | False | 0.9650 | A_WAPE_improves_3pct, B_WAPE_improves_3pct |
| CatBoost | False | 0.9918 | A_WAPE_improves_3pct, B_WAPE_improves_3pct |

**Kết luận của gate định trước: chưa thay Random Forest tự động.** Không ứng viên nào qua tất cả gate. Đây là kết luận theo ngưỡng thực dụng đã khóa, không phải bằng chứng RF có sai số thấp nhất. Đề xuất kỹ thuật cho người dùng lựa chọn được phân tích riêng ở mục 10.

Giới hạn: một seed và một split ngoài mẫu, validation 6 tháng, tháng cuối có thể thiếu. Kết quả chưa chứng minh ý nghĩa thống kê/khả năng tổng quát sang dữ liệu mới; không có actual mới ngoài nguồn đến 04/2025. Không gọi đây là dự báo đã cập nhật đến 2026.

## 9. Tái lập, kiểm thử và an toàn

Xem ALGORITHM_BENCHMARK.md. Config, môi trường, source/input SHA-256, model và toàn bộ dự báo ở run này. Lần trước được kiểm tra hash trước/sau và giữ nguyên. Không kết nối Database hoặc gọi API, không sửa Backend/Frontend/Count V2/model production, không stage/commit/push. Chỉ cài package đã được phê duyệt. Kết quả kiểm chứng độc lập và pytest được bổ sung trong verification.json và tests.xml sau khi chạy.

Kết quả thực thi cuối: **43 tests PASS, 0 FAIL**, xem `tests.xml`. Kiểm chứng độc lập: **112 dòng metrics PASS**, gồm one-step và recursive, mẫu số MASE từ train, actual giữa các thuật toán, lựa chọn validation, tổng lượt và hashes. `data_parity.json` xác nhận feature từ Python 3.14 của lần trước và Conda 3.11 khớp (categorical/target chính xác, numeric tolerance 1e-12). `pip check` PASS; không nâng cấp hoặc xóa 59 package đã có.

Đã nạp lại đủ sáu model đã lưu và tái dựng độc lập **54 lô dự báo recursive** (3 origin × 3 horizon × 6 model), kết quả integer và feedback khớp file dự báo. Không chỉ kiểm tra file model tồn tại hoặc tính lại metrics từ CSV.

Đã tạo và xem ảnh render `algorithm_comparison.png`; không có nhãn bị cắt. Hai hình bổ sung đọc từ CSV thực nghiệm:

![WAPE theo tháng](monthly_stability.png)

![Dự báo recursive theo horizon](recursive_horizons.png)

## 10. Diễn giải kỹ sư và đề xuất cuối cho người dùng lựa chọn

**Extra Trees là ứng viên ưu tiên để nghiệm thu tiếp trước khi tích hợp Forecast AI. Chưa thay model production.** Đây là lựa chọn cân bằng về chất lượng tổng hợp, nhóm tuổi, độ ổn định nhiều bước và phụ thuộc vận hành. Không có một mô hình thắng mọi chỉ số.

### Vì sao ưu tiên Extra Trees?

- Cấu hình đã chọn bằng validation: 300 cây, `min_samples_leaf=4`, `max_features=0.8`, seed 42, 2 threads. Không thay tham số sau khi chấm test.
- So RF mới, cấp A giảm MAE/WAPE **2.9803%**, RMSE **3.9548%**; cấp B giảm MAE/WAPE **3.5071%**, RMSE **6.9584%**. WAPE tốt hơn RF trong **9/12 tháng ở A, 11/12 tháng ở B**.
- Lợi thế vẫn còn khi bỏ 04/2025: WAPE A **20.3942%** so RF **20.9887%**; WAPE B **29.1829%** so RF **30.2485%**.
- Recursive H3: RMSE A **25.7039** so RF **32.0043** (giảm **19.6862%**), RMSE B **7.7052** so **9.5761** (giảm **19.5377%**). Không dùng actual giữa các bước.
- Cải thiện rõ ở hai nhóm chiếm nhiều lượt: dưới 1 tuổi và 1–5 tuổi. Thuật toán thuộc sklearn sẵn có, không cần engine mới. Model khoảng **44.09 MiB**, fit cuối **151.36 giây**, suy luận 9.036 ô khoảng **0.231 giây** khi model/feature có RAM; không phải latency HTTP.

Gate A yêu cầu giảm WAPE ít nhất 3%, trong khi quan sát được 2.9803% — thiếu khoảng **0.0197 điểm phần trăm cải thiện tương đối**. Không hạ ngưỡng sau khi thấy test. Tuy nhiên, ngưỡng này không phải kiểm định ý nghĩa thống kê; việc sát dưới ngưỡng không chứng minh RF tốt hơn Extra Trees. Vì vậy tách rõ **ứng viên nghiên cứu ưu tiên** và **quyết định thay production**.

### Những đánh đổi cần giữ nguyên trong kết luận

- XGBoost có RMSE A thấp nhất (**21.2483**) và Bias A gần 0 (**+0.0606**), model khoảng **0.148 MiB**, fit **2.76 giây**. Đây là lựa chọn thứ hai mạnh nếu ưu tiên tốc độ/dung lượng. Nhưng chất lượng cấp B và nhóm dưới 1 tuổi kém Extra Trees; không chọn chỉ vì nhanh hoặc một RMSE.
- Extra Trees không tốt hơn mọi mẫu: max lỗi một ô tuổi tăng nhẹ từ RF **193.46** lên **197.95** dù P99 và RMSE tổng thể giảm. Ở nhóm bệnh chỉ có 1–10 lượt train, MASE pooled tăng từ **1.9082** lên **2.0880**. Macro MASE A/B cũng kém RF, cho thấy lợi ích chưa đồng đều ở mọi chuỗi hiếm.
- Nhóm trên 15 tuổi chỉ có **36 lượt test**; nhóm Không rõ có **0 lượt test**. Không thể tuyên bố chất lượng chắc chắn cho hai nhóm này từ WAPE; các chỉ số không xác định giữ N/A.
- HistGradientBoosting và LightGBM kém RF ở WAPE/RMSE chính trong grid này; LightGBM có max lỗi A **586.94**, HGB **408.31**. CatBoost không cải thiện rõ ở cấp B. Không suy ra các thư viện này luôn kém: chỉ thử hai cấu hình cố định và cùng one-hot, chưa khảo sát toàn bộ cách mã hóa/tuning.
- Sau khi bỏ tháng cuối, baseline lặp tháng trước vẫn có RMSE A tốt hơn Extra Trees (**19.9768** so **20.6058**). Extra Trees tốt hơn về WAPE; không mô tả là vượt baseline toàn diện.

### Giới hạn cohort quan trọng hơn việc đổi thuật toán

Có **1.594 lượt test thuộc nhóm bệnh không có lượt trước cutoff 04/2024**, bao gồm Sởi. Dưới chính sách cohort được giữ nguyên, các model không phát dự báo cho các tổ hợp này; actual vẫn được tính đầy đủ, và `forecast_available=false` phân biệt việc không có dự báo với dự báo bệnh thực sự bằng 0.

Ví dụ **Sởi tháng 12/2024: actual 376 lượt, không có dự báo từ các model đã fit đến 04/2024**. Đây là lỗi lớn nhất chung của RF/Extra Trees/XGBoost trong bài test; không thể sửa bằng cách đổi tên thuật toán. Không được suy diễn rằng model production đã học đến 04/2025 cũng chưa thấy nhóm này. Nghiên cứu không tự sửa cohort hoặc cơ chế Backend.

### Điều kiện trước khi đưa vào Forecast AI

Người dùng lựa chọn ứng viên sau khi đọc báo cáo. Nếu chọn Extra Trees: cần nhiệm vụ riêng để refit trên dữ liệu được phê duyệt, đồng bộ cách tạo đầu vào tuổi mới trong Forecast, kiểm tra version/runtime và nghiệm thu API/rollback. Artifact `models/20261119_algorithms_v1/extra_trees.joblib` hiện **chỉ fit đến 04/2024** để bảo vệ holdout; chưa phải bản đã refit toàn bộ dữ liệu để triển khai.

Chưa có actual ngoài 04/2025 để xác nhận lợi thế này ở giai đoạn mới; một seed và một split không đủ khẳng định vượt trội phổ quát. Các con số diễn giải và lựa chọn được lưu thêm ở `engineering_assessment.json`; không thay đổi gate, tham số hoặc số đo để tạo ra kết luận thuận lợi.
