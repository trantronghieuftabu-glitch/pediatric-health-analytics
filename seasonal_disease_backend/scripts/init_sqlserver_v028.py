"""
Khoi tao moi hoan toan mot SQL Server database dat chuan schema Graduation v028 (50 bang).

NGUYEN TAC AN TOAN:
- Chi tao database MOI (tu choi neu database da ton tai, khong bao gio ghi de DB dang dung).
- Khong tao marker gia: chay dung chuoi migration chinh thuc
  baseline_v1 -> transfer/validate SQLite baseline trong + 63 tinh -> v024 -> v025 -> v026 -> v027 -> v028.
- Xac minh cuoi cung bang app.schema_readiness.require_sqlserver_schema(engine, require_v028=True).
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import re
import sys
import tempfile

from sqlalchemy import create_engine
from sqlalchemy.orm import Session

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app.models import AreaProvince
from app.schema_readiness import require_sqlserver_schema
from app.schema_registry import application_metadata
from app.services.area_service import province_match_key
from scripts.migrate_sqlserver import apply_baseline, create_database, target_engine, transfer
from scripts.migrate_v028 import apply_v028

MIGRATIONS = ROOT / "migrations"
DEFAULT_PROVINCES_JSON = ROOT / "app" / "resources" / "province_regions_63.json"
DEFAULT_COORDS_JSON = ROOT / "app" / "resources" / "vietnam_province_coords.json"


def _normalize_province_rows(raw_provinces: list[dict]) -> list[dict]:
    normalized = []
    for p in raw_provinces:
        normalized.append({
            "province_code": p["province_code"],
            "province_name": p.get("province_name") or p["display_name"],
            "mien_code": p.get("mien_code") or p["region_code"],
            "mien": p.get("mien") or p["region_name"],
            "aliases": p.get("aliases", []),
        })
    return normalized


def _build_empty_sqlite_baseline(sqlite_path: Path, province_rows: list[dict]) -> None:
    """Tao SQLite baseline trong hop le (44 bang baseline + du 63 tinh mac dinh, KHONG du lieu benh nhi)."""
    coords_by_key: dict[str, tuple[float | None, float | None]] = {}
    if DEFAULT_COORDS_JSON.is_file():
        for item in json.loads(DEFAULT_COORDS_JSON.read_text(encoding="utf-8-sig")):
            coords_by_key[province_match_key(item["name"])] = (item.get("latitude"), item.get("longitude"))

    sqlite_engine = create_engine(f"sqlite:///{sqlite_path.as_posix()}")
    try:
        meta = application_metadata()
        # migrate_sqlserver.transfer() tu dong chen row 1 vao bibliography_settings
        tables = [t for name, t in meta.tables.items() if name != "bibliography_settings"]
        meta.create_all(bind=sqlite_engine, tables=tables)
        # Bo sung cot legacy date_of_birth cho patient_records de khop baseline_v1 (v026 se drop cot nay)
        with sqlite_engine.begin() as conn:
            cols = [r[1] for r in conn.exec_driver_sql("PRAGMA table_info(patient_records)").fetchall()]
            if "date_of_birth" not in cols:
                conn.exec_driver_sql("ALTER TABLE patient_records ADD COLUMN date_of_birth DATETIME")
        with Session(sqlite_engine) as db:
            for p in province_rows:
                lat, lon = coords_by_key.get(province_match_key(p["province_name"]), (None, None))
                db.add(AreaProvince(
                    code=p["province_code"],
                    name=p["province_name"],
                    latitude=lat,
                    longitude=lon,
                    is_active=True,
                ))
            db.commit()
    finally:
        sqlite_engine.dispose()


def _exec_tsql_file(engine, sql_path: Path) -> None:
    script = sql_path.read_text(encoding="utf-8")
    with engine.begin() as conn:
        for batch in re.split(r"(?m)^GO\s*$", script):
            if batch.strip():
                conn.exec_driver_sql(batch)


def init_fresh_sqlserver_v028(database: str, *, approved_production: bool = False, province_json: Path = DEFAULT_PROVINCES_JSON) -> None:
    if not province_json.is_file():
        raise FileNotFoundError(f"Khong tim thay tep danh muc 63 tinh: {province_json}")
    raw_provinces = json.loads(province_json.read_text(encoding="utf-8-sig"))
    provinces = _normalize_province_rows(raw_provinces)

    # 1. Tao DB moi & ap dung frozen baseline_v1
    print(f"[1/6] Creating database [{database}] and applying sqlserver_baseline_v1.sql ...")
    create_database(database)
    engine = target_engine(database)
    try:
        apply_baseline(engine)

        # 2. Chay quy trinh transfer/validate chinh thuc tu SQLite baseline trong (63 area_provinces)
        print("[2/6] Running official baseline transfer & SHA-256 validation (empty schema + 63 provinces) ...")
        with tempfile.TemporaryDirectory(prefix="graduation_init_v028_") as tmp:
            sqlite_path = Path(tmp) / "empty_baseline.db"
            _build_empty_sqlite_baseline(sqlite_path, provinces)
            report = transfer(sqlite_path, engine)
            if not report.get("passed"):
                raise RuntimeError("Baseline transfer validation failed.")

        # 3. Ap dung lan luot v024 -> v025 -> v026 -> v027
        for step, fname in (
            ("3/6", "v024_notifications.sql"),
            ("4/6", "v025_notification_permissions.sql"),
            ("5/6", "v026_patient_month_age.sql"),
            ("5b/6", "v027_parent_display.sql"),
        ):
            print(f"[{step}] Applying {fname} ...")
            _exec_tsql_file(engine, MIGRATIONS / fname)

        # 4. Ap dung v028 (dataset_versions, forecast_runs, province_regions 63 tinh)
        print("[6/6] Applying v028_data_lifecycle.sql & seeding 63 province_regions ...")
        if approved_production:
            with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
                conn.exec_driver_sql(f"ALTER DATABASE [{database}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE")
            try:
                apply_v028(engine, database, provinces, approved_production=True)
            finally:
                with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
                    conn.exec_driver_sql(f"ALTER DATABASE [{database}] SET MULTI_USER")
        else:
            apply_v028(engine, database, provinces, approved_production=False)

        verified_db = require_sqlserver_schema(engine, require_v028=True)
        print(f"SUCCESS: Database [{verified_db}] initialized & verified at schema v028 (50 tables).")
    finally:
        engine.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", required=True, help="Ten database moi (VD: Graduation_PediatricHealth hoac Graduation_PediatricHealth_Verification_Demo)")
    parser.add_argument("--approved-production", action="store_true", help="Bat co nay khi khoi tao ten mac dinh Graduation_PediatricHealth tren may moi")
    parser.add_argument("--province-json", type=Path, default=DEFAULT_PROVINCES_JSON)
    args = parser.parse_args()
    init_fresh_sqlserver_v028(args.database, approved_production=args.approved_production, province_json=args.province_json)


if __name__ == "__main__":
    main()
