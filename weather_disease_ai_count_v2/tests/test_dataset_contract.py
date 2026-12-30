import ast
import hashlib
import json
from pathlib import Path
import numpy as np
import pandas as pd
import pytest
from build_targets import build_count_targets, expand_count_targets
from build_features import build_weather_features, build_contexts, add_calendar_features
from build_schemas import feature_schema, target_schema
from split_data import split_anchor_dates_with_purge
from io_utils import write_csv, sha256_file, workspace_path


W = Path(__file__).resolve().parents[1]
CONFIG = json.loads((W / "configs/dataset_config.json").read_text(encoding="utf-8"))


def test_h14_preserves_counts_and_includes_only_d_through_d_plus_13():
    anchor = pd.Timestamp("2024-08-26")
    rows = [(0, "Nam", "1-5 tuổi", 1), (2, "Nam", "1-5 tuổi", 4), (13, "Nam", "1-5 tuổi", 100), (14, "Nam", "1-5 tuổi", 900), (-1, "Nam", "1-5 tuổi", 900), (3, "Nữ", "1-5 tuổi", 900), (3, "Nam", "6-10 tuổi", 900)]
    daily = pd.DataFrame([{"date":anchor+pd.Timedelta(days=offset),"gender":sex,"age_group":age,"disease_group_id":"A","case_count_day":count} for offset,sex,age,count in rows])
    contexts = pd.DataFrame([{"query_id":"Q","anchor_date":anchor,"age_group":"1-5 tuổi","gender":"Nam"}])
    target = build_count_targets(daily,contexts)
    assert target.to_dict("records") == [{"query_id":"Q","disease_group_id":"A","case_count_h14":105}]
    assert target.case_count_h14.dtype == "int64"


@pytest.mark.parametrize("count", [0,1,4,100])
def test_zero_one_four_hundred_roundtrip(count):
    target = pd.DataFrame([{"query_id":"Q","disease_group_id":"A","case_count_h14":count}] if count else [],columns=["query_id","disease_group_id","case_count_h14"])
    dense = expand_count_targets(target,["Q"],["A","NEVER_OBSERVED"])
    np.testing.assert_array_equal(dense,[[count,0]])
    assert dense.dtype == "int64"


@pytest.mark.parametrize("bad", [-1,1.5,float("nan"),True])
def test_invalid_count_is_not_silently_converted(bad):
    with pytest.raises(ValueError):
        expand_count_targets(pd.DataFrame([{"query_id":"Q","disease_group_id":"A","case_count_h14":bad}]),["Q"],["A"])


def test_missing_valid_pair_zero_but_unknown_identity_is_error():
    target = pd.DataFrame([{"query_id":"Q","disease_group_id":"A","case_count_h14":4}])
    np.testing.assert_array_equal(expand_count_targets(target,["Q","Q2"],["A","B"]),[[4,0],[0,0]])
    with pytest.raises(ValueError,match="outside"):
        expand_count_targets(target,["Q2"],["A","B"])
    with pytest.raises(ValueError,match="Duplicate target"):
        expand_count_targets(pd.concat([target,target]),["Q"],["A"])


def daily_weather():
    i = np.arange(20)
    return pd.DataFrame({"date":pd.date_range("2024-01-01",periods=20),"weather_code_daily":51,"temperature_mean_daily":20+i,"temperature_max_daily":30+i,"temperature_min_daily":10+i,"humidity_mean_daily":60+i,"humidity_max_daily":80+i,"humidity_min_daily":40+i,"wind_speed_mean_daily":5+i,"wind_speed_max_daily":15+i,"precipitation_sum_daily":2*i,"rain_sum_daily":i,"wind_gust_max_daily":50+i})


def test_3d_7d_means_extremes_sums_rain_days_and_history_boundary():
    features,provenance,weather_names = build_weather_features(daily_weather())
    row = features.iloc[10]
    assert row.temperature_mean_3d == 29
    assert row.temperature_max_3d == 40
    assert row.temperature_min_3d == 18
    assert row.precipitation_sum_3d == 54
    assert row.rain_sum_3d == 27
    assert row.rain_days_3d == 3
    assert row.rain_sum_7d == 49
    assert row.rain_max_daily_7d == 10
    assert row.rain_days_7d == 7
    assert row.wind_gust_max_7d == 60
    assert not (~features[weather_names].isna().any(axis=1)).iloc[:6].any()
    assert (~features[weather_names].isna().any(axis=1)).iloc[6:].all()
    assert (provenance.lookback_7d_end <= provenance.anchor_date).all()


