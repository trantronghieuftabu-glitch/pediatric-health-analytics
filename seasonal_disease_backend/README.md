# Graduation Backend

Hướng dẫn chính: [README dự án](../README.md). Backend hiện dùng SQL Server và Forecast Extra Trees; không dùng SQLite hoặc Random Forest làm cấu hình ứng dụng chính.

## Cài mới

Python 3.11.x x64, scikit-learn 1.5.2; các phiên bản đầy đủ trong `requirements.txt`.

Từ thư mục source dự án:

```powershell
cd seasonal_disease_backend
py -3.11 -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install -r requirements.lock.txt
Copy-Item .env.example .env
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

Điền khóa sinh riêng vào `SECRET_KEY`, cấu hình `DATABASE_URL` cho SQL Server đã được phê duyệt. Không commit `.env`, không dùng khóa ví dụ cho triển khai. Không cài đè môi trường `seasonal_backend` đang sử dụng hoặc dùng Python 3.14 để nạp artifact 1.5.2.

## Database và khởi động

Cần Microsoft SQL Server 2025 Express, ODBC Driver 18 x64 và database đúng schema. Xem [vận hành SQL Server](../docs/sqlserver_migration/OPERATIONS.md).

Bản source công khai không có database/snapshot hoặc dữ liệu bệnh viện. Không chạy lại baseline/import snapshot cũ lên database hiện hành và không tạo marker xác minh giả. Startup MSSQL không tự migration/seed.

Sau khi schema/khóa được thiết lập hợp lệ:

```powershell
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

OpenAPI: `http://127.0.0.1:8000/docs`. Không có tài khoản/mật khẩu mặc định được cấp trong source; người quản trị tạo tài khoản cho **database mới được phép quản trị**, theo `scripts/create_admin.py`, không tác động database của người khác.

## AI và dữ liệu riêng

Extra Trees cần đúng `.joblib`, metadata 1.5.2 và tham chiếu train phù hợp contract. Count V2 cần bundle 221 models, 45 features, H14 theo pin. Artifacts/dữ liệu chưa rõ quyền phân phối được loại khỏi gói công khai. Metadata không thay model; thiếu artifacts không được xử lý bằng model cũ hoặc retrain.

Template `.env.example` để Parent Count ở trạng thái disabled cho source-only. Chỉ bật rõ ràng sau khi nhận bundle hợp lệ được phép sử dụng. Endpoint Parent V3 cũ giữ 410, không phục hồi hoặc fallback.

## Nhập dữ liệu bệnh viện

Trong sheet `DS-BenhNhan`, nhập số tháng tuổi bằng cột `month_age` hoặc cột `month` của mẫu cũ. Nếu có cả hai, dùng `month_age`. Các dòng thiếu hoặc có số tháng tuổi không hợp lệ vẫn được tính vào tổng lượt khám nếu ngày khám và mã bệnh hợp lệ. Nhóm tuổi của các dòng đó là “Không rõ”.

Cột `date_of_birth` trong workbook bệnh viện cũ được bỏ qua. Import lưu dữ liệu đã xử lý và metadata của lần nhập. Khi nhập danh mục mã bệnh, hướng dẫn phụ huynh hoặc phân miền, dùng workbook riêng không chứa trang bệnh nhân hay cột ngày sinh.

## Kiểm thử an toàn

```powershell
$env:DATABASE_URL = 'sqlite:///:memory:'
$env:SECRET_KEY = 'synthetic-tests-only-not-for-deployment-0001'
python -m pytest tests/test_notifications.py tests/test_admin_account_high_risk.py tests/test_disease_analytics.py
```

Không cần model, dữ liệu bệnh viện hay SQL Server cho nhóm tests này. Full suite cần các artifacts/fixtures private được mô tả ở README dự án; tests có yêu cầu SQL Server riêng sẽ skip nếu không chỉ định verification database hợp lệ. Không dùng database chính để thử Import/Forecast hoặc thay đổi quyền.
