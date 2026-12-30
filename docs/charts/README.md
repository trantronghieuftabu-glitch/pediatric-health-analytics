# Biểu đồ so sánh mô hình AI của Graduation

Bộ hình gồm **19 PNG nền trắng**. 11 hình được vẽ từ số liệu đã lưu ở 300 dpi. 8 hình sao chép nguyên bản và giữ độ phân giải gốc.

## Forecast AI

Benchmark **20261119_algorithms_v1** dùng Validation từ 11/2023 đến 04/2024 để chọn siêu tham số cho từng thuật toán. Các mô hình được fit lại đến 04/2024 rồi đánh giá trên Test từ 05/2024 đến 04/2025. Cấp A là nhóm bệnh × tháng. Cấp B thêm nhóm tuổi. [Báo cáo benchmark](../../model_comparisons/forecast_age_comparison/results/20261119_algorithms_v1/REPORT.md)

| Biểu đồ | Tập và ý nghĩa | Nguồn |
| --- | --- | --- |
| [01. MAE, RMSE và WAPE trên Validation](Forecast_AI/01_Validation_MAE_RMSE_WAPE.png) | So cấu hình được chọn của sáu thuật toán ở cấp A và B. | [Kết quả ứng viên](../../model_comparisons/forecast_age_comparison/results/20261119_algorithms_v1/validation_results.json), [cấu hình đã chọn](../../model_comparisons/forecast_age_comparison/results/20261119_algorithms_v1/selected_parameters.json) |
| [02. MAE, RMSE và WAPE trên Test](Forecast_AI/02_Test_MAE_RMSE_WAPE.png) | So sáu mô hình với đối chứng lặp tháng trước ở dự báo trước một tháng. | [Chỉ số Test](../../model_comparisons/forecast_age_comparison/results/20261119_algorithms_v1/metrics.csv), cửa sổ đầy đủ |
| [03. WAPE, RMSE và MASE](Forecast_AI/03_Test_ban_goc_WAPE_RMSE_MASE.png) | Bản gốc Test dự báo trước một tháng. MASE pooled chuẩn hóa MAE theo mức biến động của chuỗi trong Train. | [Chỉ số Test](../../model_comparisons/forecast_age_comparison/results/20261119_algorithms_v1/metrics.csv), [PNG gốc](../../model_comparisons/forecast_age_comparison/results/20261119_algorithms_v1/algorithm_comparison.png) |
| [04. WAPE theo tháng](Forecast_AI/04_Test_ban_goc_WAPE_theo_thang.png) | Test theo từng tháng. Sai số tăng rõ vào 04/2025, tháng cuối có thể chưa đủ dữ liệu. CSV lưu giá trị từng điểm. | [Chỉ số tháng](../../model_comparisons/forecast_age_comparison/results/20261119_algorithms_v1/monthly_metrics.csv), [PNG gốc](../../model_comparisons/forecast_age_comparison/results/20261119_algorithms_v1/monthly_stability.png) |
| [05. WAPE dự báo đệ quy](Forecast_AI/05_Test_ban_goc_WAPE_de_quy.png) | Test cấp A trong thí nghiệm dự báo 1–3 tháng. Ba chân trời có lần lượt 12, 11 và 10 mốc bắt đầu. CSV lưu giá trị từng điểm. | [Chỉ số đệ quy](../../model_comparisons/forecast_age_comparison/results/20261119_algorithms_v1/recursive_metrics.csv), [PNG gốc](../../model_comparisons/forecast_age_comparison/results/20261119_algorithms_v1/recursive_horizons.png) |
| [Bổ sung 01. Quy tắc nhóm tuổi](Forecast_AI/Nghien_cuu_bo_sung/01_Test_quy_tac_tuoi_Random_Forest.png) | Test trong lần chạy 20261119_age_rules_v1, so Random Forest dùng quy tắc tuổi cũ và mới với ba đối chứng. | [Chỉ số Test theo quy tắc tuổi](../../model_comparisons/forecast_age_comparison/results/20261119_age_rules_v1/metrics.csv) |
| [Bổ sung 02. Decision Tree và Random Forest](Forecast_AI/Nghien_cuu_bo_sung/02_Test_Decision_Tree_Random_Forest_Train5.png) | Thực nghiệm Train_5, Test 06/2024–04/2025. So MAE, RMSE và R² trên tập Test riêng. | [Chỉ số Train_5](../../Train_5/So_sanh_model/results/model_comparison_metrics.csv), [báo cáo Train_5](../../Train_5/So_sanh_model/bao_cao_so_sanh_model.md) |

