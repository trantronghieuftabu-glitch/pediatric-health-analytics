"""Real spawn/IPC, strict weather ownership and unchanged builder semantics."""
from dataclasses import FrozenInstanceError, replace
from datetime import date, datetime, timedelta
from io import BytesIO
import json
import os
from pathlib import Path
import time

import numpy as np
import pytest

from app.services.weather_context_handoff import WeatherContextEnvelope, capture_weather_context, prepare_count_handoff
from app.services.weather_ai_count_shadow import BoundedCountShadow, ShadowJob
from app.services.weather_ai_features import WeatherFeatureBuilder

ROOT = Path(__file__).resolve().parents[2]
BUNDLE = ROOT / "weather_disease_ai_count_v2/runtime_bundle/count_v2"
ANCHOR = date(2024, 2, 29)


def hourly():
    start = datetime.combine(ANCHOR - timedelta(days=6), datetime.min.time())
    return {"time": [(start + timedelta(hours=i)).isoformat(timespec="minutes") for i in range(168)],
            **{key: [value] * 168 for key, value in [("temperature_2m", 28.), ("relative_humidity_2m", 75.), ("precipitation", 1.), ("rain", 1.), ("weather_code", 3.), ("wind_speed_10m", 5.), ("wind_gusts_10m", 8.)]}}


def envelope(values=None, **kwargs):
    return WeatherContextEnvelope.from_hourly(values or hourly(), anchor_date=ANCHOR, timezone="Asia/Ho_Chi_Minh",
        source_type="forecast_runtime", current_day_complete=False, provider="open_meteo_forecast", **kwargs)


def builder():
    manifest = json.loads((BUNDLE / "manifest.json").read_text(encoding="utf-8"))
    mappings = json.loads((BUNDLE / manifest["artifacts"]["category_mappings"]["path"]).read_text(encoding="utf-8"))
    return WeatherFeatureBuilder(manifest["feature_order"], mappings)


def until(predicate, seconds=8):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if predicate(): return
        time.sleep(.01)
    pytest.fail("Controlled worker did not reach expected state")


def fake_worker(pipe, _bundle, _manifest, _cpus):
    """Top-level spawn target. Failures driven only by synthetic test jobs."""
    pipe.send({"ready": True})
    if _bundle == "stall": time.sleep(5)
    while True:
        job = pipe.recv()
        if job is None: return
        if job.age_group == "CRASH": os._exit(7)
        if job.age_group == "HANG": time.sleep(5)
        if job.age_group == "SLOW": time.sleep(.3)
        pipe.send({"ok": True, "latency_ms": 1., "SHAP_calls": 0})


def worker(**overrides):
    opts = dict(bundle_dir=BUNDLE, manifest_sha256="test", enabled=True, sample_rate=1,
                timeout_seconds=1, startup_timeout_seconds=8, restart_cooldown_seconds=.05, _worker_target=fake_worker)
    opts.update(overrides)
    return BoundedCountShadow(**opts)


def job(age="1-5 tuổi"):
    return ShadowJob(envelope(), age, "Nam", ("1",), 5)


def test_envelope_immutable_and_full_coverage():
    original = hourly(); item = envelope(original)
    original["temperature_2m"][0] = -1000
    assert item.hourly_payload()["temperature_2m"][0] == 28
    with pytest.raises(FrozenInstanceError): item.provider = "spoof"
    assert item.validate_count()["hours_per_day"] == (24,) * 7
    assert item.validate_count()["expected_local_dates"][-1] == "2024-02-29"
    assert "temperature" not in repr(item)


