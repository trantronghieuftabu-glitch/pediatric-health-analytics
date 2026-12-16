# Graduation — Vòng đời dữ liệu v028

Bản 11/12/2026 yêu cầu schema v028 khi khởi động ứng dụng với SQL Server. Các bước dưới đây dành cho quản trị viên có quyền sử dụng database và bản sao QA.

## Kiến trúc

| Thay đổi | Vai trò |
| --- | --- |
| `dataset_versions` | Mỗi thế hệ đầu vào Extra Trees có ID, SHA-256, số lượt khám, số dòng đặc trưng, khoảng kỳ, thời điểm UTC và liên kết đến `import_logs` khi có. Thế hệ khởi tạo được lấy từ dữ liệu hiện hành lúc migration, không gán lại cho lần chạy cũ. |
| `forecast_runs` | Một dòng metadata cho mỗi lần chạy thành công. Lưu FK đến phiên bản nguồn, SHA-256 của model, mốc kết thúc huấn luyện, kỳ nguồn cuối, kỳ hạn, số kết quả và thời điểm. |
| `forecast_results.forecast_run_id` | FK nullable đến lần chạy mới. Kết quả có sẵn được giữ nguyên và để NULL vì thiếu bằng chứng liên kết. |
| `province_regions` | Một dòng mỗi tỉnh trong danh mục 63 tỉnh hiện có. Khóa là mã tỉnh tham chiếu `area_provinces`. Lưu tên hiển thị, mã/tên miền, alias dạng mảng JSON và thứ tự. Tên hiển thị giữ đúng giá trị từ tệp phân miền hiện hành. Mã, tên chuẩn và tọa độ trong bảng địa lý được giữ nguyên. |

**50 bảng sau v028**. Chuỗi quan hệ là `ImportLog → DatasetVersion → ForecastRun → ForecastResult` và `AreaProvince → ProvinceRegion`. Bốn FK mới đều dùng NO ACTION khi xóa hoặc đổi khóa. Schema SQL Server là chuẩn đối chiếu khi ORM SQLite cũ mô tả hành vi xóa khác với baseline. v028 giữ các hành vi của baseline hiện có.

### Phiên bản Forecast và hạn lưu

- SHA-256 tính từ đầu vào tổng hợp thực sự đưa vào Extra Trees. Chuẩn hóa và sắp xếp kỳ, năm, tháng, mùa, nhóm bệnh, nhóm tuổi và số lượt trước khi băm. Thay thứ tự dòng hoặc tên file giữ nguyên digest. Thay số lượt theo nhóm có thể tạo phiên bản mới dù tổng số lượt giữ nguyên.
- Chỉ thay đổi dữ liệu được mô hình sử dụng mới tạo thế hệ. Nếu nguồn lần lượt là A, B rồi A, lần quay về A vẫn tạo ID mới. Hệ thống lưu metadata và checksum, không lưu workbook hay bản sao lượt khám. Checksum không cung cấp khả năng tái tạo bộ dữ liệu cũ.
- Khóa SQL Server dùng chung cho xem trước, Import và Forecast vẫn hoạt động. Forecast so sánh đầu vào vừa đọc với phiên bản đã đăng ký. Cả metadata lần chạy, kết quả và thông báo được ghi trong một giao dịch.
- Kết quả hiện hành chỉ đến từ lần chạy đã xác minh mới nhất và phải tham chiếu đúng thế hệ hiện hành. Dashboard, API Forecast và nguy cơ khu vực dùng quy tắc này. Import không chạy dự báo tự động.
- Trạng thái **chưa xác minh nguồn** dành cho dữ liệu cũ chưa liên kết. Trạng thái **cần cập nhật** dành cho lần chạy đã xác minh nhưng thuộc thế hệ trước. Giữ nguyên toàn bộ dòng lịch sử trước v028. Giữ chi tiết của hai lần chạy đã xác minh gần nhất và metadata của các lần chạy thành công. Sau lần chạy thứ ba, chỉ chi tiết của lần đã xác minh xa nhất được dọn trong cùng giao dịch.

Dashboard và màn Dự báo số ca bệnh chạy nền cho đúng một tháng sau kỳ nguồn mới nhất. Sau tính toán, ứng dụng xác minh thế hệ dữ liệu trước khi commit kết quả.

### Phân miền

