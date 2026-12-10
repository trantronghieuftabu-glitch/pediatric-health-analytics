# Chạy Graduation

Thiết lập Python 3.11 và Node 24 theo [README chính](README.md). Chuẩn bị SQL Server v028 và các model riêng theo [hướng dẫn vận hành](docs/sqlserver_migration/OPERATIONS.md).

Từ thư mục `seasonal_disease_backend`, kích hoạt môi trường đã cài theo `requirements.lock.txt` rồi chạy:

```powershell
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Mở terminal khác ở thư mục `pediatric-health-web`:

```powershell
npm.cmd ci
npm.cmd run dev
```

Mở `http://127.0.0.1:5173` cho Admin/Staff và `/parents` cho cổng phụ huynh. Vite chuyển tiếp `/api` đến Backend cổng 8000.

Dashboard và màn Dự báo số ca bệnh dự đoán đúng một tháng sau kỳ dữ liệu mới nhất. Forecast Worker xử lý nền, kết quả được lưu theo phiên bản nguồn v028. Cổng phụ huynh dùng Count V2 khi được bật và đã có bundle hợp lệ.
