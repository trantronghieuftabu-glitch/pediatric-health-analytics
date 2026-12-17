"""Shape Analytics totals and drill-downs before applying search or paging."""

import re
import unicodedata
from collections import defaultdict

from app.periods import MONTH_PERIOD_PATTERN, previous_period
from app.repositories.analytics_exploration_repository import group_counts, icd_counts
from app.repositories.disease_analytics_repository import DiseaseAnalyticsRepository
from app.services.analytics_group_queries import gender_bucket
from app.services.disease_analytics_service import DiseaseAnalyticsError, identity


SORT_FIELDS = {
    "seasonal": {"dry_cases", "rainy_cases", "other_cases"},
    "age": set(),
    "monthly": {"current_cases", "previous_cases", "difference", "change_percent"},
    "gender": {"male_cases", "female_cases", "other_cases", "male_percent", "female_percent", "other_percent"},
    "trend": {"period_count", "first_cases", "last_cases", "difference", "change_percent"},
    "annual": {"period_count", "first_cases", "last_cases", "difference", "change_percent"},
    "areas": set(),
    "dashboard": set(),
}
COMMON_SORT = {"disease_group", "icd_code", "disease_name", "case_count", "share"}


def normalize(value):
    text = unicodedata.normalize("NFD", value.casefold().replace("đ", "d"))
    return "".join(channel for channel in text if not unicodedata.combining(channel))


def compare(current, previous):
    if previous is None or current is None:
        return {"difference": None, "change_percent": None}
    return {"difference": current - previous,
            "change_percent": round(100 * (current - previous) / previous, 2) if previous > 0 else None}


def matching_names(db, repository, term, filters, codes):
    if db.get_bind().dialect.name == "mssql":
        return repository.matching_names(term, filters, codes)
    return {row["icd_code"] for row in db.execute(repository.names(codes, filters)).mappings()
            if row["recorded_name"] and term in normalize(row["recorded_name"])}


def attach_names(repository, rows, filters):
    for index in range(0, len(rows), 500):
        batch = rows[index:index + 500]
        names = repository.identities([row["icd_code"] for row in batch], filters=filters)
        by_code = {row["icd_code"]: identity(row)["disease_name"] for row in names}
        for row in batch:
            row["disease_name"] = by_code.get(row["icd_code"])


def period_bounds(coverage, filters, view, period):
    if view == "monthly":
        current = period or (coverage[-1] if coverage else None)
        return (previous_period(current), current) if current else (None, None)
    if view in ("trend", "annual"):
        return (filters.from_period or (coverage[0] if coverage else None),
                filters.to_period or (coverage[-1] if coverage else None))
    return None, None


def calendar_between_observations(coverage, annual):
    if not coverage:
        return set()
    start, stop = min(coverage), max(coverage)
    year, month = map(int, start.split("-"))
    last_year, last_month = map(int, stop.split("-"))
    return {f"{ordinal // 12:04d}-{ordinal % 12 + 1:02d}"
            for ordinal in range(year * 12 + month - 1, last_year * 12 + last_month, 12 if annual else 1)}


def counts_for_view(view, rows, observed_seasons, coverage, first, last, total):
    if view == "seasonal":
        return {field: sum(row["encounters"] for row in rows if predicate(row.get("category")))
                if any(predicate(season) for season in observed_seasons) else None
                for field, predicate in (("dry_cases", lambda s: s == "Mùa khô"),
                                         ("rainy_cases", lambda s: s == "Mùa mưa"),
                                         ("other_cases", lambda s: s not in ("Mùa khô", "Mùa mưa")))}
    if view == "gender":
        counts = dict.fromkeys(("male", "female", "other"), 0)
        for row in rows:
            counts[gender_bucket(row.get("category"))] += row["encounters"]
        return {**{key + "_cases": n for key, n in counts.items()},
                **{key + "_percent": round(100 * n / total, 1) if total else None for key, n in counts.items()}}
    if view in ("monthly", "trend", "annual"):
        periods = {row.get("period"): row["encounters"] for row in rows}
        start = periods.get(first, 0) if first in coverage else None
        end = periods.get(last, 0) if last in coverage else None
        if view == "monthly":
            return {"current_cases": end, "previous_cases": start, **compare(end, start)}
        return {"first_cases": start, "last_cases": end, "period_count": len(coverage), **compare(end, start)}
    return {}


def drill_down(view, rows, coverage, first, last, group_view):
    if view in ("trend", "annual", "monthly"):
        counts = {row.get("period"): row["encounters"] for row in rows}
        periods = {first, last} - {None}
        if view != "monthly" or not group_view:
            periods.update(calendar_between_observations(coverage, view == "annual"))
        details = [{"period": period, "case_count": counts.get(period, 0) if period in coverage else None,
                    "observed": period in coverage} for period in sorted(periods)]
        if None in counts or "" in counts:
            details.append({"period": None, "case_count": counts.get(None, 0) + counts.get("", 0), "observed": None})
        return details
    if view == "dashboard":
        return []
    keys = {"seasonal": ("year", "category"), "age": ("category", "period") if group_view else ("category",),
            "gender": ("category",), "areas": ("category", "area_name")}[view]
    counts = defaultdict(int)
    for row in rows:
        counts[tuple(row.get(key) or None for key in keys)] += row["encounters"]
    return [{**dict(zip(keys, values)), "case_count": count} for values, count in
            sorted(counts.items(), key=lambda item: tuple(str(value or "") for value in item[0]))]