**Extra Trees đang được sử dụng trong Graduation.** SHA-256 của artifact đang dùng khớp artifact benchmark. MAE / RMSE / WAPE của Extra Trees trên Test lần lượt là **6,138 / 21,509 / 22,532%** ở cấp A và **1,415 / 6,410 / 31,155%** ở cấp B. XGBoost có RMSE cấp A thấp hơn, đạt 21,248. Benchmark ban đầu vẫn khuyến nghị Random Forest theo tiêu chí của lần chạy đó: mức giảm WAPE của Extra Trees ở cấp A là **2,980% tương đối**, dưới ngưỡng 3%. [Khuyến nghị gốc](../../model_comparisons/forecast_age_comparison/results/20261119_algorithms_v1/recommendation.json), [tích hợp Extra Trees](../../docs/forecast_extra_trees_seasonal.md)

## Weather AI Count V2

Phase 2 chọn hàm mục tiêu trên Validation. **LightGBM Poisson** được fit lại trên Train + Validation sau khi đã khóa lựa chọn và chấm trên Test. Phase 3 đánh giá thứ tự 221 nhóm bệnh theo số lượt khám dự đoán trong 14 ngày. Đây là Test lịch sử. Khi tính điểm xếp hạng, Phase 3 loại các ngữ cảnh có 0 lượt thực tế ở cả 221 nhóm. [Báo cáo Phase 2](../../weather_disease_ai_count_v2/evaluation/phase2/PHASE2_COUNT_MODEL_REPORT.md), [báo cáo Phase 3](../../weather_disease_ai_count_v2/evaluation/phase3/PHASE3_RANKING_SHAP_REPORT.md)

| Biểu đồ | Tập và ý nghĩa | Nguồn |
| --- | --- | --- |
| [01. Phase 2: so sánh hàm mục tiêu](Weather_AI/01_Phase2_Validation_ham_muc_tieu.png) | Validation, so Raw L2, Log1p L2 và Poisson với hai đối chứng qua Micro-MAE, RMSE, MAE khi có lượt và NDCG@5. | [Bảng ứng viên](../../weather_disease_ai_count_v2/evaluation/phase2/validation_candidate_summary.csv), [khóa lựa chọn](../../weather_disease_ai_count_v2/evaluation/phase2/selection_lock.json) |
| [02. Phase 2: sai số Poisson](Weather_AI/02_Phase2_Test_Poisson_sai_so.png) | Test sau lần fit cuối của Poisson. Bias âm cho thấy dự đoán thấp hơn số lượt thực tế tính trung bình. | [Tổng hợp Test](../../weather_disease_ai_count_v2/evaluation/phase2/test_final_summary.json) |
| [03. Phase 3: xếp hạng trên Validation](Weather_AI/03_Phase3_Validation_xep_hang.png) | Poisson chỉ học Train so với đối chứng trung bình Train. NDCG chấm chất lượng thứ tự. CountCapture đo tỷ phần lượt thực nằm trong Top K dự đoán. | [Tổng hợp Validation](../../weather_disease_ai_count_v2/evaluation/phase3/ranking_validation_summary.json) |
| [04. Phase 3: xếp hạng trên Test](Weather_AI/04_Phase3_Test_xep_hang.png) | Xếp hạng của Poisson sau lần fit cuối. 2.310 trong 2.772 ngữ cảnh được tính NDCG và CountCapture. | [Tổng hợp Test](../../weather_disease_ai_count_v2/evaluation/phase3/ranking_test_summary.json) |

**Poisson được chọn theo Micro-MAE trên Validation**, đạt **0,649844** so với **0,650758** của Raw L2. Raw L2 có RMSE và MAE khi có lượt thấp hơn. Trên Test, Poisson đạt **Micro-MAE 0,549795**, **RMSE 2,518806** và **NDCG@5 0,767313**. NDCG dùng số lượt thực tế làm gain tuyến tính.

### Nghiên cứu Weather AI bổ sung

M2 là Count V2 Poisson gốc. M3 dùng thêm tổng lượt khám lịch sử. Binary V3 dự báo có hoặc không có lượt. M2 dự báo số lượt.

