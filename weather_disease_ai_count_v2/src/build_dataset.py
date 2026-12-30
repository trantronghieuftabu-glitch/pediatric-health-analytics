"""Phase 1: raw -> contexts + count targets + exact temporal splits. No models."""
from __future__ import annotations
import argparse
import importlib.metadata
import json
from pathlib import Path
import socket
import sys
import numpy as np
import pandas as pd
from prepare_patient_data import PATIENT_COLUMNS, MONTH_AGE_COLUMNS, CATALOG_COLUMNS, build_daily_cases_from_frames
from prepare_weather_data import read_weather_hourly, build_daily_weather
from build_features import build_weather_features, build_contexts
from build_targets import build_count_targets
from split_data import split_anchor_dates_with_purge, build_split_query_ids
from build_schemas import feature_schema, target_schema
from io_utils import workspace_path, sha256_file, write_csv, write_json
from validate_dataset import validate, direct_weather


WORKSPACE = Path(__file__).resolve().parents[1]


def verify_local_inputs(config):
    for item in config["raw_and_split_provenance"]:
        path = workspace_path(WORKSPACE, item["local_path"])
        if sha256_file(path) != item["copy_sha256"]:
            raise ValueError(f"Input hash differs from frozen provenance: {item['local_path']}")


def save_report(output_dir, validation, patient_stats, weather_stats, splits, samples, daily, hourly, contexts):
    out = ["# Weather AI Count V2 — Phase 1 dataset validation", "", "STATUS: " + validation["status"], "", "Phase 1 chưa train model. Các sample dưới đây chỉ là aggregate, không có patient PII.", "", "## Dữ liệu và quy trình", "", f"Raw encounters: {patient_stats['raw_patient_rows']:,}; mapped: {patient_stats['mapped_patient_rows']:,}; unmapped: {patient_stats['unmapped_patient_rows']} (giữ nguyên rule training V3).", f"Ngày encounter: {patient_stats['patient_date_from']} → {patient_stats['patient_date_to']}. Catalog: {validation['candidate_disease_groups']} groups; observed: {patient_stats['observed_disease_groups']}.", f"Contexts: {validation['contexts']:,}; mỗi context 45 features; usable {validation['first_usable_anchor']} → {validation['last_usable_anchor']}.", "", "| Split | Query | Anchor từ → đến |", "|---|---:|---|", *[f"| {name.upper()} | {splits[name]['queries']:,} | {splits[name]['date_from']} → {splits[name]['date_to']} |" for name in ["train", "validation", "test"]], "", "Purge 13 anchor days tại mỗi boundary. H14 cuối split trước không đụng anchor đầu split sau. Target windows bên trong split vẫn overlap; không coi các labels độc lập.", "", "## Count distribution", "", "Dense distribution bao gồm mọi valid query × 311 groups, kể cả zero; sparse distribution chỉ tính rows >0. Window sums không phải số encounters không trùng lặp.", "", "| Thống kê | Dense gồm zero | Sparse >0 |", "|---|---:|---:|"]
    for key in ["min", "median", "mean", "p90", "p95", "p99", "max", "zero_fraction"]:
        out.append(f"| {key} | {validation['count_distribution_dense_including_zeros'][key]:.6f} | {validation['count_distribution_sparse_nonzero'][key]:.6f} |")
    out.extend(["", "## Feature windows và boundaries", "", "Current = cả ngày D; 3D = D−2..D; 7D = D−6..D. Temperature/humidity/wind mean là mean các daily means; min/max dùng extreme daily values; rain/precipitation sum là SUM, không MEAN; rain_days đếm ngày tổng mưa>0.", f"Raw weather bắt đầu {validation['first_raw_weather_day']}; cần đủ 7 ngày nên usable đầu {validation['first_usable_anchor']}. Không ffill/impute các ngày thiếu history. Cuối usable cần đủ D..D+13 đến hết patient coverage.", f"Independent raw-weather checks: {len(validation['raw_weather_validation_dates'])} dates × 39 weather features; max numeric difference {validation['raw_weather_max_numeric_difference']:.3e}.", "Directed future-weather test: đổi weather sau D không làm feature tại D đổi. Mọi feature source calendar date ≤D. Current cả ngày D không đồng nghĩa đã biết đầy đủ từ đầu ngày; đây là caveat V3 được giữ nguyên.", "", "## So sánh với historical V3", ""])
    out.append("```json\n" + json.dumps(validation["historical_v3_comparison"], ensure_ascii=False, indent=2) + "\n```")
    out.extend(["", "## Một dòng được tạo ra thế nào?", "", "Sample bắt buộc: Q20240826_C00; ngày D=26/08/2024, 1–5 tuổi, Nam.", "", "### Weather 7 ngày trước và gồm D", "", "| Ngày | Nhiệt độ TB °C | Độ ẩm TB % | Gió TB km/h | Rain sum mm |", "|---|---:|---:|---:|---:|"])
    _, days = direct_weather(hourly, pd.Timestamp("2024-08-26"), WORKSPACE_CONFIG["feature_order"][6:])
    for index, values in enumerate(days):
        date = pd.Timestamp("2024-08-26") + pd.Timedelta(days=index-6)
        out.append(f"| {date.date()} | {values['temperature_mean']:.6f} | {values['humidity_mean']:.6f} | {values['wind_speed_mean']:.6f} | {values['rain_sum']:.6f} |")
    out.extend(["", "3D lấy ba ngày cuối bảng; 7D lấy đủ bảy ngày; current lấy dòng 26/08. Các aggregate đã tính lại từ hourly và khớp processed. Giá trị đủ 45 cột nằm trong sample_rows.csv và schemas/feature_schema.json.", "", "### Từng encounter count của viêm phổi, D..D+13", "", "| Ngày | Encounter cùng tuổi/giới/group169 |", "|---|---:|"])
    selected = daily.loc[(daily.disease_group_id == "169") & (daily.age_group == "1-5 tuổi") & (daily.gender == "Nam")].set_index("date").case_count_day
    counts = []
    for date in pd.date_range("2024-08-26", periods=14):
        value = int(selected.get(date, 0)); counts.append(value)
        out.append(f"| {date.date()} | {value} |")
    out.extend(["", f"Tổng = **{sum(counts)} encounter → case_count_h14={sum(counts)}**, không đổi thành1. Ví dụ khác trong sample: Q20241014_C06 có viêm phổi181, nhiễm khuẩn huyết1, và có nhóm zero.", "", f"Independent direct target checks: {validation['target_pairs_recomputed']:,} query–disease pairs; gồm zero/one/four/multiple/high-count. Missing valid pair expands to0 được kiểm tra bằng tests và dense reconstruction.", "", "## Validation checks", ""])
    out.extend([f"- {key}: {'PASS' if value else 'FAIL'}" for key,value in validation["checks"].items()])
    out.extend(["", "## Hạn chế giữ nguyên, không tự sửa", "", *["- " + item for item in validation["limitations"]], "", "## Safety", "", "Không training/booster/model artifact. Không mở DB/backend lifecycle. Network attempts=0 (socket guard). Input copies được hash-check trước/sau; nguồn Eureka chỉ READ. Safety đầu/cuối production được kiểm tra riêng trong dataset_validation.json.", "", "COMMIT = NO", "PUSH = NO"])
    (output_dir / "validation/DATASET_VALIDATION_REPORT.md").write_text("\n".join(out)+"\n", encoding="utf-8")