def explore(db, kind, view, filters, *, codes=None, group_keys=None, period=None, month=None, district=None,
            ward=None, level="province", ranking="default", entity=None, search="", sort="case_count",
            direction="desc", offset=0, limit=20, export_all=False):
    group_view = kind == "groups"
    term = normalize(search.strip())
    name_matches = set()
    with db.no_autoflush:
        if group_view:
            aggregates = group_counts(db, view, filters, period=period, month=month, district=district, ward=ward,
                                      level=level, entity=None)
        else:
            repository = DiseaseAnalyticsRepository(db)
            aggregates = icd_counts(db, view, filters, codes, detail=False)
            if term and aggregates:
                name_matches = matching_names(db, repository, term, filters, codes)
        if not group_view and view in ("monthly", "trend", "seasonal"):
            source_periods = repository.coverage(filters)
        else:
            source_periods = [row.get("period") for row in aggregates]

    coverage = sorted({p for p in source_periods if p and re.fullmatch(MONTH_PERIOD_PATTERN, p)})
    observed = set(coverage)
    first, last = period_bounds(coverage, filters, view, period)
    seasons = {row.get("category") for row in aggregates} if view == "seasonal" else set()
    grouped = defaultdict(list)
    selections = set(group_keys or [])
    for row in aggregates:
        key = "g:" + (row["entity"] or "") if group_view else row["entity"]
        if group_view and selections and key not in selections:
            continue
        grouped[key].append(row)

    rows = []
    compare_observed_months = group_view and view == "monthly" and ranking == "comparison" and last in observed
    for key, entries in grouped.items():
        cases = sum(r["encounters"] for r in entries)
        if group_view and view == "monthly":
            cases = sum(r["encounters"] for r in entries if r.get("period") == last)
        # A prior-only group has zero encounters in an observed current month.
        # Keep it in the comparison without adding its prior encounters to the share denominator.
        if not cases and not (compare_observed_months and any(row["encounters"] > 0 for row in entries)):
            continue
        combined = counts_for_view(view, entries, seasons, observed, first, last, cases)
        if group_view:
            label = key[2:] or ("Khong ro" if view == "areas" else "Không rõ nhóm bệnh")
            rows.append({"entity": key, "disease_group": label, "case_count": cases, **combined})
        else:
            rows.append({"entity": key, "icd_code": key, "disease_name": None, "case_count": cases, **combined})

    scope_cases = sum(row["case_count"] for row in rows)
    for row in rows:
        row["share"] = round(row["case_count"] / scope_cases * 100, 4) if scope_cases else None
    if not group_view:
        rows.sort(key=lambda row: row["entity"].encode("utf-16-be"))
    elif view in ("age", "gender", "seasonal") or ranking == "comparison":
        rows.sort(key=lambda row: (row["disease_group"], row["entity"]))
    # Other group views inherit database collation from the grouped query.
    scope_count = len(rows)
    if entity is not None:
        rows = [row for row in rows if row["entity"] == entity]
    if term:
        rows = [row for row in rows if term in normalize(row.get("disease_group", "")) or
                term in normalize(row.get("icd_code", "")) or row["entity"] in name_matches]
    if not group_view and sort == "disease_name":
        with db.no_autoflush:
            attach_names(repository, rows, filters)
    explicit = [row for row in rows if row.get(sort) is not None]
    explicit.sort(key=lambda row: normalize(row[sort]) if isinstance(row[sort], str) else row[sort],
                  reverse=direction == "desc")
    rows = explicit + [row for row in rows if row.get(sort) is None]
    total = len(rows)
    start = min(offset, max(0, (total - 1) // limit * limit))
    items = rows if export_all else rows[start:start + limit]
    if not group_view and sort != "disease_name":
        with db.no_autoflush:
            attach_names(repository, items, filters)
    details = []
    if entity is not None and rows:
        entries = grouped[entity]
        if view in ("age", "areas"):
            with db.no_autoflush:
                entries = (group_counts(db, view, filters, period=period, month=month, district=district, ward=ward,
                                        level=level, entity=entity[2:]) if group_view
                           else icd_counts(db, view, filters, [entity], detail=True))
            if sum(row["encounters"] for row in entries) != rows[0]["case_count"]:
                raise DiseaseAnalyticsError(
                    "ANALYTICS_SCOPE_CHANGED", "Dữ liệu vừa thay đổi. Vui lòng tải lại phân tích.", status=409,
                )
        details = drill_down(view, entries, observed, first, last, group_view)
    return {"items": items, "total": total, "offset": start,
            "scope_count": scope_count, "scope_cases": scope_cases, "observed_periods": coverage,
            "first_period": first, "last_period": last,
            "details": details}
