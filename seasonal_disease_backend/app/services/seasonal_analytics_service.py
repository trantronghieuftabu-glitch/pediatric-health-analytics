"""Season-screen aggregates only. Stored Analytics age groups remain authoritative."""
from collections import defaultdict

from sqlalchemy import BigInteger, cast, func

from app.models import MonthlyStatistic
from app.services.data_processing_service import month_to_season_vn


def seasonal_profile(db, season=None, limit=10):
    scope = [MonthlyStatistic.data_type == "predict_current"]
    if season:
        scope.append(MonthlyStatistic.season == season)
    count = func.sum(cast(MonthlyStatistic.case_count, BigInteger)).label("case_count")
    # All charts derive from one grouped read. An Import between separate reads
    # must not leave calendar/age totals from one snapshot and groups from another.
    with db.no_autoflush:
        rows = db.query(MonthlyStatistic.year, MonthlyStatistic.month, MonthlyStatistic.season,
            MonthlyStatistic.age_group, MonthlyStatistic.disease_group, count).filter(*scope).group_by(
            MonthlyStatistic.year, MonthlyStatistic.month, MonthlyStatistic.season,
            MonthlyStatistic.age_group, MonthlyStatistic.disease_group).all()

    monthly, seasons, ages = defaultdict(int), defaultdict(int), defaultdict(int)
    totals, by_season, by_month = defaultdict(int), defaultdict(int), defaultdict(int)
    observed_years = defaultdict(set)
    for row in rows:
        if (not 1 <= row.month <= 12 or row.year < 1 or row.case_count < 0
                or row.season != month_to_season_vn(row.month)):
            raise ValueError("Dữ liệu tháng/mùa chưa nhất quán; chưa thể lập biểu đồ đáng tin cậy.")
        monthly[(row.year, row.month)] += int(row.case_count)
        seasons[row.season] += int(row.case_count)
        ages[(row.season, row.age_group)] += int(row.case_count)
        observed_years[row.month].add(row.year)

        totals[row.disease_group] += int(row.case_count)
        by_season[(row.disease_group, row.season)] += int(row.case_count)
        by_month[(row.disease_group, row.month)] += int(row.case_count)
    ranked = sorted(totals, key=lambda group: (-totals[group], group))[:limit]
    total = sum(seasons.values())
    peaks = []
    for group in totals:
        if not observed_years:
            continue
        # Missing groups in an observed source month are sparse zero counts.
        # A month with no observations never enters the denominator.
        month = max(sorted(observed_years), key=lambda m: by_month[(group, m)] / len(observed_years[m]))
        peaks.append(dict(disease_group=group, peak_month=month,
            avg_cases=by_month[(group, month)] / len(observed_years[month]),
            season=month_to_season_vn(month)))
    peaks.sort(key=lambda row: (-row["avg_cases"], row["disease_group"]))
    return dict(
        total_cases=total, observed_periods=len(monthly),
        monthly=[dict(year=y, month=m, case_count=n) for (y, m), n in sorted(monthly.items())],
        seasons=[dict(season=s, case_count=seasons[s], share=100 * seasons[s] / total if total else None)
                 for s in ("Mùa khô", "Mùa mưa") if s in seasons],
        ages=[dict(season=s, age_group=a, case_count=n) for (s, a), n in sorted(ages.items())],
        groups=[dict(season=season or "Tất cả mùa", disease_group=g, case_count=totals[g]) for g in ranked],
        contrast=[dict(disease_group=g,
            dry_season_cases=by_season[(g, "Mùa khô")] if "Mùa khô" in seasons else None,
            rainy_season_cases=by_season[(g, "Mùa mưa")] if "Mùa mưa" in seasons else None) for g in ranked],
        peaks=[{**row, "avg_cases": round(row["avg_cases"], 1)} for row in peaks[:limit]],
    )
