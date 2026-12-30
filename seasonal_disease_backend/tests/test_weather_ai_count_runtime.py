"""5A/5B: real locked-model parity and fail-closed internal capability tests."""
from dataclasses import asdict, replace
from datetime import date
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import textwrap

import lightgbm as lgb
import numpy as np
import pandas as pd
import pytest

from app.services.weather_ai_count_runtime import CountModelBundle, CountRuntimeError
from app.services.weather_ai_count_service import WeatherAICountService
from app.services.weather_ai_features import WeatherFeatureBuilder
from app.services.weather_ai_runtime import sha256_file

ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / "weather_disease_ai_count_v2"
BUNDLE = WORK / "runtime_bundle/count_v2"


@pytest.fixture(scope="module")
def count_bundle():
    bundle = CountModelBundle(BUNDLE, enabled=True, expected_manifest_sha256=sha256_file(BUNDLE / "manifest.json"))
    bundle.load()
    return bundle


@pytest.fixture(scope="module")
def count_data():
    return {
        "contexts": pd.read_csv(WORK / "data/processed/contexts.csv.gz", parse_dates=["anchor_date"]),
        "daily": pd.read_csv(WORK / "data/interim/daily_weather.csv.gz", parse_dates=["date"]),
        "manifest": json.loads((WORK / "models/final_221/manifest.json").read_text(encoding="utf-8")),
    }


def prepare(service, data, row, **overrides):
    anchor = pd.Timestamp(row.anchor_date)
    daily = data["daily"]
    selected = daily[(daily.date >= anchor-pd.Timedelta(days=6)) & (daily.date <= anchor)]
    rows = selected.assign(date=selected.date.dt.strftime("%Y-%m-%d")).to_dict("records")
    options = dict(anchor_date=anchor.date(), weather_context_source="observed_historical", current_day_complete=True)
    options.update(overrides)
    return service.prepare_daily(row.age_group, row.gender, rows, **options)


@pytest.fixture
def sample_context(count_bundle, count_data):
    row = count_data["contexts"].query("anchor_date == '2024-02-29'").iloc[0]
    return prepare(WeatherAICountService(count_bundle), count_data, row)


@pytest.fixture
def modified_bundle(tmp_path):
    target = tmp_path / "release"
    def copy(src, dst):
        if str(src).endswith(".txt"):
            try:
                os.link(src, dst)  # Read-only model fixture. Never write linked bytes.
            except OSError as exc:
                if getattr(exc, "winerror", None) != 17 and exc.errno != 18:
                    raise
                shutil.copy2(src, dst)  # pytest's default temp may be on another drive.
        else:
            shutil.copy2(src, dst)
    shutil.copytree(BUNDLE, target, copy_function=copy)
    return target


def write_manifest(target, transform):
    path = target / "manifest.json"
    manifest = json.loads(path.read_text(encoding="utf-8"))
    transform(manifest)
    path.write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")
    return manifest


def reject(target, code=None):
    bundle = CountModelBundle(target, enabled=True, expected_manifest_sha256=sha256_file(target / "manifest.json"))
    with pytest.raises(CountRuntimeError) as exc:
        bundle.load()
    assert not bundle.loaded and not bundle._models
    if code:
        assert exc.value.code == code


def test_T5A01_exact_221_association_hash_name_order_native_features(count_bundle, count_data):
    source = count_data["manifest"]
    release = json.loads((BUNDLE / "manifest.json").read_text(encoding="utf-8"))
    assert count_bundle.disease_order == tuple(source["disease_ids"])
    assert len(set(count_bundle.disease_order)) == len(count_bundle._models) == 221
    assert count_bundle.feature_order == tuple(source["feature_order"])
    for original, entry in zip(source["models"], release["models"]):
        identifier = entry["disease_group_id"]
        assert identifier == original["disease_group_id"]
        assert entry["disease_name"] == original["disease_group_name"]
        assert sha256_file(BUNDLE / entry["model_path"]) == original["model_sha256"] == entry["sha256"]
        assert count_bundle._models[identifier].feature_name() == source["feature_order"]
        assert count_bundle._models[identifier].dump_model()["objective"].split()[0] == "poisson"
    assert sum(m["support"]["support_group"] == "very_low_support" for m in release["models"]) == 31


