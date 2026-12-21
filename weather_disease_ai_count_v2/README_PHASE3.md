# Count V2 — Phase3 offline ranking + SHAP

Không training/refit/tune, không integration. Toàn bộ Phase1/Phase2 artifacts,
production/V3, DB, .env và existing working tree được giữ nguyên bằng snapshot hashes.

Protocol cố định: `configs/phase3_offline_protocol.json`.
Entrypoint: `src/phase3_ranking_shap.py` (từ chối chạy lại nếu ranking rule đã khóa).
Nó chặn LightGBM training/refit/update và network bằng runtime guards.

- Ranking VALIDATION: saved predictions của TRAIN-only Poisson candidate.
- Ranking rule: descending predicted encounter count, stable manifest-order ties,
  giữ đủ 221 bệnh, không threshold/growth/composite/filter.
- Rule lock: chỉ cho nghiên cứu offline, không phải production authorization.
- TEST: saved predictions của final models, chỉ đọc sau rule lock; benchmark lịch sử,
  không phải holdout mới chưa từng được xem.
- SHAP: native exact TreeSHAP trên toàn bộ 221 final models × 2.748 VALIDATION queries.
  Các query này thuộc final fit; attribution không phải holdout performance.
- Empirical checks: base + sum(45 contributions) = raw_score;
  exp(raw_score) = normal Poisson count prediction; repeated SHAP deterministic.
- Weather absolute SHAP mass không phải bằng chứng nhân quả hay kết quả ablation.

Artifacts trong `evaluation/phase3/` (ignored theo .gitignore local đã có):

- `PHASE3_RANKING_SHAP_REPORT.md`, `SHAP_EXAMPLES.md`, `shap_examples.json`.
- `ranking_validation_summary.json`, `ranking_test_summary.json`, `ranking_rule_lock.json`.
- `ranking_per_disease.csv`: 221 rows mỗi partition; `ranking_examples.csv`: 5 queries thật.
- `ranked_results_{validation,test}.csv.gz`: mọi rank giữ đầy đủ TRAIN support metadata.
- `shap_validation_summary.json`, `shap_per_disease.csv`.
- `validation/shap_contributions.npy`: float64 tensor [221,2748,46], giữ đủ raw45 +base.
- `validation/shap_tensor_schema.json`: exact model/query/feature axis order và hash.
- `validation/shap_model_outputs.npz`: raw log output, normal count output, actual counts.
- `validation/protocol_events.jsonl`, `safety_closure.json`, `phase3_tests.xml`.

Kiểm tra artifacts hiện có, không chạy lại research decision hoặc training:

```powershell
.\seasonal_disease_backend\.venv\Scripts\python.exe -m pytest .\weather_disease_ai_count_v2\tests -q --junitxml=weather_disease_ai_count_v2/evaluation/phase3/validation/phase3_tests.xml
.\seasonal_disease_backend\.venv\Scripts\python.exe .\weather_disease_ai_count_v2\src\write_phase3_report.py
```

Report renderer chỉ đọc summaries/artifacts, không chạy inference hoặc mở TEST inputs.
Models/evaluation/data vẫn ignored. Không stage/commit/push và không tự integration.
