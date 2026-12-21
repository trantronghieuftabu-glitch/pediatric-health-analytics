# Graduation — phân tích và dự báo số lượt bệnh viện

Backend FastAPI/SQLAlchemy, Microsoft SQL Server 2025 Express; Frontend React 18, TypeScript, Vite 6 và Recharts.

Hai hệ thống AI hiện hành:
- Forecast mùa vụ: **Extra Trees**, 15 đặc trưng, scikit-learn **1.5.2**. Dashboard và màn Dự báo số ca bệnh chạy nền cho đúng một tháng sau kỳ dữ liệu thực tế mới nhất.
- Weather AI: **Count V2**, 221 models Poisson, 45 đặc trưng, số lượt H14; SHAP giải thích trên log-count. Parent không fallback sang Binary V3; endpoint V3 cũ trả 410.

## Cây dự án và gói source-only

| Đường dẫn | Mục đích |
|---|---|
| `pediatric-health-web/` | Frontend Admin, Staff và Phụ huynh đang dùng |
| `seasonal_disease_backend/` | FastAPI, migration, script vận hành và kiểm thử Backend |
| `weather_disease_ai_count_v2/` | Mã và tài nguyên Weather AI Count V2 |
| `graduation_launcher/` | Mã nguồn launcher Windows và cấu hình mẫu |
| `docs/` | Hướng dẫn vận hành và tài liệu kỹ thuật đã rà soát |

Gói source sạch không kèm dữ liệu bệnh viện, workbook train/predict, Database/SQL backup, notebooks có output, logs, `.env`, model binaries hoặc Count V2 bundle. Việc có model trong project local **không chứng minh có quyền phân phối công khai**. Metadata Extra Trees chỉ mô tả contract, không thay thế trọng số model.

Có thể cài dependency, kiểm tra source, chạy Frontend với API mocks và tests Backend synthetic phù hợp. **Không khẳng định clean clone chạy đầy đủ AI hoặc có sẵn SQL Server đã khởi tạo.** Mỗi phần cần artifact/database được phép sử dụng phải được cấp riêng, đúng hash; không đưa nguyên workbook bệnh viện lên GitHub để giải quyết thiếu dữ liệu.

## Môi trường

- Python **3.11.x** x64; QA dùng 3.11.15. Không tạo môi trường bằng Python 3.14 cho model Extra Trees 1.5.2.
- Dependency Backend: `seasonal_disease_backend/requirements.txt`, gồm scikit-learn 1.5.2, NumPy 2.1.3 và pandas 2.2.3.
- Node.js **24.x** và npm; QA dùng Node 24.15.0. Frontend cài theo `package-lock.json`.
- SQL Server 2025 Express cùng Microsoft ODBC Driver 18 x64 cho môi trường ứng dụng đầy đủ.

Mở terminal tại thư mục source Graduation; các đường dẫn bên dưới là tương đối, không phụ thuộc ổ đĩa hay tên tài khoản trên máy tác giả.

## Backend

Tạo môi trường mới bằng Python 3.11 (Windows):

```powershell
cd seasonal_disease_backend
py -3.11 -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install -r requirements.lock.txt
Copy-Item .env.example .env
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

Tự ghi kết quả lệnh cuối vào `SECRET_KEY` trong `.env`; không chia sẻ hay commit giá trị đó. Điền `DATABASE_URL` trỏ tới database đã được phê duyệt/khởi tạo đúng schema. Backend từ chối phục vụ khi khóa không hợp lệ hoặc schema SQL Server chưa sẵn sàng.

Trên máy đã có môi trường Conda `seasonal_backend`, dùng `conda activate seasonal_backend` rồi chuyển vào `seasonal_disease_backend`. Giữ cấu hình `.env` hiện có. Môi trường mới cho Extra Trees cần Python 3.11 và scikit-learn 1.5.2.

Chỉ chạy ứng dụng sau khi đã có database hợp lệ:

```powershell
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

`.env.example` tắt Parent Count vì source kiểm soát truy cập không chứa bundle. Khi đã có bundle **được phép dùng**, đặt `WEATHER_AI_COUNT_V2_PARENT_ENABLED=true` có chủ đích. Bật cờ khi chưa có bundle sẽ làm preload thất bại; không có model thay thế ngầm. Không thay đổi `.env` của một hệ thống đang dùng chỉ để thử source.

Đăng nhập bằng tài khoản được cấp. Khi cần cấp Admin đầu tiên cho một môi trường QA mới, xác minh `DATABASE_URL` trỏ đúng QA v028 rồi chạy `python scripts/create_admin.py` từ thư mục Backend. Script hỏi mật khẩu nếu chưa được cấp qua biến môi trường.

## SQL Server

Xem [hướng dẫn vận hành](docs/sqlserver_migration/OPERATIONS.md). SQL Server/ODBC phải được cài riêng. Ví dụ trong `.env.example` dùng instance local `.\SQLEXPRESS`, Windows Authentication và tên database `Graduation_PediatricHealth`; sửa theo máy triển khai của mình.

Startup MSSQL yêu cầu migration v028, kiểm tra marker/checksum, 50 bảng và các ràng buộc. Schema v028 gồm phiên bản dữ liệu, lịch sử Forecast và danh mục 63 tỉnh. Xem [vòng đời dữ liệu v028](docs/sqlserver_migration/V028_DATA_LIFECYCLE.md). Gói source kiểm soát truy cập có script schema và migration, còn database và snapshot phải được cấp riêng theo quy trình của người quản trị.

## Artifacts riêng

Chỉ cấp khi đã xác minh quyền sử dụng/phân phối:

