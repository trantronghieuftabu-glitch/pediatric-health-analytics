"""Read grouped counts only. Entity rows are never encounter-level records."""

from sqlalchemy import func, or_

from app.models import MonthlyStatistic as M, PatientRecord as P
from app.periods import previous_period
from app.repositories.disease_analytics_repository import DiseaseAnalyticsRepository
from app.services.analytics_group_queries import age_scope, gender_scope, monthly_count, monthly_scope
from app.services.area_service import apply_area_filters
from app.services.seasonal_analytics_service import seasonal_scope


def group_counts(db, view, filters, *, period, month, district, ward, level, entity):
    monthly = view in ("seasonal", "monthly", "trend", "annual", "dashboard")
    model = M if monthly else P
    key = model.disease_group.label("entity")
    dimensions = []
    measure = monthly_count() if monthly else func.count(P.id)
    query = db.query(key, measure.label("encounters"))
    if view == "seasonal":
        dimensions = [M.period.label("period"), M.year.label("year"), M.season.label("category")]
        query = seasonal_scope(query, filters.season)
    elif view == "age":
        if entity is not None:
            dimensions = [P.age_group.label("category"), P.period.label("period")]
        query = age_scope(query, period, filters.min_month_age, filters.max_month_age)
    elif view == "gender":
        dimensions = [P.gender.label("category")]
        query = gender_scope(query, period, filters.year, None)
    elif view == "areas":
        if entity is not None:
            code, name = {"province": (P.province_code, P.province_name),
                          "district": (P.district_code, P.district_name), "ward": (P.ward_code, P.ward_name)}[level]
            dimensions = [code.label("category"), name.label("area_name")]
        query = apply_area_filters(query.filter(P.data_type == "predict_current"), P, filters.province, district, ward)
    else:
        query = monthly_scope(query)
        if view in ("monthly", "trend", "annual"):
            dimensions = [M.period.label("period")]
        if view == "monthly":
            query = query.filter(M.period.in_((period, previous_period(period))))
        elif view in ("trend", "annual"):
            if filters.from_period:
                query = query.filter(M.period >= filters.from_period)
            if filters.to_period:
                query = query.filter(M.period <= filters.to_period)
            if view == "annual":
                query = query.filter(M.month == month)

    # Time comparisons need source coverage across all groups, including when
    # a requested entity has no encounters in an observed period.
    if entity is not None and view in ("age", "areas", "gender", "dashboard"):
        query = query.filter(model.disease_group == entity if entity else
                             or_(model.disease_group.is_(None), model.disease_group == ""))
    statement = query.add_columns(*dimensions).group_by(key, *dimensions).order_by(key, *dimensions)
    return [dict(row) for row in db.execute(statement.statement).mappings()]


def icd_counts(db, view, filters, codes, *, detail):
    repository = DiseaseAnalyticsRepository(db)
    # Geography and age require the partition only in the drill-down. Grouping
    # every code by every locality for a summary would multiply its row count.
    if not detail and view in ("areas", "age"):
        key = repository.code.label("icd_code")
        query = repository.scoped(repository.source(key, func.count(P.id).label("encounters")), filters, codes).group_by(key)
    else:
        query = repository.aggregate_query(view, filters, codes)
    query = query.where(P.main_icd.is_not(None), P.main_icd != "")
    rows = [dict(row) for row in db.execute(query).mappings()]
    for row in rows:
        row["entity"] = row.pop("icd_code")
        if view in ("monthly", "trend"):
            row["period"] = row.pop("category")
    return rows
