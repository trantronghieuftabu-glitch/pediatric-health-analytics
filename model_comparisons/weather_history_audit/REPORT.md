# Audit nguồn thời tiết lịch sử Weather AI

Ngày audit: **06/11/2026**. Branch `feature/graduation-shap-explanation`, HEAD `1a479e073d3d8c128d56f81beeb528df5ac352e3`.

**Kết luận: PASS_WITH_FINDINGS.** Kiểm tra cấu trúc, coverage và phép tạo đặc trưng PASS. **Endpoint/model nguồn và tọa độ yêu cầu gốc: UNKNOWN.** Chưa đủ bằng chứng để chứng nhận dữ liệu là ERA5, ERA5-Land, IFS hay Historical Forecast. Không thay dữ liệu hoặc huấn luyện lại.

## 1. Dữ liệu lấy từ đâu?

Đã xác minh chuỗi **5 bản CSV giống hệt byte**, gồm:

1. Eureka: `seasonal_disease_backend/Tool/weather/open-meteo-10.79N106.63E6m.csv`.
2. Eureka: `weather_disease_ai_v2/data/raw/weather_hcm_history.csv`.
3. Eureka: `weather_disease_ai_v3/data/raw/weather_hcm_history.csv`.
4. Graduation: `weather_disease_ai_v3/data/raw/weather_hcm_history.csv`.
5. Graduation M2: `weather_disease_ai_count_v2/data/raw/weather/weather_hcm_history.csv`.

Eureka root: `D:\OS_C\Bài học trên trường\Thực tập\Fullstack_2\ThucTap-main`. Chỉ đọc các source cần truy vết; không sửa Eureka.

SHA256 chung, 1.760.016 bytes:

```text
d40d4931966e89778a959598ec5b4ecb701f8f67b0ae3356d89c6c164797ae82
```

Bằng chứng source: Eureka `weather_disease_ai_v2/scripts/prepare_workspace.py:46–50` khai báo copy file Tool sang tên mới; Graduation [`config.yaml:11`](../../weather_disease_ai_v3/config/config.yaml) và [`data_pipeline.py:895`](../../weather_disease_ai_v3/src/data_pipeline.py) kiểm tra bản sao so với source gốc. Count khai báo đường dẫn/hash ở [`dataset_config.json:100`](../../weather_disease_ai_count_v2/configs/dataset_config.json). Hash raw/context V3 và config/context M2 còn khớp training lock: [training_lineage.json](training_lineage.json).

**Không tìm được downloader hoặc URL tải ban đầu** trong source/notebook/docs project-local, kể cả ignored files đã tìm. Notebook `01_prepare_data.ipynb` chỉ đọc file có sẵn. Raw ignored/untracked, không có Git history tương ứng; không có `Zone.Identifier` chứa URL. CSV không lưu `models`, request coordinates, query `start_date`/`end_date` hoặc issued-at: các giá trị request này **UNKNOWN**, khác với khoảng thời gian thực có trong file. File mtime gốc 23/05/2026 giờ địa phương **không chứng minh thời điểm download**. Chi tiết đường dẫn, timestamp UTC và header: [source_inventory.json](source_inventory.json), [provenance_search.json](provenance_search.json).

## 2. Tọa độ có đúng TP.HCM không?

Header CSV ghi **latitude=10.790861, longitude=106.6313, elevation=6 m**, `utc_offset_seconds=25200`, `timezone=Asia/Bangkok`, `GMT+7`.

