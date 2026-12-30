# Weather Code Categorical Experiment V1 — 04/11/2026

**PASS_WITH_FINDINGS**. Hoàn tất đủ 221 nhóm ở từng dòng, hai phép so sánh độc lập. Không cập nhật production.

## Trả lời mục tiêu

Không có quy tắc chung “categorical luôn tốt hơn”. Bảng dưới ghi riêng model gốc, Numerical đối chứng và Categorical. Preference khóa từ Validation, Test lịch sử chỉ dùng mô tả.

## Audit Weather Code

Cả 442 model gốc đều khai báo categorical indices `[0,1,3]` (age_group, gender, season), không có index6. `weather_code_current` là mã duy nhất; 45 features giữ nguyên thứ tự. Raw integer Open-Meteo được giữ, không đổi thành mô tả. Hourly→daily dùng mode nonmissing; hòa mode chọn mã nhỏ nhất. Current là ngày D; 3/7 ngày dùng trailing D-2..D và D-6..D nhưng không có weather-code summary feature.

Hourly codes thật: [0, 1, 2, 3, 51, 53, 55, 61, 63, 65]; missing hourly=0. Daily codes: [0.0, 1.0, 2.0, 3.0, 51.0, 53.0, 61.0, 63.0].

| split | queries | from | to | codes | missing | unseen_from_train |
| --- | --- | --- | --- | --- | --- | --- |
| train | 12864 | 2021-01-07 | 2023-12-14 | [0.0, 1.0, 2.0, 3.0, 51.0, 53.0, 61.0] | 0 | [] |
| validation | 2748 | 2023-12-28 | 2024-08-12 | [0.0, 1.0, 2.0, 3.0, 51.0] | 0 | [] |
| test | 2772 | 2024-08-26 | 2025-04-13 | [0.0, 1.0, 2.0, 3.0, 51.0, 53.0, 61.0, 63.0] | 0 | [63] |

Mã63 chỉ có ở Test (12 queries), nhánh categorical map -1/missing theo Train vocabulary đã freeze. Không cho Test bổ sung category. Mã nguyên gốc0/61 không bị relabel thành ordinal index liên tục; native categorical_feature thực sự gồm6. Các raw code integer hợp lệ được kiểm tra theo Open-Meteo WMO set, không có mã lạ trong context. Raw/hourly missing và values được audit trước, không dùng để chọn recipe.

## Dữ liệu, target, split và tái lập

Train12.864 queries 2021-01-07→2023-12-14; Validation2.748 2023-12-28→2024-08-12; Test2.772 2024-08-26→2025-04-13. Split IDs hash khớp V3 lock, disjoint, purge13anchors. H14 D..D+13 không cắt sang split sau. Weather không dùng ngày sauD; D bao gồm cả ngày nên không khẳng định tất cả weather đã biết từ đầu ngày.

**Giới hạn V3 target**: file V3 targets.csv.gz không có ở Graduation; không truy cập Eureka. Binary H14 được suy từ count H14>0. Count inputs khớp hash selection_lock; đã tái tính 3450252 cặp Train+Validation từ daily encounters aggregate, khớp hoàn toàn. Positive supports final fit khớp toàn 221 V3 model metadata, và có historical parity evidence trước đây. Context V3 giữ đúng file hash gốc; context Count numeric lệch tối đa 0.0. Đây là tái dựng local được xác minh, không giả là original V3 target file đã được đọc/hash.

**Khác biệt preprocessing có kiểm soát**: pipeline V3 gốc fit mapping age/gender/season trên Train+Validation ở final fit; experiment chỉ fit Train để tuân thủ yêu cầu không để Validation/Test học preprocessing. Các category thật giống mapping gốc, kiểm chứng từ artifacts. LightGBM hiện tại=4.7.0; không ép ghi đè dependency production về version lịch sử. Vì vậy Numerical retrain cùng điều kiện được giữ riêng nhằm cô lập hiệu ứng categorical. Sai khác với model gốc thể hiện trong bảng checks, không đánh tráo hai baseline.

## Protocol training và lựa chọn

Smoke 3 nhóm ID 169 và 6 (very_high_support), ID 1 (very_low_support); smoke không gồm nhóm hỗ trợ trung bình, sau đó đủ 221 mỗi dòng vì tài nguyên đủ. Mỗi dòng có221 Numerical + 221 Categorical final models và selection models riêng. Original 221 models được reference, không copy. Toàn bộ files mới dưới experiment, model/predictions/runtime ignored.

V3: original binary hyperparameters/cap200/patience20, eval binary_logloss. Count: original Poisson hyperparameters/cap1000/patience50, eval count-MAE, delta_step0.7. Cùng seed42 và tài nguyên trong từng cặp; không weight/oversample hay tuning thêm. Numerical và Categorical independently early-stop trên Validation, lock số vòng, refit Train+Validation không early-stop. Mapping44 cột khác giống nhau, weathercode xử lý thêm categorical là khác biệt chủ đích. Không TEST target nào được load trong train scripts. compare chỉ mở target Test sau khi cả hai fullmanifest hoàn thành.

