"""Hospital encounter COUNT targets, never binary classification labels."""
from __future__ import annotations
import numpy as np
import pandas as pd


def build_count_targets(daily_cases: pd.DataFrame, contexts: pd.DataFrame) -> pd.DataFrame:
    """Sparse nonzero sums for exactly D..D+13 and the same age/sex/group."""
    source = daily_cases[["date", "age_group", "gender", "disease_group_id", "case_count_day"]].copy()
    source["date"] = pd.to_datetime(source["date"]).dt.normalize()
    if (source.case_count_day < 0).any():
        raise ValueError("Encounter counts cannot be negative")
    if source.duplicated(["date", "age_group", "gender", "disease_group_id"]).any():
        raise ValueError("Duplicate daily count identity")
    pieces = []
    for offset in range(14):
        part = source.copy()
        part["anchor_date"] = part["date"] - pd.Timedelta(days=offset)
        pieces.append(part)
    joined = pd.concat(pieces, ignore_index=True).merge(
        contexts[["query_id", "anchor_date", "age_group", "gender"]],
        on=["anchor_date", "age_group", "gender"], how="inner", validate="many_to_one",
    )
    result = joined.groupby(["query_id", "disease_group_id"], as_index=False).case_count_day.sum()
    result = result.rename(columns={"case_count_day": "case_count_h14"})
    result = result.loc[result.case_count_h14 > 0].sort_values(["query_id", "disease_group_id"], kind="stable").reset_index(drop=True)
    result["case_count_h14"] = result.case_count_h14.astype("int64")
    return result[["query_id", "disease_group_id", "case_count_h14"]]


def expand_count_targets(targets: pd.DataFrame, query_ids: list[str], disease_ids: list[str]) -> np.ndarray:
    """Missing VALID pair is zero, including diseases with no recorded cases.

    Validate identities; unknown IDs are errors, not silently interpreted as zero.
    Future training must pass the explicit contexts/catalog universe.
    """
    if len(query_ids) != len(set(query_ids)) or len(disease_ids) != len(set(disease_ids)):
        raise ValueError("Duplicate query/disease universe")
    if targets.duplicated(["query_id", "disease_group_id"]).any():
        raise ValueError("Duplicate target identity")
    if pd.api.types.is_bool_dtype(targets.case_count_h14.dtype):
        raise ValueError("Count targets cannot be boolean labels")
    values = pd.to_numeric(targets.case_count_h14, errors="raise").to_numpy()
    if not np.isfinite(values).all() or (values < 0).any() or (values != np.floor(values)).any():
        raise ValueError("Target counts must be finite nonnegative integers")
    if not set(targets.query_id).issubset(query_ids) or not set(targets.disease_group_id).issubset(disease_ids):
        raise ValueError("Target ID outside explicit universe")
    q = {key: index for index, key in enumerate(query_ids)}
    d = {key: index for index, key in enumerate(disease_ids)}
    matrix = np.zeros((len(q), len(d)), dtype=np.int64)
    matrix[targets.query_id.map(q).to_numpy(dtype=int), targets.disease_group_id.map(d).to_numpy(dtype=int)] = values.astype(np.int64)
    return matrix
