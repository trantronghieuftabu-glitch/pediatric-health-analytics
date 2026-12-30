"""Opt-in bounded shadow process. Not registered in application startup/routes.

Only internal immutable weather envelopes cross the process boundary. No DB,
provider, SHAP, reference/discovery or Parent response path in the child. A single
supervisor thread owns IPC/start/stop; request threads only sample + put_nowait.
"""
from dataclasses import dataclass, field
import multiprocessing as mp
import math
import os
from pathlib import Path
import queue
import threading
import time

from app.services.weather_context_handoff import WeatherContextEnvelope


@dataclass(frozen=True, slots=True, repr=False)
class ShadowJob:
    weather: WeatherContextEnvelope = field(repr=False)
    age_group: str
    gender: str
    v3_top_ids: tuple[str, ...] = ()
    top_k: int = 5


def set_process_affinity(cpu_ids):
    """Optional deployment-specific process affinity; never changes model threads."""
    if cpu_ids is None:
        return
    if not cpu_ids or any(type(i) is not int or i < 0 or i >= min(os.cpu_count() or 1, 64) for i in cpu_ids):
        raise ValueError("SHADOW_AFFINITY_INVALID")
    if os.name == "nt":
        import ctypes
        from ctypes import wintypes
        current = ctypes.windll.kernel32.GetCurrentProcess
        current.restype = wintypes.HANDLE
        apply = ctypes.windll.kernel32.SetProcessAffinityMask
        apply.argtypes = [wintypes.HANDLE, ctypes.c_size_t]
        apply.restype = wintypes.BOOL
        if not apply(current(), sum(1 << i for i in set(cpu_ids))):
            raise OSError("SHADOW_AFFINITY_UNAVAILABLE")
    else:
        os.sched_setaffinity(0, cpu_ids)


def process_memory():
    if os.name != "nt":
        return {"pid": os.getpid(), "measured": False}
    import ctypes
    from ctypes import wintypes
    class Counters(ctypes.Structure):
        _fields_ = [("cb", wintypes.DWORD), ("faults", wintypes.DWORD)] + [(name, ctypes.c_size_t) for name in ("peak", "rss", "peak_paged", "paged", "peak_nonpaged", "nonpaged", "pagefile", "peak_pagefile", "private")]
    info = Counters(); info.cb = ctypes.sizeof(info)
    current = ctypes.windll.kernel32.GetCurrentProcess; current.restype = wintypes.HANDLE
    query = ctypes.windll.psapi.GetProcessMemoryInfo
    query.argtypes = [wintypes.HANDLE, ctypes.c_void_p, wintypes.DWORD]
    query.restype = wintypes.BOOL
    if not query(current(), ctypes.byref(info), info.cb):
        return {"pid": os.getpid(), "measured": False}
    return {"pid": os.getpid(), "rss_bytes": info.rss, "private_bytes": info.private, "peak_rss_bytes": info.peak}


