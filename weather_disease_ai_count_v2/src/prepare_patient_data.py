"""Prepare research counts from the recorded age at the encounter."""
from __future__ import annotations
from pathlib import Path
from typing import Any, Iterable
import numpy as np
import pandas as pd
import unicodedata
PATIENT_COLUMNS = ['icdNV', 'icdxuatvien', 'check_in_date', 'gender']
MONTH_AGE_COLUMNS = ['month_age', 'month']
CATALOG_COLUMNS = ['MAICD', 'IDNHOMICD', 'TENNHOMICD', 'MANHOMBAOCAO']


def normalize_icd_series(series: pd.Series) -> pd.Series:
    values = series.astype("string").str.strip().str.upper()
    values = values.str.replace("†", "", regex=False).str.replace("*", "", regex=False)
    return values.replace({"": pd.NA, "<NA>": pd.NA, "NAN": pd.NA, "NONE": pd.NA})


def normalize_identifier_series(series: pd.Series) -> pd.Series:
    values = series.astype("string").str.strip()
    values = values.str.replace(r"^(-?\d+)\.0+$", r"\1", regex=True)
    return values.replace({"": pd.NA, "<NA>": pd.NA, "NAN": pd.NA, "NONE": pd.NA})


def parse_mixed_date_series(series: pd.Series) -> pd.Series:
    parsed = pd.to_datetime(series, errors="coerce", dayfirst=True)
    numeric = pd.to_numeric(series, errors="coerce")
    excel_serial = numeric.between(20_000, 80_000) & numeric.notna()
    if excel_serial.any():
        parsed.loc[excel_serial] = pd.Timestamp("1899-12-30") + pd.to_timedelta(
            numeric.loc[excel_serial], unit="D"
        )
    return parsed


def _fold_text(value: str) -> str:
    normalized = unicodedata.normalize("NFKD", value)
    return "".join(char for char in normalized if not unicodedata.combining(char)).lower()


def normalize_gender(value: object) -> str:
    if pd.isna(value):
        return "Không rõ"
    text = str(value).strip()
    folded = _fold_text(text)
    if folded in {"nam", "male", "m", "1"}:
        return "Nam"
    if folded in {"nu", "female", "f", "0", "2"}:
        return "Nữ"
    return text or "Không rõ"


def age_to_group(age_years: pd.Series) -> pd.Series:
    conditions = [
        age_years.isna(),
        age_years < 1,
        age_years <= 5,
        age_years <= 10,
        age_years <= 15,
    ]
    choices = ["Không rõ", "Dưới 1 tuổi", "1-5 tuổi", "6-10 tuổi", "11-15 tuổi"]
    return pd.Series(
        np.select(conditions, choices, default="Trên 15 tuổi"), index=age_years.index
    )


def _require_columns(frame: pd.DataFrame, columns: Iterable[str], name: str) -> None:
    missing = sorted(set(columns) - set(frame.columns))
    if missing:
        raise ValueError(f"{name} is missing required columns: {missing}")


def prepare_catalog(raw_catalog: pd.DataFrame) -> pd.DataFrame:
    _require_columns(raw_catalog, CATALOG_COLUMNS, "DS-MaBenh")
    catalog = raw_catalog[CATALOG_COLUMNS].copy()
    catalog["icd_code"] = normalize_icd_series(catalog["MAICD"])
    catalog["disease_group_id"] = normalize_identifier_series(catalog["IDNHOMICD"])
    catalog["disease_group_name"] = catalog["TENNHOMICD"].astype("string").str.strip()
    catalog["report_group_code"] = normalize_identifier_series(catalog["MANHOMBAOCAO"])
    catalog = catalog.dropna(subset=["icd_code", "disease_group_id", "disease_group_name"])
    catalog = catalog.drop_duplicates("icd_code", keep="last")
    return catalog[
        ["icd_code", "disease_group_id", "disease_group_name", "report_group_code"]
    ].sort_values("icd_code", kind="mergesort").reset_index(drop=True)


def _canonical_group_catalog(
    icd_catalog: pd.DataFrame, mapped_encounters: pd.DataFrame
) -> pd.DataFrame:
    choices = icd_catalog[
        ["disease_group_id", "disease_group_name", "report_group_code"]
    ].drop_duplicates().copy()
    observed = (
        mapped_encounters.groupby(
            ["disease_group_id", "disease_group_name", "report_group_code"],
            dropna=False,
        )
        .size()
        .reset_index(name="observed_case_count_for_mapping")
    )
    choices = choices.merge(
        observed,
        on=["disease_group_id", "disease_group_name", "report_group_code"],
        how="left",
    )
    choices["observed_case_count_for_mapping"] = (
        choices["observed_case_count_for_mapping"].fillna(0).astype("int64")
    )
    choices = choices.sort_values(
        [
            "disease_group_id",
            "observed_case_count_for_mapping",
            "disease_group_name",
            "report_group_code",
        ],
        ascending=[True, False, True, True],
        kind="mergesort",
        na_position="last",
    ).drop_duplicates("disease_group_id", keep="first")
    return choices.sort_values("disease_group_id", kind="mergesort").reset_index(drop=True)