def test_T5A02_disabled_and_missing_are_lazy(tmp_path):
    value = CountModelBundle(tmp_path / "absent")
    service = WeatherAICountService(value)
    assert service.bundle is value and not value.loaded
    with pytest.raises(CountRuntimeError, match="COUNT_DISABLED"):
        value.load()
    with pytest.raises(CountRuntimeError, match="COUNT_BUNDLE_MISSING"):
        CountModelBundle(tmp_path / "absent", enabled=True).load()


def test_T5A02_manifest_requires_external_release_pin():
    with pytest.raises(CountRuntimeError, match="COUNT_TRUST_ANCHOR_REQUIRED"):
        CountModelBundle(BUNDLE, enabled=True).load()


def test_T5A02_malformed_manifest(modified_bundle):
    (modified_bundle / "manifest.json").write_text("{", encoding="utf-8")
    reject(modified_bundle, "COUNT_MANIFEST_MALFORMED")


def test_T5A02_pin_detects_manifest_reassignment(modified_bundle):
    pin = sha256_file(BUNDLE / "manifest.json")
    write_manifest(modified_bundle, lambda m: m["models"][0].update(disease_name="Wrong disease"))
    with pytest.raises(CountRuntimeError, match="COUNT_MANIFEST_HASH_MISMATCH"):
        CountModelBundle(modified_bundle, enabled=True, expected_manifest_sha256=pin).load()


@pytest.mark.parametrize("change", ["duplicate", "unexpected", "wrong_name", "wrong_file_association", "wrong_model_sha", "feature_order", "objective"])
def test_T5A02_T5A03_descriptor_failures(modified_bundle, change):
    def mutate(m):
        if change == "duplicate": m["disease_order"][0] = m["disease_order"][1]
        if change == "unexpected": m["disease_order"][0] = m["models"][0]["disease_group_id"] = "999999"
        if change == "wrong_name": m["models"][0]["disease_name"] = "Wrong disease"
        if change == "wrong_file_association": m["models"][0]["model_path"] = m["models"][1]["model_path"]
        if change == "wrong_model_sha": m["models"][0]["sha256"] = "0" * 64
        if change == "feature_order": m["feature_order"] = list(reversed(m["feature_order"]))
        if change == "objective": m["objective"] = "binary"
    write_manifest(modified_bundle, mutate)
    reject(modified_bundle)


@pytest.mark.parametrize("relative", ["../outside.json", "/outside.json", "C:/private.json", "models\\bad.json", "models/../bad.json", "./bad.json"])
def test_T5A02_path_traversal_rejected(modified_bundle, relative):
    write_manifest(modified_bundle, lambda m: m["artifacts"]["feature_schema"].update(path=relative))
    reject(modified_bundle, "COUNT_PATH_INVALID")


@pytest.mark.parametrize("failure", ["missing_model", "model_hash", "schema_hash", "extra_model"])
def test_T5A02_T5A03_artifact_failures(modified_bundle, failure):
    model = modified_bundle / "models/disease_001.txt"
    if failure == "missing_model": model.unlink()
    if failure == "model_hash":
        model.unlink()  # Detach hard link first; source artifact must remain immutable.
        model.write_bytes(b"corrupt fixture")
    if failure == "schema_hash":
        with (modified_bundle / "feature_schema.json").open("a", encoding="utf-8") as f: f.write(" ")
    if failure == "extra_model": (modified_bundle / "models/unexpected.txt").write_text("fixture")
    reject(modified_bundle)


