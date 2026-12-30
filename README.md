# Graduation — Hệ thống Phân tích và Dự báo Bệnh Nhi theo Mùa vụ & Thời tiết

Hệ thống web quản trị, phân tích dịch tễ nhi khoa, dự báo số ca bệnh theo mùa vụ (**Extra Trees**) và dự báo xu hướng bệnh theo thời tiết kèm giải thích **TreeSHAP** (**Weather AI Count V2**) dành cho cơ sở y tế và cổng tra cứu dành cho phụ huynh.

- **Backend**: FastAPI, SQLAlchemy 2, Microsoft SQL Server Express (schema `v028`, 50 bảng), Python **3.11.x**.
- **Frontend**: React 18, TypeScript, Vite 6, Recharts, bộ xuất báo biểu PDF/PNG/CSV/ZIP nhiều phần hỗ trợ đầy đủ tiếng Việt & tiếng Anh, giao diện sáng/tối.
- **Hai mô hình AI tích hợp sẵn trong bản nộp**:
  1. **Forecast AI (Extra Trees)**: `seasonal_disease_backend/app/ml/seasonal_disease_extra_trees.joblib` (`scikit-learn 1.5.2`, 15 đặc trưng đầu vào / 244 đặc trưng sau mã hóa, dự báo số ca tháng kế tiếp).
  2. **Weather AI Count V2 (LightGBM Poisson + TreeSHAP)**: `weather_disease_ai_count_v2/runtime_bundle/count_v2/` (221 mô hình LightGBM, 45 đặc trưng thời tiết & nhân khẩu học, chân trời 14 ngày, xác minh toàn vẹn bằng SHA-256).

---

## Cấu trúc thư mục bản nộp

| Đường dẫn | Mô tả |
|---|---|
| `pediatric-health-web/` | Mã nguồn Frontend (Quản trị viên, Nhân viên, Cổng Phụ huynh), 20 font PDF tiếng Việt và 45 tệp kiểm thử (800 test). |
| `seasonal_disease_backend/` | Mã nguồn Backend FastAPI, SQL Server migrations (`baseline_v1` → `v028`), script khởi tạo DB & Admin, model Extra Trees và bộ kiểm thử `pytest`. |
| `weather_disease_ai_count_v2/` | Mã nguồn tiền xử lý, huấn luyện, đánh giá Weather AI Count V2 và gói runtime chính thức `runtime_bundle/count_v2/` (221 model). |
| `graduation_launcher/` | Mã nguồn Windows Launcher (`Graduation.exe`) đóng gói bằng PyInstaller. |
| `sample_data/` | Bộ dữ liệu **giả lập 100% (80.000 lượt khám, seed=42)** tương thích đầy đủ các luồng Import (không chứa dữ liệu bệnh nhi thật). |
| `experiments/` & `model_comparisons/` | Mã nguồn, bảng số liệu (`metrics.csv`, `summary.json`) và báo cáo so sánh các thuật toán AI (Extra Trees, Random Forest, Decision Tree, LightGBM Poisson, GRU, LSTM, TCN, Binary V3 vs Count V2). |
| `docs/` | Tài liệu nộp đồ án: Hướng dẫn cài đặt, Hướng dẫn sử dụng, kiến trúc hệ thống, thiết kế SQL Server v028 và 20 biểu đồ so sánh AI. |

---

## Khởi chạy nhanh (Windows)

Xem chi tiết từng bước tại **[Hướng dẫn cài đặt](docs/HUONG_DAN_CAI_DAT.md)** và **[Hướng dẫn sử dụng](docs/HUONG_DAN_SU_DUNG.md)**.

### 1. Yêu cầu môi trường
- **Python 3.11.x x64** (bắt buộc tương thích `scikit-learn==1.5.2`; không dùng Python 3.14).
- **Node.js 20+ / 24.x** và `npm`.
- **Microsoft SQL Server Express (`.\SQLEXPRESS`)** + **ODBC Driver 18 for SQL Server**.

### 2. Cài đặt Backend & khởi tạo Database `v028`
```powershell
cd seasonal_disease_backend
py -3.11 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.lock.txt

Copy-Item .env.example .env
# Sinh SECRET_KEY ngẫu nhiên (>= 32 ký tự) và dán vào trường SECRET_KEY trong .env:
python -c "import secrets; print(secrets.token_urlsafe(48))"

# Khởi tạo database mới đạt chuẩn v028 (50 bảng, 63 tỉnh/thành):
python scripts\init_sqlserver_v028.py --database Graduation_PediatricHealth --approved-production

# Tạo tài khoản quản trị viên ban đầu (nhập mật khẩu khi được hỏi hoặc qua biến môi trường):
python scripts\create_admin.py
```

### 3. Khởi động Backend & Frontend
```powershell
# Cửa sổ 1 — Backend (từ seasonal_disease_backend):
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000

# Cửa sổ 2 — Frontend (từ pediatric-health-web):
npm.cmd ci
npm.cmd run build
npm.cmd run preview -- --host 127.0.0.1 --port 5173
```
*(Hoặc dùng `npm.cmd run dev` trong quá trình phát triển, hoặc đóng gói & chạy `Graduation.exe` theo mục Launcher trong [Hướng dẫn cài đặt](docs/HUONG_DAN_CAI_DAT.md).)*

### 4. Nạp bộ dữ liệu mẫu giả lập (80.000 lượt khám)
Đăng nhập trang quản trị (`http://127.0.0.1:5173/login`), vào mục **Nhập dữ liệu** và nạp lần lượt các tệp trong `sample_data/`:
1. `01_danh_muc_ma_benh_icd10.xlsx` (Danh mục mã bệnh)
2. `02_du_lieu_kham_gia_lap_80k.xlsx` (Dữ liệu bệnh viện — 80.000 lượt giả lập 4 năm)
3. `03_huong_dan_phu_huynh_mau.xlsx` (Hướng dẫn phụ huynh)
4. `04_phan_mien_dia_phuong_63_tinh.xlsx` *(tùy chọn — đã được nạp sẵn 63 tỉnh khi chạy `init_sqlserver_v028.py`)*

---

## Tài liệu chi tiết trong `docs/`
- [Hướng dẫn cài đặt chi tiết](docs/HUONG_DAN_CAI_DAT.md)
- [Hướng dẫn sử dụng hệ thống](docs/HUONG_DAN_SU_DUNG.md)
- [Tài liệu kỹ thuật đồ án](docs/graduation/THESIS_TECHNICAL_NOTES.md)
- [Mô hình Extra Trees dự báo mùa vụ](docs/forecast_extra_trees_seasonal.md)
- [Thiết kế cơ sở dữ liệu & vòng đời v028](docs/sqlserver_migration/V028_DATA_LIFECYCLE.md)
- [Biểu đồ so sánh các mô hình AI](docs/charts/README.md)

---

## Tuyên bố dữ liệu & lưu ý học thuật
- Bản mã nguồn nộp này **không chứa dữ liệu bệnh nhi thật, mật khẩu thật, tệp `.env` thật hay bản sao database thật**.
- Thư mục `sample_data/` và tệp `seasonal_disease_backend/app/ml/seasonal_forecast_data/train_history.xlsx` đi kèm là **dữ liệu giả lập 100% (`seed=42`)** chỉ phục vụ cài đặt và trình diễn chức năng; các chỉ số đánh giá mô hình trong báo cáo đồ án được giữ nguyên từ dữ liệu nghiên cứu chính thức.
- Kết quả từ các mô hình AI chỉ mang tính tham khảo hỗ trợ phân tích xu hướng, không thay thế chẩn đoán hay chỉ định y khoa cá nhân.
