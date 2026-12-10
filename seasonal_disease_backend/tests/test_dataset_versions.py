import pandas as pd
import pytest
from unittest.mock import Mock

from app.services.dataset_versions import feature_checksum
from app.services import forecast_service


def test_forecast_digest_is_stable_under_row_order_but_tracks_content():
    fields = ["period", "year", "month", "season", "disease_group", "age_group", "case_count"]
    original = pd.DataFrame([
        ("2026-01", 2026, 1, "Mùa khô", "Nhóm tổng hợp A", "0–11", 12),
        ("2026-02", 2026, 2, "Mùa khô", "Nhóm tổng hợp B", "12–71", 8),
    ], columns=fields)
    assert feature_checksum(original) == feature_checksum(original.iloc[::-1])
    changed = original.copy()
    changed["case_count"] = [11, 9]
    assert changed.case_count.sum() == original.case_count.sum()
    assert feature_checksum(changed) != feature_checksum(original)


def test_forecast_digest_does_not_use_nonfeature_metadata():
    monthly = pd.DataFrame([{
        "period": "2026-01", "year": 2026, "month": 1, "season": "Mùa khô",
        "disease_group": "Nhóm tổng hợp", "age_group": "0–11", "case_count": 12,
    }])
    assert feature_checksum(monthly) == feature_checksum(monthly.assign(source_file="renamed.xlsx", gender="Nam"))


def test_isolated_forecast_rechecks_source_version_before_writing(monkeypatch):
    db = Mock()
    checksum = "a" * 64

    def calculate(*args):
        db.rollback.assert_called_once()
        return 7, checksum, [], {}

    monkeypatch.setattr(forecast_service, "compute_forecast", calculate)
    recheck = Mock(return_value=8)
    monkeypatch.setattr(forecast_service, "require_dataset_checksum", recheck)
    write = Mock()
    monkeypatch.setattr(forecast_service, "store_forecast_run", write)

    with pytest.raises(ValueError):
        forecast_service.run_forecast(db, isolated_compute=True)

    recheck.assert_called_once_with(db, checksum)
    write.assert_not_called()
    db.commit.assert_not_called()
