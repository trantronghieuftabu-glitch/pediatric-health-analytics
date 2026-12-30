"""Vietnamese report and standalone scientific figures from measured results."""
import json
import numpy as np
import pandas as pd

NAMES = {"rf_old_rule": "RF đối chứng tuổi cũ", "rf_new_rule": "RF ưu tiên tháng tuổi",
         "naive_last_month": "Lặp tháng trước", "seasonal_naive_12": "Lặp cùng tháng năm trước",
         "mean_last_3": "Trung bình 3 tháng trước"}
COLORS = ["#64748b", "#d89b43", "#6696b3", "#7370b7", "#148b82"]


def number(value, digits=3):
    return "N/A" if value is None else f"{value:,.{digits}f}"


def metric_table(rows):
    lines = ["| Mô hình | MAE | RMSE | R² | WAPE (%) | Bias (lượt/nhóm-tháng) | Bias (%) |",
             "|---|---:|---:|---:|---:|---:|---:|"]
    for _, row in rows.iterrows():
        lines.append("| " + " | ".join([NAMES.get(row.model, row.model),
                     *(number(row[key]) for key in ["mae", "rmse", "r2", "wape_pct", "bias", "bias_pct"])]) + " |")
    return "\n".join(lines)


def plot_results(destination, scored, predictions):
    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
    except ModuleNotFoundError:
        print("Optional figures skipped: matplotlib is not installed; all measured results remain in CSV/Markdown.", flush=True)
        return
    main = scored[scored.window == "holdout_all"]
    plt.rcParams.update({"font.family": "DejaVu Sans", "font.size": 10,
                         "axes.spines.top": False, "axes.spines.right": False})
    figure, axes = plt.subplots(1, 2, figsize=(12, 4.6), constrained_layout=True)
    labels = [NAMES[name] for name in main.model]
    for axis, key, title in zip(axes, ["wape_pct", "rmse"], ["WAPE (%) — thấp hơn tốt hơn", "RMSE — thấp hơn tốt hơn"]):
        bars = axis.barh(labels, main[key], color=COLORS)
        axis.bar_label(bars, fmt="%.2f", padding=4, fontsize=9)
        axis.set_title(title, fontsize=12)
        axis.set_xlim(0, main[key].max() * 1.22)
        axis.invert_yaxis()
        axis.grid(axis="x", alpha=.15)
        axis.set_axisbelow(True)
    figure.savefig(destination / "holdout_comparison.png", dpi=150)
    plt.close(figure)
    figure, axis = plt.subplots(figsize=(11, 4), constrained_layout=True)
    actual = predictions.drop_duplicates(["period", "disease_target"]).groupby("period").actual.sum()
    x = np.arange(len(actual))
    axis.plot(x, actual.values, color="#253342", marker="o", label="Thực tế trong file", linewidth=2)
    for model, color in [("rf_old_rule", COLORS[3]), ("rf_new_rule", COLORS[4]), ("naive_last_month", COLORS[0])]:
        series = predictions[predictions.model == model].groupby("period").prediction.sum().reindex(actual.index)
        axis.plot(x, series, label=NAMES[model], color=color, marker=".", linewidth=1.7)
    axis.set_xticks(x, actual.index, rotation=35, ha="right")
    axis.set_ylabel("Tổng lượt theo tháng")
    axis.set_title("Holdout rolling một tháng — toàn bộ nhóm bệnh")
    axis.grid(alpha=.15)
    axis.legend(frameon=False, ncol=2)
    figure.savefig(destination / "monthly_totals.png", dpi=150)
    plt.close(figure)


