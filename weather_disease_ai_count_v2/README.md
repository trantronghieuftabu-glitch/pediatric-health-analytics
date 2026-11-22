# Weather AI Count V2 — Phase 1

## Weather AI Count V2 hoạt động như thế nào?

Hãy chọn một ngày D, nhóm tuổi và giới tính. Ví dụ **26/08/2024, trẻ 1–5 tuổi, Nam**:

1. Lấy thời tiết ngày D, ba ngày D−2…D và bảy ngày D−6…D.
2. Thêm nhóm tuổi, giới tính, tháng, mùa và vị trí ngày trong năm.
3. Có **45 feature** để mô tả context, không phải hồ sơ một trẻ riêng lẻ.
4. Đếm encounters của từng nhóm bệnh trong **26/08–08/09/2024**, cùng nhóm tuổi và giới tính. Nếu ví dụ minh họa có 20 encounters thì target=20; không biến thành1. Con số thật của viêm phổi cho context này nằm trong bảng 14 ngày ở [validation report](validation/DATASET_VALIDATION_REPORT.md).

V3 binary target đổi mọi count>0 thành1. V2 giữ nguyên **0→0; 1→1; 4→4; 100→100**.
Đây là **lượt encounter ghi nhận tại bệnh viện**, không phải số trẻ duy nhất, incidence cộng đồng, chẩn đoán hoặc xác suất mắc bệnh của một trẻ.

**Phase 1 chưa train model.** Không LightGBM, không booster, không tuning, không scoring/ranking và không tích hợp backend/frontend.

## Mở các thư mục để hiểu quy trình

- `data/raw/patient/`: workbook gốc local, chứa patient sheet và ICD mapping sheet. Nhạy cảm, gitignored.
- `data/raw/weather/`: hourly weather gốc tại HCM, local copy có hash.
- `data/interim/`: daily weather và bằng chứng date windows; không lưu patient-level normalized table.
- `data/processed/`: contexts 45 features, daily counts, sparse H14 count targets, canonical catalog và metadata.
- `data/splits/`: exact V3 TRAIN/VALIDATION/TEST IDs và split metadata, bản copy được hash-check.
- `configs/`: nguồn dữ liệu, hashes, feature order, frozen category mapping và split contract.
- `schemas/`: giải thích từng feature/target, window, aggregation, unit, dtype, category và zero semantics.
- `src/`: code tự chạy từ raw local → processed. Các pure V3 normalization/feature functions được giữ cục bộ, có function hashes; rebuild không import V3 hoặc backend.
- `validation/`: report, JSON, 12 sample rows aggregate, disease count summaries và safety/rebuild checks.
- `tests/`: tests H14 count/zero, window/date/purge, schemas, frozen contract và deterministic gzip.
- `models/`, `evaluation/`: Phase 1 chưa train model.

## Raw source và provenance

Workbook `train_history.xlsx` là raw source thật của frozen V3 pipeline, sheet **DS-BenhNhan** và **DS-MaBenh**. Không phải database runtime, workbook Parent Guide hoặc file prediction mới.
Hourly weather dùng file `weather_hcm_history.csv`; raw header ghi °C, %, mm, km/h và WMO code. Header timezone Asia/Bangkok là UTC+7, cùng dates với contract Asia/Ho_Chi_Minh; không đổi timezone/formula.

| Local copy | Source chỉ READ | SHA256 source | SHA256 copy |
|---|---|---|---|
| `data/raw/patient/train_history.xlsx` | `ngu?n nghi?n c?u tham chi?u ri?ng` | `ae148fdadbcc901a3ade4bff9281bc856f34fc24906fa0c561a2cb09a3f28c78` | `ae148fdadbcc901a3ade4bff9281bc856f34fc24906fa0c561a2cb09a3f28c78` |
| `data/raw/weather/weather_hcm_history.csv` | `ngu?n nghi?n c?u tham chi?u ri?ng` | `d40d4931966e89778a959598ec5b4ecb701f8f67b0ae3356d89c6c164797ae82` | `d40d4931966e89778a959598ec5b4ecb701f8f67b0ae3356d89c6c164797ae82` |

Hashes khớp V3 locked final-test/deployment config. Chỉ copy hai raw files cần thiết và bốn split files vào V2. Không copy whole Eureka repo/DB/.env. Config ghi đầy đủ paths/hashes của raw, splits và optional historical processed references. Không sửa Eureka.

## Một context và 45 feature

`contexts.csv.gz` có `query_id`, `anchor_date` và đúng 45 feature; age_group/gender đã nằm trong 45, không phải 45 cộng thêm hai cột này. Không disease/count/label feature.

- age_group của bộ dữ liệu đã dùng huấn luyện được ghi lại trong schema lịch sử. Lần chuẩn bị dữ liệu mới chỉ dùng `month_age` tại ngày khám, có hỗ trợ cột `month` của workbook cũ. Các ngưỡng nhóm tuổi vẫn là <1, ≤5, ≤10, ≤15, >15 và “Không rõ”.
- gender: chuẩn hóa theo V3; dữ liệu thật có Nam/Nữ.
- month = tháng lịch của D; **không phải raw month của bệnh nhân**.
- season: tháng12,1,2,3,4 là mùa khô; 5–11 là mùa mưa.
- day_of_year_sin/cos = sin/cos(2π×dayofyear(D)/365,25), không round.
- current: cả ngày D, weather code là MODE; nếu hòa chọn mã nhỏ nhất.
- mean_3d/7d: MEAN các daily means; max/min: cực đại/cực tiểu daily extremes.
- rain_sum/precipitation_sum: **SUM** daily sums, đơn vị mm.
- rain_days: số ngày daily rain sum>0; rain_max_daily: max daily rain sum.
- Weather numeric aggregate round6; schema cho đủ tên/thứ tự/đơn vị/công thức từng feature.

