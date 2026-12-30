# So sánh Forecast AI theo cách xử lý tuổi

Run: `20261119_age_rules_v1`. Kết quả đo thực tế, nghiên cứu offline; không tích hợp production.

## 1. Dữ liệu và kiểm tra chất lượng

- Nguồn: `Train_5/train_history.xlsx`, sheet DS-BenhNhan và DS-MaBenh. Tổng **257,771 lượt**; 52 tháng từ 2021-01 đến 2025-04; 236 nhóm bệnh, gồm nhóm không nối được danh mục.

- Tháng tuổi Excel hợp lệ: **257,764**; thiếu: **3**; âm: **4**; bất thường định dạng khác: **0**.

- Tuổi từ ngày hợp lệ: 257,761; thiếu ngày sinh: 3; ngày sinh sau ngày khám: 7.

- Hai nguồn cùng hợp lệ: 257,761. Khớp số tháng chính xác: **257,761**; lệch: **0**; lệch trên 12 tháng: 0; lệch lớn nhất: 0 tháng. Phân bố lệch đầy đủ: `age_month_differences.csv`.

- Month hợp lệ trải từ 0 đến 832; 641 lượt từ 216 tháng (18 tuổi), được gắn cờ để xem lại phạm vi bệnh nhi nhưng **không bị loại bỏ hoặc sửa**.

- Month hợp lệ được ưu tiên cả khi mâu thuẫn với ngày. Month thiếu/sai dùng tháng tròn từ ngày nếu hợp lệ (0 lượt); còn lại giữ Không rõ (7 lượt). Không tự tạo ngày sinh hoặc tuổi giả.

- ICD giữ strip/upper, ưu tiên xuất viện rồi nhập viện như Forecast; không bỏ `*`/`†`. Thiếu ICD: 0; không nối được danh mục: 3; giữ trong nhóm `Không rõ nhóm bệnh`. Không remap ICD, không nhân dòng do JOIN.

- Ngày khám cuối trong nguồn: **2025-04-26**. Tháng cuối có thể chưa đầy đủ; không suy diễn đủ tháng chỉ vì có kỳ đó. Báo cáo thêm kết quả loại tháng cuối, không ngoại suy số lượt còn thiếu.

## 2. Hai định nghĩa tuổi

**Cũ** đúng notebook/model hiện có: số tháng tròn từ ngày sinh/ngày khám; dưới 12; 12–60; 61–120; 121–180; từ 181. Không dùng quy tắc ngày/365,25 trước đợt sửa Backend làm đối chứng.

**Mới**: ưu tiên tháng tuổi Excel; 0–11, 12–71, 72–131, 132–191, từ 192. Khi hai nguồn tuổi mâu thuẫn, không tự cho rằng một trong hai đúng về lâm sàng; lựa chọn ưu tiên này là giả thuyết nghiên cứu theo yêu cầu.

Có **23,235 lượt (9.014%)** đổi nhóm. Tổng số lượt và nhóm bệnh không thay đổi. `age_transitions.csv` chứa toàn bộ ma trận chuyển nhóm.

| Nhóm tuổi | Cũ: tháng tròn từ ngày | Mới: ưu tiên Excel month |
|---|---:|---:|
| 1-5 tuổi | 115,037 | 128,496 |
| Dưới 1 tuổi | 57,278 | 57,281 |
| 6-10 tuổi | 52,649 | 46,270 |
| 11-15 tuổi | 29,459 | 25,072 |
| Trên 15 tuổi | 3,338 | 645 |
| Không rõ | 10 | 7 |

## 3. Thiết kế so sánh công bằng

- Train đến **2024-04**, test **2024-05–2025-04** (12 tháng). Mọi hyperparameter cố định trước train; không chọn cấu hình bằng test. Tháng đầu nguồn chỉ làm lịch sử lag; các target train bắt đầu ở tháng kế tiếp.

- RF cả hai phía: 300 cây, seed 42, min_samples_leaf=2, các tham số còn lại như notebook; dùng 2 CPU threads để giới hạn tài nguyên. Không chuẩn hóa target hoặc đổi objective. Cùng 15 feature: nhóm bệnh, nhóm tuổi, mùa, năm/tháng, sin/cos tháng, lag 1–5, rolling 3/5 và change_1.

- OneHotEncoder chỉ fit trên train; cohort (nhóm bệnh × nhóm tuổi) chỉ lấy từ dữ liệu đã biết đến cutoff. Không dùng test để phát hiện cohort huấn luyện. Dữ liệu test thuộc cohort mới vẫn giữ trong mẫu số đánh giá; không có dự báo cho cohort đó được tính là thiếu phần dự báo trong tổng, không bị bỏ khỏi actual.

