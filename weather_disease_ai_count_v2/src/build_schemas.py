"""Document features of newly prepared Count V2 research datasets."""


def feature_schema(config):
    features = []
    for position, name in enumerate(config["feature_order"]):
        row = {"name": name, "position": position, "source": "anchor_date", "window": "D", "aggregation": "NONE", "unit": "dimensionless", "description_vi": "", "uses_future_data": False, "max_source_calendar_date": "D"}
        if name in ["age_group", "gender"]:
            row.update(source="DS-BenhNhan: month_age (hoặc month của mẫu cũ)" if name == "age_group" else "DS-BenhNhan: gender", aggregation="CATEGORY", unit="category", dtype="string", description_vi="Nhóm tuổi tính từ số tháng tuổi đã ghi nhận tại ngày khám." if name == "age_group" else "Giới tính chuẩn hóa theo contract V3, Nam/Nữ trong dataset thật.", category_mapping=config["category_mappings"][name], window="context age_group/gender")
            if name == "age_group":
                row["formula"] = "age_years=month_age/12; missing or invalid months → unknown; <1, ≤5, ≤10, ≤15, >15"
        elif name == "month":
            row.update(aggregation="MONTH_NUMBER", unit="month_index", dtype="int16", formula="month(anchor_date)", description_vi="Tháng lịch 1..12 của ngày D; không dùng raw patient month.")
        elif name == "season":
            row.update(aggregation="MONTH_TO_SEASON", unit="category", dtype="string", formula="dry:12,1,2,3,4; wet:5,6,7,8,9,10,11", category_mapping=config["category_mappings"][name], description_vi="Mùa khô/mưa theo tháng, giữ nguyên định nghĩa V3.")
        elif name.startswith("day_of_year_"):
            trig = name.rsplit("_", 1)[-1]
            row.update(aggregation=trig.upper(), dtype="float64", formula=f"{trig}(2*pi*dayofyear(D)/365.25)", description_vi="Vị trí ngày trong năm theo chu kỳ 365,25 ngày; không làm tròn.")
        else:
            suffix = name.rsplit("_", 1)[-1]
            prefix = name[:-(len(suffix) + 1)]
            row.update(source="hourly weather_hcm_history.csv → daily aggregates", dtype="float64", window={"current": "D", "3d": "D-2..D", "7d": "D-6..D"}[suffix], rounding_decimals=6, min_periods={"current": 1, "3d": 3, "7d": 7}[suffix])
            if prefix == "weather_code":
                row.update(source="weather_code hourly", aggregation="MODE", formula="mode(nonmissing codes on D); ties choose smallest code", unit="WMO code", description_vi="Mã thời tiết xuất hiện nhiều nhất ngày D; numeric feature, không categorical mapping.", rounding_decimals=None)
            elif prefix in ["rain_day", "rain_days"]:
                row.update(source="rain hourly → SUM per day", aggregation="INDICATOR" if suffix == "current" else "SUM_INDICATORS", formula="int(sum_rain_D>0)" if suffix == "current" else "sum(int(sum_rain_day>0) over window)", unit="day", description_vi="Số ngày có mưa (>0 mm); không phải số giờ mưa.")
                if suffix == "current":
                    row["dtype"] = "int8"
            elif prefix == "rain_max_daily":
                row.update(source="rain hourly → SUM per day", aggregation="MAX_DAILY_SUM", formula="max(sum_hourly_rain_per_day over window)", unit="mm", description_vi="Tổng mưa của ngày mưa nhiều nhất trong window; không phải hourly max.")
            else:
                variable, aggregation = prefix.rsplit("_", 1)
                row["aggregation"] = aggregation.upper()
                row["source"] = {"temperature": "temperature_2m hourly", "humidity": "relative_humidity_2m hourly", "wind_speed": "wind_speed_10m hourly", "wind_gust": "wind_gusts_10m hourly", "rain": "rain hourly", "precipitation": "precipitation hourly"}[variable]
                row["unit"] = {"temperature": "°C", "humidity": "%", "wind_speed": "km/h", "wind_gust": "km/h", "rain": "mm", "precipitation": "mm"}[variable]
                row["formula"] = f"{aggregation.upper()}(hourly values on D)" if suffix == "current" else f"{aggregation.upper()}(daily {aggregation.upper()} values over window)"
                row["description_vi"] = {"mean": "Trung bình các giá trị trung bình ngày (mỗi ngày cùng trọng số).", "max": "Giá trị lớn nhất trong các cực đại ngày.", "min": "Giá trị nhỏ nhất trong các cực tiểu ngày.", "sum": "Tổng các tổng ngày; không đổi thành trung bình."}[aggregation]
        features.append(row)
    return {"feature_count": 45, "position_basis": "zero_based", "feature_order": config["feature_order"], "features": features, "calendar_date_no_future_guarantee": "max_source_calendar_date <= D", "as_of_time_caveat_vi": "Current dùng cả ngày D. Không khẳng định mọi giá trị đã biết đầu ngày hoặc mọi thời điểm trong ngày; giữ nguyên contract V3.", "categorical_encoding": "processed CSV retains labels; numeric mapping documented only, no fit/training in Phase 1"}


def target_schema():
    return {"columns": [{"name": "query_id", "dtype": "string"}, {"name": "disease_group_id", "dtype": "string"}, {"name": "case_count_h14", "dtype": "int64", "minimum": 0}], "primary_key": ["query_id", "disease_group_id"], "window": "D..D+13, both endpoints inclusive", "formula": "SUM(case_count_day) for same age_group + gender + disease_group_id", "description_vi": "Số lượt encounter được ghi nhận trong dữ liệu bệnh viện trong 14 ngày; giữ nguyên 0,1,4,100, không chuyển boolean. Không phải số trẻ duy nhất, incidence cộng đồng hay xác suất trẻ mắc bệnh.", "storage": "sparse_positive_counts", "missing_valid_pair_means": 0, "zero_universe": "contexts.query_id × disease_catalog.disease_group_id", "unknown_identity_behavior": "ERROR, not zero", "expansion_helper": "src/build_targets.py:expand_count_targets", "counts_are_not_independent_over_windows": "Adjacent anchors share 13 target days; an encounter can contribute to up to 14 labels", "missing_observations_caveat_vi": "Không có encounter ghi nhận được mã hóa là zero theo dữ liệu; không chứng minh không có bệnh trong cộng đồng."}