def write_report(destination, config, audit, scored, timings, cohorts, manifest):
    main = scored[scored.window == "holdout_all"].set_index("model")
    old, new = main.loc["rf_old_rule"], main.loc["rf_new_rule"]
    improve = {key: 100 * (old[key] - new[key]) / old[key] for key in ["mae", "rmse", "wape_pct"]}
    baseline = main.loc[["naive_last_month", "seasonal_naive_12", "mean_last_3"]].sort_values("wape_pct").iloc[0]
    versus_baseline = 100 * (baseline.wape_pct - new.wape_pct) / baseline.wape_pct
    baseline_rmse_change = 100 * (new.rmse - baseline.rmse) / baseline.rmse
    partial = scored[scored.window == "holdout_excluding_last_month"]
    monthly = pd.read_csv(destination / "monthly_metrics.csv").pivot(index="period", columns="model", values="wape_pct")
    better_months = int((monthly.rf_new_rule < monthly.rf_old_rule).sum())
    wins = new.wape_pct < old.wape_pct and new.rmse <= old.rmse
    beats_baseline = new.wape_pct < baseline.wape_pct
    decision = ("Ứng viên mới tốt hơn đối chứng cũ trên WAPE và RMSE" if wins
                else "Chưa có ưu thế đồng nhất của ứng viên mới trên WAPE và RMSE")
    decision += (", đồng thời tốt hơn baseline mạnh nhất theo WAPE." if beats_baseline
                 else "; ứng viên mới chưa vượt baseline mạnh nhất theo WAPE.")
    artifact_rows = []
    for name in ("artifact_raw_labels_IN_SAMPLE", "artifact_age_adapter_IN_SAMPLE"):
        row = json.loads((destination / f"{name}.json").read_text(encoding="utf-8"))
        values = row["overlapping_holdout"]
        artifact_rows.append(f"| {name} | {number(values['mae'])} | {number(values['rmse'])} | {number(values['r2'])} | {number(values['wape_pct'])} | {number(values['bias'])} |")
    timing_lines = ["| Mô hình | Dòng train | Train (giây) | Dòng suy luận | Suy luận (giây) |",
                    "|---|---:|---:|---:|---:|"]
    for name, row in timings.items():
        timing_lines.append(f"| {NAMES.get(name, name)} | {row['train_rows']:,} | {number(row['fit_seconds'])} | {row.get('prediction_rows', 'N/A')} | {number(row.get('prediction_seconds'))} |")
    age_table = ["| Nhóm tuổi | Cũ: tháng tròn từ ngày | Mới: ưu tiên Excel month |", "|---|---:|---:|"]
    for age in audit["old_age_counts"]:
        age_table.append(f"| {age} | {audit['old_age_counts'][age]:,} | {audit['new_age_counts'].get(age, 0):,} |")
    lines = [
        "# So sánh Forecast AI theo cách xử lý tuổi",
        f"Run: `{manifest['run_id']}`. Kết quả đo thực tế, nghiên cứu offline; không tích hợp production.",
        "## 1. Dữ liệu và kiểm tra chất lượng",
        f"- Nguồn: `{config['patient_workbook']}`, sheet DS-BenhNhan và DS-MaBenh. Tổng **{audit['raw_rows']:,} lượt**; {audit['observed_periods']} tháng từ {audit['period_from']} đến {audit['period_to']}; {audit['disease_groups']} nhóm bệnh, gồm nhóm không nối được danh mục.",
        f"- Tháng tuổi Excel hợp lệ: **{audit['valid_excel_month']:,}**; thiếu: **{audit['missing_excel_month']}**; âm: **{audit['negative_excel_month']}**; bất thường định dạng khác: **{audit['other_invalid_excel_month']}**.",
        f"- Tuổi từ ngày hợp lệ: {audit['valid_date_age']:,}; thiếu ngày sinh: {audit['missing_birth_date']}; ngày sinh sau ngày khám: {audit['birth_after_visit']}.",
        f"- Hai nguồn cùng hợp lệ: {audit['both_age_sources_valid']:,}. Khớp số tháng chính xác: **{audit['exact_month_match']:,}**; lệch: **{audit['different_month']:,}**; lệch trên 12 tháng: {audit['difference_over_12_months']}; lệch lớn nhất: {audit['max_absolute_month_difference']:g} tháng. Phân bố lệch đầy đủ: `age_month_differences.csv`.",
        f"- Month hợp lệ trải từ {audit['raw_month_min']:g} đến {audit['raw_month_max']:g}; {audit['excel_month_at_least_216']} lượt từ 216 tháng (18 tuổi), được gắn cờ để xem lại phạm vi bệnh nhi nhưng **không bị loại bỏ hoặc sửa**.",
        f"- Month hợp lệ được ưu tiên cả khi mâu thuẫn với ngày. Month thiếu/sai dùng tháng tròn từ ngày nếu hợp lệ ({audit['fallback_to_dates']} lượt); còn lại giữ Không rõ ({audit['new_unknown_age']} lượt). Không tự tạo ngày sinh hoặc tuổi giả.",
        f"- ICD giữ strip/upper, ưu tiên xuất viện rồi nhập viện như Forecast; không bỏ `*`/`†`. Thiếu ICD: {audit['missing_icd']}; không nối được danh mục: {audit['unmapped_icd_rows']}; giữ trong nhóm `{ 'Không rõ nhóm bệnh' }`. Không remap ICD, không nhân dòng do JOIN.",
        f"- Ngày khám cuối trong nguồn: **{audit['last_encounter_date']}**. Tháng cuối có thể chưa đầy đủ; không suy diễn đủ tháng chỉ vì có kỳ đó. Báo cáo thêm kết quả loại tháng cuối, không ngoại suy số lượt còn thiếu.",
        "## 2. Hai định nghĩa tuổi",
        "**Cũ** đúng notebook/model hiện có: số tháng tròn từ ngày sinh/ngày khám; dưới 12; 12–60; 61–120; 121–180; từ 181. Không dùng quy tắc ngày/365,25 trước đợt sửa Backend làm đối chứng.",
        "**Mới**: ưu tiên tháng tuổi Excel; 0–11, 12–71, 72–131, 132–191, từ 192. Khi hai nguồn tuổi mâu thuẫn, không tự cho rằng một trong hai đúng về lâm sàng; lựa chọn ưu tiên này là giả thuyết nghiên cứu theo yêu cầu.",
        f"Có **{audit['age_group_changed']:,} lượt ({100*audit['age_group_changed']/audit['raw_rows']:.3f}%)** đổi nhóm. Tổng số lượt và nhóm bệnh không thay đổi. `age_transitions.csv` chứa toàn bộ ma trận chuyển nhóm.",
        "\n".join(age_table),
        "## 3. Thiết kế so sánh công bằng",
        f"- Train đến **{config['train_end']}**, test **{config['test_start']}–{config['test_end']}** (12 tháng). Mọi hyperparameter cố định trước train; không chọn cấu hình bằng test. Tháng đầu nguồn chỉ làm lịch sử lag; các target train bắt đầu ở tháng kế tiếp.",
        "- RF cả hai phía: 300 cây, seed 42, min_samples_leaf=2, các tham số còn lại như notebook; dùng 2 CPU threads để giới hạn tài nguyên. Không chuẩn hóa target hoặc đổi objective. Cùng 15 feature: nhóm bệnh, nhóm tuổi, mùa, năm/tháng, sin/cos tháng, lag 1–5, rolling 3/5 và change_1.",
        "- OneHotEncoder chỉ fit trên train; cohort (nhóm bệnh × nhóm tuổi) chỉ lấy từ dữ liệu đã biết đến cutoff. Không dùng test để phát hiện cohort huấn luyện. Dữ liệu test thuộc cohort mới vẫn giữ trong mẫu số đánh giá; không có dự báo cho cohort đó được tính là thiếu phần dự báo trong tổng, không bị bỏ khỏi actual.",
        f"- Số cohort train: cũ {cohorts['rf_old_rule']['cohort_combinations']}, mới {cohorts['rf_new_rule']['cohort_combinations']}. Lượt test thuộc cohort chưa biết: cũ {cohorts['rf_old_rule']['unforecastable_future_encounters']}, mới {cohorts['rf_new_rule']['unforecastable_future_encounters']}.",
        "- Rolling one-step: dự báo tháng t chỉ dùng số lượt đến t−1. Tháng test trước đó đã quan sát được được dùng làm lag cho tháng test tiếp theo; không refit bằng test. Đây không phải dự báo 12 tháng đệ quy tại một thời điểm.",
        "- Chỉ điền 0 cho tổ hợp không có lượt trong tháng đã có dữ liệu nguồn. Nếu thiếu hẳn kỳ nguồn, chương trình dừng thay vì bịa 0.",
        "- So sánh chính ở **nhóm bệnh × tháng**, cộng dự báo các tầng tuổi trước khi đo lỗi. Không so MAE trực tiếp giữa hai tầng tuổi cùng tên vì thành phần đã đổi. Actual của cả hai mô hình và baseline là cùng một tập lượt, không loại mã/nhóm mới.",
        "- Dùng dự báo float chưa làm tròn để đo chất lượng, clip âm về 0 như notebook. MAE/RMSE đơn vị lượt/nhóm-tháng; WAPE = 100×Σ|dự báo−thực tế|/Σthực tế. Bias dương là dự báo cao; R² không phải độ chính xác phần trăm.",
        "## 4. Kết quả kiểm thử độc lập",
        metric_table(scored[scored.window == "holdout_all"]),
        f"Cùng {int(new['n']):,} quan sát nhóm-tháng; tổng actual {int(new.actual_total):,} lượt.",
        ("![So sánh chỉ số](holdout_comparison.png)\n\n![Tổng lượt theo tháng](monthly_totals.png)"
         if (destination / "holdout_comparison.png").exists()
         else "Không tạo hình bổ trợ vì môi trường chưa có Matplotlib. Không cài thêm dependency; toàn bộ kết quả thực nghiệm vẫn có trong bảng và CSV."),
        "### Độ nhạy khi bỏ tháng cuối có thể chưa đầy đủ",
        metric_table(partial) if not partial.empty else "Nguồn không gắn cờ tháng cuối có thể thiếu.",
        "## 5. Model production cũ: tham khảo, không phải holdout độc lập",
        f"Artifact `{config['production_model']}` có số mẫu bootstrap ở cây đầu {manifest['production_artifact']['fit_row_count_from_bootstrap_tree']:,.0f}, khớp {manifest['production_artifact']['reconstructed_full_fit_rows']:,} dòng feature tái tạo toàn lịch sử. Notebook refit model cuối trên toàn bộ giai đoạn. Vì vậy các tháng test ở trên đã nằm trong thời gian model cũ học.",
        "Bảng sau chỉ đo trên phần giao với holdout để chẩn đoán, **không được dùng xếp hạng với mô hình đối chứng độc lập**. Có thêm chẩn đoán nguyên trạng nhãn sai và adapter đã sửa. Không chỉnh artifact trên đĩa.",
        "| Artifact (đánh giá bị nhiễm train) | MAE | RMSE | R² | WAPE (%) | Bias |\n|---|---:|---:|---:|---:|---:|\n" + "\n".join(artifact_rows),
        "Thời gian train artifact cũ không được lưu, không suy đoán hay điền số giả. JSON tương ứng có cả điểm in-sample toàn giai đoạn.",
        "## 6. Thời gian thực nghiệm",
        "\n".join(timing_lines),
        "Thời gian fit gồm encode + dựng 300 cây, không gồm đọc Excel/nén file. Suy luận gồm transform + predict, không gồm đọc model/IO hay UI/API; số dòng mỗi batch được ghi rõ. Đây là wall-clock trên máy đang dùng, không phải benchmark máy chủ riêng.",
        "## 7. Kết luận và đề xuất",
        f"- Mới so với RF đối chứng cũ: MAE cải thiện **{improve['mae']:.3f}%**, RMSE **{improve['rmse']:.3f}%**, WAPE **{improve['wape_pct']:.3f}%**; số âm là kém hơn. R² thay đổi {new.r2-old.r2:+.6f} điểm.",
        f"- WAPE mới thấp hơn đối chứng trong **{better_months}/{len(monthly)} tháng**, không phải mọi tháng. Xem `monthly_metrics.csv` để kiểm tra từng kỳ.",
        f"- Baseline có WAPE thấp nhất trong bảng là **{NAMES[baseline.name]}**. RF mới cải thiện WAPE {versus_baseline:.3f}% so với baseline này. Đây là mô tả kết quả của các baseline cố định, không phải chọn/tune model bằng test.",
        f"- Đối chiếu RMSE với chính baseline đó: RF mới {new.rmse:.6f}, baseline {baseline.rmse:.6f}; thay đổi {baseline_rmse_change:+.3f}% (dương là RF kém hơn). Không kết luận Random Forest vượt trội toàn diện chỉ từ WAPE/MAE; RMSE nhạy với các sai số lớn.",
        f"- {decision} Không khẳng định ý nghĩa thống kê hoặc ưu thế trên mọi thời điểm từ một split ngắn.",
        "- **Chưa thay model production.** Candidate mới đã refit toàn lịch sử chỉ để lưu ứng viên, điểm holdout thuộc model chỉ fit đến cutoff, không phải chứng minh độc lập cho bản refit cuối.",
        "- Quy tắc tuổi mới phù hợp định nghĩa tuổi tròn được yêu cầu, nhưng không tự chứng minh Excel month đúng hơn ngày sinh. Cần xác minh các tuổi/mâu thuẫn bất thường và xác nhận quy ước nguồn với đơn vị dữ liệu. Chỉ cân nhắc thay sau khi kiểm tra độ nhạy tháng cuối, baseline, thêm một đợt actual ngoài mẫu và kế hoạch đồng bộ preprocessing Forecast riêng. Model mới không phải file thay thế trực tiếp cho runtime còn tổng hợp tuổi theo quy tắc cũ.",
        "## 8. Tái lập và an toàn",
        "Đọc README tại thư mục thí nghiệm để chạy lại. `config.json`, `period_split.csv`, `manifest.json` ghi split, phiên bản thư viện, SHA-256 source/input/model. `holdout_predictions.csv.gz` và `monthly_metrics.csv` cho phép tự tính lại mọi chỉ số.",
        "Không có thông tin bệnh nhân/ngày sinh được xuất. Chỉ có bảng tổng hợp và số đếm chất lượng. Không gọi DB, Backend API, provider mạng; không sửa production/Frontend/Count V2, không stage/commit/push. Input hashes trước/sau giữ nguyên. Không có browser/API production nghiệm thu trong nghiên cứu offline này.",
    ]
    (destination / "REPORT.md").write_text("\n\n".join(lines) + "\n", encoding="utf-8")