@pytest.mark.parametrize("failure", ["features", "objective"])
def test_T5A03_native_contract_rejected(modified_bundle, monkeypatch, failure):
    original = lgb.Booster
    class NativeProxy:
        def __init__(self, **kwargs): self.original = original(**kwargs)
        def __getattr__(self, name): return getattr(self.original, name)
        @property
        def params(self):
            value = dict(self.original.params)
            if failure == "objective": value["objective"] = "binary"
            return value
        def feature_name(self): return list(reversed(self.original.feature_name())) if failure == "features" else self.original.feature_name()
        def dump_model(self):
            value = self.original.dump_model()
            if failure == "objective": value["objective"] = "binary"
            return value
    monkeypatch.setattr(lgb, "Booster", NativeProxy)
    reject(modified_bundle, "COUNT_NATIVE_FEATURE_MISMATCH" if failure == "features" else "COUNT_OBJECTIVE_MISMATCH")


@pytest.mark.parametrize("failure", ["nan", "inf", "negative", "link", "shap_shape", "shap_nan", "shap_sum"])
def test_T5A04_T5B04_bad_native_outputs_fail(count_bundle, sample_context, monkeypatch, failure):
    identifier = count_bundle.disease_order[0]
    model = count_bundle._models[identifier]
    class BadOutput:
        def predict(self, frame, **kwargs):
            if kwargs.get("pred_contrib"):
                if failure == "shap_shape": return np.zeros((1, 45))
                if failure == "shap_nan": return np.full((1, 46), np.nan)
                if failure == "shap_sum": return np.full((1, 46), 999.)
            if not kwargs.get("raw_score") and not kwargs.get("pred_contrib"):
                if failure == "nan": return np.array([np.nan])
                if failure == "inf": return np.array([np.inf])
                if failure == "negative": return np.array([-1.])
                if failure == "link": return model.predict(frame, **kwargs) + 10
            return model.predict(frame, **kwargs)
    monkeypatch.setitem(count_bundle._models, identifier, BadOutput())
    with pytest.raises(CountRuntimeError):
        if failure.startswith("shap_"): count_bundle.explain(identifier, sample_context.features)
        else: count_bundle.predict_counts(sample_context.features)


def test_T5A04_prediction_and_T5B04_shap_parity_all_supports(count_bundle, count_data):
    service = WeatherAICountService(count_bundle)
    offline = [lgb.Booster(model_str=(WORK / "models/final_221" / e["model_path"]).read_text(encoding="utf-8")) for e in count_data["manifest"]["models"]]
    rows = count_data["contexts"].query("anchor_date in ['2023-12-31','2024-02-29','2024-08-12']")
    for row in rows.itertuples(index=False):
        context = prepare(service, count_data, row)
        predictions = service.predict(context)
        assert len(predictions) == 221
        reference = np.array([m.predict(context.features.encoded, num_threads=4)[0] for m in offline])
        actual = np.array([p.estimated_count_h14 for p in predictions])
        raw = np.array([p.raw_log_count for p in predictions])
        np.testing.assert_allclose(actual, reference, rtol=0, atol=1e-12)
        np.testing.assert_allclose(np.exp(raw), actual, rtol=1e-9, atol=1e-12)
        assert (actual >= 0).all() and np.isfinite(actual).all()
        assert all("ranking_score" not in asdict(p) and "probability" not in asdict(p) for p in predictions)
    # TRAIN-support representatives, with raw45 retained and no encounter increments.
    by_group = {}
    for e in count_data["manifest"]["models"]: by_group.setdefault(e["support_group"], e["disease_group_id"])
    for identifier in by_group.values():
        result = service.explain(identifier, context)
        assert len(result.factors) == 45 and tuple(f.feature_name for f in result.factors) == count_bundle.feature_order
        assert result.base_raw_log_count + sum(f.contribution_raw_log_count for f in result.factors) == pytest.approx(result.raw_log_count, abs=1e-6)
        assert np.exp(result.raw_log_count) == pytest.approx(result.estimated_count_h14, rel=1e-9)


