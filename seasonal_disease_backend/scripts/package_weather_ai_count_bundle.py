"""Deterministic copy/verify packaging, never training or production activation."""
from __future__ import annotations
import argparse
import json
from pathlib import Path
import shutil
import sys

import lightgbm as lgb
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.services.weather_ai_count_runtime import CountModelBundle
from app.services.weather_ai_runtime import sha256_file


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def canonical(value):
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, indent=2, allow_nan=False)+"\n").encode("utf-8")


def require(condition):
    if not condition:
        raise ValueError("Locked research contract verification failed")


def _put(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        if path.read_bytes() != data:
            raise RuntimeError("Refusing to overwrite a different existing release artifact")
    else:
        with path.open("xb") as out:
            out.write(data)


def package_bundle(research_root: Path, output: Path) -> dict:
    source = research_root.resolve(); output = output.resolve()
    if output.is_relative_to(source) and not output.is_relative_to(source / "runtime_bundle"):
        raise ValueError("Within research workspace, package only under runtime_bundle")
    if output == source or output.is_relative_to(source / "models") or output.is_relative_to(source / "evaluation") or source.is_relative_to(output):
        raise ValueError("Output must not overwrite research inputs")
    final = source / "models/final_221"
    manifest = read(final / "manifest.json")
    selection_path = source / "evaluation/phase2/selection_lock.json"
    rule_path = source / "evaluation/phase3/ranking_rule_lock.json"
    selection, rule = read(selection_path), read(rule_path)
    for locked, key in ((selection, "locked_file_hashes"), (rule, "locked_hashes")):
        for path, expected in locked[key].items():
            if sha256_file(Path(path)) != expected:
                raise ValueError("Research lock verification failed")
    require(manifest["selection_lock_sha256"] == sha256_file(selection_path))
    require(rule["model_manifest_hash"] == sha256_file(final / "manifest.json"))
    require(rule["NO_TEST_BASED_SELECTION"] is selection["TEST_NOT_USED_FOR_SELECTION"] is True)
    require(rule["ranking_metric"] == "predicted_case_count_h14_desc")
    require(manifest["model_count"] == len(manifest["models"]) == 221 and manifest["objective"] == "poisson")
    require(manifest["target"] == "case_count_h14" and manifest["feature_count"] == 45)
    ids = manifest["disease_ids"]
    require(len(set(ids)) == 221 and ids == selection["disease_ids"] == rule["disease_ids"])
    require([m["disease_group_id"] for m in manifest["models"]] == ids)
    require(len(list(final.glob("*.txt"))) == 221)
    config = read(source / "configs/dataset_config.json")
    require(config["feature_order"] == manifest["feature_order"])
    catalog = pd.read_csv(source / "data/processed/disease_catalog.csv", dtype=str).fillna("").set_index("disease_group_id")
    release_models, diseases = [], []
    for entry in manifest["models"]:
        identifier = entry["disease_group_id"]
        require(entry["model_path"] == f"disease_{int(identifier):03d}.txt")
        path = final / entry["model_path"]
        require(sha256_file(path) == entry["model_sha256"])
        require(entry["disease_group_name"] == catalog.loc[identifier, "disease_group_name"])
        native = lgb.Booster(model_str=path.read_text(encoding="utf-8"))
        require(native.feature_name() == manifest["feature_order"] and native.params.get("objective") == "poisson")
        stats = {key: entry[key] for key in ("support_group", "train_nonzero_windows", "train_zero_rate", "train_encounter_count", "train_active_encounter_days", "low_support_warning")}
        stats["reliability_status"] = "NOT_ESTABLISHED"
        release_models.append({"disease_group_id": identifier, "disease_name": entry["disease_group_name"], "model_path": "models/"+entry["model_path"], "sha256": entry["model_sha256"], "best_iteration": entry["best_iteration"], "actual_tree_count": entry["actual_tree_count"], "support": stats})
        diseases.append({"disease_group_id": identifier, "disease_name": entry["disease_group_name"], "report_group_code": catalog.loc[identifier, "report_group_code"], "model_sha256": entry["model_sha256"]})
    # Read only approved schemas/aggregate metadata; no raw/processed training data copied.
    payloads = {"feature_schema.json": (source / "schemas/feature_schema.json").read_bytes(), "target_schema.json": (source / "schemas/target_schema.json").read_bytes(), "category_mappings.json": canonical(config["category_mappings"]), "disease_catalog.json": canonical({"diseases": diseases})}
    assets = {}
    for filename, payload in payloads.items():
        _put(output / filename, payload)
        assets[filename.removesuffix(".json")] = {"path": filename, "sha256": sha256_file(output / filename)}
    release = {"format_version": 1, "bundle_id": "count_v2_h14_"+sha256_file(final / "manifest.json")[:12], "family": "count_v2", "model_count": 221, "objective": "poisson", "target": "case_count_h14", "horizon_days": 14, "feature_count": 45, "feature_order": manifest["feature_order"], "category_mapping_version": "v3_frozen_v1", "disease_order": ids, "ranking_rule": "estimated_count_h14_desc", "tie_break": "stable_manifest_order", "prediction_num_threads": 4, "artifacts": assets, "source_provenance": {"phase2_manifest_sha256": sha256_file(final / "manifest.json"), "phase2_selection_lock_sha256": sha256_file(selection_path), "phase3_ranking_rule_lock_sha256": sha256_file(rule_path)}, "models": release_models}
    if any(x in canonical(release).decode("utf-8") for x in (str(source), source.as_posix())):
        raise ValueError("Absolute research path in release manifest")
    for entry in manifest["models"]:
        destination = output / "models" / entry["model_path"]
        destination.parent.mkdir(parents=True, exist_ok=True)
        if destination.exists():
            if sha256_file(destination) != entry["model_sha256"]:
                raise RuntimeError("Refusing to overwrite different model bytes")
        else:
            with (final / entry["model_path"]).open("rb") as src, destination.open("xb") as dst:
                shutil.copyfileobj(src, dst)
    _put(output / "manifest.json", canonical(release))
    pin = sha256_file(output / "manifest.json")
    bundle = CountModelBundle(output, enabled=True, expected_manifest_sha256=pin)
    bundle.load()
    require(bundle.disease_order == tuple(ids))
    return {"bundle_id": release["bundle_id"], "manifest_sha256": pin, "model_count": 221, "artifacts": 226, "deterministic": True, "timestamp_fields": "NONE", "model_bytes_copied_exactly": True}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--research-root", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    print(json.dumps(package_bundle(args.research_root, args.output), indent=2))
