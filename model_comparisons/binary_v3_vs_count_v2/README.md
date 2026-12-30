# Binary V3 versus Poisson M2 — offline head-to-head

Chỉ đọc model/archives gốc Eureka và Graduation. Không train, backend, database,
eligibility hoặc runtime toggle. Mọi output nằm trong module này.

## Chạy trên PowerShell

Từ Graduation repository; dùng môi trường nghiên cứu đã có, không cần cài package:

```powershell
$env:PYTHONDONTWRITEBYTECODE = '1'
$env:PYTHONIOENCODING = 'utf-8'
model_comparisons/weather_count_poisson_benchmark/.runtime/Scripts/python.exe model_comparisons/binary_v3_vs_count_v2/run.py
model_comparisons/weather_count_poisson_benchmark/.runtime/Scripts/python.exe -m pytest model_comparisons/binary_v3_vs_count_v2/tests -q -p no:cacheprovider --basetemp=model_comparisons/binary_v3_vs_count_v2/.cache/pytest
model_comparisons/weather_count_poisson_benchmark/.runtime/Scripts/python.exe model_comparisons/binary_v3_vs_count_v2/check_safety.py
```

Run là exclusive: nếu đã có `data/manifest.json` thì dừng, không ghi đè bằng chứng.
Các command test/safety có thể đọc lại kết quả; safety output cũng exclusive.
Không cần chạy lại evaluation sau khi đã có kết quả đã kiểm chứng.

## Cấu trúc

- `configs/protocol.json`: metric/split/safety contract, đường dẫn nguồn.
- `src/head_to_head/data.py`: kiểm tra lock, identity, nhãn và provenance.
- `predictions.py`: native **Test inference only**, không fit/train.
- `evaluation.py`: dùng evaluator Poisson benchmark cho cả Binary/Count relevance.
- `reporting.py`: bảng, ví dụ thực tế và biểu đồ.
- `data/manifest.json`: hash nguồn, feature/disease order và parity evidence.
- `reports/HEAD_TO_HEAD_REPORT.md`: báo cáo tiếng Việt.
- `reports/*_per_query.csv`, `*_top5.csv`: aggregate evidence, không raw patient.
- `tests/`: alignment, fail-closed, metric parity, identity/safety checks.

Validation dùng archive selection Train-only, không dùng final-refit trên Validation.
V3 selection models không được lưu, archive không có query IDs; giới hạn provenance
và bằng chứng producer/hash/metrics/support được trình bày rõ trong báo cáo.
Test là hồi cứu, đã được mở nhiều lần, không dùng để tuning.

Không so NDCG giữa hai relevance definitions. Count là số lượt bệnh viện H14,
không phải xác suất cá nhân hay severity. Không có model thắng tuyệt đối.