def test_T5B04_ranking_keeps221_stable_ties(count_bundle, sample_context):
    rows = count_bundle.predict_counts(sample_context.features)
    tied = tuple(replace(r, estimated_count_h14=1., raw_log_count=0.) for r in rows)
    assert count_bundle.rank_predictions(tied) == tied
    ranked = count_bundle.rank_predictions(rows)
    assert len(ranked) == 221
    assert [r.estimated_count_h14 for r in ranked] == sorted((r.estimated_count_h14 for r in rows), reverse=True)
    with pytest.raises(CountRuntimeError): count_bundle.rank_predictions(rows[:20])


def test_T5A01_bundle_relocation_without_research_paths(modified_bundle, count_bundle, sample_context, monkeypatch):
    original_open = Path.open
    def no_research_files(self, *args, **kwargs):
        if self.resolve().is_relative_to(WORK) and not self.resolve().is_relative_to(modified_bundle):
            raise AssertionError("Research dependency during relocated runtime")
        return original_open(self, *args, **kwargs)
    pin = sha256_file(modified_bundle / "manifest.json")
    monkeypatch.setattr(Path, "open", no_research_files)
    relocated = CountModelBundle(modified_bundle, enabled=True, expected_manifest_sha256=pin)
    rows = relocated.predict_counts(sample_context.features)
    assert len(rows) == 221
    assert rows[0].disease_group_id == count_bundle.disease_order[0]


@pytest.mark.parametrize("day", ["2023-12-31", "2024-01-01", "2024-02-29", "2024-04-30", "2024-05-01", "2024-08-12"])
def test_T5B01_exact45_daily_runtime_feature_parity(count_bundle, count_data, day):
    service = WeatherAICountService(count_bundle)
    assert type(service._builder()) is WeatherFeatureBuilder
    rows = count_data["contexts"].query("anchor_date == @day")
    assert len(rows) == 12
    for row in rows.itertuples(index=False):
        context = prepare(service, count_data, row)
        expected = [count_bundle.category_mappings[f][getattr(row, f)] if f in count_bundle.category_mappings else float(getattr(row, f)) for f in count_bundle.feature_order]
        np.testing.assert_allclose(context.features.encoded.iloc[0].to_numpy(dtype=float), expected, rtol=0, atol=1e-12)
        assert context.weather.history_days_available == 7


@pytest.mark.parametrize("failure", ["no_D", "missing_past", "duplicate", "nan", "inf", "future_day"])
def test_T5B02_daily_continuity_finite_failures(count_bundle, count_data, failure):
    service = WeatherAICountService(count_bundle)
    anchor = pd.Timestamp("2024-02-29")
    daily = count_data["daily"]
    selected = daily[(daily.date >= anchor-pd.Timedelta(days=6)) & (daily.date <= anchor)]
    rows = selected.assign(date=selected.date.dt.strftime("%Y-%m-%d")).to_dict("records")
    if failure == "no_D": rows = rows[:-1]
    if failure == "missing_past": rows = [r for i,r in enumerate(rows) if i != 3]
    if failure == "duplicate": rows = rows + [rows[0]]
    if failure == "nan": rows[0]["humidity_mean_daily"] = np.nan
    if failure == "inf": rows[0]["humidity_mean_daily"] = np.inf
    if failure == "future_day": rows += [{**rows[-1], "date": "2024-03-01"}]
    with pytest.raises(ValueError):
        service.prepare_daily("1-5 tuổi", "Nam", rows, anchor_date=anchor.date(), weather_context_source="observed_historical", current_day_complete=True)


def test_T5B03_observed_and_forecast_provenance_are_not_equivalence_claims(count_bundle, count_data):
    service = WeatherAICountService(count_bundle)
    row = count_data["contexts"].query("anchor_date == '2024-02-29'").iloc[0]
    observed = prepare(service, count_data, row)
    forecast = prepare(service, count_data, row, weather_context_source="forecast_runtime", current_day_complete=False)
    np.testing.assert_array_equal(observed.features.encoded, forecast.features.encoded)
    assert observed.weather.weather_context_source != forecast.weather.weather_context_source
    assert observed.weather.current_day_complete is True and forecast.weather.current_day_complete is False
    assert observed.weather.coverage_verification == "caller_declared_daily_aggregates"
    with pytest.raises(ValueError): prepare(service, count_data, row, weather_context_source="forecast_runtime", current_day_complete=True)
    with pytest.raises(ValueError): prepare(service, count_data, row, current_day_complete=False)


