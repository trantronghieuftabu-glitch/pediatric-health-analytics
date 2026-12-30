"""Independent raw-window checks, target sums, and historical comparisons."""
from collections import Counter
import math
import numpy as np
import pandas as pd
from build_features import build_weather_features
from build_targets import expand_count_targets
from io_utils import sha256_file


def distribution(values):
    return {"min": int(values.min()), "median": float(np.median(values)), "mean": float(values.mean()), "p90": float(np.quantile(values, .90)), "p95": float(np.quantile(values, .95)), "p99": float(np.quantile(values, .99)), "max": int(values.max()), "zero_fraction": float((values == 0).mean())}


def direct_weather(hourly, anchor, feature_names):
    """Recompute from hourly values, without the production aggregation helpers."""
    days = []
    for offset in range(-6, 1):
        date = anchor + pd.Timedelta(days=offset)
        rows = hourly.loc[hourly.time.dt.normalize() == date]
        assert len(rows) > 0
        weather = Counter(rows.weather_code.dropna().tolist())
        max_frequency = max(weather.values())
        day = {"weather_code": min(code for code, n in weather.items() if n == max_frequency)}
        for variable, raw in [("temperature", "temperature_2m"), ("humidity", "relative_humidity_2m"), ("wind_speed", "wind_speed_10m")]:
            values = rows[raw].dropna().to_numpy()
            day[variable + "_mean"] = float(np.mean(values))
            day[variable + "_max"] = float(np.max(values))
            day[variable + "_min"] = float(np.min(values))
        day["rain_sum"] = float(rows.rain.sum())
        day["precipitation_sum"] = float(rows.precipitation.sum())
        day["wind_gust_max"] = float(rows.wind_gusts_10m.max())
        day["rain_day"] = int(day["rain_sum"] > 0)
        days.append(day)
    result = {}
    for feature in feature_names:
        prefix, suffix = feature.rsplit("_", 1)
        if suffix == "current":
            result[feature] = days[-1][prefix]
        else:
            window = int(suffix[:-1])
            selected = days[-window:]
            if prefix == "rain_days":
                value = sum(d["rain_day"] for d in selected)
            elif prefix == "rain_max_daily":
                value = max(d["rain_sum"] for d in selected)
            else:
                aggregation = prefix.rsplit("_", 1)[-1]
                values = [d[prefix] for d in selected]
                value = {"mean": np.mean, "max": np.max, "min": np.min, "sum": np.sum}[aggregation](values)
            result[feature] = float(value)
        if feature != "weather_code_current":
            result[feature] = round(result[feature], 6)
    return result, days


def compare_reference(frames, config):
    result = {}
    for key, frame in frames.items():
        ref = config["historical_validation_references"][f"data/processed/{key}.csv.gz"]
        from pathlib import Path
        path = Path(ref["path"])
        if not path.is_file():
            result[key] = {"status": "NOT_ESTABLISHED", "reason": "Historical reference no longer available"}
            continue
        assert sha256_file(path) == ref["sha256"]
        old = pd.read_csv(path, dtype={"query_id": str, "disease_group_id": str})
        actual = frame.copy()
        for column in actual:
            if str(actual[column].dtype).startswith("datetime64"):
                actual[column] = actual[column].dt.strftime("%Y-%m-%d")
        if key == "targets":
            actual = actual[["query_id", "disease_group_id", "case_count_h14"]]
            old = old[actual.columns]
        assert len(actual) == len(old) and list(actual.columns) == list(old.columns)
        numeric = actual.select_dtypes(include="number").columns.tolist()
        text = [c for c in actual if c not in numeric]
        assert actual[text].astype(str).equals(old[text].astype(str))
        difference = float(np.max(np.abs(actual[numeric].to_numpy(dtype=float) - old[numeric].to_numpy(dtype=float))))
        assert difference <= 1e-12, (key, difference)
        result[key] = {"status": "PASS", "rows": len(actual), "max_numeric_difference": difference, "reference_path": str(path)}
    return result