- Khi v028 có hiệu lực, SQL Server là nguồn chính. API danh mục, lựa chọn địa phương, chuẩn hóa alias khi nhập và Analytics khu vực đều đọc SQL. JSON cũ được giữ cho backup và đối chiếu. Việc thay đổi hoặc mất tệp cũ không làm đổi danh mục v028. Migration giữ tên hiển thị và alias đã xác minh.
- Workbook cần có đúng 63 mã hiện hành. Backend kiểm tra tên khớp định danh sau chuẩn hóa và chặn tên/alias xung đột hoặc thiếu mã. Cập nhật phân miền, `ImportLog` và thông báo commit cùng nhau. Luồng đồng bộ mặc định cũ bị chặn trên v028 để tránh ghi đè danh mục SQL.
- v028 giữ quan hệ địa lý hiện có và mã tỉnh trong lượt khám.

### Notifications

Trên v028, bốn luồng Excel, Forecast, đổi vai trò/quyền và các luồng nhập tài liệu đang dùng Notifications ghi thông báo trong giao dịch nghiệp vụ. Giữ người nhận hiện hành và khóa chống trùng theo tài khoản/sự kiện. Giao dịch được hoàn tác nếu khâu ghi thông báo gặp lỗi. Bản Excel lưu kèm vẫn là phụ trợ sau commit. Cách này dùng bảng Notifications hiện có.

## Chỉ mục và checksum

| Chỉ mục | Xử lý |
| --- | --- |
| `uq_monthly_statistics_snapshot` | Giữ nguyên unique trên `(data_type, period, disease_group, age_group)`. |
| `uq_forecast_results_snapshot` | Giữ các khóa `(forecast_period, disease_group, age_group)` và giới hạn cho các dòng có `forecast_run_id IS NULL`. |
| `uq_forecast_results_run_snapshot` | Unique trên `(forecast_run_id, forecast_period, disease_group, age_group)` cho các dòng đã xác minh, để nhiều lần chạy hoặc dòng lịch sử có thể chứa cùng kỳ/nhóm/tuổi. |

File migration là `seasonal_disease_backend/migrations/v028_data_lifecycle.sql`. Marker `graduation_data_lifecycle_v028` dùng SHA-256 `38ba6e4bb203145897ad3424c7be31dfb69ec7b3a72346e959ad86bdd9999a7d` của script DDL chuẩn hóa LF. Trình chạy `scripts/migrate_v028.py` kiểm tra checksum, readiness v027, database đích, danh mục địa phương và index trước khi thay đổi. DDL, dữ liệu khởi tạo, kiểm tra sau khi ghi và marker cùng một transaction. Nếu chạy lại với marker hợp lệ, lệnh chỉ xác minh. Trình kiểm tra độc lập tiếp tục hỗ trợ database v027 để chuẩn bị migration.

## Triển khai có kiểm soát

1. Xác nhận database đích, readiness v027, checksum và danh mục địa phương. Tạm dừng thao tác ghi sau khi tác vụ đang chạy kết thúc.
2. Tạo backup mới bằng `COPY_ONLY` và `CHECKSUM`, kiểm tra bằng `RESTORE VERIFYONLY WITH CHECKSUM` rồi phục hồi thử sang database QA riêng. Giữ JSON phân miền đã phê duyệt và bản ứng dụng tương thích v027.
3. Từ thư mục Backend, chạy lệnh sau trên database QA đã phục hồi. Tham số `--database` phải khớp tên đã được quản trị viên xác nhận và đúng quy tắc tên của trình chạy.

```powershell
python scripts/migrate_v028.py --database Graduation_PediatricHealth_Verification_Release --province-json <tep-phan-mien-da-duyet>
python scripts/migrate_v028.py --database Graduation_PediatricHealth_Verification_Release --verify-only
```

4. So sánh dữ liệu trước và sau, xác minh 50 bảng, marker v028, đầy đủ 63 mã tỉnh và alias, FK/CHECK được tin cậy. Kết quả Forecast trước v028 vẫn có `forecast_run_id IS NULL`. Xác minh ứng dụng bằng thao tác đọc.
5. Chỉ triển khai lên database chính khi toàn bộ QA đạt và có phê duyệt cụ thể. Trình chạy kiểm tra cả database đích lẫn cửa sổ bảo trì. Nếu kiểm tra sau commit thất bại, giữ bảo trì và đánh giá trước khi phục hồi.

Bản source cung cấp SQL và trình chạy. Bản sao database, JSON phân miền dùng để migration và model artifacts được cấp riêng.