@pytest.fixture(scope="module")
def count_hourly():
    values = pd.read_csv(WORK / "data/raw/weather/weather_hcm_history.csv", skiprows=3)
    assert any("km/h" in c for c in values.columns) and any("mm" in c for c in values.columns)
    values.columns = [c.split(" (")[0] for c in values.columns]
    times = pd.to_datetime(values.time)
    values = values[(times >= pd.Timestamp("2024-02-23")) & (times < pd.Timestamp("2024-03-01"))]
    return {c: values[c].tolist() for c in values}


def test_T5B01_hourly_mode_units_rain_rounding_parity(count_bundle, count_data, count_hourly):
    service = WeatherAICountService(count_bundle)
    result = service.prepare_hourly("1-5 tuổi", "Nữ", count_hourly, anchor_date=date(2024, 2, 29), weather_context_source="observed_historical", current_day_complete=True)
    row = count_data["contexts"].query("anchor_date == '2024-02-29' and age_group == '1-5 tuổi' and gender == 'Nữ'").iloc[0]
    expected = [count_bundle.category_mappings[f][row[f]] if f in count_bundle.category_mappings else row[f] for f in count_bundle.feature_order]
    np.testing.assert_allclose(result.features.encoded.iloc[0].to_numpy(dtype=float), expected, rtol=0, atol=1e-12)
    assert result.weather.coverage_verification == "complete_hourly_window"
    assert result.weather.current_day_complete is True
    forecast = service.prepare_hourly("1-5 tuổi", "Nữ", count_hourly, anchor_date=date(2024, 2, 29), weather_context_source="forecast_runtime", current_day_complete=False)
    assert forecast.weather.current_day_complete is False


@pytest.mark.parametrize("failure", ["missing_hour", "duplicate_hour", "nan", "inf", "missing_field", "invalid_time"])
def test_T5B02_hourly_coverage_and_nonfinite_rejected(count_bundle, count_hourly, failure):
    hourly = {k:list(v) for k,v in count_hourly.items()}
    if failure == "missing_hour": hourly = {k:v[:-1] for k,v in hourly.items()}
    if failure == "duplicate_hour": hourly = {k:v+[v[-1]] for k,v in hourly.items()}
    if failure == "nan": hourly["temperature_2m"][0] = np.nan
    if failure == "inf": hourly["rain"][0] = np.inf
    if failure == "missing_field": del hourly["rain"]
    if failure == "invalid_time": hourly["time"][0] = "not-a-time"
    with pytest.raises(ValueError):
        WeatherAICountService(count_bundle).prepare_hourly("1-5 tuổi", "Nữ", hourly, anchor_date=date(2024, 2, 29), weather_context_source="observed_historical", current_day_complete=True)


@pytest.mark.parametrize("failure", ["wrong_order", "nan", "inf", "category_code", "raw_category"])
def test_T5B02_T5B05_prepared_frame_contract(count_bundle, sample_context, failure):
    frame = sample_context.features.encoded.copy()
    raw = dict(sample_context.features.raw)
    if failure == "wrong_order": frame = frame[list(reversed(frame.columns))]
    if failure == "nan": frame.iloc[0, 10] = np.nan
    if failure == "inf": frame.iloc[0, 10] = np.inf
    if failure == "category_code": frame.iloc[0, 0] = 999
    if failure == "raw_category": raw["gender"] = "invalid"
    prepared = replace(sample_context.features, encoded=frame, raw=raw)
    with pytest.raises(CountRuntimeError): count_bundle.predict_counts(prepared)


