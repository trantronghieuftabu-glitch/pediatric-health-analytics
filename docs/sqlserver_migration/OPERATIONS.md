# Vận hành Graduation — SQL Server

## Môi trường hiện hành

Python **3.11.x x64**, scikit-learn **1.5.2**, dependency trong `seasonal_disease_backend/requirements.txt`; Microsoft SQL Server 2025 Express, ODBC Driver 18 x64. Python 3.14/scikit-learn 1.8 không tương thích artifact Extra Trees.

Dùng môi trường mới Python 3.11 theo README hoặc Conda `seasonal_backend` đã thiết lập. Không cài đè môi trường đang chạy và không tự khởi động lại server của người khác.

## Cấu hình trên máy khác

1. Cài SQL Server Express và ODBC Driver phù hợp kiến trúc. Tạo/quản trị một database dành riêng theo quy trình được phê duyệt.
2. Copy `.env.example` thành `.env` trong thư mục Backend. Sinh `SECRET_KEY` riêng có ít nhất 32 ký tự; không dùng khóa test.
3. Cấu hình `DATABASE_URL` theo server/database của máy đó. Ví dụ template dùng `.\SQLEXPRESS` và Windows Integrated Authentication, không chứa SQL password.
4. Database phải có schema/marker hợp lệ trước khi chạy Backend. Source công khai không chứa database, backup hoặc snapshot bệnh viện để khởi tạo; quy trình này **chưa được coi là provisioning hoàn tất** chỉ vì đã cài SQL Server.

`TrustServerCertificate=yes` trong ví dụ chỉ phục vụ instance local. Hệ thống khác cần cấu hình certificate/Windows principal phù hợp. OS environment `DATABASE_URL` ưu tiên hơn `.env`; kiểm tra terminal của mình nếu kết nối không như dự kiến.

## Schema và các script

- Baseline có 44 bảng, sau extension Notifications có **45 bảng**.
- Backend chính thức yêu cầu SQL Server **v028 với 50 bảng**. Kiểm tra marker và checksum các migration, các cột/index v028, danh mục 63 tỉnh và FK/CHECK được tin cậy. Trình kiểm tra schema vẫn nhận bản cũ khi chạy riêng cho migration hoặc kiểm thử.
- Với `GRADUATION_ENV=production`, Backend từ chối cả cấu hình dùng SQLite.
- Startup MSSQL chỉ kiểm tra; không `create_all`, migrate SQLite, seed hoặc sửa dữ liệu. Worker có thể ghi sau khi ứng dụng thực sự được phép chạy; đọc schema không đồng nghĩa mọi API đều chỉ đọc.
- `migrations/sqlserver_baseline_v1.sql` là baseline frozen. `migrations/v024_notifications.sql` và `v025_notification_permissions.sql` là các extension được áp dụng riêng sau phê duyệt/backup. Không chạy lại trên database đang dùng chỉ để thử source.
- `migrations/v026_patient_month_age.sql` đồng bộ nhóm tuổi theo tháng tuổi đã ghi nhận, cập nhật `monthly_statistics` và bỏ riêng cột ngày sinh bệnh nhi. Trước khi áp dụng, phục hồi bản backup checksum thành database kiểm thử rồi đối chiếu lượt khám, nhóm tuổi, dữ liệu không liên quan và khả năng rollback. Backend hỗ trợ schema v1 trước khi chuyển đổi và kiểm tra cặp marker/cột sau v026. Startup không chạy migration.
- `migrations/v027_parent_display.sql` yêu cầu schema sau v026 và bổ sung `parent_display_settings` cùng `parent_disease_references`, nâng tổng số lên **47 bảng**. Chạy riêng sau khi phê duyệt và xác minh bản backup mới. Script chạy trong một transaction, kiểm tra checksum và ràng buộc. Khi chưa áp dụng, Count V2 dùng giới hạn mặc định 5, còn hai chức năng quản trị mới cần v027. Triển khai Backend và Frontend cùng phiên bản để trình duyệt dùng giới hạn do máy chủ trả về.
- `scripts/migrate_sqlserver.py` dành cho quy trình migration có snapshot/evidence được phép, không phải lệnh cài tự động cho người tải source. Không tự tạo marker xác minh hoặc đưa workbook bệnh viện lên GitHub để vượt readiness.

Có thể kiểm tra metadata/row counts bằng `scripts/inspect_sqlserver.py --database <database-duoc-phep> --output <evidence-ngoai-repository.json>` sau khi đọc hướng dẫn script. Không export từng hồ sơ khi chỉ cần kiểm tra schema.

## Rà soát liên kết thủ công cũ

v027 để nguyên các bảng và bản ghi Topic. Các nguồn `MANUAL` cũ vẫn có thể xem trong danh sách tài liệu của Topic ở Admin và được loại khỏi danh sách công khai theo yếu tố. Kiểm tra chỉ đọc ngày 24/11/2026 ghi nhận 0 liên kết thủ công ở database chính. Bản kiểm chứng cũ có 6 liên kết thuộc Topic `WEATHER`, tương ứng 3 nguồn. Cả 6 liên kết đều không đạt kiểm tra mã nhóm bệnh và metadata để chuyển sang thư viện.

Nếu gặp liên kết cũ ở bản triển khai khác, đối chiếu `bibliography_manual_links` với nhóm bệnh của Topic và thông tin phát hành của nguồn. Chỉ thêm vào thư viện chung sau khi người quản trị kiểm tra URL HTTPS, tiêu đề, tổ chức, nội dung phù hợp với đúng mã nhóm bệnh Count V2 và trùng lặp trong nhóm. Lưu ở trạng thái ẩn trước khi duyệt hiển thị. Giữ bản ghi Topic cũ để đối chiếu, kể cả khi quyết định không chuyển một liên kết.

## Khởi động sau khi đủ điều kiện

Từ thư mục `seasonal_disease_backend`, trong môi trường đúng phiên bản:

```powershell
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Terminal khác, từ thư mục `pediatric-health-web`:

```powershell
npm.cmd ci
npm.cmd run dev
```

Frontend: `http://127.0.0.1:5173`; API: `http://127.0.0.1:8000/docs`. Startup SQL Server thành công ghi `Database verified: mssql / <database>`.

Source-only không chứa AI artifacts. Template tắt Parent Count; chỉ bật lại có chủ đích khi bundle đã được cấp và kiểm tra pin. Forecast cần artifact và tham chiếu train được phép; không tự thay bằng dữ liệu bệnh viện public, model cũ hoặc kết quả retrain.

## Đăng nhập

Backend giới hạn 10 lần thử thất bại trong 60 giây theo nguồn kết nối, với IPv6 gộp theo dải /64. Giới hạn giữ trong bộ nhớ của từng tiến trình. Khi vận hành sau proxy, cấu hình Uvicorn chỉ tin cậy địa chỉ proxy đã biết. Đổi mật khẩu thu hồi các phiên còn lại trong cùng giao dịch và giữ phiên vừa xác thực.

## Dừng và sao lưu

Dừng bằng Ctrl+C trong đúng terminal đã mở. Không kill hàng loạt tiến trình hoặc dừng dịch vụ SQL Server khác.

Backup/restore, migration và sao chép dữ liệu thật chỉ do người quản trị thực hiện sau phê duyệt, đúng database đích, với bản backup mới được kiểm tra. Không đặt `.bak`, SQLite, `.env`, token hoặc dữ liệu bệnh nhi trong gói source công khai. Các báo cáo migration cũ mô tả thời điểm chuyển đổi, không thay thế kiểm tra trạng thái database hiện tại.
