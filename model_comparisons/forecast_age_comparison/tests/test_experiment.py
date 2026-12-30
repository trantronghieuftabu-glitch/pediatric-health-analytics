"""Small deterministic checks of data conservation, temporal isolation and metrics."""
import numpy as np
import pandas as pd
import pytest

from src.data import age_groups, completed_months, load_and_audit, valid_months
from src.features import FEATURES, make_features
from src.evaluation import baselines, common_target, disease_predictions, metrics


@pytest.mark.parametrize("months,old,new", [
    (0, "Dưới 1 tuổi", "Dưới 1 tuổi"), (11, "Dưới 1 tuổi", "Dưới 1 tuổi"),
    (12, "1-5 tuổi", "1-5 tuổi"), (60, "1-5 tuổi", "1-5 tuổi"),
    (61, "6-10 tuổi", "1-5 tuổi"), (65, "6-10 tuổi", "1-5 tuổi"),
    (69, "6-10 tuổi", "1-5 tuổi"), (71, "6-10 tuổi", "1-5 tuổi"),
    (72, "6-10 tuổi", "6-10 tuổi"), (120, "6-10 tuổi", "6-10 tuổi"),
    (121, "11-15 tuổi", "6-10 tuổi"), (131, "11-15 tuổi", "6-10 tuổi"),
    (132, "11-15 tuổi", "11-15 tuổi"), (180, "11-15 tuổi", "11-15 tuổi"),
    (181, "Trên 15 tuổi", "11-15 tuổi"), (191, "Trên 15 tuổi", "11-15 tuổi"),
    (192, "Trên 15 tuổi", "Trên 15 tuổi"), (np.nan, "Không rõ", "Không rõ"),
])
def test_explicit_age_boundaries(months, old, new):
    assert age_groups(pd.Series([months]), "old").iloc[0] == old
    assert age_groups(pd.Series([months]), "new").iloc[0] == new


def test_months_must_be_nonnegative_finite_integers_but_large_ages_are_retained():
    values, valid = valid_months(pd.Series([0, "71", -1, 1.5, None, "bad", np.inf, 832]))
    assert valid.tolist() == [True, True, False, False, False, False, False, True]
    assert values.iloc[-1] == 832


def test_calendar_age_does_not_use_fractional_years_and_rejects_future_birth():
    visit = pd.to_datetime(pd.Series(["2025-01-14", "2025-01-15", "2025-01-01", "2025-01-01"]))
    birth = pd.to_datetime(pd.Series(["2020-01-15", "2020-01-15", "2025-01-02", None]))
    result = completed_months(visit, birth)
    assert result.iloc[:2].tolist() == [59, 60]
    assert result.iloc[2:].isna().all()


def workbook_fixture(monkeypatch):
    raw = pd.DataFrame({
        "icdNV": ["G01", "G01*", "G01†", "NO_CODE", "G01", "G01", "G01"],
        "icdxuatvien": [None] * 7, "check_in_date": pd.to_datetime(["2025-01-15"] * 7),
        "date_of_birth": pd.to_datetime(["2020-01-15", "2024-01-15", "2025-02-01", None,
                                         "2024-03-15", "2025-02-01", "2020-01-15"]),
        "month": [12, None, -1, 24, 1.5, "bad", 192],
    })
    catalog = pd.DataFrame({"MAICD": ["G01", "G01*", "G01†"], "TENNHOMICD": ["A", "B", "C"]})
    monkeypatch.setattr(pd, "read_excel", lambda path, sheet_name, **kwargs: raw.copy() if sheet_name == "DS-BenhNhan" else catalog.copy())


def test_invalid_month_fallback_conflicts_unknowns_and_icd_identity(monkeypatch):
    workbook_fixture(monkeypatch)
    frame, audit, transitions, _ = load_and_audit("mock.xlsx")
    assert len(frame) == audit["raw_rows"] == transitions.to_numpy().sum() == 7
    assert audit["valid_excel_month"] == 3
    assert audit["fallback_to_dates"] == 2 and audit["new_unknown_age"] == 2
    assert audit["different_month"] == 2
    assert frame.iloc[:3].disease_target.tolist() == ["A", "B", "C"]
    assert frame.iloc[3].disease_target == "Không rõ nhóm bệnh"
    assert frame.iloc[0].new_age == "1-5 tuổi"  # valid Excel month wins conflict
    assert frame.iloc[-1].new_age == "Trên 15 tuổi"


