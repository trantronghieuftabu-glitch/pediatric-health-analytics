"""SQL authority for the existing 63-province catalogue after v028."""
from sqlalchemy import delete, insert, select

from app.data_lifecycle_models import ProvinceRegion
from app.models import AreaProvince


def province_regions_from_sql(db):
    rows = db.scalars(select(ProvinceRegion).order_by(ProvinceRegion.display_order))
    return [
        {"province_code": item.province_code, "province_name": item.display_name, "mien_code": item.region_code,
         "mien": item.region_name, "aliases": item.aliases}
        for item in rows
    ]


def validate_province_catalog(db, rows):
    from app.services.area_service import province_match_key

    names = dict(db.execute(select(AreaProvince.code, AreaProvince.name)).all())
    codes = {row["province_code"] for row in rows}
    if len(names) != 63 or len(rows) != 63 or codes != names.keys():
        raise ValueError("Danh mục phải có đúng 63 mã tỉnh hiện hành.")
    keys = {}
    for row in rows:
        code = row["province_code"]
        name = row["province_name"]
        aliases = row["aliases"]
        if (not isinstance(name, str) or not 0 < len(name.strip()) <= 255
                or province_match_key(name) != province_match_key(names[code])
                or row["mien_code"] not in {"north", "central", "south"}
                or not isinstance(row["mien"], str) or not 0 < len(row["mien"].strip()) <= 100
                or not isinstance(aliases, list) or any(not isinstance(alias, str) or not alias.strip() for alias in aliases)):
            raise ValueError("Mã, tên tỉnh, miền hoặc alias không khớp danh mục hiện hành.")
        for label in (name, names[code], *aliases):
            key = province_match_key(label)
            if not key or keys.setdefault(key, code) != code:
                raise ValueError("Tên tỉnh hoặc alias ánh xạ sang nhiều mã tỉnh.")
    return names


def replace_province_catalog(db, rows):
    validate_province_catalog(db, rows)
    db.execute(delete(ProvinceRegion))
    db.execute(insert(ProvinceRegion), [
        {"province_code": row["province_code"], "display_name": row["province_name"], "region_code": row["mien_code"],
         "region_name": row["mien"].strip(), "aliases": row["aliases"], "display_order": index}
        for index, row in enumerate(rows)
    ])