def count_shadow_worker(connection, bundle_dir, manifest_sha256, cpu_ids):
    """Windows spawn target: heavy imports/model load confined to child."""
    # Set only inside the owned child, before importing numeric libraries.
    # Native model.predict still explicitly uses the locked num_threads=4.
    thread_environment = {"OMP_NUM_THREADS": "4", "OPENBLAS_NUM_THREADS": "1", "MKL_NUM_THREADS": "1", "NUMEXPR_NUM_THREADS": "1"}
    os.environ.update(thread_environment)
    set_process_affinity(cpu_ids)
    # This worker never needs network/database/training. Fail closed locally.
    import socket
    import sqlite3
    import sqlite3.dbapi2
    blocked = {"network": 0, "database": 0, "training": 0}
    def forbidden(kind):
        def reject(*args, **kwargs):
            blocked[kind] += 1
            raise RuntimeError("SHADOW_SIDE_EFFECT_FORBIDDEN")
        return reject
    socket.socket.connect = socket.socket.connect_ex = forbidden("network")
    sqlite3.connect = sqlite3.dbapi2.connect = forbidden("database")
    import lightgbm as lgb
    lgb.train = lgb.engine.train = lgb.LGBMModel.fit = lgb.Booster.refit = lgb.Booster.update = forbidden("training")
    from app.services.weather_ai_count_runtime import CountModelBundle
    from app.services.weather_ai_count_service import WeatherAICountService
    from app.services.weather_context_handoff import prepare_count_handoff
    service = WeatherAICountService(CountModelBundle(Path(bundle_dir), enabled=True, expected_manifest_sha256=manifest_sha256))
    connection.send({"ready": True, "memory": process_memory(), "loaded": False, "thread_environment": thread_environment})
    try:
        while True:
            job = connection.recv()
            if job is None:
                return
            started = time.perf_counter()
            try:
                context = prepare_count_handoff(service, job.weather, job.age_group, job.gender)
                predictions = service.predict(context)  # all221, manifest order
                selected = service.bundle.rank_predictions(predictions)[:job.top_k]
                ids = tuple(p.disease_group_id for p in selected)
                common = set(ids) & set(job.v3_top_ids)
                provenance = predictions[0].provenance
                result = {"ok": True, "model_count": len(predictions), "coverage_valid": True,
                    "manifest_sha256": provenance.manifest_sha256, "schema_sha256": provenance.feature_schema_sha256,
                    "rule_sha256": provenance.phase3_ranking_rule_lock_sha256,
                    "overlap": len(common), "ordinal_difference": sum(abs(ids.index(k) - job.v3_top_ids.index(k)) for k in common),
                    "v3_top1_present": int(bool(job.v3_top_ids) and job.v3_top_ids[0] in ids)}
            except Exception:
                result = {"ok": False, "code": "COUNT_SHADOW_REJECTED"}
            # No exception bodies, payload, demographic values or prediction rows.
            result.update(latency_ms=1000 * (time.perf_counter() - started), memory=process_memory(), SHAP_calls=0, blocked_side_effects=dict(blocked))
            connection.send(result)
    finally:
        connection.close()


