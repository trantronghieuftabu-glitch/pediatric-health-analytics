# Ghi chú kỹ thuật và giới hạn cho luận văn

Ngày chốt: **21/10/2026**. Liên kết source frontend được cập nhật theo root mới ngày 09/11/2026; các ghi nhận lịch sử phía dưới không được xem là kiểm thử lại runtime hiện tại. Đây là bản ghi trạng thái triển khai/evidence, không phải một nghiên cứu AI mới. [Vận hành](LOCAL_DEMO_GUIDE.md) · [Kịch bản demo](DEMO_SCRIPT_5_10_MIN.md).

## 1. Kiến trúc thực tế

- Frontend React/TypeScript, Vite, Tailwind; Parent là route công khai, khu vực Staff/Admin yêu cầu auth và quyền tương ứng.
- Backend FastAPI; JWT, active user, LoginSession, role/permission; SQLAlchemy và SQLite local.
- `seasonal_disease_backend/database.db` là DB Graduation riêng, đã có v021 và 39 bảng. V021 lưu policy và event history Count; đổi Count/V3 không xóa schema hoặc các policy này.
- Model/runtime tách khỏi presentation. Count có bundle với manifest pin và hash của native model/schema/catalog/mappings; V3 có registry riêng. Không đổi family bằng cách chép đè model files.
- Guidance và bibliography là luồng dữ liệu riêng. Parent Count prediction không cần chờ provider tài liệu/LLM; lỗi references đã được kiểm tra không làm mất ranking.
- Launcher demo ngoài repo dùng biến môi trường riêng tiến trình. Schema/security/native preload được kiểm tra; migration/seed/recovery/workers được tắt trong profile local đã chuẩn bị. Auth routes và permission không bị override.

Nguồn code: [Parent Modern](../../pediatric-health-web/src/app/components/parent-modern/ModernParentPortal.tsx), [Count router](../../seasonal_disease_backend/app/routers/weather_ai_count_parent.py), [Count service](../../seasonal_disease_backend/app/services/weather_ai_count_parent_service.py), [Count runtime](../../seasonal_disease_backend/app/services/weather_ai_count_runtime.py), [Admin policy service](../../seasonal_disease_backend/app/services/weather_ai_parent_policy_service.py).

## 2. Hai bài toán AI độc lập

| Nội dung | Forecast AI | Weather AI Count V2 |
|---|---|---|
| Màn hình | “Dự báo số ca bệnh”, Staff/Admin | Parent Weather Forecast |
| Input | Chuỗi monthly_statistics, nhóm bệnh/tuổi, calendar, lag/rolling | Nhóm tuổi, giới tính, calendar và weather context D−6..D |
| Horizon | UI hiện chạy 1 tháng tiếp theo; API nhận 1–3 tháng | H14: D..D+13 |
| Features trong code | 15 cột `FEATURE_COLS` | 45 features, thứ tự/category mapping khóa trong schema |
| Artifact | `app/ml/seasonal_disease_forecast_model.pkl`, đọc bằng joblib | 221 native LightGBM Poisson boosters trong runtime bundle |
| Output | Dự đoán số ca tháng theo nhóm bệnh/tuổi; lưu forecast_results | Ước lượng count nội bộ, filter eligibility, stable ranking; Parent chỉ nhận DTO ranking-only |
| Persistence | Chạy forecast thay dữ liệu forecast_results | Parent prediction đọc policy; thao tác Admin lưu policy/history |
| Trạng thái sau recovery | Model thật/API/Chrome PASS trên DB copy; artifact đã phục hồi trong repo local | Đã PASS bằng model thật, HTTP và Chrome |

Không gọi Forecast là LightGBM Poisson hoặc gán bộ 45 feature/H14 của Count cho Forecast. Recovery ngày 21/10/2026 xác minh artifact Forecast là Pipeline gồm ColumnTransformer và RandomForestRegressor 300 cây, đúng 15 features/order của Forecast service; khớp notebook nguồn, không retrain.

