"""Summarize saved research artifacts and verify preservation; no model fitting."""
from pathlib import Path
import json
import subprocess
import xml.etree.ElementTree as ET

import pandas as pd

from evaluate_count_models import digest, write_json

W = Path(__file__).resolve().parents[1]
R = W.parent
E = W / "evaluation/phase2"


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def table(frame, columns):
    def value(v):
        if pd.isna(v):
            return "N/A"
        if isinstance(v, float):
            return f"{v:.6f}"
        return str(v).replace("|", "/").replace("\n", " ")
    rows = ["| " + " | ".join(columns) + " |", "| " + " | ".join("---" for _ in columns) + " |"]
    rows += ["| " + " | ".join(value(row[c]) for c in columns) + " |" for _, row in frame.iterrows()]
    return "\n".join(rows)


def safety():
    baseline = read(E / "safety_baseline.json")
    changed = [p for p, h in baseline["files"].items() if not (R / p).is_file() or digest(R / p) != h]
    assert not changed, changed
    status = subprocess.check_output(["git", "status", "--porcelain=v1", "-z"], cwd=R).decode("utf-8")
    without_v2 = lambda s: sorted(row for row in s.split("\0") if row and "weather_disease_ai_count_v2/" not in row)
    assert without_v2(status) == without_v2(baseline["status"]), "Working tree outside V2 changed"
    assert subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=R, text=True).strip() == baseline["head"]
    assert subprocess.check_output(["git", "branch", "--show-current"], cwd=R, text=True).strip() == baseline["branch"]
    assert not subprocess.check_output(["git", "diff", "--cached", "--name-only"], cwd=R, text=True).strip()
    dataset = read(W / "configs/dataset_config.json")
    # These are immutable historical source/reference hashes, not data selection.
    for item in dataset["raw_and_split_provenance"]:
        assert digest(Path(item["original_path"])) == item["source_sha256"]
        assert digest(W / item["local_path"]) == item["copy_sha256"]
    for item in dataset["historical_validation_references"].values():
        assert digest(Path(item["path"])) == item["sha256"]
    for path in (W / "src").glob("*.py"):
        compile(path.read_text(encoding="utf-8"), str(path), "exec")
    subprocess.run(["git", "diff", "--check"], cwd=R, check=True, capture_output=True)
    diff = subprocess.check_output(["git", "status", "--short"], cwd=R).decode("utf-8")
    (E / "final_git_status.txt").write_text(diff, encoding="utf-8")
    db_path = "seasonal_disease_backend\\database.db"
    result = {
        "status": "PASS", "branch": baseline["branch"], "head": baseline["head"],
        "baseline_files_checked": len(baseline["files"]), "changed_baseline_files": changed,
        "existing_working_tree_preserved": True, "production_source_changed": False,
        "weather_ai_v3_changed": False, "eureka_changed": False,
        "db_changed": False, "env_changed": False,
        "database_sha256_before_after": baseline["files"][db_path],
        "historical_eureka_source_hashes_unchanged": True,
        "compile": "PASS", "git_diff_check": "PASS", "staged_files": 0,
        "network_calls": read(E / "research_status.json")["network_calls"], "commit": False, "push": False,
    }
    write_json(E / "safety_closure.json", result)
    return result


