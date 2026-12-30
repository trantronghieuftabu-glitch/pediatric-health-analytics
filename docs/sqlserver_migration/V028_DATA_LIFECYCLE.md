# Graduation — Vòng đời dữ liệu v028

Ngày 26/11/2026. Migration đã được kiểm thử trên SQL Server QA. SQL Server chính được kiểm tra bằng truy vấn đọc và vẫn ở v027.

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

### Phân miền

- Khi v028 có hiệu lực, SQL Server là nguồn chính. API danh mục, lựa chọn địa phương, chuẩn hóa alias khi nhập và Analytics khu vực đều đọc SQL. JSON cũ được giữ cho backup và đối chiếu. Việc thay đổi hoặc mất tệp cũ không làm đổi danh mục v028. Đối chiếu chính có ba tên hiển thị khác cách viết với bảng tỉnh nhưng cùng mã và cùng tên sau chuẩn hóa. Migration giữ cả cách hiển thị hiện hành và các tên đang lưu ở bảng tỉnh.
- Workbook cần có đúng 63 mã hiện hành. Backend kiểm tra tên khớp định danh sau chuẩn hóa và chặn tên/alias xung đột hoặc thiếu mã. Cập nhật phân miền, `ImportLog` và thông báo commit cùng nhau. Luồng đồng bộ mặc định cũ bị chặn trên v028 để tránh ghi đè danh mục SQL.
- Quan hệ huyện–tỉnh–xã hiện có được kiểm tra bằng truy vấn đọc. Không thấy huyện thiếu tỉnh cha hoặc xã lệch cặp huyện–tỉnh trên database chính. v028 giữ các FK hiện có, không thêm FK ghép. Không đổi mã tỉnh trong lượt khám hoặc điền dữ liệu thiếu.

### Notifications

Trên v028, bốn luồng Excel, Forecast, đổi vai trò/quyền và các luồng nhập tài liệu đang dùng Notifications ghi thông báo trong giao dịch nghiệp vụ. Giữ người nhận hiện hành và khóa chống trùng theo tài khoản/sự kiện. Giao dịch được hoàn tác nếu khâu ghi thông báo gặp lỗi. Bản Excel lưu kèm vẫn là phụ trợ sau commit. Cách này dùng bảng Notifications hiện có.

## Chỉ mục và checksum

| Chỉ mục | Xử lý |
| --- | --- |
| `uq_monthly_statistics_snapshot` | Giữ nguyên unique trên `(data_type, period, disease_group, age_group)`. |
| `uq_forecast_results_snapshot` | Giữ các khóa `(forecast_period, disease_group, age_group)` và giới hạn cho các dòng có `forecast_run_id IS NULL`. |
| `uq_forecast_results_run_snapshot` | Unique trên `(forecast_run_id, forecast_period, disease_group, age_group)` cho các dòng đã xác minh, để nhiều lần chạy hoặc dòng lịch sử có thể chứa cùng kỳ/nhóm/tuổi. |

File migration là `seasonal_disease_backend/migrations/v028_data_lifecycle.sql`. Marker `graduation_data_lifecycle_v028` dùng SHA-256 `38ba6e4bb203145897ad3424c7be31dfb69ec7b3a72346e959ad86bdd9999a7d` của script DDL chuẩn hóa LF. Trình chạy `scripts/migrate_v028.py` kiểm tra checksum, readiness v027, database đích, danh mục địa phương và index trước khi thay đổi. DDL, dữ liệu khởi tạo, kiểm tra sau khi ghi và marker cùng một transaction. Nếu chạy lại với marker hợp lệ, lệnh chỉ xác minh. Readiness tiếp tục hỗ trợ database v027.

## Nghiệm thu QA