V3 là đường rollback của Weather AI, gồm 221 binary models/45 features, không phải Forecast AI theo tháng. V3 legacy score cũng không tự tạo thành bằng chứng về xác suất mắc bệnh cá nhân đã hiệu chỉnh.

Nguồn: [Forecast service](../../seasonal_disease_backend/app/services/forecast_service.py), [Forecast router](../../seasonal_disease_backend/app/routers/forecast.py), [Forecast UI](../../pediatric-health-web/src/admin/modules/forecasting/ForecastPage.tsx).

## 3. Count V2: input, target và output

1. Context gồm ngày neo D, nhóm tuổi và giới tính; runtime Parent nhận tọa độ, timezone UTC+7 và TopK.
2. Chuẩn bị đủ thời tiết liên tục D−6..D; tính các aggregate hiện tại/3 ngày/7 ngày cùng các đặc trưng calendar/demographic thành **45 feature đúng thứ tự**. Không đưa weather D+1..D+13 vào features.
3. Mỗi model Poisson ước lượng target **số lượt encounter ghi nhận trong dữ liệu bệnh viện trong 14 ngày D..D+13** cho context tương ứng.
4. Native output count liên hệ với raw log-count bằng hàm exp. Count không biến target có ca thành nhãn binary như V3.
5. Chạy đủ 221 model trước khi lọc theo Admin policy snapshot; xếp count giảm dần, tie-break ổn định theo manifest order, sau đó lấy TopK.
6. Parent trả tên/ID/hạng, giải thích semantic và các identity/selector phù hợp. Không công khai exact floating count/raw log/SHAP raw trong default Parent DTO.

Target là **lượt encounter**, không phải số trẻ duy nhất, tỷ lệ mắc trong cộng đồng, mức độ nặng, nhu cầu giường bệnh đã hiệu chỉnh, chẩn đoán hoặc xác suất một trẻ sẽ mắc bệnh.

Canonical dataset catalog có 311 nhóm; bundle triển khai có 221 model. Năm nhóm được bật trong local demo là quyết định quản trị, không phải model universe chỉ có năm nhóm.

## 4. Observed weather và forecast weather

Dữ liệu nghiên cứu lịch sử và weather forecast dùng lúc vận hành không có chất lượng/ý nghĩa quan sát giống hệt nhau. Runtime ghi provenance `forecast_runtime`, đủ cửa sổ 7 ngày và `current_day_complete=false`: các giờ còn lại của ngày D không được gọi là observed-complete. Cần mô tả rõ khác biệt này khi thảo luận data shift và giới hạn vận hành.

Nguồn weather lịch sử là HCM; chọn tỉnh khác thay đổi weather context nhưng **không chứng minh đã hiệu chỉnh số lượt hoặc thứ hạng cho dân số/bệnh viện tại tỉnh đó**. Không khẳng định khả năng khái quát toàn quốc.

## 5. Eligibility và SHAP

Missing policy có nghĩa disabled. Quyết định Admin gồm enabled, lý do bắt buộc, integer version/CAS và append-only history event. Support tier không tự bật/tắt và không phải clinical reliability.

Tại handoff, đúng **169, 170, 165, 6, 176** enabled ở version 1; tổng 5 event. Các nhóm có support tốt vẫn có reliability `NOT_ESTABLISHED`. TopK lớn hơn số enabled không tự bù nhóm disabled, không có threshold mới theo ý muốn presentation.

TreeSHAP kiểm tra additivity trong **raw log expected count**: base + tổng contributions khớp raw log-count, không cộng trực tiếp thành số encounter, xác suất hoặc số hạng dịch chuyển. Parent gộp semantic factor và hiển thị các yếu tố nổi bật; positive/negative contribution không đồng nghĩa nguyên nhân bảo vệ/gây bệnh ở trẻ.

