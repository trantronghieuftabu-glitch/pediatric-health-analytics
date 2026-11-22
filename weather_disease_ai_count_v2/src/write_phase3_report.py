"""Render Phase3 evidence from saved artifacts; no inference/training/TEST read."""
from pathlib import Path
import json
import subprocess
import xml.etree.ElementTree as ET

import pandas as pd

from evaluate_count_models import digest, write_json
from write_phase2_report import table

W = Path(__file__).resolve().parents[1]
R = W.parent
E = W / "evaluation/phase3"


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def safety():
    baseline = read(E / "validation/safety_baseline.json")
    changed = [p for p, h in baseline["files"].items() if not (R / p).is_file() or digest(R / p) != h]
    assert not changed, changed
    current = subprocess.check_output(["git", "status", "--porcelain=v1", "-z"], cwd=R).decode("utf-8")
    without_v2 = lambda text: sorted(row for row in text.split("\0") if row and "weather_disease_ai_count_v2/" not in row)
    assert without_v2(current) == without_v2(baseline["status"])
    for command, expected in ((["git", "branch", "--show-current"], baseline["branch"]), (["git", "rev-parse", "HEAD"], baseline["head"])):
        assert subprocess.check_output(command, cwd=R, text=True).strip() == expected
    assert not subprocess.check_output(["git", "diff", "--cached", "--name-only"], cwd=R, text=True).strip()
    dataset = read(W / "configs/dataset_config.json")
    for source in dataset["raw_and_split_provenance"]:
        assert digest(Path(source["original_path"])) == source["source_sha256"]
    for path in (W / "src").glob("*.py"):
        compile(path.read_text(encoding="utf-8"), str(path), "exec")
    subprocess.run(["git", "diff", "--check"], cwd=R, check=True, capture_output=True)
    status = subprocess.check_output(["git", "status", "--short"], cwd=R).decode("utf-8")
    (E / "validation/final_git_status.txt").write_text(status, encoding="utf-8")
    result = {"status": "PASS", "baseline_files_checked": len(baseline["files"]), "changed_baseline_files": changed, "branch": baseline["branch"], "head": baseline["head"], "existing_working_tree_preserved": True, "production_source_changed": False, "weather_ai_v3_changed": False, "phase2_models_changed": False, "phase2_all_artifacts_changed": False, "eureka_changed": False, "database_changed": False, "env_changed": False, "database_sha256_before_after": baseline["files"]["seasonal_disease_backend\\database.db"], "models_trained": 0, "TEST_used_to_choose_ranking_rule": False, "network_calls": 0, "staged_files": 0, "compile": "PASS", "diff_check": "PASS", "commit": False, "push": False}
    write_json(E / "validation/safety_closure.json", result)
    return result


def shap_examples_md(examples):
    chunks = ["# Ví dụ TreeSHAP Count V2", "27 ví dụ thật trên VALIDATION,9 disease ×3 queries. Final models đã học TRAIN+VALIDATION: đây là giải thích fitted models, không phải holdout performance. Contributions tính bằng **raw log expected encounter count**; không cộng trực tiếp thành số ca. exp(base + sum SHAP) = predicted count. Rank dùng toàn bộ221 final-model predictions ở cùng query."]
    for i, example in enumerate(examples, 1):
        chunks += [f"## {i}. {example['disease_group_name']} — {example['anchor_date']}", f"ID {example['disease_group_id']} · {example['age_group']} · {example['gender']} · query `{example['query_id']}`. Support: {example['support_group']}; TRAIN {example['train_nonzero_windows']} positive windows / {example['train_encounter_count']} encounters / {example['train_active_encounter_days']} active days. **{example['reliability_warning']}**.", f"Dự đoán **{example['predicted_count']:.6f}** encounters; actual H14 **{example['actual_h14_count']}**; rank **{example['rank_out_of_221']}/221**. Base {example['base_value']:.10f} + sum SHAP {example['sum_shap']:.10f} = raw {example['raw_output']:.10f}; exp(raw) {example['transformed_predicted_count']:.6f}; additivity error {example['additivity_error']:.3e}."]
        factors = [{"direction": "positive" if f["raw_log_count_contribution"] > 0 else "negative", **f} for f in example["top_positive"] + example["top_negative"]]
        if factors:
            chunks.append(table(pd.DataFrame(factors), ["direction", "feature", "actual_input_value", "encoded_input_value", "raw_log_count_contribution"]))
        else:
            chunks.append("Không có feature contribution khác0 trong ví dụ này; prediction dựa hoàn toàn vào base.")
        chunks.append("Dấu dương đẩy raw log-count lên; dấu âm đẩy xuống trong phân rã của mô hình. Không chứng minh feature gây bệnh, không cho biết trẻ có xác suất mắc bệnh bao nhiêu. Toàn bộ45 contributions và input values nằm trong shap_examples.json.")
    (E / "SHAP_EXAMPLES.md").write_text("\n\n".join(chunks) + "\n", encoding="utf-8")


