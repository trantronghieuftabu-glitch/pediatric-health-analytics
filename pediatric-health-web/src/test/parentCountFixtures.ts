import type { ParentCountResponse } from '@/lib/parentCountApi';

// Captured from real221-model, mocked-weather HTTP test on an isolated policy DB.
export function parentCountFixture(): ParentCountResponse {
  return {
  "model_family": "count_v2",
  "response_kind": "parent_count_ranking_v1",
  "status": "OK",
  "anchor_date": "2026-10-15",
  "age_group": "Dưới 1 tuổi",
  "gender": "Nam",
  "top_k_requested": 5,
  "eligible_count": 1,
  "returned_count": 1,
  "horizon_days": 14,
  "weather_provenance": {
    "weather_context_source": "forecast_runtime",
    "anchor_date": "2026-10-15",
    "history_days_available": 7,
    "current_day_complete": false,
    "coverage_verification": "complete_hourly_window",
    "timezone": "Asia/Ho_Chi_Minh"
  },
  "model_manifest_sha256": "dcbfa656e5adfd8fbd3d7d666a1d012ab144f1662a992f8b2e9cda7cd6cefdad",
  "feature_schema_sha256": "7b4aa6496dd5ca9ca525304820531b8223af1282d4ef316379f948d2adcf6b55",
  "ranking_rule_sha256": "76433bbb685fa1830414408d38ae2ba5dab1522d084dbdc8f15be10db624a2e2",
  "policy_snapshot_revision": "965cb9b0a45086ba5d5621c6b88fd9b681477506991077d9e3c3dbf7707a2a45",
  "caveats": [
    "FORECAST_DAY_NOT_OBSERVED_COMPLETE",
    "GEOGRAPHIC_CALIBRATION_NOT_ESTABLISHED",
    "NOT_DIAGNOSIS_OR_PERSONAL_PROBABILITY"
  ],
  "results": [
    {
      "disease_group_id": "169",
      "disease_name": "Các bệnh viêm phổi - Pneumonia",
      "rank": 1,
      "limited_training_data": false,
      "reliability_status": "NOT_ESTABLISHED",
      "knowledge_identity": {
        "disease_group_id": "169",
        "disease_name": "Các bệnh viêm phổi - Pneumonia"
      },
      "explanation": {
        "disease_group_id": "169",
        "disease_name": "Các bệnh viêm phổi - Pneumonia",
        "semantics": "MODEL_CONTRIBUTION_NOT_CAUSAL",
        "factors": [
          {
            "factor_id": "age",
            "display_name": "Nhóm tuổi",
            "display_value": "Dưới 1 tuổi",
            "direction": "UP",
            "group": "DEMOGRAPHIC"
          },
          {
            "factor_id": "wind",
            "display_name": "Gió",
            "display_value": "5.0 km/h · trung bình hôm nay",
            "direction": "MIXED",
            "group": "WEATHER"
          },
          {
            "factor_id": "temperature",
            "display_name": "Nhiệt độ",
            "display_value": "28.0 °C · trung bình hôm nay",
            "direction": "MIXED",
            "group": "WEATHER"
          },
          {
            "factor_id": "calendar",
            "display_name": "Thời điểm trong năm",
            "display_value": "2026-10-15",
            "direction": "UP",
            "group": "CALENDAR"
          },
          {
            "factor_id": "gender",
            "display_name": "Giới tính",
            "display_value": "Nam",
            "direction": "UP",
            "group": "DEMOGRAPHIC"
          },
          {
            "factor_id": "humidity",
            "display_name": "Độ ẩm",
            "display_value": "75.0% · trung bình hôm nay",
            "direction": "MIXED",
            "group": "WEATHER"
          },
          {
            "factor_id": "precipitation",
            "display_name": "Mưa",
            "display_value": "24.0 mm · hôm nay",
            "direction": "MIXED",
            "group": "WEATHER"
          },
          {
            "factor_id": "weather",
            "display_name": "Điều kiện thời tiết",
            "display_value": "Điều kiện thời tiết hôm nay",
            "direction": "UP",
            "group": "WEATHER"
          }
        ]
      },
      "reference_selectors": [
        {
          "disease_group_id": "169",
          "factor_type": "AGE",
          "factor_key": "age_group",
          "factor_value": "Dưới 1 tuổi"
        },
        {
          "disease_group_id": "169",
          "factor_type": "WEATHER",
          "factor_key": "wind",
          "factor_value": null
        },
        {
          "disease_group_id": "169",
          "factor_type": "WEATHER",
          "factor_key": "temperature",
          "factor_value": null
        },
        {
          "disease_group_id": "169",
          "factor_type": "SEASONALITY",
          "factor_key": "time_of_year",
          "factor_value": null
        },
        {
          "disease_group_id": "169",
          "factor_type": "SEX",
          "factor_key": "gender",
          "factor_value": "Nam"
        },
        {
          "disease_group_id": "169",
          "factor_type": "WEATHER",
          "factor_key": "humidity",
          "factor_value": null
        },
        {
          "disease_group_id": "169",
          "factor_type": "WEATHER",
          "factor_key": "precipitation",
          "factor_value": null
        },
        {
          "disease_group_id": "169",
          "factor_type": "WEATHER",
          "factor_key": "weather_condition",
          "factor_value": null
        }
      ]
    }
  ]
};
}