Sai số additivity nhỏ chứng minh tính nhất quán của phép giải thích/native output trong lần kiểm tra, **không phải MAE/RMSE hoặc thẩm định độ chính xác lâm sàng**.

## 6. Evidence đã có và giới hạn của từng evidence

| Evidence | Điều đã chứng minh | Điều không được suy ra |
|---|---|---|
| Backend targeted 137 PASS | Count API/policy/permission/CAS và các regression có mục tiêu | Không phải thử nghiệm lâm sàng hoặc full backend suite |
| Frontend 752 PASS / 32 files, typecheck/build PASS | Hành vi UI/guards và khả năng compile/build ở checkpoint trước; source giữ nguyên | Không chứng minh mọi module có đủ runtime artifacts |
| Admin eligibility 21 tests, Chrome modal trước đó | Reason, hủy, lỗi, CAS, giữ scroll/filter, focus/keyboard, responsive | Không phải phiên Admin đã đăng nhập trên DB thật trong handoff |
| Chrome Count native | HTTP200 `count_v2`, đúng 5 IDs, navigation/factors/guidance, 1440/375px, 0 JS exception | Không phải đánh giá clinical reliability; references503 là lỗi browser mô phỏng |
| Native pipeline | 221 model/45 ordered features, ranking đúng, Top20 trả5, max SHAP error khoảng 6,22e−15 | Không phải metric dự báo count trên TEST |
| Count → V3 → Count trên cùng tab | V3 HTTP200/221 model, Count404 khi OFF, reload không giữ UI family cũ, khôi phục Count200 | Không có nghĩa phải restore DB hoặc xóa policy |
| Handoff Forecast chỉ đọc | Trace UI/API/service; tái hiện FileNotFoundError, không DML | Không có Forecast prediction/metric mới thành công |
| Forecast recovery sau handoff | Artifact đáng tin cậy; model thật/API200/Chrome, 936 dòng/236 nhóm trên DB copy; 0 JS exception | Không phải evaluation mới; không ghi Forecast vào DB thật |

Handoff tái sử dụng các suite đã PASS và chỉ chạy một smoke Chrome Count bổ sung, không chạy lại hàng trăm tests khi không có source change. Evidence cục bộ ở:

```text
C:\Users\LENOVO\.codex\local-backups\graduation\20261021-count-local-demo-df891739fb
C:\Users\LENOVO\.codex\local-backups\graduation\20261021-demo-handoff-9f88678812
```

Các đường dẫn evidence/backup phục vụ máy bàn giao, không phải tài nguyên công khai hoặc một phần tự động đi kèm Git clone.

## 7. Giới hạn dữ liệu và đánh giá cần nêu trong luận văn

- Dữ liệu bệnh viện có ảnh hưởng của địa bàn, hành vi đến khám, chuyển tuyến, năng lực tiếp nhận, coding ICD và thời gian thu thập. Không đánh đồng với dữ liệu dân số hay tỷ lệ mắc bệnh cộng đồng.
- Context tuổi/giới tính/thời tiết không phải đầy đủ thông tin lâm sàng của một trẻ. Không dùng output để thay chẩn đoán hoặc chỉ định điều trị.
- Các cửa sổ H14 chồng lấn; tổng window-count không phải tổng lượt encounter không trùng. Không coi mọi label window là mẫu độc lập.
- README dataset mô tả split theo thời gian, purge gap 13 ngày và cảnh báo TEST lịch sử đã được khảo sát trước. Không gọi đó là holdout mới chưa từng xem hoặc suy ra external validation.
- Reliability theo nhóm, geographic calibration, temporal shift khi vận hành năm 2026, và thẩm định triển khai thực tế chưa được chứng minh đầy đủ.
- Ngày D trong forecast weather có giờ dự báo; sai số weather và khác biệt với observed data có thể ảnh hưởng dự đoán.
- Guidance/bibliography không phải bằng chứng SHAP có quan hệ nhân quả, cũng không chứng minh prediction đã được bác sĩ thẩm định.
- Không tự tạo MAE/RMSE/AUC hoặc bảng kết quả nghiên cứu. Nếu luận văn cần metrics, trích đúng báo cáo evaluation gốc cùng split/target/unit/protocol tương ứng; không dùng số SHAP error, test pass count hoặc support thay thế metrics.
- Endpoint accuracy Forecast dùng công thức so sánh aggregate predicted/actual trong code; không gọi phần trăm đó là xác suất trẻ mắc bệnh hay classification accuracy. Recovery đã có forecast_results trong DB copy nhưng chưa có actuals 05/2025, endpoint trả 404; không công bố metric mới.
- Dữ liệu bệnh nhân, tài khoản, secrets và backup DB không đưa vào Git hoặc phụ lục công khai. Báo cáo nên dùng schema và số liệu tổng hợp phù hợp, không dump patient-level rows.