- Số cohort train: cũ 867, mới 753. Lượt test thuộc cohort chưa biết: cũ 1693, mới 1649.

- Rolling one-step: dự báo tháng t chỉ dùng số lượt đến t−1. Tháng test trước đó đã quan sát được được dùng làm lag cho tháng test tiếp theo; không refit bằng test. Đây không phải dự báo 12 tháng đệ quy tại một thời điểm.

- Chỉ điền 0 cho tổ hợp không có lượt trong tháng đã có dữ liệu nguồn. Nếu thiếu hẳn kỳ nguồn, chương trình dừng thay vì bịa 0.

- So sánh chính ở **nhóm bệnh × tháng**, cộng dự báo các tầng tuổi trước khi đo lỗi. Không so MAE trực tiếp giữa hai tầng tuổi cùng tên vì thành phần đã đổi. Actual của cả hai mô hình và baseline là cùng một tập lượt, không loại mã/nhóm mới.

- Dùng dự báo float chưa làm tròn để đo chất lượng, clip âm về 0 như notebook. MAE/RMSE đơn vị lượt/nhóm-tháng; WAPE = 100×Σ|dự báo−thực tế|/Σthực tế. Bias dương là dự báo cao; R² không phải độ chính xác phần trăm.

## 4. Kết quả kiểm thử độc lập

| Mô hình | MAE | RMSE | R² | WAPE (%) | Bias (lượt/nhóm-tháng) | Bias (%) |
|---|---:|---:|---:|---:|---:|---:|
| Lặp tháng trước | 6.554 | 21.567 | 0.936 | 24.057 | 0.795 | 2.919 |
| Lặp cùng tháng năm trước | 9.791 | 38.820 | 0.792 | 35.939 | -0.101 | -0.372 |
| Trung bình 3 tháng trước | 7.199 | 25.730 | 0.909 | 26.427 | 0.567 | 2.080 |
| RF đối chứng tuổi cũ | 6.372 | 22.835 | 0.928 | 23.391 | 0.676 | 2.483 |
| RF ưu tiên tháng tuổi | 6.327 | 22.395 | 0.931 | 23.224 | 0.730 | 2.681 |

Cùng 2,832 quan sát nhóm-tháng; tổng actual 77,151 lượt.

Không tạo hình bổ trợ vì môi trường chưa có Matplotlib. Không cài thêm dependency; toàn bộ kết quả thực nghiệm vẫn có trong bảng và CSV.

### Độ nhạy khi bỏ tháng cuối có thể chưa đầy đủ

| Mô hình | MAE | RMSE | R² | WAPE (%) | Bias (lượt/nhóm-tháng) | Bias (%) |
|---|---:|---:|---:|---:|---:|---:|
| Lặp tháng trước | 6.154 | 19.977 | 0.948 | 21.800 | -0.052 | -0.184 |
| Lặp cùng tháng năm trước | 9.652 | 39.203 | 0.800 | 34.190 | -0.978 | -3.464 |
| Trung bình 3 tháng trước | 7.017 | 25.202 | 0.918 | 24.854 | -0.094 | -0.332 |
| RF đối chứng tuổi cũ | 5.996 | 21.598 | 0.939 | 21.240 | -0.090 | -0.320 |
| RF ưu tiên tháng tuổi | 5.925 | 21.161 | 0.942 | 20.989 | -0.050 | -0.178 |

## 5. Model production cũ: tham khảo, không phải holdout độc lập

Artifact `seasonal_disease_backend/app/ml/seasonal_disease_forecast_model.pkl` có số mẫu bootstrap ở cây đầu 47,583, khớp 47,583 dòng feature tái tạo toàn lịch sử. Notebook refit model cuối trên toàn bộ giai đoạn. Vì vậy các tháng test ở trên đã nằm trong thời gian model cũ học.

Bảng sau chỉ đo trên phần giao với holdout để chẩn đoán, **không được dùng xếp hạng với mô hình đối chứng độc lập**. Có thêm chẩn đoán nguyên trạng nhãn sai và adapter đã sửa. Không chỉnh artifact trên đĩa.

| Artifact (đánh giá bị nhiễm train) | MAE | RMSE | R² | WAPE (%) | Bias |
|---|---:|---:|---:|---:|---:|
| artifact_raw_labels_IN_SAMPLE | 2.940 | 9.479 | 0.988 | 10.793 | 0.091 |
| artifact_age_adapter_IN_SAMPLE | 2.637 | 8.870 | 0.989 | 9.681 | 0.255 |

