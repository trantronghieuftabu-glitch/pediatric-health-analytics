"""Draw measured CSV results using an existing Matplotlib environment only."""
import argparse
import os
from pathlib import Path
import tempfile


def plot(run_id):
    if not run_id or any(c not in "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-" for c in run_id):
        raise ValueError("Invalid run-id")
    folder = Path(__file__).resolve().parent / "results" / run_id
    with tempfile.TemporaryDirectory(prefix="graduation-forecast-plot-") as temporary:
        os.environ["MPLCONFIGDIR"] = temporary
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        import numpy as np
        import pandas as pd

        measured = pd.read_csv(folder / "metrics.csv")
        names = {"naive_last_month": "Naive", "random_forest": "Random Forest", "extra_trees": "Extra Trees",
                 "hist_gradient_boosting": "HistGB", "lightgbm": "LightGBM", "xgboost": "XGBoost", "catboost": "CatBoost"}
        colors = ["#94a3b8", "#4f6b84", "#27a399", "#6976c6", "#d69a47", "#ad7295", "#668a70"]
        plt.rcParams.update({"font.family": "DejaVu Sans", "font.size": 10,
                             "axes.spines.right": False, "axes.spines.top": False})
        figure, axes = plt.subplots(2, 3, figsize=(13.5, 7.5), constrained_layout=True)
        for i, level in enumerate(["A", "B"]):
            rows = measured[(measured.level == level) & (measured.window == "all")]
            for j, (metric, title) in enumerate([("wape_pct", "WAPE (%)"), ("rmse", "RMSE"), ("mase_pooled", "MASE pooled")]):
                axis = axes[i, j]
                bars = axis.barh([names[n] for n in rows.model], rows[metric], color=colors[:len(rows)])
                axis.bar_label(bars, fmt="%.3f", padding=3, fontsize=9)
                axis.set_xlim(0, rows[metric].max() * 1.24)
                axis.invert_yaxis()
                axis.set_title(f"{level}: {title} — lower is better", fontsize=11)
                axis.grid(axis="x", alpha=.15)
                axis.set_axisbelow(True)
        figure.savefig(folder / "algorithm_comparison.png", dpi=160)
        plt.close(figure)
        monthly = pd.read_csv(folder / "monthly_metrics.csv")
        figure, axes = plt.subplots(2, 1, figsize=(11, 7), constrained_layout=True)
        for axis, level in zip(axes, ["A", "B"]):
            for index, (name, rows) in enumerate(monthly[monthly.level == level].groupby("model", sort=False)):
                rows = rows.sort_values("period")
                axis.plot(np.arange(len(rows)), rows.wape_pct, marker=".", label=names[name], color=colors[index], linewidth=1.5)
            periods = sorted(monthly.period.unique())
            axis.set_xticks(range(len(periods)), periods, rotation=30, ha="right")
            axis.set_title(f"Level {level} — monthly WAPE (%)")
            axis.grid(alpha=.15)
            axis.legend(ncol=3, frameon=False, fontsize=9)
        figure.savefig(folder / "monthly_stability.png", dpi=150)
        plt.close(figure)
        recursive = pd.read_csv(folder / "recursive_metrics.csv")
        figure, axis = plt.subplots(figsize=(10, 4.5), constrained_layout=True)
        selected = recursive[(recursive.level == "A") & (recursive.window == "all")]
        for index, (name, rows) in enumerate(selected.groupby("model", sort=False)):
            rows = rows.sort_values("horizon")
            axis.plot(rows.horizon, rows.wape_pct, marker="o", label=names[name], color=colors[index])
        axis.set_xticks([1, 2, 3], ["H1 (12 origins)", "H2 (11 origins)", "H3 (10 origins)"])
        axis.set_ylabel("WAPE (%) — disease group/month")
        axis.set_title("Recursive integer forecasts; different target windows by horizon")
        axis.grid(alpha=.15)
        axis.legend(ncol=3, frameon=False)
        figure.savefig(folder / "recursive_horizons.png", dpi=150)
        plt.close(figure)
    print("Measured figures written successfully")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-id", required=True)
    plot(parser.parse_args().run_id)
