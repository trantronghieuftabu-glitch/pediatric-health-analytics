# Bộ dữ liệu mẫu giả lập (`sample_data/`)

> **Lưu ý quan trọng:** Toàn bộ các tệp lượt khám trong thư mục này là **dữ liệu giả lập 100% (synthetic)** được sinh ra bằng thuật toán toán học với `SEED = 42` (`generate_sample_data.py`). Dữ liệu **không lấy mẫu từ hồ sơ bệnh nhi thật**, **không chứa ngày sinh (`date_of_birth`) hay thông tin định danh cá nhân**, và **không thay thế dữ liệu nghiên cứu chính thức** trong báo cáo đồ án.

## Danh sách tệp trong thư mục

| Tệp | Sheet | Số dòng | Luồng Import tương ứng |
|---|---|---:|---|
| `01_danh_muc_ma_benh_icd10.xlsx` | `DS-MaBenh` | 12.230 | Tab **Danh mục mã bệnh** (nạp đầu tiên) |
| `02_du_lieu_kham_gia_lap_80k.xlsx` | `DS-BenhNhan` | 80.000 | Tab **Dữ liệu bệnh viện** (4 năm `2021-05` → `2025-04`, đủ 48 tháng, 4 mùa khô & 4 mùa mưa, 63 tỉnh/thành, 5 nhóm tuổi nhi khoa, 2 giới tính) |
| `03_huong_dan_phu_huynh_mau.xlsx` | `HuongDan-PhuHuynh` | 311 | Tab **Hướng dẫn phụ huynh** |
| `04_phan_mien_dia_phuong_63_tinh.xlsx` | `DS-TinhThanh-Mien` | 63 | Tab **Phân miền địa phương** (đã được nạp sẵn khi chạy `init_sqlserver_v028.py`) |
| `generate_sample_data.py` | — | — | Script sinh lại toàn bộ bộ dữ liệu mẫu và `train_history.xlsx` giả lập với `SEED = 42` |

## Đặc điểm thống kê của bộ dữ liệu giả lập 80.000 lượt khám
- **Khoảng thời gian**: 48 kỳ liên tiếp từ `05/2021` đến `04/2025` (đủ 12 tháng mỗi năm và 4 chu kỳ Mùa khô / Mùa mưa).
- **Quy luật mùa vụ mô phỏng**: Các nhóm bệnh hô hấp đạt đỉnh vào giai đoạn chuyển mùa/mùa mưa (tháng 9–11), nhóm sốt xuất huyết/bệnh do virus tăng cao vào mùa mưa (tháng 6–10), nhóm tiêu hóa tăng vào cuối mùa khô – đầu mùa mưa; xu hướng biến động qua các năm giúp các biểu đồ Tổng quan, 12 màn Analytics, Forecast Extra Trees và Báo cáo hiển thị trực quan.
- **Tương thích Forecast AI Extra Trees**: Script đồng thời tạo tệp tham chiếu giả lập `seasonal_disease_backend/app/ml/seasonal_forecast_data/train_history.xlsx` (~1.120 dòng placeholder tương ứng các tổ hợp nhóm bệnh × nhóm tuổi đã được huấn luyện trong `seasonal_disease_extra_trees.joblib`, không chứa hồ sơ bệnh nhi thật) để chạy được **Dự báo số ca bệnh** ngay sau khi nhập `02_du_lieu_kham_gia_lap_80k.xlsx`.

## Tái tạo lại bộ dữ liệu mẫu
Từ thư mục gốc của project (trong môi trường Python 3.11 đã cài dependencies Backend):
```powershell
python sample_data\generate_sample_data.py
```
