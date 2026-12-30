# Hướng dẫn cài đặt hệ thống Graduation (Windows)

Tài liệu này hướng dẫn cài đặt từ đầu toàn bộ hệ thống **Graduation** trên một máy tính Windows mới bằng bộ mã nguồn nộp chính thức và bộ dữ liệu mẫu giả lập (80.000 lượt khám).

---

## 1. Phần mềm cần cài đặt trước

| Thành phần | Phiên bản yêu cầu | Ghi chú |
|---|---|---|
| Hệ điều hành | Windows 10 / 11 (64-bit) | Khuyến nghị RAM ≥ 8 GB |
| **Python** | **3.11.x (64-bit)** (hoặc Miniconda/Anaconda tạo env Python 3.11) | **Bắt buộc Python 3.11** để tương thích `scikit-learn==1.5.2` của mô hình Extra Trees. Không dùng Python 3.14. |
| **Node.js & npm** | Node.js **20.x / 24.x** LTS | Dùng để cài đặt và build Frontend React/Vite. |
| **SQL Server Express** | Microsoft SQL Server 2022 hoặc 2025 Express | Instance mặc định `.\SQLEXPRESS`, bật Windows Authentication. |
| **ODBC Driver** | Microsoft ODBC Driver **18** for SQL Server (x64) | Cần cho `pyodbc` kết nối SQL Server. |
| Trình duyệt | Google Chrome / Microsoft Edge phiên bản mới | Dùng để hiển thị biểu đồ, xem trước và xuất PDF/ZIP. |

---

## 2. Lấy mã nguồn & kiểm tra tài nguyên AI đi kèm

Sau khi giải nén tệp ZIP (hoặc `git clone -b submission/graduation ...`), xác minh 2 bộ mô hình AI đã có sẵn đúng vị trí:

1. **Forecast AI (Extra Trees)**:
   - `seasonal_disease_backend\app\ml\seasonal_disease_extra_trees.joblib` (~44 MB)
   - `seasonal_disease_backend\app\ml\seasonal_disease_extra_trees.metadata.json`
   - `seasonal_disease_backend\app\ml\seasonal_forecast_data\train_history.xlsx` (tệp tham chiếu giả lập tương thích)
2. **Weather AI Count V2 (LightGBM + TreeSHAP)**:
   - `weather_disease_ai_count_v2\runtime_bundle\count_v2\manifest.json` + 4 tệp JSON schema/catalog
   - `weather_disease_ai_count_v2\runtime_bundle\count_v2\models\*.txt` (đủ 221 mô hình)

---

## 3. Cài đặt môi trường Python 3.11 & dependencies Backend

### Cách A — Dùng Conda (khuyên dùng nếu muốn dùng cả Windows Launcher)
```powershell
conda create -n seasonal_backend python=3.11.15 -y
conda activate seasonal_backend
cd seasonal_disease_backend
python -m pip install -r requirements.lock.txt
```

### Cách B — Dùng Python 3.11 `venv` chuẩn
```powershell
cd seasonal_disease_backend
py -3.11 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.lock.txt
```

Kiểm tra nhanh phiên bản tương thích:
```powershell
python -c "import sys, sklearn, lightgbm, pyodbc; print(sys.version.split()[0], sklearn.__version__, lightgbm.__version__)"
# Kết quả mong đợi: 3.11.x 1.5.2 4.7.0
```

---

## 4. Cấu hình biến môi trường (`.env`)

Từ thư mục `seasonal_disease_backend`:
```powershell
Copy-Item .env.example .env
python -c "import secrets; print(secrets.token_urlsafe(48))"
```
Mở `seasonal_disease_backend\.env` và điền:
- `SECRET_KEY=<chuỗi ngẫu nhiên vừa sinh, tối thiểu 32 ký tự>`
- `DATABASE_URL=mssql+pyodbc://?odbc_connect=DRIVER%3D%7BODBC+Driver+18+for+SQL+Server%7D%3BSERVER%3D.%5CSQLEXPRESS%3BDATABASE%3DGraduation_PediatricHealth%3BTrusted_Connection%3Dyes%3BEncrypt%3Dyes%3BTrustServerCertificate%3Dyes%3B`
- `WEATHER_AI_COUNT_V2_PARENT_ENABLED=true` (kích hoạt Weather AI Count V2 cho cả Quản trị và Phụ huynh)
- *(Tùy chọn)* `NCBI_EMAIL`, `GROQ_API_KEY` nếu muốn thử tìm kiếm PubMed / sinh nháp tài liệu y khoa bằng LLM.

> **Bảo mật:** Không chia sẻ hay commit tệp `.env` thật.

---

## 5. Khởi tạo Database SQL Server mới đạt chuẩn schema `v028`

Đảm bảo dịch vụ Windows **`SQL Server (SQLEXPRESS)`** đang ở trạng thái **Running**.

Từ thư mục `seasonal_disease_backend` (trong môi trường Python 3.11):
```powershell
python scripts\init_sqlserver_v028.py --database Graduation_PediatricHealth --approved-production
```
Script thực hiện đầy đủ chuỗi migration chính thức (không bỏ qua kiểm tra hay tạo marker giả):
1. Tạo database mới với collation `Latin1_General_100_BIN2` (tự từ chối nếu database đã tồn tại).
2. Áp dụng `migrations/sqlserver_baseline_v1.sql` và nạp 63 tỉnh/thành cơ bản qua quy trình xác minh SHA-256 của `migrate_sqlserver.py`.
3. Lần lượt áp dụng `v024_notifications.sql`, `v025_notification_permissions.sql`, `v026_patient_month_age.sql`, `v027_parent_display.sql` và `v028_data_lifecycle.sql` (kèm danh mục phân miền 63 tỉnh `app/resources/province_regions_63.json`).
4. Xác minh cuối cùng bằng `require_sqlserver_schema(engine, require_v028=True)` — kết quả thành công in:
   `SUCCESS: Database [Graduation_PediatricHealth] initialized & verified at schema v028 (50 tables).`