@pytest.mark.parametrize("kind", ["missing_hour", "duplicate", "missing_day", "nan", "infinity", "aware", "dst_gap", "wrong_zone", "provenance", "observed_incomplete", "forecast_complete", "daily_claim", "anchor", "fields"])
def test_count_rejects_bad_envelopes_without_loading_models(kind):
    values = hourly(); item = envelope(values)
    if kind == "missing_hour": values = {key: column[:-1] for key, column in values.items()}
    if kind == "missing_day": values = {key: column[:-24] for key, column in values.items()}
    if kind == "duplicate": values["time"][-1] = values["time"][-2]
    if kind == "nan": values["rain"][5] = float("nan")
    if kind == "infinity": values["rain"][5] = float("inf")
    if kind == "aware": values["time"] = [value + "+07:00" for value in values["time"]]
    if kind == "dst_gap": values["time"][3] = values["time"][4]
    item = envelope(values)
    changes = {"wrong_zone": {"timezone": "America/New_York"}, "provenance": {"source_type": "observed_historical"},
        "observed_incomplete": {"source_type": "observed_historical", "provider": "observed_hourly_import"},
        "forecast_complete": {"current_day_complete": True}, "daily_claim": {"provider": "caller_declared_daily_aggregates"},
        "anchor": {"anchor_date": date(2024, 3, 1)}, "fields": {"hourly": item.hourly[:-1]}}
    item = replace(item, **changes.get(kind, {}))
    class MustNotLoad:
        def prepare_hourly(self, *args, **kwargs): pytest.fail("Invalid envelope reached model/builder")
    with pytest.raises(ValueError): prepare_count_handoff(MustNotLoad(), item, "1-5 tuổi", "Nam")


def test_observed_and_forecast_stay_distinct():
    forecast = envelope()
    observed = replace(forecast, source_type="observed_historical", provider="observed_hourly_import", current_day_complete=True)
    assert forecast.validate_count()["current_day_complete"] is False
    assert observed.validate_count()["source_type"] == "observed_historical"


@pytest.mark.parametrize("coverage", ["full", "missing_hour", "missing_field"])
def test_transport_capture_does_not_change_valid_v3(monkeypatch, coverage):
    values = hourly()
    if coverage == "missing_hour": values = {key: column[:-1] for key, column in values.items()}
    # Parent V3 now rejects incomplete/nonfinite hourly input before aggregation.
    if coverage == "missing_field": values["rain"][0] = float("nan")
    calls = []
    def fetch(*args, **kwargs): calls.append(1); return BytesIO(json.dumps({"hourly": values}).encode())
    monkeypatch.setattr("urllib.request.urlopen", fetch)
    b = builder()
    if coverage != "full":
        with capture_weather_context() as captured:
            with pytest.raises(ValueError):
                b.prepare("1-5 tuổi", "Nam", None, 10.8, 106.6, "Asia/Ho_Chi_Minh", ANCHOR)
        assert len(calls) == 1 and captured.envelope is None
        return
    normal = b.prepare("1-5 tuổi", "Nam", None, 10.8, 106.6, "Asia/Ho_Chi_Minh", ANCHOR)
    with capture_weather_context() as captured:
        actual = b.prepare("1-5 tuổi", "Nam", None, 10.8, 106.6, "Asia/Ho_Chi_Minh", ANCHOR)
    assert len(calls) == 2  # one transport per invocation, not two per consumer
    assert actual.raw == normal.raw and actual.weather_meta == normal.weather_meta
    np.testing.assert_array_equal(actual.encoded, normal.encoded)
    assert captured.envelope.validate_count()["hour_count"] == 168


def test_capture_failure_and_nested_context_are_isolated(monkeypatch):
    from app.services.weather_context_handoff import observe_forecast_hourly
    with capture_weather_context() as outer:
        observe_forecast_hourly(hourly(), ANCHOR, "Asia/Bangkok")
        with capture_weather_context() as inner:
            observe_forecast_hourly({}, ANCHOR, "Asia/Bangkok")
            assert inner.error == "HANDOFF_CAPTURE_INVALID"
        assert outer.envelope is not None
    observe_forecast_hourly({}, ANCHOR, "BAD")  # disabled/default no-op


def test_capture_does_not_leak_across_concurrent_request_contexts():
    from concurrent.futures import ThreadPoolExecutor
    from app.services.weather_context_handoff import observe_forecast_hourly
    def one(value):
        values=hourly();values["rain"]=[value]*168
        with capture_weather_context() as capture:
            observe_forecast_hourly(values,ANCHOR,"Asia/Ho_Chi_Minh")
            time.sleep(.001)
            return capture.envelope.hourly_payload()["rain"][0]
    with ThreadPoolExecutor(max_workers=4) as pool:
        assert list(pool.map(one,range(20)))==list(range(20))