def validate(contexts, targets, daily_cases, hourly, daily_weather, provenance, catalog, splits, split_metadata, config, compare_v3=False):
    features = config["feature_order"]
    assert len(features) == 45 and len(set(features)) == 45
    assert contexts.columns.tolist() == ["query_id", "anchor_date", *features]
    assert not contexts.query_id.duplicated().any()
    assert not contexts[features].isna().any().any()
    categorical = ["age_group", "gender", "season"]
    for column in categorical:
        assert set(contexts[column]).issubset(config["category_mappings"][column])
    assert np.isfinite(contexts[[c for c in features if c not in categorical]].to_numpy(dtype=float)).all()
    assert contexts.month.between(1, 12).all()
    assert not any("case_count" in f or "disease" in f or "has_case" in f for f in features)
    assert targets.columns.tolist() == ["query_id", "disease_group_id", "case_count_h14"]
    assert not targets.duplicated(["query_id", "disease_group_id"]).any()
    assert pd.api.types.is_integer_dtype(targets.case_count_h14) and (targets.case_count_h14 > 0).all()
    assert set(targets.query_id).issubset(contexts.query_id)
    assert set(targets.disease_group_id).issubset(catalog.disease_group_id)
    ids = {s: splits[s].query_id.tolist() for s in ["train", "validation", "test"]}
    assert not any(set(ids[a]) & set(ids[b]) for a,b in [("train","validation"),("train","test"),("validation","test")])
    for previous, following in [("train", "validation"), ("validation", "test")]:
        assert pd.Timestamp(split_metadata[previous]["date_to"]) + pd.Timedelta(days=13) < pd.Timestamp(split_metadata[following]["date_from"])
    assert split_metadata["purge_gap_days"] == 13
    for name in ["purge_train_validation", "purge_validation_test"]:
        assert split_metadata[name]["unique_anchor_dates"] == 13
    use = provenance.loc[provenance.anchor_date.isin(contexts.anchor_date)]
    for end in ["current_end", "lookback_3d_end", "lookback_7d_end"]:
        assert (use[end] <= use.anchor_date).all()
    assert ((use.lookback_3d_end-use.lookback_3d_start).dt.days == 2).all()
    assert ((use.lookback_7d_end-use.lookback_7d_start).dt.days == 6).all()
    weather_names = features[6:]
    days_to_check = sorted(set([pd.Timestamp(contexts.anchor_date.min()), pd.Timestamp(contexts.anchor_date.max()), pd.Timestamp("2024-08-26"), *[pd.Timestamp(split_metadata[s][key]) for s in ids for key in ["date_from", "date_to"]]]))
    rng = np.random.default_rng(42)
    available_dates = contexts.anchor_date.drop_duplicates().to_numpy()
    days_to_check = sorted(set(days_to_check + [pd.Timestamp(d) for d in rng.choice(available_dates, 5, replace=False)]))
    max_weather_error = 0.0
    for day in days_to_check:
        direct, _ = direct_weather(hourly, day, weather_names)
        stored = contexts.loc[contexts.anchor_date == day].iloc[0]
        difference = max(abs(direct[f] - stored[f]) for f in weather_names)
        assert difference <= 1e-10, (str(day), difference)
        max_weather_error = max(max_weather_error, difference)
    # A directed counterfactual test: change only future daily weather.
    anchor = pd.Timestamp("2024-08-26")
    perturbed = daily_weather.copy()
    numeric = perturbed.select_dtypes(include="number").columns
    perturbed.loc[perturbed.date > anchor, numeric] += 10000
    future_features, _, _ = build_weather_features(perturbed)
    stored_weather = contexts.loc[contexts.anchor_date == anchor, weather_names].iloc[0].to_numpy(dtype=float)
    after = future_features.loc[future_features.anchor_date == anchor, weather_names].iloc[0].to_numpy(dtype=float)
    assert np.array_equal(stored_weather, after)
    disease_ids = catalog.disease_group_id.tolist()
    selected_ids = []
    for day in days_to_check:
        selected_ids.extend(contexts.loc[contexts.anchor_date == day, "query_id"].tolist()[:2])
    selected_ids += ["Q20240826_C00", "Q20241014_C06"]
    selected_ids = list(dict.fromkeys(selected_ids))
    target_subset = targets.loc[targets.query_id.isin(selected_ids)]
    matrix = expand_count_targets(target_subset, selected_ids, disease_ids)
    independent_checks = []
    for i, query_id in enumerate(selected_ids):
        context = contexts.loc[contexts.query_id == query_id].iloc[0]
        day = pd.Timestamp(context.anchor_date)
        rows = daily_cases.loc[daily_cases.date.between(day, day+pd.Timedelta(days=13)) & (daily_cases.age_group == context.age_group) & (daily_cases.gender == context.gender)]
        direct = rows.groupby("disease_group_id").case_count_day.sum().reindex(disease_ids, fill_value=0).to_numpy(dtype=np.int64)
        assert np.array_equal(matrix[i], direct)
        independent_checks.append({"query_id": query_id, "disease_pairs_checked": len(disease_ids), "window_start": str(day.date()), "window_end": str((day+pd.Timedelta(days=13)).date()), "max_count": int(direct.max())})
    assert (matrix == 0).any() and (matrix == 1).any() and (matrix == 4).any() and (matrix >= 100).any()
    # All conceptual pairs include implicit zero targets; no binary conversion.
    all_counts = expand_count_targets(targets, contexts.query_id.tolist(), disease_ids)
    assert int(all_counts.sum()) == int(targets.case_count_h14.sum())
    summary = []
    context_index = contexts.set_index("query_id")
    for i, disease_id in enumerate(disease_ids):
        row = {"disease_group_id": disease_id, "disease_group_name": catalog.iloc[i].disease_group_name, **distribution(all_counts[:,i])}
        for split, query_ids in ids.items():
            indices = context_index.index.get_indexer(query_ids)
            values = all_counts[indices,i]
            row.update({f"{split}_queries":len(values),f"{split}_nonzero_queries":int((values>0).sum()),f"{split}_window_sum":int(values.sum()),f"{split}_mean_count":float(values.mean())})
        summary.append(row)
    references = compare_reference({"contexts": contexts, "daily_cases":daily_cases, "targets":targets}, config) if compare_v3 else {"status":"NOT_ESTABLISHED", "reason":"Historical comparison not requested; local raw rebuild remains self-contained"}
    first_weather = pd.Timestamp(daily_weather.date.min())
    first_anchor = pd.Timestamp(contexts.anchor_date.min())
    assert first_anchor >= first_weather + pd.Timedelta(days=6)
    assert contexts.anchor_date.max()+pd.Timedelta(days=13) <= daily_cases.date.max()
    return {
        "status":"PASS" if compare_v3 and all(x["status"]=="PASS" for x in references.values()) else "PASS_WITH_FINDINGS",
        "checks":{"feature_count_45":True,"feature_order":True,"feature_categories_and_numeric_finite":True,"no_future_calendar_date_weather":True,"future_weather_perturbation_invariant":True,"raw_current_3d_7d_recompute":True,"target_integer_counts_not_boolean":True,"target_direct_daily_sum":True,"zero_one_four_high_count_cases":True,"missing_valid_pair_expands_zero":True,"no_query_overlap":True,"h14_purge":True,"incomplete_initial_7d_history_excluded":True,"complete_h14_target_coverage":True},
        "raw_weather_validation_dates":[str(d.date()) for d in days_to_check],"raw_weather_max_numeric_difference":max_weather_error,
        "direct_target_checks":independent_checks,"target_pairs_recomputed":len(selected_ids)*len(disease_ids),
        "count_distribution_dense_including_zeros":distribution(all_counts),"count_distribution_sparse_nonzero":distribution(targets.case_count_h14.to_numpy()),
        "dense_pairs":int(all_counts.size),"sparse_rows":len(targets),"contexts":len(contexts),"candidate_disease_groups":len(disease_ids),
        "historical_v3_comparison":references,"first_usable_anchor":str(first_anchor.date()),"last_usable_anchor":str(contexts.anchor_date.max().date()),
        "first_raw_weather_day":str(first_weather.date()),"first_anchor_explanation_vi":"Cần đủ 7 ngày D-6..D; không impute/ffill. Đồng thời cần đủ H14 encounters D..D+13.",
        "limitations":["Current weather là cả ngày D, không khẳng định đã biết tại đầu ngày/intraday.","TRAIN/VAL/TEST là exact V3 protocol; TEST đã được nghiên cứu trong audit trước, không còn untouched holdout cho tuning tương lai.","Adjacent H14 windows overlap; encounter counts không phải số trẻ duy nhất hoặc incidence cộng đồng.","Giữ 311 catalog groups và context tuổi không rõ/>15 để tái tạo V3; Phase 1 không medical filtering hoặc chọn disease theo TEST."],
    }, pd.DataFrame(summary)
