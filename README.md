# Graduation — phân tích và dự báo số lượt bệnh viện

Backend FastAPI/SQLAlchemy, Microsoft SQL Server 2025 Express; Frontend React 18, TypeScript, Vite 6 và Recharts.

Hai hệ thống AI hiện hành:
- Forecast mùa vụ: **Extra Trees**, 15 đặc trưng, scikit-learn **1.5.2**. Dashboard và màn Dự báo số ca bệnh chạy nền cho đúng một tháng sau kỳ dữ liệu thực tế mới nhất.
- Weather AI: **Count V2**, 221 models Poisson, 45 đặc trưng, số lượt H14; SHAP giải thích trên log-count. Parent không fallback sang Binary V3; endpoint V3 cũ trả 410.

## Tính năng bản nghiệm thu 16–17/12/2026

- Dashboard và Dự báo số ca bệnh tự xác định tháng kế tiếp. Forecast Worker xử lý nền, giữ lịch sử theo phiên bản nguồn và thông báo cho người chạy khi giao dịch lưu kết quả hoàn tất.
- Analytics theo nhóm bệnh và bệnh cụ thể hỗ trợ bộ lọc, màn **Toàn bộ số liệu**, drill-down và xuất dữ liệu. Import có bước xem trước và kiểm soát xung đột với Forecast.
- Admin/Staff quản lý tài liệu theo chủ đề và thư viện tham khảo chung theo nhóm bệnh. Cổng phụ huynh có Home, Dự báo, tra cứu triệu chứng, định vị GPS hoặc chọn địa phương và biểu đồ đóng góp SHAP.
- GPS, thời tiết và tìm kiếm tài liệu y khoa trực tuyến phụ thuộc quyền trình duyệt, kết nối và dịch vụ bên ngoài. Kiểm thử source không xác nhận các dịch vụ đó đang khả dụng.

Bản phát hành yêu cầu SQL Server v028. Lưu lại cùng vai trò giữ nguyên quyền tùy chỉnh. Thay đổi quyền bảo vệ quản trị viên cuối cùng còn quyền phân quyền. Đặt lại mật khẩu và khóa tài khoản thu hồi phiên. Các tab làm mới dữ liệu khi Import hoặc Forecast hoàn tất. Analytics giữ mẫu số của bộ lọc khi mở chi tiết và hủy dữ liệu xuất nếu phạm vi đã đổi. So sánh tháng hiển thị nhóm giảm về 0 nếu kỳ mới đã có quan sát.

Excel nhập tối đa 64 MiB. Máy chủ cũng kiểm tra kích thước sau giải nén và số thành phần trước khi đọc workbook. Sau khi mất phản hồi Import, kiểm tra trạng thái tác vụ và nhật ký trước khi gửi lại.

## Phạm vi mã nguồn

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

Chỉ chạy ứng dụng sau khi đã có database hợp lệ:

```powershell
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

`.env.example` tắt Parent Count vì bản phát hành mã nguồn không chứa bundle. Khi đã có bundle **được phép dùng**, đặt `WEATHER_AI_COUNT_V2_PARENT_ENABLED=true` có chủ đích. Bật cờ khi chưa có bundle sẽ làm preload thất bại; không có model thay thế ngầm. Không thay đổi `.env` của một hệ thống đang dùng chỉ để thử source.

## SQL Server

Xem [hướng dẫn vận hành](docs/sqlserver_migration/OPERATIONS.md). SQL Server/ODBC phải được cài riêng. Ví dụ trong `.env.example` dùng instance local `.\SQLEXPRESS`, Windows Authentication và tên database `Graduation_PediatricHealth`; sửa theo máy triển khai của mình.

Startup SQL Server yêu cầu v028 và kiểm tra marker, checksum, 50 bảng cùng các ràng buộc. Schema v028 gồm phiên bản dữ liệu, lịch sử Forecast và danh mục 63 tỉnh. Xem [vòng đời dữ liệu v028](docs/sqlserver_migration/V028_DATA_LIFECYCLE.md). Bản phát hành mã nguồn có script schema và migration, còn database và snapshot phải được cấp riêng theo quy trình của người quản trị.

## Artifacts riêng

Chỉ cấp khi đã xác minh quyền sử dụng/phân phối:

| Thành phần | Vị trí mà runtime yêu cầu |
|---|---|
| Extra Trees | `seasonal_disease_backend/app/ml/seasonal_disease_extra_trees.joblib` |
| Contract Extra Trees | `seasonal_disease_backend/app/ml/seasonal_disease_extra_trees.metadata.json` |
| Tham chiếu lịch sử train | `seasonal_disease_backend/app/ml/seasonal_forecast_data/train_history.xlsx` — cấp riêng cho môi trường được phép sử dụng |
| Count V2 | `weather_disease_ai_count_v2/runtime_bundle/count_v2/` — toàn bộ manifest/schema/catalog và models theo pin |

Hash Extra Trees và phiên bản nằm trong metadata. Pin manifest Count nằm trong `app/services/weather_ai_count_catalog.py`; runtime kiểm tra từng artifact. Không dùng archive model cũ, retrain hay sửa hash để thay thế bundle thiếu. Dữ liệu lịch sử cần được giải quyết bằng nguồn đã được phép và phù hợp contract; không tự thay workbook thật bằng workbook giả rồi coi kết quả là tương đương mô hình đã huấn luyện.

## Frontend

Mở terminal khác từ thư mục source:

```powershell
cd pediatric-health-web
npm.cmd ci
npm.cmd run dev
```

Admin/Login: `http://127.0.0.1:5173/`; Parent: `/parents` hoặc `/phu-huynh`. Vite proxy `/api` tới `127.0.0.1:8000`, dùng strict port 5173. Khi Backend chưa sẵn sàng, giao diện báo lỗi kết nối; đó không phải đầy đủ chức năng offline.

Reports hiện xuất CSV/HTML và ảnh PNG/SVG; không hứa xuất PDF native. Dừng đúng terminal do mình mở bằng Ctrl+C; không kill hàng loạt Python/Node hoặc dịch vụ SQL Server.

## Kiểm thử

Hai kiểm thử dùng phản hồi XML PubMed gốc và một kiểm thử dùng workbook lịch sử tự bỏ qua khi thiếu tài nguyên riêng. Các kiểm thử dùng dữ liệu tổng hợp vẫn chạy được.

```powershell
# Frontend, trong pediatric-health-web
npm.cmd test -- --maxWorkers=1
npm.cmd run typecheck
npm.cmd run build

# Backend synthetic, trong seasonal_disease_backend, không cần database thật/model
$env:DATABASE_URL = 'sqlite:///:memory:'
$env:SECRET_KEY = 'synthetic-tests-only-not-for-deployment-0001'
python -m pytest tests/test_notifications.py tests/test_admin_account_high_risk.py tests/test_disease_analytics.py
```

Tests dùng tài khoản/dữ liệu giả lập. Không để biến môi trường kiểm thử dùng cho triển khai. Không đặt `GRADUATION_SQLSERVER_TEST_DATABASE` thành database thật. Full Backend suite còn có kiểm tra model thật và parity lịch sử cần các tài nguyên private đã được cấp; gói source-only không giả vờ đã có các tài nguyên này.

Các tài liệu nghiên cứu, curation/benchmark hoặc mô hình cũ là bằng chứng lịch sử, không thay thế hướng dẫn cài đặt này. Chưa nghiệm thu browser thực tế hoặc triển khai Internet chỉ từ kết quả unit tests/build.