def test_disabled_manager_never_spawns_or_loads():
    w = worker(enabled=False)
    assert not w.submit(job())
    assert w.process is None and w.thread is None
    w.close()


@pytest.mark.parametrize("rate,expected", [(0., 0), (.01, 1), (.05, 5), (.1, 10), (.25, 25), (1., 100)])
def test_sampling_is_enforced_before_queue_and_no_start(rate, expected):
    w = worker(sample_rate=rate)
    # Hold an existing supervisor placeholder; no process work is needed to
    # prove the sampling/bounded enqueue arithmetic.
    w.thread = object()
    for _ in range(100): w.submit(job())
    assert w.stats["sampled"] == expected
    assert w.stats["sampled_out"] == 100 - expected
    assert w.queue.qsize() <= 1
    assert w.stats["queue_dropped"] == max(0, expected - 1)


def test_queue_full_never_waits_for_native_work_and_shutdown():
    w = worker()
    try:
        w.submit(job("SLOW")); until(lambda: w.snapshot()["worker_alive"])
        for _ in range(20): w.submit(job("SLOW"))
        assert w.snapshot()["queue_dropped"] >= 18
        assert w.queue.qsize() <= 1
    finally: w.close()
    assert w.process is None and not w.thread.is_alive()


@pytest.mark.parametrize("fault,metric", [("CRASH", "worker_crashes"), ("HANG", "timeouts")])
def test_worker_crash_timeout_recovery_without_retry(fault, metric):
    w = worker(timeout_seconds=.1)
    try:
        w.submit(job(fault)); until(lambda: w.snapshot()[metric] == 1)
        assert w.snapshot()["failed"] == 1
        time.sleep(.07)
        w.submit(job()); until(lambda: w.snapshot()["completed"] == 1)
        assert w.snapshot()["restarts"] == 2
        assert w.snapshot()["failed"] == 1  # failed job never retried
        assert w.snapshot()["last"]["SHAP_calls"] == 0
    finally: w.close()


def test_unresponsive_ipc_peer_is_timed_out_and_closed():
    w = worker(bundle_dir="stall", timeout_seconds=.1)
    try:
        w.submit(job()); until(lambda: w.snapshot()["timeouts"] == 1)
    finally: w.close()
    assert w.process is None and not w.thread.is_alive()


@pytest.mark.parametrize("value", [float("nan"), float("inf"), 0, -1])
def test_deadlines_must_be_finite_positive(value):
    with pytest.raises(ValueError): worker(timeout_seconds=value)


def test_real_spawn_count_no_db_network_shap_and_same_output():
    from app.services.weather_ai_count_catalog import COUNT_POLICY_MANIFEST_SHA256
    from app.services.weather_ai_count_runtime import CountModelBundle
    from app.services.weather_ai_count_service import WeatherAICountService
    from app.services.weather_ai_count_shadow import count_shadow_worker
    w = worker(manifest_sha256=COUNT_POLICY_MANIFEST_SHA256, _worker_target=count_shadow_worker, timeout_seconds=15)
    try:
        w.submit(job()); until(lambda: w.snapshot()["completed"] == 1, 30)
        result = w.snapshot()["last"]
        assert result["model_count"] == 221 and result["coverage_valid"] and result["SHAP_calls"] == 0
        assert result["memory"]["pid"] != os.getpid()
        service = WeatherAICountService(CountModelBundle(BUNDLE, enabled=True, expected_manifest_sha256=COUNT_POLICY_MANIFEST_SHA256))
        context = prepare_count_handoff(service, envelope(), "1-5 tuổi", "Nam")
        direct = service.prepare_hourly("1-5 tuổi", "Nam", hourly(), anchor_date=ANCHOR, weather_context_source="forecast_runtime", current_day_complete=False)
        np.testing.assert_array_equal(context.features.encoded, direct.features.encoded)
        assert service.predict(context) == service.predict(direct)
        for prediction in service.bundle.rank_predictions(service.predict(context))[:5]:
            assert service.explain(prediction.disease_group_id,context)==service.explain(prediction.disease_group_id,direct)
    finally: w.close()
