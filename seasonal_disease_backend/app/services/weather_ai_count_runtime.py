"""Explicit, lazy Count V2 capability. Not imported or wired by V3 startup."""
from __future__ import annotations

from copy import deepcopy
import json
import math
from pathlib import Path, PurePosixPath
import re
from threading import RLock

import lightgbm as lgb
import numpy as np
import pandas as pd

from app.services.weather_ai_features import PreparedFeatures
from app.services.weather_ai_runtime import ModelRuntimeError, sha256_file
from app.weather_ai_count_schemas import CountExplanation, CountFactor, CountPrediction, CountProvenance, CountSupport


class CountRuntimeError(ModelRuntimeError):
    def __init__(self, code: str):
        self.code = code
        super().__init__(code)  # No filesystem or native exception details in callers' errors.


def _check(condition: bool, code: str = "COUNT_BUNDLE_INVALID") -> None:
    if not condition:
        raise CountRuntimeError(code)


def _read_json(path: Path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError, UnicodeError) as exc:
        raise CountRuntimeError("COUNT_MANIFEST_MALFORMED") from exc


def _sha(value) -> bool:
    return isinstance(value, str) and re.fullmatch(r"[0-9a-f]{64}", value) is not None


def _relative_file(root: Path, relative: str) -> Path:
    _check(isinstance(relative, str) and bool(relative), "COUNT_PATH_INVALID")
    _check("\\" not in relative and ":" not in relative, "COUNT_PATH_INVALID")
    parts = PurePosixPath(relative)
    _check(not parts.is_absolute() and all(p not in {"..", "."} for p in relative.split("/")) and "" not in relative.split("/"), "COUNT_PATH_INVALID")
    path = (root / relative).resolve()
    _check(path.is_relative_to(root), "COUNT_PATH_INVALID")
    _check(path.is_file(), "COUNT_ARTIFACT_MISSING")
    return path