def test_future_weather_invariance_and_past_weather_negative_control():
    daily = daily_weather()
    before,_,columns = build_weather_features(daily)
    anchor = daily.date.iloc[10]
    future = daily.copy()
    numeric = future.select_dtypes(include="number").columns
    future.loc[future.date>anchor,numeric] += 10000
    after,_,_ = build_weather_features(future)
    np.testing.assert_array_equal(before.loc[10,columns].to_numpy(),after.loc[10,columns].to_numpy())
    past = daily.copy()
    past.loc[past.date==anchor-pd.Timedelta(days=1),"rain_sum_daily"] += 100
    changed,_,_ = build_weather_features(past)
    assert changed.loc[10,"rain_sum_3d"] == before.loc[10,"rain_sum_3d"]+100


def test_context_start_and_end_require_7d_history_and_14d_target_coverage():
    weather,_,columns = build_weather_features(daily_weather())
    cases = pd.DataFrame({"date":pd.to_datetime(["2024-01-01","2024-01-30"]),"age_group":["1-5 tuổi"]*2,"gender":["Nam"]*2})
    contexts,features,metadata = build_contexts(cases,weather,columns)
    assert len(features) == 45
    assert contexts.anchor_date.min() == pd.Timestamp("2024-01-07")
    assert contexts.anchor_date.max() == pd.Timestamp("2024-01-17")


def test_calendar_contract_uses_anchor_month_and_36525():
    frame = add_calendar_features(pd.DataFrame({"anchor_date":["2024-02-29"]}))
    assert frame.month.iloc[0] == 2 and frame.season.iloc[0] == "Mùa khô"
    assert frame.day_of_year_sin.iloc[0] == pytest.approx(np.sin(2*np.pi*60/365.25))


def test_temporal_split_has_thirteen_day_purge_and_no_h14_overlap():
    splits = split_anchor_dates_with_purge(pd.date_range("2021-01-01",periods=100))
    assert len(splits["purge_train_validation"]) == len(splits["purge_validation_test"]) == 13
    assert splits["train"].max()+pd.Timedelta(days=13) < splits["validation"].min()
    assert splits["validation"].max()+pd.Timedelta(days=13) < splits["test"].min()


def test_schema_is_complete_for_each_of_45_features_and_count_target():
    schema = feature_schema(CONFIG)
    assert [x["name"] for x in schema["features"]] == CONFIG["feature_order"]
    assert [x["position"] for x in schema["features"]] == list(range(45))
    for item in schema["features"]:
        assert {"name","position","source","window","aggregation","unit","description_vi","uses_future_data"}.issubset(item)
        assert not item["uses_future_data"] and item["description_vi"]
    rain = next(x for x in schema["features"] if x["name"]=="rain_sum_7d")
    assert rain["aggregation"] == "SUM" and rain["unit"] == "mm" and rain["window"] == "D-6..D"
    assert target_schema()["missing_valid_pair_means"] == 0


@pytest.mark.parametrize("module", CONFIG["frozen_contract_source"]["unchanged_function_hashes"])
def test_v2_frozen_pure_functions_match_recorded_v3_contract(module):
    text=(W/f"src/{module}.py").read_text(encoding="utf-8")
    functions={n.name:ast.get_source_segment(text,n) for n in ast.parse(text).body if isinstance(n,ast.FunctionDef)}
    for name,expected in CONFIG["frozen_contract_source"]["unchanged_function_hashes"][module].items():
        assert hashlib.sha256(functions[name].encode()).hexdigest()==expected


def test_gzip_is_deterministic_independent_of_output_filename(tmp_path):
    frame=pd.DataFrame({"x":[0,1,4,100]})
    a=tmp_path/"one.csv.gz";b=tmp_path/"two.csv.gz"
    write_csv(a,frame);write_csv(b,frame)
    assert sha256_file(a)==sha256_file(b)
    with pytest.raises(ValueError):
        workspace_path(tmp_path,"../outside.csv")