| Thành phần | Vị trí mà runtime yêu cầu |
|---|---|
| Extra Trees | `seasonal_disease_backend/app/ml/seasonal_disease_extra_trees.joblib` |
| Contract Extra Trees | `seasonal_disease_backend/app/ml/seasonal_disease_extra_trees.metadata.json` |
| Tham chiếu lịch sử train | `seasonal_disease_backend/app/ml/seasonal_forecast_data/train_history.xlsx`, cấp riêng cùng artifact |
| Count V2 | `weather_disease_ai_count_v2/runtime_bundle/count_v2/` — toàn bộ manifest/schema/catalog và models theo pin |

Runtime kiểm tra phiên bản và checksum Extra Trees theo metadata, cũng như pin manifest và các artifact Count V2. Workbook `train_history.xlsx` gồm hai sheet `DS-BenhNhan` và `DS-MaBenh`. Forecast đọc workbook này trực tiếp, tổng hợp trong bộ nhớ. Đây là dữ liệu tham chiếu đi cùng artifact. [Tài liệu Extra Trees](docs/forecast_extra_trees_seasonal.md)

## Nhập dữ liệu và sử dụng AI

- Màn **Nhập dữ liệu** hỗ trợ bốn loại workbook `.xlsx` gồm lượt khám, danh mục mã bệnh, hướng dẫn phụ huynh và phân miền địa phương. Nạp danh mục mã bệnh trước lượt khám nếu database chưa có danh mục. Chọn tệp, xem trước thay đổi rồi xác nhận thay thế. Lượt khám dùng `month_age` cho thống kê.
- Lượt khám đã nhập phục vụ Dashboard, Analytics, báo cáo và Forecast. Quy trình Forecast giữ các kết quả đã xác minh theo chính sách v028. Khi nguồn thay đổi, dự đoán cũ chuyển sang trạng thái cần cập nhật cho màn kết quả hiện hành. [Vòng đời Import và Forecast](docs/sqlserver_migration/V028_DATA_LIFECYCLE.md)
- **AI thời tiết** dành cho Admin/Staff có quyền dùng `GET /api/weather-ai/count/options` và `POST /api/weather-ai/count/preview`. Trang Phụ huynh dùng `GET /api/public/weather-options` và `POST /api/public/parent-count-v2`. Khi dự đoán theo vị trí trực tuyến, cần kết nối tới dịch vụ thời tiết. Kết quả dùng để tham khảo và không thay thế chẩn đoán y tế.

Tệp XML phản hồi nhà cung cấp và dữ liệu kiểm thử parity của mô hình cũng được cấp riêng nếu bộ kiểm thử cần tới. Các kiểm thử này phụ thuộc artifact QA tương ứng; chúng khác với tập kiểm thử tổng hợp có thể chạy trực tiếp từ source.

## Frontend

Mở terminal khác từ thư mục source:

```powershell
cd pediatric-health-web
npm.cmd ci
npm.cmd run dev
```

Admin/Staff đăng nhập tại `http://127.0.0.1:5173/`. Trang Phụ huynh dùng `/phu-huynh`, `/phu-huynh/du-bao` và `/phu-huynh/trieu-chung`. Vite proxy `/api` tới `127.0.0.1:8000`, dùng cổng cố định 5173.

Báo cáo hỗ trợ PDF, CSV và HTML. Các biểu đồ có thể xuất PNG/SVG ở các màn đã hỗ trợ. [Bộ xuất PDF và cách chỉnh mẫu](docs/internal/PDF_REPORTING.md). Để dừng phiên phát triển, dùng Ctrl+C trong đúng terminal đã mở. Để cấu hình launcher local từ mã nguồn, xem [hướng dẫn Graduation Launcher](graduation_launcher/README.md).

## Kiểm thử

```powershell
# Frontend, trong pediatric-health-web
npm.cmd test -- --maxWorkers=2
npm.cmd run typecheck
npm.cmd run build

# Backend synthetic, trong seasonal_disease_backend, không cần database thật/model
$env:DATABASE_URL = 'sqlite:///:memory:'
$env:SECRET_KEY = 'synthetic-tests-only-not-for-deployment-0001'
python -m pytest tests/test_notifications.py tests/test_admin_account_high_risk.py tests/test_disease_analytics.py
```

Tests dùng tài khoản/dữ liệu giả lập. Không để biến môi trường kiểm thử dùng cho triển khai. Không đặt `GRADUATION_SQLSERVER_TEST_DATABASE` thành database thật. Full Backend suite còn có kiểm tra model thật và parity lịch sử cần các tài nguyên private đã được cấp; gói source-only không giả vờ đã có các tài nguyên này.

## Tiếp tục phát triển từ checkpoint

- Mẫu và trình kết xuất A4 dùng chung nằm trong `pediatric-health-web/src/management/reporting/`. Khi sửa bố cục hoặc chỉ tiêu, dùng [tài liệu PDF](docs/internal/PDF_REPORTING.md) và kiểm thử `src/management/verification/pdfExport.test.tsx`.
- Phân quyền chức năng được áp dụng ở API và giao diện. Quyền cấu hình nhóm bệnh cho phụ huynh và quyền thư viện tài liệu tham khảo theo nhóm bệnh được cấp riêng cho Staff. Xác minh trên tài khoản và SQL Server QA nếu cần kiểm thử thao tác ghi.
- Báo biểu đánh giá Forecast dùng kết quả đã lưu và dữ liệu cùng kỳ. Báo biểu SHAP dùng giá trị đóng góp của mô hình trên thang log số lượt khám kỳ vọng.
- Tệp minh chứng PDF, báo cáo kiểm toán nội bộ và dữ liệu bảo vệ đồ án được lưu ngoài bản phát hành source-only. Có thể tạo PDF trên hệ thống QA sau khi thiết lập các tài nguyên cục bộ.
