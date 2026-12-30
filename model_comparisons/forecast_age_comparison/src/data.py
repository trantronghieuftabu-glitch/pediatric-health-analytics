"""Read-only hospital workbook audit and two explicit age interpretations."""
import numpy as np
import pandas as pd

AGE_LABELS = ["Dưới 1 tuổi", "1-5 tuổi", "6-10 tuổi", "11-15 tuổi", "Trên 15 tuổi", "Không rõ"]
LEGACY_LABELS = dict(zip(AGE_LABELS, ["D??i 1 tu?i", "1-5 tu?i", "6-10 tu?i", "11-15 tu?i", "Tr?n 15 tu?i", "Kh?ng r?"]))
UNKNOWN_GROUP = "Không rõ nhóm bệnh"


def parse_dates(values):
    parsed = pd.to_datetime(values, errors="coerce", dayfirst=True)
    numeric = pd.to_numeric(values, errors="coerce")
    serial = numeric.between(20000, 80000) & numeric.notna()
    parsed.loc[serial] = pd.Timestamp("1899-12-30") + pd.to_timedelta(numeric.loc[serial], unit="D")
    return parsed


def completed_months(visit, birth):
    months = ((visit.dt.year - birth.dt.year) * 12 + visit.dt.month - birth.dt.month
              - (visit.dt.day < birth.dt.day).astype(int))
    return months.where(visit.notna() & birth.notna() & (visit >= birth) & (months >= 0))


def age_groups(months, rule):
    limits = (11, 60, 120, 180) if rule == "old" else (11, 71, 131, 191)
    if rule not in {"old", "new"}:
        raise ValueError(f"Unknown age rule: {rule}")
    return pd.Series(np.select(
        [months.isna(), *(months <= bound for bound in limits)],
        [AGE_LABELS[-1], *AGE_LABELS[:4]], default=AGE_LABELS[4],
    ), index=months.index)


def valid_months(values):
    number = pd.to_numeric(values, errors="coerce")
    valid = number.notna() & np.isfinite(number) & (number >= 0) & (number % 1 == 0)
    return number.where(valid), valid


def _icd(values):
    return values.astype("string").str.strip().str.upper().replace({"": pd.NA})


def load_and_audit(path):
    raw = pd.read_excel(path, sheet_name="DS-BenhNhan", usecols=[
        "icdNV", "icdxuatvien", "check_in_date", "date_of_birth", "month",
    ])
    catalog = pd.read_excel(path, sheet_name="DS-MaBenh", usecols=["MAICD", "TENNHOMICD"])
    catalog["MAICD"] = _icd(catalog.MAICD)
    conflicts = catalog.groupby("MAICD").TENNHOMICD.nunique(dropna=False)
    if (conflicts > 1).any():
        raise ValueError("Catalog has conflicting ICD-group mappings; no mapping is guessed")
    mapping = catalog.drop_duplicates("MAICD").set_index("MAICD").TENNHOMICD
    visit, birth = parse_dates(raw.check_in_date), parse_dates(raw.date_of_birth)
    derived = completed_months(visit, birth)
    month, valid = valid_months(raw.month)
    both = valid & derived.notna()
    delta = month[both] - derived[both]
    chosen = month.fillna(derived)
    code = _icd(raw.icdxuatvien).fillna(_icd(raw.icdNV))
    groups = code.map(mapping).fillna(UNKNOWN_GROUP)
    old_age = age_groups(derived, "old")
    new_age = age_groups(chosen, "new")
    if visit.isna().any():
        raise ValueError(f"{visit.isna().sum()} rows have no valid encounter date; cannot silently discard them")
    frame = pd.DataFrame({"period": visit.dt.to_period("M").astype(str),
                          "disease_target": groups, "old_age": old_age, "new_age": new_age})
    audit = {
        "raw_rows": len(raw), "valid_excel_month": int(valid.sum()),
        "missing_excel_month": int(raw.month.isna().sum()),
        "negative_excel_month": int((pd.to_numeric(raw.month, errors="coerce") < 0).sum()),
        "other_invalid_excel_month": int((~valid & raw.month.notna() & ~(pd.to_numeric(raw.month, errors="coerce") < 0)).sum()),
        "valid_date_age": int(derived.notna().sum()), "missing_birth_date": int(birth.isna().sum()),
        "birth_after_visit": int((birth > visit).sum()),
        "both_age_sources_valid": int(both.sum()), "exact_month_match": int((delta == 0).sum()),
        "different_month": int((delta != 0).sum()), "difference_over_12_months": int((delta.abs() > 12).sum()),
        "max_absolute_month_difference": float(delta.abs().max()),
        "raw_month_min": float(month.min()), "raw_month_max": float(month.max()),
        "excel_month_at_least_216": int((month >= 216).sum()),
        "fallback_to_dates": int((~valid & derived.notna()).sum()),
        "new_unknown_age": int(chosen.isna().sum()), "old_unknown_age": int(derived.isna().sum()),
        "age_group_changed": int((old_age != new_age).sum()),
        "missing_icd": int(code.isna().sum()), "unmapped_icd_rows": int((code.notna() & ~code.isin(mapping.index)).sum()),
        "period_from": frame.period.min(), "period_to": frame.period.max(),
        "last_encounter_date": str(visit.max().date()), "observed_periods": int(frame.period.nunique()),
        "disease_groups": int(frame.disease_target.nunique()),
        "source_last_month_may_be_partial": bool(visit.max().day < visit.max().days_in_month),
        "old_age_counts": old_age.value_counts().to_dict(), "new_age_counts": new_age.value_counts().to_dict(),
    }
    transitions = pd.crosstab(old_age, new_age).reindex(index=AGE_LABELS, columns=AGE_LABELS, fill_value=0)
    differences = delta.value_counts().sort_index().rename_axis("excel_minus_completed_months").reset_index(name="rows")
    return frame, audit, transitions, differences


def monthly_counts(frame, rule):
    result = frame.groupby(["period", "disease_target", f"{rule}_age"], sort=True).size().reset_index(name="case_count")
    return result.rename(columns={f"{rule}_age": "age_group"})
