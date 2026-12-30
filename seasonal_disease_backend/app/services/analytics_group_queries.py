"""Shared scopes for historical group Analytics."""

from sqlalchemy import BigInteger, cast, func

from app.models import MonthlyStatistic as M, PatientRecord as P


def monthly_scope(query):
    return query.filter(M.data_type == "predict_current")


def monthly_count():
    return func.sum(cast(M.case_count, BigInteger))


def age_scope(query, period, minimum, maximum):
    query = query.filter(P.data_type == "predict_current", P.month_age.is_not(None), P.period.is_not(None))
    if period:
        query = query.filter(P.period == period)
    if minimum is not None:
        query = query.filter(P.month_age >= minimum)
    if maximum is not None:
        query = query.filter(P.month_age <= maximum)
    return query


def gender_scope(query, period, year, group):
    query = query.filter(P.data_type == "predict_current")
    if period:
        query = query.filter(P.period == period)
    elif year:
        query = query.filter(P.year == year)
    if group:
        query = query.filter(P.disease_group == group)
    return query


def gender_bucket(value):
    gender = (value or "").strip().lower()
    if gender in ("nam", "male", "m"):
        return "male"
    if gender in ("nữ", "nu", "female", "f"):
        return "female"
    return "other"