def monthly_fixture():
    return pd.DataFrame([dict(period=f"2024-{month:02d}", disease_target="A", age_group="1-5 tuổi", case_count=month)
                         for month in range(1, 9)])


def test_future_counts_or_future_cohorts_cannot_change_training_features():
    monthly = monthly_fixture()
    periods = sorted(monthly.period.unique())
    before, _ = make_features(monthly, periods, "2024-05")
    modified = monthly.copy()
    modified.loc[modified.period > "2024-05", "case_count"] = 9999
    modified = pd.concat([modified, pd.DataFrame([dict(period="2024-08", disease_target="New disease",
                                                        age_group="6-10 tuổi", case_count=17)])], ignore_index=True)
    after, coverage = make_features(modified, periods, "2024-05")
    pd.testing.assert_frame_equal(before[before.period <= "2024-05"], after[after.period <= "2024-05"])
    assert coverage["cohort_combinations"] == 1 and coverage["unforecastable_future_encounters"] == 17
    june = before[before.period == "2024-06"].iloc[0]
    assert june.lag_1 == 5 and june.lag_5 == 1 and june.rolling_3 == 4
    assert "case_count" not in FEATURES


def test_missing_source_month_is_not_fabricated_as_zero():
    monthly = monthly_fixture()
    with pytest.raises(ValueError, match="Missing source months"):
        make_features(monthly[monthly.period != "2024-03"], [p for p in monthly.period if p != "2024-03"], "2024-05")


def test_common_disease_month_target_is_identical_when_age_membership_changes():
    frame = pd.DataFrame({"period": ["2024-01"] * 3, "disease_target": ["A", "A", "B"],
                          "old_age": ["1-5 tuổi", "6-10 tuổi", "6-10 tuổi"],
                          "new_age": ["1-5 tuổi", "1-5 tuổi", "6-10 tuổi"]})
    target = common_target(frame, ["2024-01"])
    assert target.actual.tolist() == [2, 1]
    index = pd.MultiIndex.from_frame(target[["period", "disease_target"]])
    predictions = frame[["period", "disease_target"]].iloc[:2]
    assert disease_predictions(predictions, np.array([.4, .6]), index).tolist() == [1, 0]
    # Actual for B is retained even when no model cohort can forecast B.
    assert metrics(target.actual, np.array([1, 0]))["actual_total"] == 3


def test_metric_definitions_and_zero_denominators():
    result = metrics([10, 20], [12, 18])
    assert result["mae"] == result["rmse"] == 2
    assert result["wape_pct"] == pytest.approx(100 * 4 / 30)
    assert result["r2"] == pytest.approx(.84)
    assert result["bias"] == 0
    assert metrics([0, 0], [1, 0])["wape_pct"] is None


def test_baselines_use_only_earlier_observations():
    periods = pd.period_range("2023-01", "2024-03", freq="M").astype(str)
    target = pd.DataFrame({"period": periods, "disease_target": "A", "actual": range(1, 16)})
    result = baselines(target)
    last = result.iloc[-1]
    assert last.naive_last_month == 14 and last.seasonal_naive_12 == 3 and last.mean_last_3 == 13


def test_reproduction_entrypoint_imports_without_running_experiment():
    from pathlib import Path
    import subprocess
    import sys

    entrypoint = Path(__file__).resolve().parents[1] / "run_experiment.py"
    result = subprocess.run([sys.executable, str(entrypoint), "--help"], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    assert "--run-id" in result.stdout


def test_windows_legacy_console_does_not_break_vietnamese_completion_log():
    import os
    from pathlib import Path
    import subprocess
    import sys

    folder = Path(__file__).resolve().parents[1]
    result = subprocess.run([sys.executable, "-c", "import run_experiment; print(chr(7885))"],
                            cwd=folder, capture_output=True,
                            env={**os.environ, "PYTHONIOENCODING": "cp1252", "PYTHONDONTWRITEBYTECODE": "1"})
    assert result.returncode == 0, result.stderr.decode("utf-8", errors="replace")
    assert result.stdout.decode("utf-8").strip() == chr(7885)