**Không weather D+1…D+13 trong input.** Current là full-day D theo V3: không khẳng định mọi giá trị đã quan sát được ngay đầu ngày hoặc intraday. Phase1 không tự đổi contract vì caveat này.

## Target và zero semantics

`targets_count_h14.csv.gz` chỉ có:

```text
query_id,disease_group_id,case_count_h14
```

Primary key là query_id+disease_group_id. Count = SUM daily encounter counts **cùng age_group + gender + disease group** trong D…D+13, cả hai đầu inclusive.

Storage **sparse nonzero counts**: không lưu row cho zero. Nhưng universe rõ ràng là `contexts.query_id × disease_catalog.disease_group_id`. **Missing valid pair = 0**, không phải missing/unavailable. Unknown ID ngoài universe là lỗi, không tự gán0.

Dùng `src/build_targets.py:expand_count_targets` để tái tạo matrix int64, gồm đủ zero; tests có empty sparse target, groups chưa từng có case, count1/4/100 và invalid IDs. Không có has_case binary target trong file count.

Catalog có **311 canonical groups**, 235 từng được quan sát, không phải chỉ221 boosters đang deploy. Đây là dataset universe của V3 được giữ nguyên, **không** thay model count production. Phase1 không loại bệnh hoặc chọn train eligibility bằng TEST. Bảng `validation/disease_count_summary.csv` mô tả TRAIN-only support để review ở Phase sau.

## Temporal split và boundary

TRAIN: 07/01/2021–14/12/2023, **12.864 queries**.
VALIDATION: 28/12/2023–12/08/2024, **2.748 queries**.
TEST: 26/08/2024–13/04/2025, **2.772 queries**.

Chronological unique anchor dates 70/15/15 sau khi bỏ hai purge gaps, mỗi gap13 ngày. Recompute IDs rồi so exact với copied V3 IDs; không tạo protocol mới.
Các purge contexts vẫn có trong processed contexts nhưng **không thuộc split nào**, giống V3. Đừng fit toàn bộ contexts mà bỏ qua split IDs.

Raw weather bắt đầu01/01/2021; phải đủ7 ngày nên usable đầu07/01/2021. Encounter coverage kết thúc26/04/2025; phải đủ14 ngày đáp án nên anchor cuối13/04/2025. Không impute/ffill đầu dataset.

Target windows trong cùng split overlap13 ngày; cùng encounter có thể xuất hiện ở nhiều labels. Tổng window counts **không** phải encounter tổng không trùng lặp.
TEST này đã được final evaluation/research trước đó; Phase2 không được coi là untouched holdout hoặc tune trên nó mà vẫn tuyên bố final unseen test.

## Chạy lại, không training

Bản source-only không chứa dữ liệu nguồn, các split đã lưu, output, trọng số hay runtime bundle. Các đường dẫn tham chiếu nghiên cứu bên ngoài trong cấu hình là tương đối. Chỉ cung cấp những tài nguyên đã được phép sử dụng và giữ nguyên hash đã xác minh.

Từ repo root, dùng Python environment hiện có:

```powershell
.\seasonal_disease_backend\.venv\Scripts\python.exe .\weather_disease_ai_count_v2\src\build_dataset.py --output-dir D:\CountV2-MonthAge-Research
```

Lệnh dùng dữ liệu và splits local. Chọn thư mục mới ngoài workspace Count V2 để bảo toàn datasets, schema và model đã lưu. Số lượt theo nhóm tuổi có thể khác kết quả nghiên cứu lịch sử. Có thể đối chiếu các đặc trưng thời tiết, ngữ cảnh và splits với V3:

```powershell
.\seasonal_disease_backend\.venv\Scripts\python.exe .\weather_disease_ai_count_v2\src\build_dataset.py --output-dir D:\CountV2-MonthAge-Comparison --compare-v3
.\seasonal_disease_backend\.venv\Scripts\python.exe -m pytest .\weather_disease_ai_count_v2\tests -q
```

`--compare-v3` fail nếu reference hash đổi; nếu reference không còn, ghi NOT_ESTABLISHED. Rebuild local vẫn khả dụng. Với cùng inputs/config/versions, gzip có mtime=0 và không lưu filename, CSV/JSON có format cố định; Phase1 đã chạy lại và so hashes.
`requirements.txt` chỉ ghi versions dataset dependencies đang dùng, không bao gồm model library; không cài package trong task này.

## Kết quả Phase1 và giới hạn

257.771 raw encounters → 257.769 mapped (2 unmapped bị loại theo **training V3 contract**, không đổi production patient importer).
**18.696 contexts**, 311 groups, **673.691 sparse count rows**, **5.814.456 conceptual dense pairs**.
45 feature rows khớp V3 với max numeric error **1,11e−16**; daily và count targets khớp tuyệt đối.

Giữ groups >15/không rõ và disease categories chưa được chọn lọc để so V3 công bằng. Zero trong hospital data không chứng minh không có bệnh cộng đồng. Current full-day weather availability, overlapping windows và TEST đã xem đều được ghi rõ, không tự sửa trong Phase1.

Raw/processed/interim/splits và future model artifacts được gitignored bằng `.gitignore` local. Lightweight configs/schemas/source/tests/aggregate validation có thể review, **chưa stage/commit bất kỳ file nào**.

Dừng tại dataset validation; chờ user review trước Phase2.