| Biểu đồ | Tập và ý nghĩa | Nguồn |
| --- | --- | --- |
| [01. Ba thuật toán cây Poisson](Weather_AI/Nghien_cuu_bo_sung/01_Validation_benchmark_Poisson_ba_thuat_toan.png) | Validation, so LightGBM, XGBoost và CatBoost với hai độ sâu mỗi thuật toán. LightGBM độ sâu 4 đứng đầu NDCG@5. | [Kết quả các cấu hình](../../model_comparisons/weather_count_poisson_benchmark/reports/validation_all_trials.csv), [báo cáo](../../model_comparisons/weather_count_poisson_benchmark/reports/COMPARISON_REPORT.md) |
| [02. Sáu thuật toán Count H14](Weather_AI/Nghien_cuu_bo_sung/02_Validation_benchmark_sau_thuat_toan.png) | Validation NDCG@5 của LightGBM, XGBoost, CatBoost, GRU, LSTM và TCN. | [Bảng sáu thuật toán](../../model_comparisons/weather_count_tcn_benchmark/reports/comparison.csv) |
| [03. Sáu thuật toán Count H14](Weather_AI/Nghien_cuu_bo_sung/03_Test_benchmark_sau_thuat_toan.png) | Test hồi cứu trên cùng ngữ cảnh, nhãn và nhóm bệnh. LightGBM dẫn đầu NDCG@5. XGBoost có MAE và RMSE thấp nhất. | [Báo cáo TCN](../../model_comparisons/weather_count_tcn_benchmark/reports/TCN_COMPARISON_REPORT.md), [Test Poisson](../../model_comparisons/weather_count_poisson_benchmark/reports/test_summary.csv), [bảng GRU](../../model_comparisons/weather_count_gru_benchmark/reports/comparison.csv), [bảng LSTM](../../model_comparisons/weather_count_lstm_benchmark/reports/comparison.csv) |
| [04. Thêm đặc trưng lịch sử lượt khám](Weather_AI/Nghien_cuu_bo_sung/04_Validation_cua_so_lich_su.png) | Validation, M2 đối chứng 45 đặc trưng và M3 46 đặc trưng trên cùng ngữ cảnh đủ dữ liệu. | [Bảng cửa sổ lịch sử](../../model_comparisons/case_count_sliding_window/results/metrics/summary.csv), tập Validation chọn cấu hình |
| [05. Thêm đặc trưng lịch sử lượt khám](Weather_AI/Nghien_cuu_bo_sung/05_Test_cua_so_lich_su.png) | Test hồi cứu, so M3 với M2 gốc và M2 đối chứng bằng NDCG@5 và MAE. Bảng gốc còn có đối chứng lặp 14 ngày trước. | [Bảng cửa sổ lịch sử](../../model_comparisons/case_count_sliding_window/results/metrics/summary.csv), tập Test |
| [06. Mã thời tiết trong Count V2](Weather_AI/Nghien_cuu_bo_sung/06_Test_ma_thoi_tiet_Count_V2.png) | Test hồi cứu, mã phân loại cải thiện nhẹ MAE và NDCG@5 nhưng RMSE tăng. | [Bảng thí nghiệm](../../model_comparisons/weather_code_experiment/results/metrics/summary.csv), họ Count, [báo cáo](../../model_comparisons/weather_code_experiment/results/REPORT.md) |
| [07. Mã thời tiết trong Binary V3](Weather_AI/Nghien_cuu_bo_sung/07_Test_ma_thoi_tiet_Binary_V3.png) | Test hồi cứu của bài toán nhị phân, gồm F1, ROC AUC, Average Precision và NDCG@5 theo gain nhị phân. | [Bảng thí nghiệm](../../model_comparisons/weather_code_experiment/results/metrics/summary.csv), họ V3 |
| [08. Binary V3 và Poisson M2](Weather_AI/Nghien_cuu_bo_sung/08_NDCG_Binary_V3_va_Poisson_M2.png) | Validation và Test có nhãn riêng. Trên Test, V3 dẫn trước với gain nhị phân, M2 dẫn trước với gain số lượt. | [Bảng so sánh trực tiếp](../../model_comparisons/binary_v3_vs_count_v2/reports/summary.csv), [báo cáo và giới hạn truy vết](../../model_comparisons/binary_v3_vs_count_v2/reports/HEAD_TO_HEAD_REPORT.md) |

Bảng trên liệt kê mỗi hình dùng để so sánh thuật toán hoặc phương pháp. Hình minh họa SHAP, đường học, ví dụ từng nhóm bệnh và tệp số liệu dự đoán chi tiết tiếp tục nằm trong các nghiên cứu gốc.