@pytest.mark.parametrize("options", [{"age_group": "invalid"}, {"gender": "invalid"}, {"latitude": 91., "longitude": 106.}, {"latitude": 10., "longitude": np.nan}, {"latitude": 10.}, {"timezone": "UTC"}, {"weather_context_source": "unknown"}])
def test_T5B05_invalid_internal_context(count_bundle, count_data, options):
    service = WeatherAICountService(count_bundle)
    row = count_data["contexts"].query("anchor_date == '2024-02-29'").iloc[0]
    age, gender = options.get("age_group", row.age_group), options.get("gender", row.gender)
    row = row.copy(); row["age_group"] = age; row["gender"] = gender
    with pytest.raises(ValueError): prepare(service, count_data, row, **{k:v for k,v in options.items() if k not in {"age_group", "gender"}})


def test_T5A05_app_import_and_stubbed_lifecycle_independent_of_count_files(tmp_path):
    code = textwrap.dedent('''
        import asyncio, contextlib, json, sqlite3, socket
        import sqlite3.dbapi2
        def forbidden(*args, **kwargs): raise AssertionError('No network/real DB allowed')
        original_connect, original_connect_ex = socket.socket.connect, socket.socket.connect_ex
        def local_ipc_connect(self, address):
            if isinstance(address, tuple) and address[0] in {'127.0.0.1', '::1'}:
                return original_connect(self, address)
            return forbidden()
        def local_ipc_connect_ex(self, address):
            if isinstance(address, tuple) and address[0] in {'127.0.0.1', '::1'}:
                return original_connect_ex(self, address)
            return forbidden()
        socket.socket.connect, socket.socket.connect_ex = local_ipc_connect, local_ipc_connect_ex
        sqlite3.connect = sqlite3.dbapi2.connect = forbidden
        from app.services.weather_ai_count_runtime import CountModelBundle
        CountModelBundle.load = forbidden
        import app.main as main
        main.Base.metadata.create_all = lambda **kwargs: None
        for name in list(vars(main)):
            if name.startswith('upgrade_') or name in {'ensure_area_schema','seed_default_areas','recover_interrupted_auto_medical_knowledge_jobs'}:
                setattr(main, name, lambda *args, **kwargs: None)
        @contextlib.contextmanager
        def session(): yield object()
        main.SessionLocal = session
        async def worker(stop): await stop.wait()
        main.run_auto_medical_knowledge_worker = main.run_reference_discovery_worker = worker
        async def smoke():
            async with main.lifespan(main.app):
                paths = list(main.app.openapi()['paths'])  # Includes FastAPI's nested included routers.
                assert '/api/public/parent-risk' in paths
                assert '/api/public/parent-count-v2' in paths
                from app import config
                from fastapi.testclient import TestClient
                assert config.WEATHER_AI_COUNT_V2_PARENT_ENABLED is False
                client = TestClient(main.app)
                retired = client.post('/api/public/parent-risk', json={'age_group':'1-5 tuổi','gender':'Nam'})
                assert retired.status_code == 410
                assert retired.json()['detail']['code'] == 'PARENT_V3_RETIRED'
                response = client.post('/api/public/parent-count-v2', json={})
                assert response.status_code == 404
                assert response.json()['detail']['code'] == 'COUNT_PARENT_V2_DISABLED'
        asyncio.run(smoke())
        print(json.dumps({'import':'PASS','lifecycle_with_DB_workers_stubbed':'PASS','V3_public_retired':True,'Count_load_calls':0,'Count_public_routes_enabled':0}))
    ''')
    env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1", PYTHONUTF8="1", WEATHER_AI_COUNT_V2_PARENT_ENABLED="false", WEATHER_AI_COUNT_V2_BUNDLE_DIR=str(tmp_path / "missing"))
    result = subprocess.run([sys.executable, "-c", code], cwd=ROOT / "seasonal_disease_backend", env=env, capture_output=True, text=True, encoding="utf-8")
    assert result.returncode == 0, result.stderr
    assert '"Count_load_calls": 0' in result.stdout