Nguồn nghiên cứu hiện có: [dataset README](../../weather_disease_ai_count_v2/README.md), [Phase2 README](../../weather_disease_ai_count_v2/README_PHASE2.md). Các nhận xét “research only/chưa tích hợp” trong checkpoint lịch sử phải được phân biệt với trạng thái bundle/runtime tích hợp ở ngày handoff.

## 8. Forecast đã khôi phục và giới hạn dữ liệu

`MODEL_PATH` trỏ `app/ml/seasonal_disease_forecast_model.pkl`, đã khôi phục từ đúng member trong `ml.zip` sau kiểm tra provenance Git/notebook, CRC/hash và compatibility. SHA256 `a3ceca66c5cc6f49a454859622709837792cee20d1765745ef1be3ca8ebf98a2`; 336.633.146 bytes. Xem cách khôi phục trong [hướng dẫn vận hành](LOCAL_DEMO_GUIDE.md#7-forecast-ai-khôi-phục-và-vận-hành); file runtime bị ignore, không tự đi kèm Git clone.

Forecast inference/API/UI đã PASS trên DB copy đã xác minh engine/session/SQLite target. Dữ liệu tháng thực tế có 19.429 dòng từ 01/2021 đến 04/2025; horizon 1 tạo 936 dòng/236 nhóm cho 05/2025, tổng 4.517 lượt dự đoán. Đây là output smoke, không phải metric accuracy. DB thật vẫn 0 forecast_results vì task không cho phép ghi; không suy ra là lỗi. Khi demo trên môi trường được phép ghi, cần chạy chức năng bình thường để tạo kết quả. Không mô tả kỳ 05/2025 là forecast mới cho tháng hiện tại năm 2026; ngày header UI là ngày chạy trang.

## 9. Khả năng bảo trì và công việc còn lại

Bundle/manifest/schema và các service/router hiện có tạo ranh giới để tiếp tục quản lý phiên bản model. Thay model vẫn cần kiểm tra model family, objective/link, 45 features/order/preprocessing, category mappings, output/explanation và regression. Không tuyên bố đã thay tùy ý mọi model chỉ bằng đổi một file.

SQLAlchemy/data-access có thể hỗ trợ công việc chuyển Microsoft SQL Server trong tương lai. Tuy nhiên connection configuration, SQL dialect, migration, transaction/concurrency, date/time, constraints và vận hành vẫn cần triển khai/kiểm thử riêng. Hệ thống demo hiện dùng SQLite; **chưa hoàn tất chuyển SQL Server**.

Count local vẫn sẵn sàng và Forecast đã có bằng chứng chạy bằng model thật/API/Chrome trên DB copy. Không còn blocker thiếu artifact; giữ giới hạn dữ liệu lịch sử và phân biệt môi trường thử nghiệm với DB thật. Không cần mở thêm phase AI hoặc sửa thuật toán chỉ để hoàn thiện tài liệu.
