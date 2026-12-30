"""Evidence-based recommendation and Vietnamese benchmark report, without tuning on test."""
import json
from pathlib import Path
import numpy as np
import pandas as pd

NAMES = {"naive_last_month": "Lặp tháng trước", "random_forest": "Random Forest tuổi mới",
         "extra_trees": "Extra Trees", "hist_gradient_boosting": "HistGradientBoosting",
         "lightgbm": "LightGBM", "xgboost": "XGBoost", "catboost": "CatBoost"}


def table(rows, columns):
    header = "| " + " | ".join(columns) + " |"
    lines = [header, "|" + "|".join("---" for _ in columns) + "|"]
    for _, row in rows.iterrows():
        values = []
        for column in columns:
            value = row[column]
            if pd.isna(value):
                values.append("N/A")
            elif isinstance(value, (float, np.floating)):
                values.append(f"{value:.4f}")
            else:
                values.append(NAMES.get(value, str(value)) if isinstance(value, str) else str(value))
        lines.append("| " + " | ".join(values) + " |")
    return "\n".join(lines)


def ratio(a, b):
    if not np.isfinite(a) or not np.isfinite(b):
        return float("inf")
    return a / b if b > 0 else (1.0 if a == 0 else float("inf"))


def recommend(metrics, recursive, support, gates):
    def row(name, level, window="all"):
        return metrics[(metrics.model == name) & (metrics.level == level) & (metrics.window == window)].iloc[0]
    def low(name):
        selected = support[(support.model == name) & (support.level == "A") & support.support.isin(["zero", "1-10", "11-50"])]
        denominator = (selected.mase_scale_pooled * selected.n).sum()
        return (selected.mae * selected.n).sum() / denominator if denominator else float("nan")
    output = []
    for name in metrics.model.unique():
        if name in {"random_forest", "naive_last_month"}:
            continue
        checks, normalized = {}, []
        for level in ("A", "B"):
            candidate, rf = row(name, level), row("random_forest", level)
            checks[f"{level}_WAPE_improves_3pct"] = ratio(candidate.wape_pct, rf.wape_pct) <= 1 - gates["minimum_WAPE_relative_improvement_both_levels"]
            checks[f"{level}_RMSE_stable"] = ratio(candidate.rmse, rf.rmse) <= gates["maximum_RMSE_ratio_both_levels"]
            c, r = row(name, level, "excluding_2025_04"), row("random_forest", level, "excluding_2025_04")
            checks[f"{level}_without_Apr_RMSE"] = ratio(c.rmse, r.rmse) <= gates["maximum_partial_excluded_RMSE_ratio"]
            cr = recursive[(recursive.model == name) & (recursive.level == level) & (recursive.horizon == 3) & (recursive.window == "all")].iloc[0]
            rr = recursive[(recursive.model == "random_forest") & (recursive.level == level) & (recursive.horizon == 3) & (recursive.window == "all")].iloc[0]
            checks[f"{level}_recursive_h3"] = max(ratio(cr.wape_pct, rr.wape_pct), ratio(cr.rmse, rr.rmse)) <= gates["maximum_horizon3_WAPE_and_RMSE_ratio"]
            normalized += [ratio(candidate.wape_pct, rf.wape_pct), ratio(candidate.rmse, rf.rmse)]
        checks["low_support_MASE"] = ratio(low(name), low("random_forest")) <= gates["maximum_low_support_MASE_ratio"]
        checks = {key: bool(value) for key, value in checks.items()}
        output.append({"model": name, "passes_all_gates": all(checks.values()),
                       "normalized_score": float(np.mean(normalized)), "checks": checks})
    eligible = [entry for entry in output if entry["passes_all_gates"]]
    winner = min(eligible, key=lambda entry: entry["normalized_score"])["model"] if eligible else "random_forest"
    return {"recommended_candidate": winner, "convincing_replacement_for_rf": bool(eligible), "comparisons": output}