Preference từValidation: macro-F1 choV3, MAE choCount. Threshold0.5 cố định cho binary. Không chọn threshold/feature handling từTest. Recipe/selection lock lưu trong models/experimental/...; timestamp filesystem không được dùng làm bằng chứng khoa học duy nhất.

## Metrics và định nghĩa

Binary summary F1/Precision/Recall/AUC/AP là micro flatten, có macro kèm; từng nhóm có metric riêng. AUC undefined nếu chỉ1class; AP không dương ghi blank/None. Count MAE/RMSE/mean Poisson deviance tính count scale; epsilon1e-15 chỉ bảo vệ domain deviance. Không so MAE giữaBinary vàCount.

Ranking cùng 221 labels và query order trong từng cặp; relevance=count>0; Precision@5 kể query rỗng, Recall/NDCG chỉ query có relevance và báo số bỏ. NDCG gain binary V3, linear count Count; tie theo disease order stable; không dùng 2^count hoặc top5 overlap để giả Precision@5.

## V3 Binary

| partition | variant | F1 | Precision | Recall | ROC_AUC | Average_Precision | macro_F1 | Precision@5 | Recall@5 | NDCG@5 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| test | original | 0.717032 | 0.878069 | 0.605909 | 0.946879 | 0.851002 | 0.268009 | 0.763059 | 0.104349 | 0.920724 |
| test | numerical | 0.717032 | 0.878069 | 0.605909 | 0.946879 | 0.851002 | 0.268009 | 0.763059 | 0.104349 | 0.920724 |
| test | categorical | 0.719013 | 0.878294 | 0.608635 | 0.947205 | 0.851977 | 0.269170 | 0.762121 | 0.104142 | 0.918839 |
| validation | numerical | 0.663044 | 0.899411 | 0.525058 | 0.948203 | 0.846734 | 0.244589 | 0.744105 | 0.103061 | 0.895461 |
| validation | categorical | 0.662736 | 0.897570 | 0.525300 | 0.948495 | 0.847081 | 0.244931 | 0.743814 | 0.102963 | 0.894361 |

Chênh lệch = Categorical trừ baseline. Âm tốt cho MAE/RMSE/deviance, dương tốt cho classification/ranking. Baseline `original` và `numerical` luôn tách riêng.

| baseline | metric | numerical_or_original | categorical | delta_categorical_minus_baseline |
| --- | --- | --- | --- | --- |
| numerical | F1 | 0.717032 | 0.719013 | 0.001981 |
| original | F1 | 0.717032 | 0.719013 | 0.001981 |
| numerical | Precision | 0.878069 | 0.878294 | 0.000225 |
| original | Precision | 0.878069 | 0.878294 | 0.000225 |
| numerical | Recall | 0.605909 | 0.608635 | 0.002726 |
| original | Recall | 0.605909 | 0.608635 | 0.002726 |
| numerical | ROC_AUC | 0.946879 | 0.947205 | 0.000326 |
| original | ROC_AUC | 0.946879 | 0.947205 | 0.000326 |
| numerical | Average_Precision | 0.851002 | 0.851977 | 0.000975 |
| original | Average_Precision | 0.851002 | 0.851977 | 0.000975 |
| numerical | macro_F1 | 0.268009 | 0.269170 | 0.001160 |
| original | macro_F1 | 0.268009 | 0.269170 | 0.001160 |
| numerical | Precision@5 | 0.763059 | 0.762121 | -0.000938 |
| original | Precision@5 | 0.763059 | 0.762121 | -0.000938 |
| numerical | Recall@5 | 0.104349 | 0.104142 | -0.000207 |
| original | Recall@5 | 0.104349 | 0.104142 | -0.000207 |
| numerical | NDCG@5 | 0.920724 | 0.918839 | -0.001885 |
| original | NDCG@5 | 0.920724 | 0.918839 | -0.001885 |

Preference đã khóa từ Validation: **categorical** theo macro_F1.

![So sánh](figures/v3_comparison.png)

Reproduction checks: `{"original_feature_order_pass": true, "categorical_indices_all_221_pass": true, "original_test_score_reproduction_max_abs": 2.980160684895594e-08, "original_vs_retrained_numerical_max_abs": 0.0}`.

Nhận xét: Binary là kết quả đa chiều; xem đồng thời F1 micro/macro và NDCG, không chỉ chọn chỉ số có lợi. Test ΔF1=+0.001981; ΔNDCG@5=-0.001885. Không tuyên bố categorical thắng toàn diện khi metric đi khác chiều hoặc thay đổi rất nhỏ.

## Count V2 Poisson