Thời gian train artifact cũ không được lưu, không suy đoán hay điền số giả. JSON tương ứng có cả điểm in-sample toàn giai đoạn.

## 6. Thời gian thực nghiệm

| Mô hình | Dòng train | Train (giây) | Dòng suy luận | Suy luận (giây) |
|---|---:|---:|---:|---:|
| RF đối chứng tuổi cũ | 33,813 | 199.167 | 10404 | 0.321 |
| RF ưu tiên tháng tuổi | 29,367 | 162.868 | 9036 | 0.240 |
| candidate_new_full_history | 40,953 | 281.947 | N/A | N/A |

Thời gian fit gồm encode + dựng 300 cây, không gồm đọc Excel/nén file. Suy luận gồm transform + predict, không gồm đọc model/IO hay UI/API; số dòng mỗi batch được ghi rõ. Đây là wall-clock trên máy đang dùng, không phải benchmark máy chủ riêng.

## 7. Kết luận và đề xuất

- Mới so với RF đối chứng cũ: MAE cải thiện **0.716%**, RMSE **1.927%**, WAPE **0.716%**; số âm là kém hơn. R² thay đổi +0.002750 điểm.

- WAPE mới thấp hơn đối chứng trong **7/12 tháng**, không phải mọi tháng. Xem `monthly_metrics.csv` để kiểm tra từng kỳ.

- Baseline có WAPE thấp nhất trong bảng là **Lặp tháng trước**. RF mới cải thiện WAPE 3.461% so với baseline này. Đây là mô tả kết quả của các baseline cố định, không phải chọn/tune model bằng test.

- Đối chiếu RMSE với chính baseline đó: RF mới 22.394675, baseline 21.567199; thay đổi +3.837% (dương là RF kém hơn). Không kết luận Random Forest vượt trội toàn diện chỉ từ WAPE/MAE; RMSE nhạy với các sai số lớn.

- Ứng viên mới tốt hơn đối chứng cũ trên WAPE và RMSE, đồng thời tốt hơn baseline mạnh nhất theo WAPE. Không khẳng định ý nghĩa thống kê hoặc ưu thế trên mọi thời điểm từ một split ngắn.

- **Chưa thay model production.** Candidate mới đã refit toàn lịch sử chỉ để lưu ứng viên, điểm holdout thuộc model chỉ fit đến cutoff, không phải chứng minh độc lập cho bản refit cuối.

- Quy tắc tuổi mới phù hợp định nghĩa tuổi tròn được yêu cầu, nhưng không tự chứng minh Excel month đúng hơn ngày sinh. Cần xác minh các tuổi/mâu thuẫn bất thường và xác nhận quy ước nguồn với đơn vị dữ liệu. Chỉ cân nhắc thay sau khi kiểm tra độ nhạy tháng cuối, baseline, thêm một đợt actual ngoài mẫu và kế hoạch đồng bộ preprocessing Forecast riêng. Model mới không phải file thay thế trực tiếp cho runtime còn tổng hợp tuổi theo quy tắc cũ.

## 8. Tái lập và an toàn

Đọc README tại thư mục thí nghiệm để chạy lại. `config.json`, `period_split.csv`, `manifest.json` ghi split, phiên bản thư viện, SHA-256 source/input/model. `holdout_predictions.csv.gz` và `monthly_metrics.csv` cho phép tự tính lại mọi chỉ số.

Không có thông tin bệnh nhân/ngày sinh được xuất. Chỉ có bảng tổng hợp và số đếm chất lượng. Không gọi DB, Backend API, provider mạng; không sửa production/Frontend/Count V2, không stage/commit/push. Input hashes trước/sau giữ nguyên. Không có browser/API production nghiệm thu trong nghiên cứu offline này.

## 9. Kiểm chứng sau thực nghiệm

- Targeted tests: **28 PASS, 0 FAIL**; bằng chứng máy đọc được trong `tests.xml`. Bao gồm ranh giới tuổi, dữ liệu sai/thiếu, bảo toàn mã ICD, lag không nhìn tương lai, cohort chỉ từ train, metrics, CLI và console Windows.
- `verify_results.py`: **PASS**; tính lại 10 dòng metrics bằng công thức độc lập, đối soát actual giống nhau, tổng lượt, split và SHA-256. Xem `verification.json`.
- Lần chạy đã ghi xong toàn bộ model/CSV/báo cáo trước khi gặp lỗi in đường dẫn tiếng Việt trên console cp1252. Đã sửa stdout UTF-8 và có regression test; không sửa số đo hoặc train lại để che lỗi. `manifest.json` ghi rõ execution notes.