def make_report(folder):
    read = lambda name: json.loads((folder / name).read_text(encoding="utf-8"))
    manifest, config = read("manifest.json"), read("config.json")
    measured = pd.read_csv(folder / "metrics.csv")
    recursive = pd.read_csv(folder / "recursive_metrics.csv")
    support = pd.read_csv(folder / "support_metrics.csv")
    ages = pd.read_csv(folder / "age_metrics.csv")
    monthly = pd.read_csv(folder / "monthly_metrics.csv")
    stability = pd.read_csv(folder / "stability.csv")
    times = pd.read_csv(folder / "timings.csv")
    decision = recommend(measured, recursive, support, config["recommendation_gates_vs_rf"])
    (folder / "recommendation.json").write_text(json.dumps(decision, indent=2, ensure_ascii=False), encoding="utf-8")
    columns = ["model", "mae", "rmse", "r2", "wape_pct", "bias", "mase_pooled", "mase_macro"]
    text = ["# Benchmark thuật toán Forecast AI — cùng dữ liệu tuổi mới",
        f"Run `{manifest['run_id']}`. Nghiên cứu offline; chưa tích hợp model vào production.",
        "## 1. Dữ liệu, môi trường và tính công bằng",
        f"Đọc trực tiếp `{manifest['data_source']}` của rf_new_rule. SHA-256 `{manifest['data_sha256']}`. Giữ 257.771 lượt, 52 kỳ, 236 nhóm bệnh; tuổi ưu tiên Excel month, các mốc 0–11 / 12–71 / 72–131 / 132–191 / từ 192, thiếu/sai và ICD/cohort giữ nguyên thí nghiệm trước.",
        f"Môi trường `{manifest['environment']['executable']}`; Python {manifest['environment']['python'].split()[0]}, sklearn {manifest['environment']['sklearn']}, NumPy {manifest['environment']['numpy']}, pandas {manifest['environment']['pandas']}. Không tạo môi trường. XGBoost/CatBoost và phụ thuộc được cài sau phê duyệt của người dùng; 59 package cũ được pin và giữ nguyên phiên bản, pip check PASS. Có snapshot/installation report trong run. Giới hạn CPU/OpenMP/BLAS 2 threads trong tiến trình nghiên cứu.",
        "| Thuật toán | Trạng thái | Phiên bản/lý do |\n|---|---|---|\n" + "\n".join(f"| {NAMES[name]} | {info['status']} | {info.get('version', info.get('reason', ''))} |" for name, info in manifest["libraries"].items()),
        "Giữ nguyên 15 feature gốc. Mọi thuật toán nhận cùng one-hot dense cho 3 categorical và 12 numeric passthrough, encoder chỉ fit trên train. One-hot có thể tạo nhiều cột máy học nhưng không bổ sung thông tin/feature nghiệp vụ, không áp đặt thứ tự cho tên bệnh. Dense thay sparse để HistGradientBoosting dùng được; đổi biểu diễn, không đổi giá trị.",
        "CatBoost Poisson dùng đầu ra Exponent (số lượt), không chấm log-count; đã kiểm tra đối chiếu exp(RawFormulaVal) bằng test. Xem [tài liệu CatBoost predict](https://catboost.ai/docs/en/concepts/python-reference_catboostregressor_predict). CatBoost predict giới hạn thread_count=2 riêng vì mặc định của predict có thể dùng mọi core.",
        "RF được fit lại trong cùng môi trường benchmark, không nạp pickle sklearn 1.8 vào sklearn 1.5. Chênh lệch nhỏ với RF lần trước có thể do thư viện/biểu diễn số học; tập feature gốc, cutoff và actual được đối chiếu riêng. Thời gian không phải benchmark máy chủ production.",
        "## 2. Chia thời gian và chọn tham số",
        f"Validation: fit đến {config['validation_train_end']}, chấm {config['validation_start']}–{config['validation_end']}. Chọn cấu hình bằng trung bình 4 tỷ số RMSE/WAPE so naive ở cấp A/B. Sau đó khóa tham số, fit lại đến {config['train_end']}; test {config['test_start']}–{config['test_end']}. Không early-stop bằng test; HistGradientBoosting tắt random internal validation. RF 300 cây/leaf=2/seed=42 cố định làm đối chứng; các grid khác nằm trong config trước khi chấm test.",
        f"Cohort trước cutoff: {manifest['cohort']['cohort_combinations']} tổ hợp; 29.367 dòng train và 9.036 dòng feature test như rf_new_rule. Có {manifest['cohort']['unforecastable_future_encounters']} lượt test thuộc cohort mới: actual vẫn giữ, phần không có dự báo được tính thiếu dự báo, không loại khỏi mẫu số.",
        "Chi tiết từng cấu hình và score validation: `validation_results.json`; cấu hình đã chọn: `selected_parameters.json`. Test dùng để so sánh/đề xuất thuật toán, không chỉnh hyperparameter sau khi thấy test; model được chọn vẫn cần một giai đoạn actual độc lập mới để nghiệm thu cuối.",
        "## 3. Định nghĩa chỉ số và MASE",
        "A = nhóm bệnh × tháng (2.832 quan sát); B = nhóm bệnh × nhóm tuổi × tháng (16.992 quan sát, đủ 6 nhãn kể cả Không rõ). Actual tổng giống nhau ở A/B và giữa mọi thuật toán. MAE/RMSE/Bias đơn vị lượt, WAPE/Bias_pct đơn vị %. R² không phải Accuracy. Dự báo âm clip về 0 đồng nhất.",
        "Với mỗi chuỗi i: q_i = mean(|y_i,t − y_i,t−1|) trên lịch sử train đến 04/2024, không dùng test. MASE_pooled = MAE_test / mean_i(q_i), giữ cả chuỗi q_i=0 trong panel; MASE_macro = mean_i(MAE_i/q_i) chỉ trên chuỗi q_i>0. Nếu mẫu số pooled=0 thì N/A. Mọi dòng ghi số chuỗi scale=0, actual và MAE của chúng; không âm thầm bỏ các chuỗi này khỏi MAE/RMSE/WAPE/Bias.",
        "MASE theo tháng dùng cùng scale train; bảng tuổi/support dùng scale train của đúng tập con. MASE<1 là tốt hơn mức biến động naive *trong train*, không tự động chứng minh vượt naive trên test. File `mase_train_scales_A.csv`/`B.csv` chứa toàn bộ mẫu số và train_count.",
        "## 4. One-step: kết quả chính",
        "Mỗi tháng chỉ dùng actual đã quan sát đến tháng trước, không refit trong test. So sánh float chưa làm tròn như lần trước.",
        "### A — Nhóm bệnh × tháng", table(measured[(measured.level == "A") & (measured.window == "all")], columns),
        "### B — Nhóm bệnh × nhóm tuổi × tháng", table(measured[(measured.level == "B") & (measured.window == "all")], columns),
        "### Bỏ tháng 04/2025 có thể chưa đầy đủ", table(measured[measured.window == "excluding_2025_04"], ["model", "level", "mae", "rmse", "wape_pct", "bias", "mase_pooled"]),
        "## 5. Chất lượng theo tháng, tuổi, sai số lớn và nhóm ít lượt",
        table(ages, ["model", "age_group", "actual_total", "mae", "rmse", "wape_pct", "bias", "mase_pooled"]),
        "Tất cả chỉ số theo từng tháng: `monthly_metrics.csv` (A/B). Theo tuổi: `age_metrics.csv`. Sai số lớn nhất theo từng model/cấp: `largest_errors.csv`; P95/P99/max có trong `metrics.csv`.",
        table(stability[stability.window == "all"], ["model", "level", "monthly_WAPE_std", "worst_month", "worst_WAPE", "worst_RMSE"]),
        "Độ lệch chuẩn WAPE tháng mô tả biến động lỗi, không phải độ bất định từ nhiều seed. `stability.csv` có cả bản bỏ tháng cuối để tránh coi thiếu nguồn là model không ổn định.",
        table(measured[(measured.window == "all")], ["model", "level", "abs_error_p95", "abs_error_p99", "abs_error_max", "mase_series_zero", "zero_scale_actual"]),
        "Support chia theo số lượt train: 0, 1–10, 11–50, 51–200, >200. Ở A là support nhóm bệnh; ở B là support từng ô bệnh-tuổi. Chỉ dùng train để xác định bucket; giữ nguyên mọi actual test. Chi tiết: `support_metrics.csv`.",
        table(support[(support.level == "A") & support.support.isin(["zero", "1-10", "11-50"])], ["model", "support", "actual_total", "mae", "wape_pct", "mase_pooled"]),
        "## 6. Nhiều bước đúng cơ chế Backend",
        "Backend hỗ trợ horizon 1–3: clip rồi np.round từng ô tuổi thành integer, đưa chính dự báo integer vào lag kỳ sau. Benchmark tái hiện đúng, không lấy actual tương lai. Mỗi origin chỉ biết actual đến origin; origin lăn qua test là hợp lệ, model vẫn cố định. Baseline nhiều bước giữ nguyên mức tháng origin, không nhìn actual tháng giữa.",
        "Bảng recursive chấm đầu ra đã làm tròn; không trộn với bảng one-step float. H1 có 12 origin; H2 11, H3 10 vì chưa có actual ngoài 04/2025. Cùng tập origin/target giữa các model ở mỗi horizon; không diễn giải khác biệt H1/H3 thuần túy là suy giảm theo horizon vì tập tháng khác nhau.",
        table(recursive[recursive.window == "all"], ["model", "horizon", "level", "n", "mae", "rmse", "wape_pct", "bias", "mase_pooled"]),
        "## 7. Hiệu năng và triển khai",
        table(times, ["model", "train_seconds", "predict_seconds", "predict_ms_per_1000_rows", "recursive_predict_seconds", "artifact_mb"]),
        "Train_seconds gồm fit encoder+model cho lần fit cuối đến 04/2024; thời gian thử validation tách trong timings.csv. Predict_seconds chỉ transform+predict khi feature/model đã có RAM, không tính IO/SQL/UI. Baseline không có fit (0 giây), inference đo thao tác dịch lịch sử; số dòng/workload có trong timings.csv. Không phải đo HTTP production.",
        "Joblib lưu pipeline đầy đủ, không cần module custom model. Phải dùng môi trường/version phù hợp khi nạp; nếu Backend chạy sklearn khác phiên bản cần nghiệm thu tương thích hoặc refit trong runtime đích. Thư viện chưa có không được coi là đã triển khai được. Không overwrite model production hoặc đổi contract tuổi mới vào Backend ở nhiệm vụ này.",
        "## 8. Đề xuất dựa trên nhiều tiêu chí",
        "Các gate đã ghi trong config trước khi test: WAPE A/B cải thiện ≥3% so RF; RMSE A/B và bản bỏ tháng cuối không xấu hơn 2%; H3 WAPE/RMSE không xấu hơn 5%; MASE pooled của nhóm bệnh support≤50 không xấu hơn 10%. Sau gate, xếp theo trung bình tỷ số WAPE/RMSE A/B so RF. Không chọn bằng một metric riêng lẻ.",
        "| Model | Qua mọi gate | Điểm tỷ số (thấp tốt) | Gate chưa đạt |\n|---|---|---|---|\n" + "\n".join(f"| {NAMES[row['model']]} | {row['passes_all_gates']} | {row['normalized_score']:.4f} | {', '.join(k for k,v in row['checks'].items() if not v) or 'Không'} |" for row in decision["comparisons"]),
        f"**Đề xuất: {NAMES[decision['recommended_candidate']]}.** " + ("Có ứng viên đạt tiêu chí cải thiện thuyết phục trong benchmark này; đây là đề xuất để người dùng lựa chọn, chưa cho phép tích hợp production." if decision["convincing_replacement_for_rf"] else "Chưa có thuật toán khác vượt RF mới đồng thời ở các tiêu chí đã định. Giữ RF làm mốc, không tuyên bố model mới tốt hơn chỉ vì một chỉ số."),
        "Giới hạn: một seed và một split ngoài mẫu, validation 6 tháng, tháng cuối có thể thiếu. Kết quả chưa chứng minh ý nghĩa thống kê/khả năng tổng quát sang dữ liệu mới; không có actual mới ngoài nguồn đến 04/2025. Không gọi đây là dự báo đã cập nhật đến 2026.",
        "## 9. Tái lập, kiểm thử và an toàn",
        "Xem ALGORITHM_BENCHMARK.md. Config, môi trường, source/input SHA-256, model và toàn bộ dự báo ở run này. Lần trước được kiểm tra hash trước/sau và giữ nguyên. Không kết nối Database hoặc gọi API, không sửa Backend/Frontend/Count V2/model production, không stage/commit/push. Chỉ cài package đã được phê duyệt. Kết quả kiểm chứng độc lập và pytest được bổ sung trong verification.json và tests.xml sau khi chạy.",
    ]
    if (folder / "algorithm_comparison.png").exists():
        text.insert(text.index("## 7. Hiệu năng và triển khai"), "![So sánh thuật toán](algorithm_comparison.png)")
    (folder / "REPORT.md").write_text("\n\n".join(text) + "\n", encoding="utf-8")