| partition | variant | MAE | RMSE | Mean_Poisson_Deviance | Precision@5 | Recall@5 | NDCG@5 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| test | original | 0.549795 | 2.518806 | 0.760538 | 0.743434 | 0.096709 | 0.767313 |
| test | numerical | 0.549795 | 2.518806 | 0.760538 | 0.743434 | 0.096709 | 0.767313 |
| test | categorical | 0.549337 | 2.527559 | 0.759967 | 0.744444 | 0.096930 | 0.772036 |
| validation | numerical | 0.649844 | 3.007214 | 1.111529 | 0.751747 | 0.110125 | 0.744270 |
| validation | categorical | 0.646253 | 2.984290 | 1.100619 | 0.754221 | 0.111339 | 0.748467 |

Chênh lệch = Categorical trừ baseline. Âm tốt cho MAE/RMSE/deviance, dương tốt cho classification/ranking. Baseline `original` và `numerical` luôn tách riêng.

| baseline | metric | numerical_or_original | categorical | delta_categorical_minus_baseline |
| --- | --- | --- | --- | --- |
| numerical | MAE | 0.549795 | 0.549337 | -0.000458 |
| original | MAE | 0.549795 | 0.549337 | -0.000458 |
| numerical | RMSE | 2.518806 | 2.527559 | 0.008753 |
| original | RMSE | 2.518806 | 2.527559 | 0.008753 |
| numerical | Mean_Poisson_Deviance | 0.760538 | 0.759967 | -0.000571 |
| original | Mean_Poisson_Deviance | 0.760538 | 0.759967 | -0.000571 |
| numerical | Precision@5 | 0.743434 | 0.744444 | 0.001010 |
| original | Precision@5 | 0.743434 | 0.744444 | 0.001010 |
| numerical | Recall@5 | 0.096709 | 0.096930 | 0.000222 |
| original | Recall@5 | 0.096709 | 0.096930 | 0.000222 |
| numerical | NDCG@5 | 0.767313 | 0.772036 | 0.004723 |
| original | NDCG@5 | 0.767313 | 0.772036 | 0.004723 |

Preference đã khóa từ Validation: **categorical** theo MAE.

![So sánh](figures/count_comparison.png)

Reproduction checks: `{"original_feature_order_pass": true, "categorical_indices_all_221_pass": true, "original_test_score_reproduction_max_abs": 0.0, "original_vs_retrained_numerical_max_abs": 0.0}`.

Nhận xét: Test ΔMAE=-0.000458 (-0.083%); ΔNDCG@5=+0.004723. Đây là mức cải thiện/suy giảm thực nghiệm mô tả của một lần chạy, không phải độ chắc chắn thống kê.

## Kết luận và giới hạn

Chưa đủ bằng chứng để khuyến nghị thay Weather Code trong hệ thống đang chạy. Kết quả đầy đủ 221nhóm giúp đánh giá trên universe hiện có, nhưng chỉ1 seed, historical test reuse, H14 overlap và nhóm rất ít support vẫn giới hạn generalization. Không báo p-value/CI theo giả định query độc lập. Muốn xác nhận mạnh hơn cần pre-register đánh giá thời gian ngoài mẫu chưa xem, nhiều seed và phân tích phụ thuộc theo ngày; không thực hiện phase đó trong task này.

Không sử dụng hospital count history như input, không đổitarget/H14/featureorder, không trainingproduction, không featureflags/eligibility/DB migration. Count không phải personal probability, unique children hay community incidence.

## Artifacts và evidence

- `metrics/summary.csv`, `deltas.csv`, `per_disease.csv`, `per_disease_deltas.csv`, `test_weather_code_slices.csv`: kết quả thật và phần mã 63 unseen.
- `audit/weather_code_audit.json`: values, split, source/model hash, provenance và categoricalindices.
- `../models/experimental/{v3,count}/full/{recipe_before_training,selection_lock,manifest}.json`: immutable training record/reference hashes.
- `audit/targeted_tests.log`: kiểm chứng native categorical, mapping missing/unseen, target/split, artifact/hash và metric recalculation.
- `audit/notebook_execution.json`: từng notebook executed từ đầu đến cuối, không outputerror.
- `audit/safety_closure.json`: toàn57.624 file nguồn/data/model/runtime cũ hash trước/sau, HEAD/index/status; không thay đổi.

Thư viện plot/notebook chỉ cài `.runtime` trongexperiment với inherited sitepackages; Backend venv không bị pip modify. Các kernel notebook chỉ là tiến trình task tạm và tự shutdown sau execute; không Backend/Frontend server, không dừng user process.

Tham chiếu technical duy nhất: [LightGBM categorical feature support](https://lightgbm.readthedocs.io/en/latest/Advanced-Topics.html#categorical-feature-support), nonnegative int32 category IDs; negative→missing. Không chuyển mã thành mô tả.

**COMMIT=NO; PUSH=NO; STAGE=NO. DỪNG; không thay model production.**