def run():
    closed = safety()
    lock = read(E / "selection_lock.json")
    manifest = read(W / "models/final_221/manifest.json")
    status = read(E / "research_status.json")
    summary = read(E / "test_final_summary.json")
    candidates = pd.read_csv(E / "validation_candidate_summary.csv")
    validation = pd.read_csv(E / "validation_per_disease_metrics.csv", dtype={"disease_group_id": str})
    test = pd.read_csv(E / "test_per_disease_metrics.csv", dtype={"disease_group_id": str})
    groups = pd.read_csv(E / "support_group_metrics.csv")
    chosen = lock["chosen_candidate"]
    selected = candidates.set_index("candidate").loc[chosen]
    cv = validation.loc[validation.candidate == chosen]
    very_low = test.loc[test.support_group == "very_low_support"].copy()
    for metric in ("MAE", "positive_only_MAE", "actual_mean", "prediction_min", "prediction_max"):
        lookup = cv.set_index("disease_group_id")[metric]
        very_low["val_" + metric] = very_low.disease_group_id.map(lookup)
    very_low["test_total_window_count"] = very_low.actual_mean * 2772
    very_low["val_total_window_count"] = very_low.val_actual_mean * 2748
    very_low.to_csv(E / "very_low_support_validation_test_comparison.csv", index=False, encoding="utf-8-sig")
    junit = ET.parse(E / "phase2_tests.xml").getroot()
    suites = [junit] if junit.tag == "testsuite" else list(junit.iter("testsuite"))
    counts = {k: sum(int(s.attrib.get(k, 0)) for s in suites) for k in ("tests", "failures", "errors", "skipped")}
    assert counts["failures"] == counts["errors"] == counts["skipped"] == 0
    write_json(E / "validation_checks.json", {"status": "PASS", **counts, "compile": "PASS", "diff_check": "PASS", "saved_artifacts_only_after_TEST": True})
    metrics = ["candidate", "micro_MAE", "macro_MAE", "positive_only_MAE", "RMSE", "bias", "zero_actual_mean_prediction", "NDCG_at_5", "NDCG_at_10", "top5_overlap"]
    improvements = {}
    for baseline in ("always_zero", "train_mean"):
        b = candidates.set_index("candidate").loc[baseline]
        improvements[baseline] = {m: float(1 - selected[m] / b[m]) for m in ("micro_MAE", "positive_only_MAE")}
    details = []
    for candidate in ("raw_l2", "poisson", "log1p_l2"):
        rows = read(W / f"models/phase2_candidates/{candidate}/manifest.json")["models"]
        rounds = pd.Series([r["best_iteration"] for r in rows])
        details.append({"candidate": candidate, "min_iteration": int(rounds.min()), "median_iteration": float(rounds.median()), "max_iteration": int(rounds.max()), "at_1000_round_cap": sum(r["reached_iteration_cap"] for r in rows), "raw_negative_predictions": sum(r["raw_negative_count_predictions"] for r in rows)})
    events = [json.loads(line) for line in (E / "protocol_events.jsonl").read_text(encoding="utf-8").splitlines()]
    chronology = pd.DataFrame([{"event": e["event"], "UTC": e["timestamp_utc"]} for e in events if e["event"] in {"candidate_complete", "reproducibility_complete", "selection_locked", "final_refit_complete", "test_partition_opened", "final_test_evaluated"}])
    pieces = [
        "# Giải thích đơn giản",
        "Mỗi mô hình nhìn 45 thông tin của một ngày D: nhóm tuổi, giới tính, thời điểm trong năm và thời tiết tại D/quá khứ. Đáp án có thể là 0, 1, 4 hoặc 100 encounter trong D..D+13; không đổi thành có/không bệnh. Encounter là lượt ghi nhận tại bệnh viện, không nhất thiết là số trẻ khác nhau.",
        "TRAIN dùng để học. VALIDATION dùng để chọn cách train và số vòng học. Sau khi ghi selection lock bất biến, mô hình cuối học lại trên TRAIN+VALIDATION; TEST chỉ được đọc cho đánh giá cuối. **TEST lịch sử này đã từng được audit trước đây, không phải một holdout mới hoàn toàn chưa ai xem.** Trong lần chạy Phase2 này, không dùng TEST để chọn hoặc sửa mô hình.",
        "## Baseline và ba cách học",
        "- **Always-zero:** luôn đoán 0; kiểm tra mô hình có chỉ được lợi nhờ rất nhiều số 0 không.\n- **TRAIN-mean:** mỗi bệnh luôn đoán số đếm trung bình của bệnh đó trên TRAIN.\n- **Raw L2 regression:** học trực tiếp số đếm, phạt sai số lớn bằng bình phương; giữ dự đoán âm để audit rồi clip output về 0.\n- **Poisson:** cách học dành cho số đếm không âm, không mặc định tốt hơn các cách khác.\n- **Log1p L2:** nén số đếm lớn bằng log(1+count), học rồi đổi ngược bằng expm1 và clip. Đổi ngược như vậy không bảo đảm là trung bình kỳ vọng không chệch; không có hiệu chỉnh smearing trong protocol này.",
        "## Dữ liệu, universe và cấu hình cố định",
        "TRAIN 12.864 queries (07/01/2021–14/12/2023), VALIDATION 2.748 (28/12/2023–12/08/2024), TEST 2.772 (26/08/2024–13/04/2025). Giữ 13 purge anchor days ở mỗi boundary; final fit = 15.612 queries. Không random split. TRAIN support được reconstruct từ count rows: đúng221 IDs; so pre-audit và V3: added/missing/name mismatch đều0. Catalog311, observed235 không được dùng làm số model.",
        "45 features/order/category mappings/units giữ nguyên Phase1. Current = full-day D, 3D = D-2..D, 7D = D-6..D, không có weather D+1..D+13. Full-day D có thể chưa sẵn có nếu dự báo ngay đầu ngày; không tuyên bố tính khả dụng intraday. Giữ cả nhóm tuổi >15 và unknown theo contract cũ. Không oversample, SMOTE, medical filtering hoặc synthetic training counts.",
        "LightGBM " + lock["versions"]["lightgbm"] + "; shared complexity: learning_rate=.05, leaves15, depth4, min_child_samples20, subsample=.9/freq1, colsample=.9, L1=0/L2=1, seed42, deterministic/force_col_wise, CPU4 threads. Tối đa1.000 vòng; early-stop50 vòng bằng **MAE trên count scale sau inverse-transform và clip**, chỉ nhìn VALIDATION. Poisson có max_delta_step=.7. Tham số/cấu hình nằm trong configs/phase2_candidate_configs.json.",
        "## Kết quả VALIDATION — cơ sở duy nhất để chọn recipe",
        table(candidates, metrics),
        f"**Chọn `{chosen}` / objective `{lock['chosen_objective']}`.** Recipe có micro-MAE thấp nhất trong các candidate vượt cả hai baseline về micro-MAE và positive-only MAE; đồng thời vượt baseline MAE mạnh hơn ít nhất1% theo ngưỡng đã ghi trước training. 1% là gate thực dụng của nghiên cứu, không phải kiểm định ý nghĩa thống kê. Không chọn objective riêng cho từng bệnh.",
        f"So always-zero: MAE giảm {improvements['always_zero']['micro_MAE']:.2%}, positive-only MAE giảm {improvements['always_zero']['positive_only_MAE']:.2%}. So TRAIN-mean: MAE giảm {improvements['train_mean']['micro_MAE']:.2%}, positive-only MAE giảm {improvements['train_mean']['positive_only_MAE']:.2%}. Vì positive-only cũng cải thiện, kết quả không chỉ do đoán gần0. Các support strata bên dưới vẫn cần được đọc riêng; global winner không bảo đảm thắng từng bệnh/từng strata.",
        "Chênh lệch MAE giữa Poisson và raw L2 rất nhỏ (khoảng0,14%); raw L2 lại tốt hơn về RMSE và positive-only MAE. Chọn Poisson theo thứ tự ưu tiên MAE đã khai báo, không kết luận Poisson vượt trội chắc chắn hoặc có ý nghĩa thống kê. Không dùng kết quả TEST để phá lựa chọn đã khóa.",
        "MAE = số encounter lệch trung bình; RMSE phạt sai số lớn mạnh hơn; bias âm là dự đoán thấp có hệ thống. Positive-only chỉ xét actual>0. Zero-case mean cho thấy đoán dư khi actual=0. Micro-MAE bằng macro-disease-MAE ở đây vì mọi disease đều có cùng số query; đây không phải hai bằng chứng độc lập.",
        "Ranking chỉ là kiểm tra phụ: sort221 count predictions, NDCG dùng **linear count gain**, không dùng 2^count. Top5 overlap là phần giao chia5. Ties ổn định theo thứ tự ID trong deployment manifest. Query actual toàn0 bị loại khỏi ranking average và báo số lượng; nếu <5 bệnh có count>0, actual top5 có thể chứa zero ties. Không dùng ranking metric riêng để chọn recipe.",
        "## Chẩn đoán số vòng và dự đoán âm trên VALIDATION",
        table(pd.DataFrame(details), ["candidate", "min_iteration", "median_iteration", "max_iteration", "at_1000_round_cap", "raw_negative_predictions"]),
        "Dự đoán âm được lưu nguyên trong NPZ và diagnostics; output count cuối clip>=0, không làm tròn. Một số low-support model có thể không chia được cây hoặc chỉ chọn1 vòng; actual_tree_count có thể nhỏ hơn số vòng yêu cầu khi không còn split hợp lệ.",
        "**74/221 candidate Poisson chạm trần1.000 vòng.** Không thể khẳng định early stopping đã tìm đủ điểm tối ưu cho những model này. Giữ nguyên số vòng đã khóa và báo giới hạn; không tăng rounds hoặc thử lại dựa trên TEST. Một vòng nghiên cứu sau với budget khác cần protocol/validation riêng.",
        "## Lock và thứ tự thực thi",
        table(chronology, ["event", "UTC"]),
        "selection_lock.json giữ objective, shared params, best_iteration của221 bệnh, hashes schema/IDs/code/config/data, VAL summary, lý do và TEST_NOT_USED_FOR_SELECTION=true. Các byte trong gzip được scan để lọc query_id trước khi parse; việc hash/decompress không được coi là nạp feature/target TEST cho selection. Final221 models fit TRAIN+VALIDATION bằng đúng số vòng đã khóa, không early-stop TEST. TEST chỉ mở1 lần trong controller sau final_refit_complete; không fit/tune sau đó. Representative common/median/rare được fit lại cùng seed trên TRAIN **trước lock/TEST**, max absolute error0.",
        "## TEST cuối — chỉ một recipe, không chọn lại",
        table(pd.DataFrame([summary]), metrics),
        f"TEST có {summary['pairs']:,} pairs, {summary['positive_pairs']:,} positive pairs; actual mean {summary['actual_mean']:.6f}, prediction mean {summary['prediction_mean']:.6f}. Range output [{summary['prediction_min']:.6f}, {summary['prediction_max']:.6f}]. Raw negative predictions: {summary['raw_negative_predictions']:,}. Ranking loại {summary['ranking_zero_positive_queries']} queries toàn0, giữ {summary['ranking_valid_queries']}. Bias {summary['bias']:.6f}: phải giữ rõ hạn chế under/overprediction khi đọc kết quả, không chỉ nhìn global MAE.",
        "## Support-stratified metrics",
        table(groups, ["partition", "candidate", "support_group", "disease_count", "micro_MAE", "positive_only_MAE", "RMSE", "bias", "zero_actual_mean_prediction"]),
        "Tiers chỉ dựa TRAIN nonzero windows: very_high>=4000; high1000–3999; medium200–999; low50–199; very_low1–49. Giữ đủ43/57/58/32/31 models theo thứ tự tiers. Không dùng VAL/TEST để quyết định eligibility.",
        "Trên VALIDATION, Poisson cải thiện MAE so always-zero ở very_high/high, nhưng **medium/low/very_low vẫn tệ hơn always-zero về MAE**. Positive-only có cải thiện nhưng rất nhỏ ở hai tiers thấp nhất. Global gain tập trung ở các nhóm nhiều support; không được suy ra mọi nhóm đều có khả năng dự đoán hữu ích. Đây là finding cần giữ khi đánh giá bước tích hợp tiếp theo, không phải lý do xóa31 artifacts.",
        "## 31 very-low-support diseases — reliability NOT_ESTABLISHED",
        "Model artifact được train để giữ universe221; reliability chưa được established do TRAIN support cực thấp. Nonzero H14 windows không phải các encounter độc lập: ví dụ Tả có14 windows từ1 encounter/1 active day. Dấu N/A positive-only MAE nghĩa là partition không có positive target; không phải sai số0 hay chứng cứ mô hình tốt. Tổng window counts bên dưới có lặp encounter qua các cửa sổ; không phải số người/lượt không trùng.",
        table(very_low, ["disease_group_id", "disease_group_name", "train_nonzero_windows", "train_encounter_count", "train_active_encounter_days", "val_total_window_count", "val_MAE", "val_positive_only_MAE", "test_total_window_count", "MAE", "positive_only_MAE", "prediction_min", "prediction_max"]),
        f"Trong31 very-low models: {int((very_low.val_positive_only_MAE.isna()).sum())} không có positive target ở VALIDATION và {int((very_low.positive_pairs == 0).sum())} không có positive target ở TEST. Tier very-low TEST MAE {float(groups.loc[(groups.partition == 'test') & (groups.support_group == 'very_low_support'), 'micro_MAE'].iloc[0]):.6f}; positive-only MAE {float(groups.loc[(groups.partition == 'test') & (groups.support_group == 'very_low_support'), 'positive_only_MAE'].iloc[0]):.6f}. MAE tổng nhỏ không chứng minh phát hiện tốt khi actual>0.",
        "Range dự đoán VALIDATION/TEST và đầy đủ bias/zero/positive pairs từng bệnh nằm trong very_low_support_validation_test_comparison.csv; full221 metrics trong validation_per_disease_metrics.csv và test_per_disease_metrics.csv.",
        "## Kiểm tra kỹ thuật và giới hạn",
        f"**{counts['tests']} tests PASS; skipped0; failures0; compile/diff-check PASS.** Tests kiểm tra count nguyên không âm,45 order,split separation, TEST guard, lock-before-refit-before-TEST, 663 candidate/221 final hashes và ID association, nonnegative finite output, metric recomputation từ predictions đã lưu, determinism trước TEST. Safety snapshot: {closed['baseline_files_checked']} pre-existing files byte-identical; toàn working tree ngoàiV2 giữ nguyên; index rỗng.",
        "Run log có LightGBM4.7 deprecation warning về `eval_set` (gợi ý `eval_X`/`eval_y`). PowerShell chuyển stderr warning thành NativeCommandError và wrapper trả exit1; log không có Python traceback, controller đã ghi final_test_evaluated/research_status và toàn bộ artifacts vượt40 checks. Không sửa code đã hash hoặc chạy lại training sau TEST chỉ để làm sạch warning. Đây là lưu ý tương thích SDK cho version nghiên cứu kế tiếp.",
        "Đây là historical temporal benchmark đã từng được xem; không có claim final unseen holdout. Windows trong cùng split chồng13 ngày, nên không dùng kết quả như các mẫu IID độc lập hoặc tự suy ra confidence interval. Có temporal/case-mix drift, nhiều target0 và disease ít support. Một global objective giữ semantic thống nhất nhưng không chữa thiếu dữ liệu từng bệnh. Không đổi recipe theo TEST trong task này.",
        "Output là **estimated hospital encounter count** cùng age_group+gender trong D..D+13, theo historical context đã học. Không phải personal disease probability, số trẻ duy nhất, incidence cộng đồng, severity hoặc medical priority. Internal output giữ số thực. Với recipe log1p, cần đặc biệt nhớ hạn chế mean-unbiasedness đã nêu; với mọi recipe, không tuyên bố được hiệu chuẩn lâm sàng.",
        "## Trả lời 10 câu cuối",
        f"1. Train đúng221 bệnh: YES; 3×221=663 candidate artifacts và221 final, không thêm/bỏ ID.\n2. VAL winner: {chosen}.\n3. Lý do: minimum micro-MAE trong gate vượt cả hai baselines và positive-only; một global recipe.\n4. Vượt always-zero: YES trên VAL.\n5. Vượt TRAIN-mean: YES trên VAL.\n6. Positive-only tốt hơn cả hai: YES trên VAL.\n7. Giữ31 very-low, báo riêng; reliability NOT_ESTABLISHED.\n8. TEST MAE {summary['micro_MAE']:.6f}; RMSE {summary['RMSE']:.6f}; positive-only MAE {summary['positive_only_MAE']:.6f}; bias {summary['bias']:.6f}; NDCG5/10 {summary['NDCG_at_5']:.6f}/{summary['NDCG_at_10']:.6f}.\n9. TEST chọn/tune: NO trong Phase2; benchmark đã được audit trước đây.\n10. Có thể chuyển sang **Phase3 nghiên cứu ranking/SHAP offline có kiểm soát** sau review; chưa đủ để tự động thay production hoặc khẳng định reliability y khoa. Cần kiểm tra drift, held-out mới và semantics trước integration. Không bắt đầu Phase3 trong task này.",
        "## Artifacts và cách chạy",
        "Entrypoint: `python weather_disease_ai_count_v2/src/train_count_models.py`. Nó từ chối chạy lại khi đã có selection_lock/final manifest; không xóa lock để tune sau TEST. Muốn nghiên cứu mới phải có version/protocol mới. `python -m pytest weather_disease_ai_count_v2/tests -q` chỉ kiểm tra artifacts hiện có, không train lại. `python weather_disease_ai_count_v2/src/write_phase2_report.py` tái tạo report từ output đã lưu, không mở lại TEST dataset hoặc fit model. Models/evaluation/data được ignored theo .gitignore local hiện có; không stage task này.",
        "## Safety closure",
        f"Status = {status['status']}\n\nProduction source changed = NO  \nWeather AI V3 changed = NO  \nEureka changed = NO (không ghi; nguồn/reference hashes không đổi)  \nDB changed = NO  \n.env changed = NO  \nDatabase SHA256 trước/sau = {closed['database_sha256_before_after']}  \nCandidate models trained = YES (663)  \nFinal models trained = YES  \nFinal model count = 221  \nTEST used for selection = NO  \nNetwork calls = {status['network_calls']}  \nCOMMIT = NO  \nPUSH = NO",
        "Final `git status --short`: xem `final_git_status.txt`. Các thay đổi Parent/Staff/backend đã có trước task vẫn giữ nguyên, không phải thay đổi do Phase2.",
    ]
    (E / "PHASE2_COUNT_MODEL_REPORT.md").write_text("\n\n".join(pieces) + "\n", encoding="utf-8")
    print(json.dumps({"status": status["status"], "tests": counts, "safety": closed, "report": str(E / "PHASE2_COUNT_MODEL_REPORT.md")}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    run()