def build_daily_cases_from_frames(
    raw_patients: pd.DataFrame, raw_catalog: pd.DataFrame
) -> tuple[pd.DataFrame, pd.DataFrame, dict[str, Any]]:
    """Normalize encounters using the validated V2 mapping and age rules."""
    _require_columns(raw_patients, PATIENT_COLUMNS, "DS-BenhNhan")
    icd_catalog = prepare_catalog(raw_catalog)
    age_column = "month_age" if "month_age" in raw_patients else "month"
    months = pd.to_numeric(raw_patients.get(age_column, pd.Series(np.nan, index=raw_patients.index)), errors="coerce")
    patients = raw_patients[PATIENT_COLUMNS].copy()
    patients["month_age"] = months.where(np.isfinite(months) & (months >= 0) & (months % 1 == 0))
    patients["check_in_date"] = parse_mixed_date_series(patients["check_in_date"])
    patients["icdNV"] = normalize_icd_series(patients["icdNV"])
    patients["icdxuatvien"] = normalize_icd_series(patients["icdxuatvien"])
    patients["main_icd"] = normalize_icd_series(
        patients["icdxuatvien"].fillna(patients["icdNV"])
    )
    eligible = patients.dropna(subset=["check_in_date", "main_icd"]).copy()
    mapped_all = eligible.merge(
        icd_catalog, left_on="main_icd", right_on="icd_code", how="left"
    )
    unmapped = mapped_all[mapped_all["disease_group_id"].isna()].copy()
    mapped = mapped_all.dropna(subset=["disease_group_id", "disease_group_name"]).copy()
    mapped["gender_normalized"] = mapped["gender"].map(normalize_gender)
    mapped["age_group"] = age_to_group(mapped["month_age"] / 12)
    mapped["date"] = mapped["check_in_date"].dt.normalize()

    candidate_catalog = _canonical_group_catalog(icd_catalog, mapped)
    daily = (
        mapped.groupby(
            ["date", "age_group", "gender_normalized", "disease_group_id"],
            dropna=False,
            sort=True,
        )
        .size()
        .reset_index(name="case_count_day")
        .rename(columns={"gender_normalized": "gender"})
    )
    daily = daily.merge(
        candidate_catalog[
            ["disease_group_id", "disease_group_name", "report_group_code"]
        ],
        on="disease_group_id",
        how="left",
        validate="many_to_one",
    )
    daily = daily[
        [
            "date",
            "age_group",
            "gender",
            "disease_group_id",
            "disease_group_name",
            "case_count_day",
        ]
    ].sort_values(
        ["date", "age_group", "gender", "disease_group_id"], kind="mergesort"
    ).reset_index(drop=True)
    daily["case_count_day"] = daily["case_count_day"].astype("int64")
    if daily.duplicated(
        ["date", "age_group", "gender", "disease_group_id"]
    ).any():
        raise ValueError("Daily case key is not unique")
    if daily["disease_group_name"].isna().any():
        raise ValueError("Daily cases contain invalid disease mapping")

    stats = {
        "raw_patient_rows": int(len(raw_patients)),
        "eligible_patient_rows": int(len(eligible)),
        "mapped_patient_rows": int(len(mapped)),
        "unmapped_patient_rows": int(len(unmapped)),
        "mapping_success_rate": float(len(mapped) / len(eligible)) if len(eligible) else 0.0,
        "daily_case_rows": int(len(daily)),
        "total_case_count_day": int(daily["case_count_day"].sum()),
        "patient_date_from": str(daily["date"].min().date()),
        "patient_date_to": str(daily["date"].max().date()),
        "age_groups": sorted(str(value) for value in daily["age_group"].unique()),
        "gender_values": sorted(str(value) for value in daily["gender"].unique()),
        "age_gender_pairs": int(daily[["age_group", "gender"]].drop_duplicates().shape[0]),
        "observed_disease_groups": int(daily["disease_group_id"].nunique()),
        "candidate_disease_groups": int(candidate_catalog["disease_group_id"].nunique()),
        "raw_month_interpretation": "recorded_age_in_months_at_encounter",
    }
    return daily, candidate_catalog, stats
