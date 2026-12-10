"""Specific ICD analytics independent of hospital disease-group classifications."""
from collections import Counter
from dataclasses import asdict, dataclass
from app.repositories.disease_analytics_repository import DiseaseAnalyticsRepository, MAX_ROWS


@dataclass(frozen=True)
class DiseaseFilters:
    from_period: str | None = None
    to_period: str | None = None
    year: int | None = None
    season: str | None = None
    gender: str | None = None
    province: str | None = None
    unknown_province: bool = False
    min_month_age: int | None = None
    max_month_age: int | None = None
    include_unknown_age: bool = True


class DiseaseAnalyticsError(ValueError):
    def __init__(self, code, message, status=422):
        self.code, self.message, self.status = code, message, status
        super().__init__(message)


def validate_filters(filters):
    if filters.from_period and filters.to_period and filters.from_period > filters.to_period:
        raise DiseaseAnalyticsError("INVALID_PERIOD_RANGE", "Kỳ bắt đầu phải trước hoặc bằng kỳ kết thúc.")
    if filters.min_month_age is not None and filters.max_month_age is not None and filters.min_month_age > filters.max_month_age:
        raise DiseaseAnalyticsError("INVALID_AGE_RANGE", "Tháng tuổi bắt đầu phải nhỏ hơn hoặc bằng tháng tuổi kết thúc.")
    if filters.province and filters.unknown_province:
        raise DiseaseAnalyticsError("INVALID_AREA_SELECTION", "Không thể đồng thời chọn tỉnh và địa phương chưa xác định.")


def identity(row):
    result = dict(row)
    name = result.pop("recorded_name", None)
    variants = result["name_variants"]
    missing = not name or name.casefold() == "không rõ bệnh"
    result["disease_name"] = name if variants == 1 and not missing else None
    result["name_status"] = "VARIES" if variants > 1 else "MISSING" if missing else "RECORDED"
    return result


class DiseaseAnalyticsService:
    def __init__(self, db):
        self.db = db
        self.repository = DiseaseAnalyticsRepository(db)

    def options(self):
        with self.db.no_autoflush:
            return {**self.repository.options(), "source": "predict_current", "identity": "main_icd",
                "measure": "hospital_encounters", "max_comparison": 5}

    def catalogue(self, search="", offset=0, limit=40):
        with self.db.no_autoflush:
            result = self.repository.catalogue(search.strip(), offset, limit)
            result["items"] = [identity(row) for row in result["items"]]
            return result

    def analyse(self, view, codes, filters, limit=5):
        overview = not codes
        if overview and limit not in (5, 8, 10):
            raise DiseaseAnalyticsError("INVALID_OVERVIEW_LIMIT", "Chọn Top 5, Top 8 hoặc Top 10.")
        if not overview and (not 1 <= len(codes) <= 5 or len(set(codes)) != len(codes)):
            raise DiseaseAnalyticsError("INVALID_DISEASE_SELECTION", "Chọn từ 1 đến 5 mã ICD khác nhau.")
        validate_filters(filters)
        with self.db.no_autoflush:
            scope, codes = self.repository.overview(filters, limit) if overview else (None, codes)
            identities = {row["icd_code"]: identity(row) for row in self.repository.identities(codes)} if codes else {}
            if any(code not in identities for code in codes):
                raise DiseaseAnalyticsError("DISEASE_NOT_OBSERVED", "Mã bệnh chưa có trong dữ liệu bệnh viện.", 404)
            summary = {row["icd_code"]: row for row in self.repository.summary(filters, codes)} if codes else {}
            rows = self.repository.aggregate(view, filters, codes) if codes else []
            if len(rows) > MAX_ROWS:
                raise DiseaseAnalyticsError("ANALYTICS_RESULT_TOO_LARGE", "Quá nhiều phân loại. Hãy thu hẹp thời gian hoặc số bệnh.")
            totals = Counter()
            for row in rows:
                totals[row["icd_code"]] += row["encounters"]
            diseases = []
            for code in codes:
                item = summary.get(code, dict.fromkeys(("encounters", "period_count", "missing_month_age", "missing_gender", "missing_province", "missing_period"), 0))
                if totals[code] != item["encounters"]:
                    raise DiseaseAnalyticsError("ANALYTICS_DATA_CHANGED", "Dữ liệu vừa thay đổi. Vui lòng tải lại.", 409)
                diseases.append({**identities[code], **item})
            return {"view": view, "source": "predict_current", "measure": "hospital_encounters",
                "mode": "overview" if overview else "selected", "scope_summary": scope,
                "top_limit": limit if overview else None,
                "ranking": "encounters_desc_icd_binary_asc" if overview else None,
                "filters": asdict(filters), "diseases": diseases, "rows": rows,
                "total_encounters": sum(totals.values()), "observed_periods": self.repository.coverage(filters)}