Đây là **tọa độ trả về trong CSV**, không phải bằng chứng tọa độ đã yêu cầu. Open-Meteo mô tả tọa độ response là tâm ô lưới, có thể cách điểm yêu cầu vài km. [Tài liệu response](https://open-meteo.com/en/docs/historical-weather-api#json_return_object).

Một GET Geocoding công khai trả marker **Ho Chi Minh City, VN: 10.82302, 106.62965**. Điểm CSV cách marker này **3,580 km**, phù hợp vùng đô thị TP.HCM; đây không phải kiểm tra polygon địa giới hoặc khoảng lệch so với request gốc. [Response đã lưu](geographic_reference.json), [Geocoding docs](https://open-meteo.com/en/docs/geocoding-api).

Không có bằng chứng lấy nhầm sang vùng xa. Tuy nhiên, request gốc và độ lệch request→grid vẫn **UNKNOWN**. Một tọa độ thời tiết chung đại diện cho bộ lượt bệnh viện, không phải thời tiết từng địa chỉ bệnh nhi. Không truy xuất địa chỉ cá nhân.

## 3. Reanalysis, Historical Forecast hay loại khác?

**Phân loại file thực tế: UNKNOWN.** Tên file, grid, năm 2021 hoặc giá trị thời tiết không đủ để chọn endpoint/model.

| Dịch vụ chính thức | Ý nghĩa, không đồng nhất với file này |
|---|---|
| [`archive-api.open-meteo.com/v1/archive`](https://open-meteo.com/en/docs/historical-weather-api) | Historical Weather có ERA5/ERA5-Land và IFS; best-match có thể phối hợp nguồn. Reanalysis không phải quan trắc trạm thuần túy. |
| [`historical-forecast-api.open-meteo.com/v1/forecast`](https://open-meteo.com/en/docs/historical-forecast-api) | Ghép các giờ đầu của nhiều run thành chuỗi; không phải một run tại thời điểm phát hành cố định. |
| [`api.open-meteo.com/v1/forecast`](https://open-meteo.com/en/docs) | Endpoint runtime hiện dùng; có cả `past_days` và phần dự báo. |

Đánh giá lead time cố định cần phân biệt với chuỗi ghép; [Previous Runs API](https://open-meteo.com/en/docs/previous-runs-api) cung cấp các offset theo ngày, còn Single Runs giữ từng run. Không suy ra file hiện tại dùng một trong các cách đó.

**Không gọi API weather để so khớp các ngày 2021/2023/2025**, vì không khôi phục được URL/model/request coordinates chính xác. Tránh so archive ngẫu nhiên rồi coi khác biệt là dữ liệu sai. [Trạng thái đối chiếu](provider_comparison.json). Nguồn kê khai/định dạng phù hợp Open-Meteo, nhưng chưa có bản ghi HTTP gốc xác thực đầy đủ.

## 4. Thời gian, coverage và chất lượng giá trị

- **37.944 giờ**, từ **01/01/2021 00:00 đến 30/04/2025 23:00**: **1.581 ngày**, đúng 24 giờ/ngày; missing/duplicate/invalid timestamp = **0**; thứ tự tăng liên tục.
- Cả 7 biến: **NaN/Inf = 0**. Không tìm thấy bước ETL điền 0 cho thời tiết; số 0 đã có trong raw. Không thể chứng nhận từng giá trị raw là quan trắc thật nếu thiếu provenance provider.

| Biến | Min–max | Đơn vị header |
|---|---:|---|
| temperature_2m | 17,9–39,2 | °C |
| relative_humidity_2m | 23–100 | % |
| precipitation; rain | 0–21,4 | mm (tích lũy theo giờ) |
| wind_speed_10m | 0–30,1 | km/h |
| wind_gusts_10m | 1,1–56,9 | km/h |
| weather_code | 0,1,2,3,51,53,55,61,63,65 | WMO code |

Range nhìn chung không vi phạm các ngưỡng kiểm tra rộng; đây không phải hiệu chuẩn với trạm. Rain và precipitation giống nhau ở toàn bộ raw. Có **86 giờ gust < wind speed**, chênh tối đa **9,2 km/h**; không có ngày nào daily max gust < daily max speed. Chưa xác định được nguyên nhân/model/time convention, nên ghi **UNKNOWN**, không tự sửa hoặc kết luận lỗi ETL. [Quality](quality_by_variable.csv), [ví dụ bất thường](wind_gust_anomaly_examples.csv).

UTC+7 Bangkok và TP.HCM cho cùng UTC instant trên toàn file. Pipeline nhóm theo ngày địa phương, không chuyển nhầm sang UTC. Dải ngày aggregate bệnh viện **01/01/2021–26/04/2025** được weather phủ đầy đủ. Context **07/01/2021–13/04/2025**, target cuối **26/04/2025**. Sáu ngày đầu không đủ lookback 7D được bỏ, không điền 0. Có 40 ngày không có dòng aggregate lượt bệnh viện toàn viện; **không phải ngày thiếu weather**, và audit này không chứng nhận zero/missing của số lượt bệnh viện. Ngày check-in được pipeline chuẩn hóa theo contract ngày local; không mở hồ sơ bệnh nhân để kiểm chứng timezone nguồn.

## 5. Đặc trưng D/3D/7D có tạo đúng không?

**PASS theo contract đã khóa**: [`prepare_weather_data.py:29,73`](../../weather_disease_ai_count_v2/src/prepare_weather_data.py), [`build_features.py:20`](../../weather_disease_ai_count_v2/src/build_features.py), [`data_pipeline.py:328,372,401`](../../weather_disease_ai_v3/src/data_pipeline.py).

- Nhiệt độ/độ ẩm: mean, max, min; gió: mean, max; gust: max; mưa: sum; ngày mưa: `rain_sum > 0`.
- D dùng các timestamp 00..23 của D. 3D = **D−2..D**, 7D = **D−6..D**. Multi-day mean của daily means; max/min tương ứng; sum của daily sums. Numeric weather làm tròn 6 chữ số.
- `weather_code_current` là **mode 24 giờ**, hòa chọn mã nhỏ nhất. Đây là feature tùy chỉnh của project, không phải định nghĩa daily code nghiêm trọng nhất của provider. [Daily code docs](https://open-meteo.com/en/docs#daily_weather_variables).
- Đối chiếu independent slices cho **39 weather features**, toàn bộ **18.696 context/1.558 anchor**; raw→daily sai số floating-point tối đa **1,42×10⁻¹⁴**, weather vector lưu trong context khớp tuyệt đối.
- Kiểm tra **442 model native** V3/M2: đúng 45 tên/thứ tự; categorical indices **0,1,3**, Weather Code index **6 Numerical**.
- Sửa dữ liệu **trong bộ nhớ** ở D+1..D+13 tại 7 ngày đại diện không đổi feature D. Không tìm thấy weather tương lai sau D đi vào vector. Target vẫn D..D+13 tại [`build_targets.py:7`](../../weather_disease_ai_count_v2/src/build_targets.py).

Lưu ý ý nghĩa giờ: tài liệu ghi precipitation/rain là tổng của **giờ trước timestamp**. Vì vậy nhóm 00..23 theo nhãn ngày không tự chứng minh đúng khoảng vật lý 00..24; dưới convention đó, ranh mưa lệch một giờ so với interval midnight-to-midnight. Đây là giới hạn diễn giải đã giữ nhất quán Train/runtime, **không phải phát hiện dữ liệu D+1 bị đọc**. [Hourly definitions](https://open-meteo.com/en/docs/historical-weather-api#hourly_parameter_definition).

## 6. Train và Parent runtime khác nhau thế nào?

Runtime thật: [`fetch_preview_hourly:33`](../../seasonal_disease_backend/app/services/weather_ai_count_preview_service.py) → [`preview:65–73`](../../seasonal_disease_backend/app/services/weather_ai_count_preview_service.py) → [`prepare_hourly:72`](../../seasonal_disease_backend/app/services/weather_ai_count_service.py) → [`WeatherFeatureBuilder`](../../seasonal_disease_backend/app/services/weather_ai_features.py).

Request dùng tọa độ Parent chọn, `timezone=Asia/Ho_Chi_Minh`, `past_days=6`, `forecast_days=1`, cùng 7 hourly variables của CSV. Không khóa `models`; không truyền units riêng, dùng defaults °C/km/h/mm. [API parameters](https://open-meteo.com/en/docs#api_documentation). Mã hiện tại yêu cầu đủ **168 giờ D−6..D**, từ chối missing/nonfinite; không fallback điền 0. Response gắn `forecast_runtime`, `current_day_complete=False`, không khẳng định tương đương lịch sử hoàn chỉnh.

| Phần so sánh | Kết quả |
|---|---|
| Công thức, 45 cột/thứ tự, rounding, WMO numerical | **PASS**; 84 context runtime qua 7 ngày/12 cặp tuổi–giới tính; max error **1,11×10⁻¹⁶**. |
| Kiểu dữ liệu weather nguồn | **UNKNOWN/LIMITATION**: historical CSV chưa xác định dataset; runtime là forecast/mô hình tự chọn. Có thể distribution shift, chưa đo được ảnh hưởng chất lượng. |
| Tính sẵn có tại lúc dự đoán | **LIMITATION quan trọng**: historical dùng trọn D, không có issued-at; Parent dùng forecast cho các giờ D. Không chứng minh toàn bộ input Train tồn tại tại đầu D. |
| Vị trí | **LIMITATION**: Train chỉ một điểm TP.HCM; chọn tỉnh khác không tạo ra validation ngoài vùng. Target vẫn là lượt bệnh viện gốc, không số ca địa phương hoặc xác suất cá nhân. |
| Reproducibility provider | **UNKNOWN/LIMITATION**: request/model gốc thiếu; runtime không khóa model và không lưu đầy đủ response grid/units/version vào provenance. |

Giống tên biến chưa chắc giống nghĩa: Forecast API tách `rain` và convective `showers`; nếu raw thuộc Archive thì định nghĩa rain có thể khác. Đây là rủi ro có điều kiện, chưa xác nhận nguồn gốc để đo chênh lệch. [Forecast hourly definitions](https://open-meteo.com/en/docs#hourly_parameter_definition).

## 7. Có bằng chứng lỗi nghiêm trọng làm Test không đáng tin không?

**Không thấy bằng chứng corruption, lệch ngày trong phép join, đổi đơn vị hoặc weather D+1..D+13 lọt vào feature.** Hash data/context còn khớp training locks; không tính lại hoặc thay metrics Test.

**Không được dùng kết quả đó để chứng nhận dự báo prospective H14 tại đầu ngày D.** Feature chứa trọn ngày D nhưng target đã tính lượt D. Thiếu as-of/issued-at và không xác nhận kiểu provider nguồn là hạn chế khoa học mức cao: Test hiện chứng minh protocol hồi cứu đã lưu, không tự chứng minh hiệu quả Parent với forecast thật hoặc ở tỉnh khác. Điều này không đồng nghĩa mọi con số Test bị tính sai.

## 8. Cần xử lý gì, ưu tiên nào?

| Mức | Loại | Việc cần làm trong tài liệu/đánh giá tiếp theo, không làm trong audit |
|---|---|---|
| P1 | UNKNOWN | Tìm lại URL/download manifest/issued-at, request coordinates, `models` và dataset version. Nếu mất, giữ UNKNOWN; không gán ERA5/IFS bằng suy luận. |
| P1 | LIMITATION | Luận văn/demo phải phân biệt retrospective weather toàn D với forecast as-of D; không giới thiệu Test như xác nhận dự báo sớm 14 ngày độc lập. |
| P1 | LIMITATION | Giới hạn kết luận ở miền dữ liệu bệnh viện/TP.HCM; không khẳng định chất lượng toàn quốc. |
| P2 | UNKNOWN | Kiểm chứng 86 giờ gust < speed khi khôi phục được đúng provider/model/time convention. Không nội suy hoặc loại dòng tùy ý. |
| P2 | LIMITATION | Ghi rõ mode WMO, nhãn timestamp của mưa, và khả năng khác nghĩa `rain`/`showers`; không gọi feature là daily provider output. |

**BUG hiện hữu đã xác nhận trong phép tạo weather feature: 0.** Không sửa code/dữ liệu, không retrain hoặc tự mở thí nghiệm để giải quyết các giới hạn này.

## Tests, evidence và safety

- Existing targeted checks: **20 PASS, 47 deselected**, 4,47s; có 9 warning pandas/date parsing, không lỗi. [Log](targeted_checks.log), [guard result](targeted_checks.json).
- [measurements.json](measurements.json), [feature_formula_checks.csv](feature_formula_checks.csv), [representative_days.csv](representative_days.csv), [model_feature_contract.json](model_feature_contract.json).
- Weather data API requests **0**; 1 GET trực tiếp Geocoding công khai thành công chỉ để tham chiếu địa lý. Có đọc tài liệu chính thức qua web; không gọi Parent/public references hoặc provider khác.
- Audit không mở `app.main`/lifecycle, DB hoặc workbook bệnh nhân; không train, không mở/dừng server và không cài package. Giữ working tree hiện có. Source/model/raw datasets và những artifacts cũ được kiểm tra hash trước/sau: [safety_closure.json](safety_closure.json).
- Chỉ thêm báo cáo và bằng chứng trong `model_comparisons/weather_history_audit/`. **COMMIT = NO; PUSH = NO; STAGE = NO.**