class BoundedCountShadow:
    def __init__(self, *, bundle_dir, manifest_sha256, enabled=False, sample_rate=0., max_pending=1,
                 timeout_seconds=10., startup_timeout_seconds=30., restart_cooldown_seconds=5.,
                 cpu_ids=None, _worker_target=count_shadow_worker):
        if not 0 <= sample_rate <= 1 or type(max_pending) is not int or not 1 <= max_pending <= 8:
            raise ValueError("SHADOW_BOUNDS_INVALID")
        if any(not math.isfinite(value) or value <= 0 for value in (timeout_seconds, startup_timeout_seconds, restart_cooldown_seconds)):
            raise ValueError("SHADOW_TIMEOUT_INVALID")
        self.enabled, self.sample_rate = enabled is True, sample_rate
        self.queue = queue.Queue(maxsize=max_pending)
        self.timeout, self.startup_timeout, self.cooldown = timeout_seconds, startup_timeout_seconds, restart_cooldown_seconds
        self.options = (str(bundle_dir), manifest_sha256, cpu_ids)
        self.target = _worker_target
        self.stop = threading.Event(); self.lock = threading.Lock()
        self.thread = None; self.process = None; self.pipe = None
        self.next_restart = 0.; self.credit = 0.
        self.stats = dict(considered=0, sampled=0, sampled_out=0, queue_dropped=0, unavailable_dropped=0,
                          completed=0, failed=0, timeouts=0, restarts=0, worker_crashes=0, shutdown_dropped=0)
        self.last = {}; self.ready = {}; self.latencies = []

    def submit(self, job):
        if not self.enabled or self.stop.is_set():
            return False
        if not isinstance(job, ShadowJob) or not isinstance(job.weather, WeatherContextEnvelope) or not 1 <= job.top_k <= 20 or len(job.v3_top_ids) > 20:
            return False
        with self.lock:
            self.stats["considered"] += 1
            self.credit += self.sample_rate
            if self.credit < 1 - 1e-12:
                self.stats["sampled_out"] += 1
                return False
            self.credit = max(0., self.credit - 1)
            self.stats["sampled"] += 1
            if time.monotonic() < self.next_restart:
                self.stats["unavailable_dropped"] += 1
                return False
            try:
                self.queue.put_nowait(job)
            except queue.Full:
                self.stats["queue_dropped"] += 1
                return False
            if self.thread is None:
                self.thread = threading.Thread(target=self._run, name="count-shadow-supervisor", daemon=True)
                self.thread.start()
            return True

    def _dispose_worker(self):
        if self.process is not None:
            if self.process.is_alive():
                self.process.terminate()
            self.process.join(timeout=2)
            self.process.close()
        if self.pipe is not None:
            self.pipe.close()
        self.process = self.pipe = None

    def _receive(self, deadline):
        while not self.stop.is_set():
            if self.pipe.poll(.02):
                return self.pipe.recv()
            if not self.process.is_alive():
                raise EOFError()
            if time.monotonic() >= deadline:
                raise TimeoutError()
        raise InterruptedError()

    def _send(self, job, deadline):
        # A live-but-unresponsive peer must not strand the supervisor in a
        # blocking OS pipe write. The same deadline also covers IPC delivery.
        pipe = self.pipe
        done = threading.Event(); failures = []
        def send():
            try: pipe.send(job)
            except Exception: failures.append(True)
            finally: done.set()
        sender = threading.Thread(target=send, name="count-shadow-ipc", daemon=True)
        sender.start()
        while not done.wait(.01):
            if self.stop.is_set(): raise InterruptedError()
            if time.monotonic() >= deadline: raise TimeoutError()
        if failures: raise BrokenPipeError()

    def _ensure_worker(self):
        if self.process is not None and self.process.is_alive():
            return
        self._dispose_worker()
        context = mp.get_context("spawn")  # no fork of loaded LightGBM/OpenMP
        self.pipe, child = context.Pipe(duplex=True)
        self.process = context.Process(target=self.target, args=(child, *self.options), daemon=True)
        started = time.perf_counter()
        self.process.start(); child.close()
        ready = self._receive(time.monotonic() + self.startup_timeout)
        if not ready.get("ready"):
            raise RuntimeError("SHADOW_START_FAILED")
        with self.lock:
            self.stats["restarts"] += 1
            self.last = ready
            self.ready = {**ready, "startup_ms": 1000 * (time.perf_counter() - started)}

    def _run(self):
        try:
            while not self.stop.is_set():
                try:
                    job = self.queue.get(timeout=.05)
                except queue.Empty:
                    continue
                try:
                    if time.monotonic() < self.next_restart:
                        with self.lock: self.stats["unavailable_dropped"] += 1
                        continue
                    self._ensure_worker()
                    deadline = time.monotonic() + self.timeout
                    self._send(job, deadline)  # never performed by V3 thread
                    result = self._receive(deadline)
                    with self.lock:
                        self.stats["completed" if result.get("ok") else "failed"] += 1
                        self.last = result
                        self.latencies = (self.latencies + [result["latency_ms"]])[-256:]
                except Exception as error:
                    with self.lock:
                        self.stats["failed"] += 1
                        if isinstance(error, TimeoutError): self.stats["timeouts"] += 1
                        elif not isinstance(error, InterruptedError): self.stats["worker_crashes"] += 1
                        self.next_restart = time.monotonic() + self.cooldown
                    self._dispose_worker()  # bounded kill of OWNED worker only
                finally:
                    self.queue.task_done()
        finally:
            if self.pipe is not None and self.process is not None and self.process.is_alive():
                try:
                    self.pipe.send(None)
                    self.process.join(timeout=.5)
                except (OSError, EOFError): pass
            self._dispose_worker()

    def snapshot(self):
        with self.lock:
            try:
                alive = bool(self.process and self.process.is_alive())
            except ValueError:  # supervisor has just joined/closed this handle
                alive = False
            return {**self.stats, "queued": self.queue.qsize(), "inflight_or_queued": self.queue.unfinished_tasks,
                    "worker_alive": alive, "ready": dict(self.ready),
                    "last": dict(self.last), "latency_ms": list(self.latencies), "SHAP_calls": 0}

    def close(self):
        self.enabled = False; self.stop.set()
        if self.thread:
            self.thread.join(timeout=4)
            if self.thread.is_alive():
                raise RuntimeError("SHADOW_SHUTDOWN_INCOMPLETE")
        while True:
            try: self.queue.get_nowait(); self.queue.task_done(); self.stats["shutdown_dropped"] += 1
            except queue.Empty: break
