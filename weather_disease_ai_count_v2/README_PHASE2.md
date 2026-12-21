# Count V2 — Phase2 research

Đây là workspace nghiên cứu riêng, không phải registry/backend/frontend production.
Các README, validation và dữ liệu Phase1 được giữ nguyên như historical checkpoint.
`configs/dataset_config.json` vẫn mô tả **Phase1 dataset builder** (`training_enabled=false`);
entrypoint Phase2 dùng protocol riêng trong `configs/phase2_candidate_configs.json`.

Train đúng221 IDs có positive TRAIN support, so cả pre-audit và V3. Giữ45 features,
raw encounter count target D..D+13, exact chronological split và13-day purge.
So always-zero, TRAIN-mean, raw L2, Poisson và log1p L2 trên VALIDATION.
Chọn một recipe toàn cục, khóa trước khi refit TRAIN+VALIDATION và mở TEST một lần.

Python hiện có: `seasonal_disease_backend/.venv/Scripts/python.exe`.
Phiên bản đã dùng được ghi trong `requirements_phase2.txt`; không cài package trong task.

```powershell
.\seasonal_disease_backend\.venv\Scripts\python.exe .\weather_disease_ai_count_v2\src\train_count_models.py
```

Entrypoint từ chối training nếu selection lock hoặc final manifest đã tồn tại.
Không xóa/ghi đè lock để tune sau TEST. Nghiên cứu tiếp cần version/protocol riêng.
TEST lịch sử đã từng được audit; kết quả không phải bằng chứng trên holdout mới chưa xem.

Kiểm tra sau training, không fit thêm:

```powershell
.\seasonal_disease_backend\.venv\Scripts\python.exe -m pytest .\weather_disease_ai_count_v2\tests -q --junitxml=weather_disease_ai_count_v2/evaluation/phase2/phase2_tests.xml
.\seasonal_disease_backend\.venv\Scripts\python.exe .\weather_disease_ai_count_v2\src\write_phase2_report.py
```

Artifacts:

- `evaluation/phase2/PHASE2_COUNT_MODEL_REPORT.md`: giải thích, VAL/TEST,31 very-low và giới hạn.
- `evaluation/phase2/selection_lock.json`: recipe/hash/schema/IDs/iterations bất biến.
- `evaluation/phase2/protocol_events.jsonl`: thứ tự selection → lock → refit → TEST.
- `models/phase2_candidates/`: 3×221 candidate artifacts, **NOT FINAL / NOT PRODUCTION**.
- `models/final_221/`: 221 native LightGBM TXT và manifest, **RESEARCH ONLY**.
- `evaluation/phase2/predictions/`: raw/transformed/clipped count outputs và actual counts.
- `evaluation/phase2/safety_closure.json`: hash đối chiếu toàn bộ pre-existing working tree.

Models, evaluation, data được ignored theo `.gitignore` local đã có. Không stage/commit/push.
Output là ước lượng lượt encounter trong bệnh viện, không phải xác suất cá nhân, số trẻ
duy nhất, mức độ nặng hoặc ưu tiên y khoa. Giữ đủ31 very-low models nhưng reliability
chưa established. Chưa tích hợp Parent/Admin/SHAP/production và dừng sau Phase2.