def build(output_dir, compare_v3=False):
    global WORKSPACE_CONFIG
    output_dir = Path(output_dir).resolve()
    if output_dir.is_relative_to(WORKSPACE):
        raise ValueError("Write the month-age dataset outside the frozen Count V2 workspace")
    output_dir.mkdir(parents=True, exist_ok=False)
    config = json.loads((WORKSPACE / "configs/dataset_config.json").read_text(encoding="utf-8"))
    WORKSPACE_CONFIG = config
    assert config["phase"] == 1 and not config["training_enabled"]
    attempts = []
    def forbidden(*args, **kwargs):
        attempts.append("blocked")
        raise RuntimeError("Phase 1 forbids network access")
    socket.socket.connect = socket.socket.connect_ex = forbidden
    verify_local_inputs(config)
    print("Reading local raw workbook and weather; no patient-level output...", flush=True)
    with pd.ExcelFile(workspace_path(WORKSPACE, config["patient_file"])) as workbook:
        patients = pd.read_excel(workbook, sheet_name=config["patient_sheet"],
                                 usecols=lambda column: column in PATIENT_COLUMNS + MONTH_AGE_COLUMNS)
        raw_catalog = pd.read_excel(workbook, sheet_name=config["disease_sheet"], usecols=CATALOG_COLUMNS)
    daily, catalog, patient_stats = build_daily_cases_from_frames(patients, raw_catalog)
    del patients, raw_catalog
    hourly, weather_stats = read_weather_hourly(workspace_path(WORKSPACE, config["weather_file"]))
    daily_weather = build_daily_weather(hourly)
    weather, provenance, weather_names = build_weather_features(daily_weather)
    contexts, features, context_stats = build_contexts(daily, weather, weather_names)
    assert features == config["feature_order"]
    print(f"Built {len(contexts):,} contexts / 45 features. Building H14 counts...", flush=True)
    targets = build_count_targets(daily, contexts)
    dates = split_anchor_dates_with_purge(contexts.anchor_date.unique(), purge_gap_days=config["purge_gap_days"])
    rebuilt_splits, split_metadata = build_split_query_ids(contexts, dates)
    splits = {}
    for name in ["train", "validation", "test"]:
        exact = pd.read_csv(WORKSPACE / f"data/splits/{name}_query_ids.csv", dtype=str)
        assert exact.equals(rebuilt_splits[name]), f"Rebuilt {name} differs from exact V3 split"
        splits[name] = exact
    original_split_meta = json.loads((WORKSPACE / "data/splits/split_metadata.json").read_text(encoding="utf-8"))
    for name in ["train", "validation", "test", "purge_train_validation", "purge_validation_test", "checks"]:
        assert split_metadata[name] == original_split_meta[name]
    print("Counts and exact splits built. Independent validation...", flush=True)
    validation, disease_summary = validate(contexts, targets, daily, hourly, daily_weather, provenance, catalog, splits, split_metadata, config, compare_v3)
    lookup = targets.set_index(["query_id", "disease_group_id"]).case_count_h14.to_dict()
    sample_ids = ["Q20210107_C00", "Q20240826_C00", "Q20241014_C06"]
    samples = []
    for query_id in sample_ids:
        context = contexts.loc[contexts.query_id==query_id].iloc[0].to_dict()
        for disease_id in ["169", "32", "297", "17"]:
            group = catalog.loc[catalog.disease_group_id==disease_id].iloc[0]
            samples.append({**context,"disease_group_id":disease_id,"disease_group_name":group.disease_group_name,"case_count_h14":int(lookup.get((query_id,disease_id),0))})
    samples = pd.DataFrame(samples)
    verify_local_inputs(config)
    validation.update(patient_statistics=patient_stats, weather_statistics=weather_stats, context_statistics=context_stats, split_metadata=split_metadata, input_provenance=config["raw_and_split_provenance"], network_attempts=len(attempts), model_trained=False, database_opened=False)
    assert not attempts
    output_frames = {"data/processed/contexts.csv.gz":contexts,"data/processed/targets_count_h14.csv.gz":targets,"data/processed/daily_cases.csv.gz":daily,"data/processed/disease_catalog.csv":catalog,"data/interim/daily_weather.csv.gz":daily_weather,"data/interim/weather_date_provenance.csv.gz":provenance,"validation/sample_rows.csv":samples,"validation/disease_count_summary.csv":disease_summary}
    for relative, frame in output_frames.items():
        write_csv(workspace_path(output_dir,relative),frame)
    schema = feature_schema(config)
    assert len(schema["features"])==45
    write_json(output_dir / "schemas/feature_schema.json",schema)
    write_json(output_dir / "schemas/target_schema.json",target_schema())
    outputs = {relative:sha256_file(output_dir/relative) for relative in output_frames}
    metadata = {"workspace":"weather_disease_ai_count_v2","phase":1,"model_trained":False,"patient":patient_stats,"weather":weather_stats,"contexts":context_stats,"feature_order":features,"feature_count":45,"target_storage":"sparse_positive_counts_missing_valid_pair_is_zero","dense_pairs":validation["dense_pairs"],"sparse_count_rows":len(targets),"candidate_disease_groups":len(catalog),"split":split_metadata,"source_provenance":config["raw_and_split_provenance"],"versions":{package:importlib.metadata.version(package) for package in ["numpy","pandas","openpyxl"]},"outputs_sha256":outputs}
    write_json(output_dir / "data/processed/dataset_metadata.json", metadata)
    write_json(output_dir / "validation/dataset_validation.json",validation)
    save_report(output_dir,validation,patient_stats,weather_stats,split_metadata,samples,daily,hourly,contexts)
    print(json.dumps({"status":validation["status"],"raw_encounters":patient_stats["raw_patient_rows"],"mapped_encounters":patient_stats["mapped_patient_rows"],"contexts":len(contexts),"disease_groups":len(catalog),"target_rows":len(targets),"dense_count_distribution":validation["count_distribution_dense_including_zeros"],"v3_comparison":validation["historical_v3_comparison"],"network_attempts":len(attempts)},ensure_ascii=False,indent=2),flush=True)
    assert not any(name.startswith("lightgbm") for name in sys.modules)


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path, required=True, help="New directory for month-age research output")
    parser.add_argument("--compare-v3",action="store_true",help="Read verified external historical references; no copies or mutation")
    args = parser.parse_args()
    build(args.output_dir, args.compare_v3)