---

## 6. Tạo tài khoản Quản trị viên (Admin) ban đầu

Từ thư mục `seasonal_disease_backend`:
```powershell
python scripts\create_admin.py
```
Nhập mật khẩu cho tài khoản `admin` khi được yêu cầu (ví dụ `admin123` cho bản demo cục bộ). Script sử dụng `bcrypt` (`app.security.hash_password`), an toàn khi chạy nhiều lần (không tạo trùng và không ghi đè tài khoản đã có).

---

## 7. Cài đặt dependencies và build Frontend

Mở cửa sổ PowerShell mới tại thư mục `pediatric-health-web`:
```powershell
npm.cmd ci
npm.cmd run build
```

---

## 8. Khởi động hệ thống & kiểm tra 2 mô hình AI

### Cách 1 — Khởi động trực tiếp qua `graduation_launcher\runtime.py` (Production build, khuyên dùng)
Mở 2 cửa sổ PowerShell tại thư mục gốc của project:

- **Cửa sổ 1 — Backend (cổng `8000`)**:
```powershell
python graduation_launcher\runtime.py backend --root "." --instance SQLEXPRESS --database Graduation_PediatricHealth --identity graduation --port 8000
```
Khi thấy dòng `Database verified: mssql / Graduation_PediatricHealth` và `Uvicorn running on http://127.0.0.1:8000` nghĩa là cả SQL Server `v028` lẫn Weather AI Count V2 (221 model) đã nạp thành công.

- **Cửa sổ 2 — Frontend Production Build (cổng `5173`, proxy `/api/` → `8000`)**:
```powershell
python graduation_launcher\runtime.py frontend --root "." --instance SQLEXPRESS --database Graduation_PediatricHealth --identity graduation --port 5173 --backend-port 8000 --static "pediatric-health-web\dist"
```

Truy cập trên Chrome:
- **Quản trị / Đăng nhập**: `http://127.0.0.1:5173/login`
- **Cổng Phụ huynh**: `http://127.0.0.1:5173/phu-huynh`

### Cách 2 — Chế độ phát triển (`uvicorn --reload` + `vite dev`)
- Terminal 1 (`seasonal_disease_backend`): `python -m uvicorn app.main:app --host 127.0.0.1 --port 8000`
- Terminal 2 (`pediatric-health-web`): `npm.cmd run dev`

---

## 9. Nạp bộ dữ liệu mẫu giả lập (80.000 lượt khám)

1. Đăng nhập tại `http://127.0.0.1:5173/login` bằng tài khoản `admin` vừa tạo.
2. Mở mục **Nhập dữ liệu** trên thanh menu trái và lần lượt nạp các tệp trong thư mục `sample_data\`:
   - **Tab Danh mục mã bệnh**: chọn `01_danh_muc_ma_benh_icd10.xlsx` → **Xem trước** → **Nhập dữ liệu**.
   - **Tab Dữ liệu bệnh viện**: chọn `02_du_lieu_kham_gia_lap_80k.xlsx` → **Xem trước** → **Nhập dữ liệu** (~10–25 giây cho 80.000 dòng).
   - **Tab Hướng dẫn phụ huynh**: chọn `03_huong_dan_phu_huynh_mau.xlsx` → **Xem trước** → **Nhập dữ liệu**.
3. Kiểm tra hai mô hình AI:
   - Vào **Dự báo số ca bệnh** → nhấn **Chạy dự báo** (Extra Trees dự báo tháng `05/2025` dựa trên 48 tháng dữ liệu mẫu vừa nạp).
   - Vào **AI thời tiết** (hoặc `/phu-huynh/du-bao`) → chọn nhóm tuổi, giới tính, địa phương → nhấn **Dự đoán** / **Xem kết quả** *(yêu cầu có Internet khi dùng thời tiết trực tuyến Open-Meteo; có thể nhập thủ công thời tiết nếu offline)*.

---

## 10. Đóng gói và sử dụng Windows Launcher (`Graduation.exe`) *(tùy chọn)*

1. Build Frontend vào thư mục tĩnh của Launcher:
```powershell
cd pediatric-health-web
npm.cmd run build -- --outDir "..\graduation_launcher\runtime\frontend" --emptyOutDir
```
2. Tạo môi trường build nhỏ riêng (hoặc dùng môi trường Python 3.11 cài `graduation_launcher\requirements-build.txt`) và đóng gói `Graduation.exe`:
```powershell
cd ..\graduation_launcher
python -m pip install -r requirements-build.txt
python -m PyInstaller --noconfirm --onefile --windowed --name Graduation `
  --icon assets/graduation.ico --add-data "assets/graduation.ico;assets" `
  --distpath dist --workpath build/pyinstaller --specpath build launcher.py
```
3. Chạy `graduation_launcher\dist\Graduation.exe`, nhấn **Khởi động hệ thống** để tự động kiểm tra preflight và mở trình duyệt, nhấn **Dừng hệ thống** hoặc **Thoát** khi kết thúc để giải phóng sạch tiến trình và cổng `8000` / `5173`.
*(Lưu ý: Nếu dùng `venv` thay vì Conda `seasonal_backend`, khai báo đường dẫn đầy đủ tới `python.exe` vào trường `"python"` trong `graduation_launcher\launcher.json`.)*