- SQL Server Express QA `Graduation_PediatricHealth_Verification_V028_23369320` chuyển từ 47 lên 50 bảng. Dùng dữ liệu lượt khám tổng hợp và model Extra Trees hiện có. Giữ nguyên chính xác 120 dòng Forecast QA tạo trước migration.
- Kiểm thử từ chối seed thiếu tỉnh, checksum/marker và readiness trước/sau. Gây lỗi SQL sau DDL và ghi seed xác nhận rollback bảng, cột, index, dữ liệu khởi tạo và marker.
- Kiểm thử cả bốn loại workbook, Import trùng, cùng số lượt nhưng nội dung khác, A → B → A, lưu 2 bộ kết quả chi tiết đã xác minh, giữ lịch sử cũ, trạng thái cần cập nhật, truy vấn Dashboard và khu vực, khóa đồng thời, quyền và chống trùng Notifications.
- Kiểm thử 63 tỉnh giữ đúng tên hiển thị, alias từ SQL vẫn dùng được khi JSON cũ hỏng, và cả ImportLog lẫn danh mục rollback khi ghi thông báo lỗi.
- Dừng tiến trình QA sau khi đã ghi phân miền, ImportLog và Notifications nhưng trước commit. SQL hoàn tác tất cả và giải phóng khóa. Khi khởi động lại Backend QA, kết quả hiện hành, lịch sử, danh mục và hộp thư vẫn đọc được.
- SQL Server chặn hai phép xóa cha đang được tham chiếu và hai phép ghi kết quả trùng theo index mới. Đối chiếu lần cuối trên database chính xác nhận v027, 47 bảng, 257.771 lượt khám và 933 kết quả Forecast.
- **347 Backend PASS, 73 Frontend PASS, typecheck PASS, production build PASS**. Chỉ chạy các bộ kiểm thử liên quan. Build còn cảnh báo kích thước chunk biểu đồ.

## Kế hoạch áp dụng trên database chính sau phê duyệt

1. Xác minh đúng `.\SQLEXPRESS` và `Graduation_PediatricHealth`. Ghi nhận 47 bảng, 257.771 lượt, 19.314 dòng tổng hợp, 933 kết quả Forecast, 3 lượt có ICD ngoài danh mục, marker v027 và danh sách 63 mã tỉnh. Chọn cửa sổ bảo trì, chặn các thao tác ghi Graduation và xác minh tác vụ đang chạy đã kết thúc.
2. Tạo backup mới ở đường dẫn riêng bằng `BACKUP DATABASE … WITH COPY_ONLY, CHECKSUM`. Dùng `RESTORE VERIFYONLY … WITH CHECKSUM` để kiểm tra, rồi phục hồi vào database QA riêng và xác nhận cấu trúc, số dòng và marker. Sao lưu tệp phân miền hiện hành riêng để khôi phục ứng dụng v027. [COPY_ONLY](https://learn.microsoft.com/en-us/sql/relational-databases/backup-restore/copy-only-backups-sql-server) · [RESTORE VERIFYONLY](https://learn.microsoft.com/en-us/sql/t-sql/statements/restore-statements-verifyonly-transact-sql)
3. Chạy quy trình v028 trên bản phục hồi QA và kiểm tra dữ liệu. Lệnh cung cấp trong lượt này có khóa chặn database chính. Sau khi có phê duyệt riêng, mở đúng đích cho quy trình đã thử và vẫn dùng kiểm tra backup cùng các điều kiện trước khi ghi.
4. Trên database chính sau migration, xác nhận 50 bảng, checksum/marker, constraint tin cậy, một phiên bản khởi tạo, đủ 63 tỉnh và 933 kết quả cũ với `forecast_run_id IS NULL`. Đối chiếu số liệu cũ và chạy readiness. Nạp bản Backend/Frontend tương thích, kiểm tra API đọc trước khi mở thao tác ghi.
5. Nếu migration lỗi trong transaction, kiểm tra rollback và trạng thái v027. Nếu phát hiện vấn đề sau commit, giữ cửa sổ bảo trì và đánh giá dữ liệu phát sinh trước khi phục hồi backup vào đúng đích theo phê duyệt. Phục hồi tệp phân miền và bản ứng dụng tương thích với schema đã phục hồi.

Database chính chưa được áp dụng v028. Bản sao lưu mới dùng để triển khai cần được tạo trong cửa sổ bảo trì đã phê duyệt.
