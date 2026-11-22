"""Lazy, pinned Count metadata only: no Booster, research IO or inference."""
from dataclasses import dataclass
import json
from pathlib import Path
from types import MappingProxyType

from app.services.weather_ai_count_runtime import CountRuntimeError, _check, _relative_file
from app.services.weather_ai_runtime import sha256_file
from app.weather_ai_count_schemas import CountSupport


# Reviewed Phase5A/5B release. Never derive this trust anchor from request data.
COUNT_POLICY_MANIFEST_SHA256 = "dcbfa656e5adfd8fbd3d7d666a1d012ab144f1662a992f8b2e9cda7cd6cefdad"
COUNT_POLICY_BUNDLE = Path(__file__).resolve().parents[3] / "weather_disease_ai_count_v2/runtime_bundle/count_v2"


@dataclass(frozen=True, slots=True)
class CountPolicyDisease:
    disease_group_id: str
    disease_name: str
    support: CountSupport
    report_group_code: str | None = None


@dataclass(frozen=True, slots=True)
class CountPolicyCatalog:
    manifest_sha256: str
    diseases: tuple[CountPolicyDisease, ...]

    @property
    def by_id(self):
        return MappingProxyType({item.disease_group_id: item for item in self.diseases})


def load_count_policy_catalog(bundle_dir: Path = COUNT_POLICY_BUNDLE) -> CountPolicyCatalog:
    """Hash/read only pinned manifest and catalog; native model files are unnecessary."""
    try:
        root = Path(bundle_dir).resolve()
        path = _relative_file(root, "manifest.json")
        _check(sha256_file(path) == COUNT_POLICY_MANIFEST_SHA256, "COUNT_MANIFEST_HASH_MISMATCH")
        manifest = json.loads(path.read_text(encoding="utf-8"))
        _check(manifest["family"] == "count_v2" and manifest["model_count"] == 221 and manifest["objective"] == "poisson")
        asset = manifest["artifacts"]["disease_catalog"]
        path = _relative_file(root, asset["path"])
        _check(sha256_file(path) == asset["sha256"], "COUNT_SCHEMA_HASH_MISMATCH")
        catalog = json.loads(path.read_text(encoding="utf-8"))["diseases"]
        ids = manifest["disease_order"]
        entries = manifest["models"]
        _check(len(ids) == len(set(ids)) == len(entries) == len(catalog) == 221)
        _check([item["disease_group_id"] for item in entries] == ids == [item["disease_group_id"] for item in catalog])
        diseases = []
        for item, canonical in zip(entries, catalog):
            _check(item["disease_name"] == canonical["disease_name"] and item["sha256"] == canonical["model_sha256"])
            diseases.append(CountPolicyDisease(item["disease_group_id"], item["disease_name"], CountSupport(**item["support"]), canonical.get("report_group_code")))
        return CountPolicyCatalog(COUNT_POLICY_MANIFEST_SHA256, tuple(diseases))
    except CountRuntimeError:
        raise
    except Exception as exc:
        raise CountRuntimeError("COUNT_POLICY_CATALOG_UNAVAILABLE") from exc