class CountModelBundle:
    """Immutable after successful all-or-nothing load; disabled unless explicitly opted in.

    The expected manifest SHA256 is a trusted release pin supplied by an internal
    caller, not derived from a potentially edited bundle. No research paths needed.
    """
    def __init__(self, bundle_dir: Path | None = None, *, enabled: bool = False, expected_manifest_sha256: str | None = None):
        self.bundle_dir = Path(bundle_dir).resolve() if bundle_dir is not None else None
        self.enabled = enabled
        self.expected_manifest_sha256 = expected_manifest_sha256
        self._loaded = False
        self._load_lock = RLock()
        self._predict_lock = RLock()
        self._models: dict[str, lgb.Booster] = {}
        self._manifest = {}
        self._category_mappings = {}
        self._feature_order: tuple[str, ...] = ()
        self._disease_order: tuple[str, ...] = ()
        self._support: dict[str, CountSupport] = {}
        self._provenance: CountProvenance | None = None

    @property
    def loaded(self) -> bool:
        return self._loaded

    def load(self) -> None:
        _check(self.enabled is True, "COUNT_DISABLED")
        if self._loaded:
            return
        with self._load_lock:
            if self._loaded:
                return
            root = self.bundle_dir
            _check(root is not None and (root / "manifest.json").is_file(), "COUNT_BUNDLE_MISSING")
            _check((root / "manifest.json").resolve().is_relative_to(root), "COUNT_PATH_INVALID")
            _check(_sha(self.expected_manifest_sha256), "COUNT_TRUST_ANCHOR_REQUIRED")
            _check(sha256_file(root / "manifest.json") == self.expected_manifest_sha256, "COUNT_MANIFEST_HASH_MISMATCH")
            try:
                self._load_verified(root)
            except CountRuntimeError:
                raise
            except Exception as exc:
                raise CountRuntimeError("COUNT_BUNDLE_INVALID") from exc

    def _load_verified(self, root: Path) -> None:
        manifest = _read_json(root / "manifest.json")
        _check(isinstance(manifest, dict))
        for key, value in {"format_version": 1, "family": "count_v2", "model_count": 221, "objective": "poisson", "target": "case_count_h14", "horizon_days": 14, "feature_count": 45, "ranking_rule": "estimated_count_h14_desc", "tie_break": "stable_manifest_order", "prediction_num_threads": 4}.items():
            _check(manifest.get(key) == value)
        features = manifest["feature_order"]
        disease_ids = manifest["disease_order"]
        entries = manifest["models"]
        _check(len(features) == len(set(features)) == 45)
        _check(len(entries) == len(disease_ids) == len(set(disease_ids)) == 221)
        _check(all(isinstance(d, str) and d.isdigit() and str(int(d)) == d for d in disease_ids))
        _check([e["disease_group_id"] for e in entries] == disease_ids)
        _check(all(_sha(h) for h in manifest["source_provenance"].values()))
        _check(set(manifest["source_provenance"]) == {"phase2_manifest_sha256", "phase2_selection_lock_sha256", "phase3_ranking_rule_lock_sha256"})
        assets = manifest["artifacts"]
        _check(set(assets) == {"feature_schema", "target_schema", "category_mappings", "disease_catalog"})
        contents = {}; paths = {"manifest.json"}
        for name, entry in assets.items():
            relative = entry["path"]
            _check(relative not in paths and _sha(entry["sha256"]))
            path = _relative_file(root, relative)
            _check(sha256_file(path) == entry["sha256"], "COUNT_SCHEMA_HASH_MISMATCH")
            paths.add(relative); contents[name] = _read_json(path)
        schema = contents["feature_schema"]
        _check(schema["feature_order"] == features and schema["feature_count"] == 45, "COUNT_FEATURE_ORDER_MISMATCH")
        _check([f["name"] for f in schema["features"]] == features and [f["position"] for f in schema["features"]] == list(range(45)), "COUNT_FEATURE_ORDER_MISMATCH")
        mappings = contents["category_mappings"]
        _check(set(mappings) == {"age_group", "gender", "season"})
        for name in mappings:
            item = next(f for f in schema["features"] if f["name"] == name)
            _check(mappings[name] == item["category_mapping"])
        _check(manifest["category_mapping_version"] == "v3_frozen_v1")
        catalog = contents["disease_catalog"]["diseases"]
        _check([c["disease_group_id"] for c in catalog] == disease_ids)
        models = {}; support = {}
        for info, disease in zip(entries, catalog):
            identifier = info["disease_group_id"]
            relative = info["model_path"]
            _check(relative == f"models/disease_{int(identifier):03d}.txt", "COUNT_MODEL_ASSOCIATION_MISMATCH")
            _check(relative not in paths and _sha(info["sha256"]))
            _check(info["disease_name"] == disease["disease_name"] and bool(info["disease_name"].strip()), "COUNT_MODEL_ASSOCIATION_MISMATCH")
            _check(info["sha256"] == disease["model_sha256"], "COUNT_MODEL_ASSOCIATION_MISMATCH")
            path = _relative_file(root, relative)
            _check(sha256_file(path) == info["sha256"], "COUNT_MODEL_HASH_MISMATCH")
            paths.add(relative)
            model = lgb.Booster(model_str=path.read_text(encoding="utf-8"))
            _check(model.feature_name() == features and model.num_feature() == 45, "COUNT_NATIVE_FEATURE_MISMATCH")
            _check(model.params.get("objective") == "poisson", "COUNT_OBJECTIVE_MISMATCH")
            _check(model.num_trees() == info["actual_tree_count"] and 1 <= model.num_trees() <= info["best_iteration"])
            stats = CountSupport(**info["support"])
            _check(stats.support_group in {"very_high_support", "high_support", "medium_support", "low_support", "very_low_support"})
            _check(stats.train_nonzero_windows > 0 and 0 <= stats.train_zero_rate < 1 and stats.train_encounter_count > 0 and stats.train_active_encounter_days > 0)
            _check(stats.low_support_warning == (stats.support_group in {"low_support", "very_low_support"}))
            _check(stats.reliability_status == "NOT_ESTABLISHED")
            models[identifier] = model; support[identifier] = stats
        actual_paths = {p.relative_to(root).as_posix() for p in root.rglob("*") if p.is_file()}
        _check(actual_paths == paths, "COUNT_UNEXPECTED_BUNDLE_FILES")
        provenance = CountProvenance(family="count_v2", bundle_id=manifest["bundle_id"], manifest_sha256=self.expected_manifest_sha256, feature_schema_sha256=assets["feature_schema"]["sha256"], **manifest["source_provenance"])
        self._manifest, self._models, self._support = manifest, models, support
        self._feature_order, self._disease_order = tuple(features), tuple(disease_ids)
        self._category_mappings, self._provenance = mappings, provenance
        self._loaded = True

    @property
    def feature_order(self) -> tuple[str, ...]:
        self.load(); return self._feature_order

    @property
    def disease_order(self) -> tuple[str, ...]:
        self.load(); return self._disease_order

    @property
    def category_mappings(self) -> dict:
        self.load(); return deepcopy(self._category_mappings)

    def _frame(self, prepared: PreparedFeatures) -> pd.DataFrame:
        self.load()
        frame = prepared.encoded
        _check(list(frame.columns) == list(self._feature_order) and frame.shape == (1, 45), "COUNT_FEATURE_ORDER_MISMATCH")
        _check(np.isfinite(frame.to_numpy(dtype=float)).all(), "COUNT_FEATURE_INVALID")
        _check(list(prepared.raw) == list(self._feature_order), "COUNT_FEATURE_ORDER_MISMATCH")
        expected = []
        for feature in self._feature_order:
            value = prepared.raw[feature]
            if feature in self._category_mappings:
                _check(value in self._category_mappings[feature], "COUNT_CATEGORY_INVALID")
                value = self._category_mappings[feature][value]
            expected.append(float(value))
        _check(np.isfinite(expected).all() and np.allclose(expected, frame.to_numpy()[0], rtol=0, atol=1e-12), "COUNT_FEATURE_INVALID")
        return frame

    @staticmethod
    def _prediction(model, frame):
        try:
            raw = float(model.predict(frame, raw_score=True, num_threads=4, validate_features=True)[0])
            count = float(model.predict(frame, num_threads=4, validate_features=True)[0])
            expected = math.exp(raw)
        except Exception as exc:
            raise CountRuntimeError("COUNT_PREDICTION_INVALID") from exc
        _check(math.isfinite(raw) and math.isfinite(count) and count >= 0, "COUNT_PREDICTION_INVALID")
        _check(abs(expected-count) <= 1e-9 * max(1., abs(count)), "COUNT_LINK_MISMATCH")
        return raw, count

    def predict_counts(self, prepared: PreparedFeatures) -> tuple[CountPrediction, ...]:
        frame = self._frame(prepared)
        result = []
        with self._predict_lock:
            for info in self._manifest["models"]:
                identifier = info["disease_group_id"]
                raw, count = self._prediction(self._models[identifier], frame)
                result.append(CountPrediction(identifier, info["disease_name"], count, raw, self._support[identifier], self._provenance))
        return tuple(result)

    def rank_predictions(self, predictions: tuple[CountPrediction, ...]) -> tuple[CountPrediction, ...]:
        self.load()
        _check(tuple(p.disease_group_id for p in predictions) == self._disease_order, "COUNT_MODEL_ASSOCIATION_MISMATCH")
        _check(all(p.provenance == self._provenance and math.isfinite(p.estimated_count_h14) and p.estimated_count_h14 >= 0 for p in predictions), "COUNT_PREDICTION_INVALID")
        return tuple(sorted(predictions, key=lambda p: -p.estimated_count_h14))

    def explain(self, disease_group_id: str, prepared: PreparedFeatures) -> CountExplanation:
        frame = self._frame(prepared)
        _check(disease_group_id in self._models, "COUNT_DISEASE_UNSUPPORTED")
        model = self._models[disease_group_id]
        with self._predict_lock:
            raw, count = self._prediction(model, frame)
            try:
                values = np.asarray(model.predict(frame, pred_contrib=True, num_threads=4, validate_features=True), dtype=float)
            except Exception as exc:
                raise CountRuntimeError("COUNT_SHAP_INVALID") from exc
        _check(values.shape == (1, 46) and np.isfinite(values).all(), "COUNT_SHAP_INVALID")
        phi, base = values[0, :45], float(values[0, 45])
        error = abs(base + float(phi.sum()) - raw)
        _check(error <= 1e-6, "COUNT_SHAP_ADDITIVITY_FAILED")
        factors = tuple(CountFactor(f, prepared.raw[f], float(v), "UP" if v > 0 else "DOWN" if v < 0 else "NEUTRAL") for f,v in zip(self._feature_order, phi))
        return CountExplanation(disease_group_id, base, raw, count, factors, error, abs(math.exp(raw)-count)/max(1.,abs(count)), self._provenance)