def run():
    closed = safety()
    validation = read(E / "ranking_validation_summary.json")
    test = read(E / "ranking_test_summary.json")
    shap = read(E / "shap_validation_summary.json")
    status = read(E / "phase3_status.json")
    rule = read(E / "ranking_rule_lock.json")
    for path, expected in rule["locked_hashes"].items():
        assert digest(path) == expected
    examples = read(E / "shap_examples.json")["examples"]
    shap_examples_md(examples)
    diseases = pd.read_csv(E / "ranking_per_disease.csv")
    rankings = pd.read_csv(E / "ranking_examples.csv")
    junit = ET.parse(E / "validation/phase3_tests.xml").getroot()
    suites = [junit] if junit.tag == "testsuite" else list(junit.iter("testsuite"))
    counts = {k: sum(int(s.attrib.get(k, 0)) for s in suites) for k in ("tests", "failures", "errors", "skipped")}
    assert counts["failures"] == counts["errors"] == counts["skipped"] == 0
    write_json(E / "validation/validation_checks.json", {"status": "PASS", **counts, "compile": "PASS", "diff_check": "PASS"})
    metric_names = ["NDCG_at_5", "NDCG_at_10", "overlap_at_5", "overlap_at_10", "CountCapture_at_3", "CountCapture_at_5", "CountCapture_at_10", "pooled_CountCapture_at_5", "pooled_CountCapture_at_10", "spearman_mean_average_ties"]
    comparisons = [{"partition_recipe": name, **{m: s[m] for m in metric_names}} for name, s in [("VALIDATION / candidate Poisson", validation), ("VALIDATION / TRAIN-mean baseline", validation["TRAIN_mean_baseline"]), ("TEST / fixed final Poisson", test)]]
    support_rows = []
    for partition, s in [("validation", validation), ("test", test)]:
        support_rows.extend({"partition": partition, **row} for row in s["support_analysis"]["top5_query_strata"])
        # An event-free output still needs a readable CSV header, never fake rows.
        event_file = E / f"validation/low_support_top5_{partition}_events.csv"
        if event_file.stat().st_size <= 4:
            pd.DataFrame(columns=["query_index", "rank", "disease_group_id", "disease_group_name", "support_group", "train_nonzero_windows", "train_encounter_count", "train_active_encounter_days", "low_support_warning", "predicted_count", "actual_count", "query_all_zero_actual"]).to_csv(event_file, index=False, encoding="utf-8-sig")
    group_rows = pd.DataFrame(shap["groups"])
    dominance = diseases[diseases.partition == "validation"].sort_values(["predicted_top5_events", "disease_group_id"], ascending=[False, True]).head(15)
    low_peak = diseases[(diseases.partition == "validation") & diseases.support_group.isin(["low_support", "very_low_support"])].sort_values("peak_predicted_count", ascending=False).head(10)
    events = [json.loads(line) for line in (E / "validation/protocol_events.jsonl").read_text(encoding="utf-8").splitlines()]
    chronology = pd.DataFrame([{"event": e["event"], "UTC": e["timestamp_utc"]} for e in events if e["event"] in {"validation_ranking_evaluated", "shap_validation_complete", "ranking_rule_locked", "test_benchmark_opened", "test_benchmark_complete"}])
    text = [
        "# Giải thích đơn giản",
        "Có221 mô hình, mỗi mô hình đưa ra số lượt bệnh viện ước lượng trong14 ngày cho cùng nhóm tuổi và giới tính. Nếu một query có các dự đoán25,10,5 thì thứ tự là25>10>5. Đây là minh họa cách sắp xếp, không phải số liệu bệnh cụ thể. Sau đó so thứ tự với số encounter thật trong D..D+13 để biết ranking có hợp lý không.",
        "SHAP giúp đọc45 thông tin nào đẩy dự đoán của **một disease model** lên hoặc xuống so với base của nó. SHAP không giải thích trực tiếp việc vượt model bệnh khác bao nhiêu hạng và không chứng minh nguyên nhân gây bệnh. Output không phải xác suất cá nhân, số trẻ duy nhất, độ nặng hoặc ưu tiên điều trị.",
        "## Phạm vi, khóa Phase2 và nguồn đánh giá",
        f"Đã verify221 model hashes, exact IDs,45 features/order, feature/target schema hashes và selection lock. Không retrain/refit/tune, không sửa74 model chạm cap1.000 vòng. Phase3 chỉ thêm source/tests/protocol/artifacts trong V2. **{closed['baseline_files_checked']} pre-existing files byte-identical**, bao gồm toàn bộ Phase2 artifacts và existing Parent/Staff working tree.",
        "Ranking VALIDATION dùng **Phase2 candidate Poisson chỉ học TRAIN**, không dùng final models đã học VALIDATION để báo holdout metrics. VALIDATION đã được dùng cho Phase2 selection/early stopping nên đây là exploratory reuse, không phải holdout độc lập. TEST dùng saved predictions của final TRAIN+VALIDATION models, chỉ đọc sau ranking rule lock. TEST đã được audit/evaluate trước Phase3 và không phải benchmark mới chưa ai xem.",
        "Rule duy nhất: sort predicted case_count_h14 giảm dần; ties theo exact manifest disease order; không composite/growth/threshold/support filter. Các K=3/5/10 cố định theo yêu cầu, không chọn K tối ưu bằng TEST. Gate nghiên cứu được ghi trước chạy: VAL NDCG5/10 và Capture5/10 vượt TRAIN-mean; gate không phải chứng nhận production hoặc significance test. ranking_rule_lock.json khóa **offline research rule**, không cấp phép thay ranking production.",
        "## Ranking metrics",
        table(pd.DataFrame(comparisons), ["partition_recipe", *metric_names]),
        "NDCG dùng linear actual count, discount1/log2(rank+1), không dùng2^count. Overlap@K là số disease chung chiaK, resolve actual ties bằng manifest order. CountCapture@K = phần actual encounters nằm trong predicted TopK; mặc định average theo query, pooled là trọng số theo actual count. Query actual toàn0 bị loại khỏi tất cả ranking averages, không coi là dự báo đúng. Spearman dùng average ranks khi ties, bỏ query có một vector hằng; chỉ là phụ.",
        f"VALIDATION giữ {validation['valid_queries']}/{validation['queries']} queries; loại {validation['excluded_all_zero_actual_queries']} actual-all-zero. TEST giữ {test['valid_queries']}/{test['queries']}; loại {test['excluded_all_zero_actual_queries']}. Với all-zero actual queries, predicted total mean vẫn là {validation['all_zero_actual_query_predicted_total_mean']:.6f} ở VAL và {test['all_zero_actual_query_predicted_total_mean']:.6f} ở TEST: không che false-high behavior bằng ranking averages.",
        f"Top1 actual **competition rank** (ties lấy hạng1+số disease có count lớn hơn): VAL median/p90={validation['top1_actual_competition_rank']['median']:.1f}/{validation['top1_actual_competition_rank']['p90']:.1f}; TEST={test['top1_actual_competition_rank']['median']:.1f}/{test['top1_actual_competition_rank']['p90']:.1f}. Stable ordinal rank median/p90 tương ứng VAL {validation['top1_actual_stable_ordinal_rank']['median']:.1f}/{validation['top1_actual_stable_ordinal_rank']['p90']:.1f}, TEST {test['top1_actual_stable_ordinal_rank']['median']:.1f}/{test['top1_actual_stable_ordinal_rank']['p90']:.1f}. Zero ties khiến ordinal rank rất khác competition rank; không giấu khác biệt này. Top1 actual=0 trên valid queries: VAL {validation['predicted_top1_actual_zero_valid_queries']}, TEST {test['predicted_top1_actual_zero_valid_queries']}.",
        "## Support-aware findings — giữ toàn bộ221",
        table(pd.DataFrame(support_rows), ["partition", "stratum", "queries", "valid_queries", "NDCG_at_5", "CountCapture_at_5", "CountCapture_at_10"]),
        f"Very-low Top5 events: VAL {validation['support_analysis']['very_low_top5_events']}, TEST {test['support_analysis']['very_low_top5_events']}; actual count sum khi vàoTop5: {validation['support_analysis']['very_low_top5_actual_count_sum']}/{test['support_analysis']['very_low_top5_actual_count_sum']}; actual-zero events: {validation['support_analysis']['very_low_top5_actual_zero_events']}/{test['support_analysis']['very_low_top5_actual_zero_events']}. Event counts tính cả zero-query và báo riêng trong JSON. Không thấy very-low ởTop5 không chứng minh mô hình rare đáng tin: raw count ranking vốn ưu tiên disease nhiều encounter và có thể bỏ sót disease hiếm.",
        "Nhóm Top5 chứa medium/low/very-low có thể rất ít query; không suy ra so sánh thống kê vững từ vài trường hợp. Các strata là mô tả theo TRAIN support, không dựa vào severity hay eligibility. Mọi ranked row đều giữ support metadata và low_support_warning. Low/very-low explanation gắn RELIABILITY NOT ESTABLISHED.",
        "## Disease-level ranking audit",
        table(dominance, ["disease_group_id", "disease_group_name", "support_group", "predicted_top1_events", "predicted_top5_events", "actual_top5_events", "predicted_top5_actual_zero_events", "mean_predicted_count", "mean_actual_count", "prediction_bias", "MAE"]),
        "Full221 disease rows mỗi partition nằm trong ranking_per_disease.csv, gồmTop1/3/5/10, sum counts, bias,MAE, zero-actual Top5, missed actual Top5 và peak predictions. frequent_top5_zero_actual_flag dùng ngưỡng mô tả>=10 events và>=50% actual0, không làm filter hoặc rule selection. actual_top5_more_frequent_than_predicted chỉ đánh dấu thiếu phủ Top5; actual ties có thể ảnh hưởng.",
        "Low/very-low peaks trên VALIDATION (để nhìn model ít support có count spike không):",
        table(low_peak, ["disease_group_id", "disease_group_name", "support_group", "peak_predicted_count", "predicted_top5_events", "mean_actual_count", "MAE"]),
        "## Năm query ranking thật",
    ]
    explanations = {"ranking_rất_tốt": "Nhóm được dự đoán cao cũng tương đối khớp các nhóm có nhiều encounter thật.", "ranking_trung_bình": "Thứ tự khớp một phần nhưng còn bỏ sót hoặc xếp lệch một số nhóm.", "ranking_xấu": "Các nhóm có encounter thật chưa được đưa lên đúng; đây là ví dụ hạn chế, không phải kết quả được che đi.", "nhiều_actual_diseases": "Nhiều disease cùng có actual>0 nên Top5/10 chỉ phủ một phần số lượt thật.", "rare_disease_đáng_chú_ý": "Query có disease very-low-support đáng chú ý theo actual counts hoặc ranking; không diễn giải như khuyến nghị y khoa."}
    for label in rankings.example.drop_duplicates():
        sample = rankings[rankings.example == label]
        info = sample.iloc[0]
        pred = sample[sample.listing == "predicted"].reset_index(drop=True)
        actual = sample[sample.listing == "actual"].reset_index(drop=True)
        side = pd.DataFrame({"rank": pred.list_rank, "predicted_disease": pred.disease_group_name, "predicted_count": pred.predicted_count, "actual_of_predicted_disease": pred.actual_count, "actual_top_disease": actual.disease_group_name, "actual_top_count": actual.actual_count})
        text += [f"### {label}: {info.anchor_date} · {info.age_group} · {info.gender}", f"Query `{info.query_id}`; NDCG5={info.NDCG_at_5:.6f}, Capture5={info.CountCapture_at_5:.6f}. {explanations[label]}", table(side, list(side.columns))]
    text += [
        "## TreeSHAP Poisson: empirical checks",
        f"LightGBM **{shap['lightgbm_version']}**, native exact TreeSHAP/tree-path-dependent, không dùng approximate sampling hoặc background tự tạo. Trên **{shap['model_query_pairs']:,} model-query pairs** (221×2.748), giữ đúng45 contributions +base. Max |base+sum(phi)-raw_score| = **{shap['max_raw_additivity_error']:.6e}**; max |exp(raw_score)-normal_prediction| = **{shap['max_count_link_absolute_error']:.6e}**; scaled error={shap['max_count_link_scaled_error']:.6e}. Repeat9 disease×3 query max error **{shap['deterministic_repeat_max_error']:.6e}**.",
        "Vì empirical checks xác nhận **normal_prediction = exp(raw_score)**, SHAP cộng trên **log expected encounter count**. Phi dương/âm đẩy predicted count lên/xuống theo phân rã của cùng model. Không nói phi=5 là cộng5 encounter, không nói feature làm tăng chính xác N hạng. exp(base) cũng không mặc định bằng average actual count do log-link. Không biến association của model thành causality, xác suất cá nhân hoặc tác động can thiệp.",
        "SHAP dùng final models đã học VALIDATION; đây là fitted-model attribution study, không phải phép kiểm định ngoài mẫu. Full45 tensor float64 có axis disease/query/feature+base và SHA256 trong validation/shap_tensor_schema.json. Raw output, normal prediction,actual và IDs lưu trong validation/shap_model_outputs.npz. Không thay bất kỳ feature/value/unit nào.",
        "## Demographic, calendar và weather contribution",
        table(group_rows, ["group", "mean_sum_abs_shap", "absolute_mass_share", "mean_abs_net_shap", "overlaps_other_groups"]),
        "Hai cột khác nhau: mean_sum_abs_shap cộng |phi| của từng feature rồi average; mean_abs_net_shap cộng signed phi trong group trước rồi lấy trị tuyệt đối, nên thấy cancellation. Share = absolute SHAP mass / tổng năm disjoint groups, không phải phần trăm encounter/risk hoặc phần trăm variance được giải thích. weather_all là current+3D+7D, không cộng lần nữa vào denominator. Overall cho mỗi disease/query trọng số như nhau, không weighting theo bệnh nặng hoặc nhiều lượt.",
        "Demographic=age_group+gender; calendar=month+season+sin/cos; mỗi weather window13 features. Calendar và weather có tương quan, nên attribution phụ thuộc model và TreeSHAP convention. High weather SHAP **không chứng minh weather cải thiện forecasting**; muốn trả lời cần ablation riêng, không thực hiện Phase3. Không bỏ weather, không suy luận causal hay phủ định ablation từ bảng này.",
        "## SHAP examples và giới hạn",
        "27 examples:3 high-support,3 medium,3 low/very-low disease, mỗi disease3 query khác nhau; chọn disease theo TRAIN support. Xem SHAP_EXAMPLES.md và shap_examples.json: predicted/actual count, rank/221, raw45 inputs+encoded values, positive/negative contributions,base,sum,raw,exp(raw),error,group signed contributions và reliability warning. Các case không có contribution một chiều được báo trống, không bịa feature.",
        "## Kết luận và bước kế tiếp",
        "Direct count ranking có ích trên benchmark VALIDATION và vượt TRAIN-mean theo gate đã khai báo, nhưng capture chỉ phủ một phần encounter; Top1 vẫn có actual0 ở nhiều query. Ranking ưu tiên bệnh thường gặp tại bệnh viện, không phải medical priority. Very-low reliability, drift,74 capped models, full-day D weather availability và overlapping H14 windows vẫn là giới hạn Phase2. Không tuning/ablation/filter để chữa bằng TEST. Cần holdout mới và đánh giá vận hành/clinical semantics trước quyết định production.",
        f"**{counts['tests']} tests PASS, skipped0; compile/diff-check PASS.** Có thể sang bước **thiết kế** integration có điều kiện (contract count/log-SHAP, support warnings, không probability/causality); chưa đủ để tự triển khai/thay V3. Không bắt đầu integration trong task này.",
        "Protocol chronology:",
        table(chronology, ["event", "UTC"]),
        "## Safety closure",
        f"Status = {status['status']}  \nProduction source changed = NO  \nWeather AI V3 changed = NO  \nPhase2 models changed = NO  \nEureka changed = NO  \nDB changed = NO  \n.env changed = NO  \nModels trained = NO  \nTEST used to choose ranking rule = NO  \nNetwork calls = 0  \nCOMMIT = NO  \nPUSH = NO\n\nDatabase SHA256 trước/sau: {closed['database_sha256_before_after']}. Index rỗng; working tree cũ giữ nguyên. Final git status: validation/final_git_status.txt.",
    ]
    (E / "PHASE3_RANKING_SHAP_REPORT.md").write_text("\n\n".join(text) + "\n", encoding="utf-8")
    print(json.dumps({"status": status["status"], "tests": counts, "safety": closed, "report": str(E / "PHASE3_RANKING_SHAP_REPORT.md")}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    run()
