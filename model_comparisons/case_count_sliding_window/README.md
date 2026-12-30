# Count V2 + cửa sổ lịch sử lượt bệnh viện 14 ngày

Nghiên cứu offline ngày **04/11/2026**. [Báo cáo và kết quả thật](results/REPORT.md).

M2 tham chiếu 221 model Poisson gốc, 45 đặc trưng. M3 có 221 model experimental riêng, thêm duy nhất `hospital_encounters_previous_14d`: tổng lượt **cùng bệnh/tuổi/giới tính** từ D−14 đến D−1. Target H14 D..D+13, numerical Weather Code, seed/config/early stopping gốc được giữ. Không dùng target tương lai tạo history.

Có 40 ngày không có bản ghi toàn viện, không thể phân biệt zero và missing. Bỏ cửa sổ history/target đi qua ngày unknown hoặc ngoài coverage; Train còn 11.436/12.864 context, Validation 2.748 và Test 2.772 giữ nguyên. 221 model đối chứng `M2_matched_45` train riêng trên cùng context hợp lệ với M3; tuyệt đối không thay model gốc. Quy tắc split/purge 13 ngày không đổi.

Đây là **rolling daily update** bằng actual quan sát đến D−1. Không có ingestion timestamps: giả định dữ liệu D−1 đã sẵn sàng tại D chưa được xác minh vận hành. Ở ngày global quan sát được, absent identity được coi0 theo contract sparse complete-export hiện có; không thể chứng nhận export hoàn chỉnh độc lập. Thời tiết toàn ngày D giữ protocol hồi cứu, không chứng minh morning real-time forecast. Một seed, Test lịch sử tái dùng và H14 chồng lấp là giới hạn bắt buộc.

## Artifacts

- `scripts/research.py`: audit, smoke, train, evaluate; chặn network; không import app/DB. Train không load Test targets, khóa iteration bằng Validation trước Test.
- `scripts/build_analysis.py`: TreeSHAP log-count (không count delta/causality), metrics theo support, plots và tạo notebook phân tích.
- `scripts/execute_notebooks.py`: thực thi 4 notebook bằng kernel local, tự đóng kernel.
- `scripts/validate_relocation.py`: kiểm tra hash/model/report cũ và chạy notebook Weather Code trong bộ nhớ; không ghi lại kết quả cũ.
- `tests/`: endpoint cửa sổ, identity, future perturbation, unknown days, split/purge, source/model hash, metrics/additivity.
- `models/experimental/`: model validation và final riêng của smoke/full; ignored. Manifest hoàn tất không bị script train ghi đè.
- `results/audit/`: hashes, lịch sử di chuyển, exclusions, boundary examples, logs/tests/notebooks/safety closure.
- `results/metrics/`, `results/figures/`, `notebooks/`: kết quả thật và phân tích, không tự retrain khi chạy notebook.

## Commands từ repo root (PowerShell)

```powershell
$env:PYTHONIOENCODING='utf-8'
& .\seasonal_disease_backend\.venv\Scripts\python.exe model_comparisons/case_count_sliding_window/scripts/research.py audit
# Hai lệnh train dưới đây chỉ cho workspace mới chưa có manifest hoàn tất.
& .\seasonal_disease_backend\.venv\Scripts\python.exe model_comparisons/case_count_sliding_window/scripts/research.py smoke
& .\seasonal_disease_backend\.venv\Scripts\python.exe model_comparisons/case_count_sliding_window/scripts/research.py train
& .\seasonal_disease_backend\.venv\Scripts\python.exe model_comparisons/case_count_sliding_window/scripts/research.py evaluate
& .\model_comparisons\weather_code_experiment\.runtime\Scripts\python.exe model_comparisons/case_count_sliding_window/scripts/build_analysis.py
& .\model_comparisons\weather_code_experiment\.runtime\Scripts\python.exe model_comparisons/case_count_sliding_window/scripts/execute_notebooks.py
& .\seasonal_disease_backend\.venv\Scripts\python.exe -m pytest model_comparisons/case_count_sliding_window/tests -q --noconftest -p no:cacheprovider
```

Không cần cài package production mới. Analysis dùng `.runtime` đã có, với pandas/LightGBM gốc được tham chiếu read-only. Dùng `python.exe -m module`, không dùng console `.exe` launcher cũ có thể nhúng đường dẫn trước khi di chuyển. Notebook không train, không gọi provider, không mở DB.

Kết quả nghiên cứu không tự chuyển thành cấu hình runtime. Không sửa UI, Backend, DB, `.env`, model gốc/45 features/H14; không đọc Eureka; không mở/dừng server người dùng. COMMIT/PUSH/STAGE = NO.
