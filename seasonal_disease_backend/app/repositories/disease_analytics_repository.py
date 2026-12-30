"""Historical encounter reads only. No disease catalogue or group mapping joins."""
from sqlalchemy import and_, case, func, or_, select
from app.models import PatientRecord as P

SOURCE = "predict_current"
MAX_ROWS = 2000


class DiseaseAnalyticsRepository:
    def __init__(self, db):
        self.db = db
        # SQL Server's linguistic collation must not collapse ICD symbols.
        collation = "Latin1_General_100_BIN2" if db.get_bind().dialect.name == "mssql" else "BINARY"
        self.code = P.main_icd.collate(collation)
        self.name = func.nullif(func.ltrim(func.rtrim(P.disease_name)), "").collate(collation)

    def source(self, *columns):
        return select(*columns).select_from(P).where(P.data_type == SOURCE)

    def stable(self, query):
        # Read locks are released by the request's session close, without commit.
        return query.with_hint(P, "WITH (HOLDLOCK)", dialect_name="mssql")

    def scoped(self, query, filters, codes=None):
        if codes is not None:
            query = query.where(self.code.in_(codes))
        for field, value, operation in (
            (P.period, filters.from_period, "ge"), (P.period, filters.to_period, "le"),
            (P.year, filters.year, "eq"), (P.season, filters.season, "eq"),
            (P.gender, filters.gender, "eq"), (P.province_code, filters.province, "eq"),
        ):
            if value is not None:
                query = query.where(field >= value if operation == "ge" else field <= value if operation == "le" else field == value)
        if filters.unknown_province:
            query = query.where(or_(P.province_code.is_(None), P.province_code == ""))
        ages = []
        if filters.min_month_age is not None:
            ages.append(P.month_age >= filters.min_month_age)
        if filters.max_month_age is not None:
            ages.append(P.month_age <= filters.max_month_age)
        if ages:
            condition = and_(*ages)
            if filters.include_unknown_age:
                condition = or_(condition, P.month_age.is_(None))
            query = query.where(condition)
        elif not filters.include_unknown_age:
            query = query.where(P.month_age.is_not(None))
        return self.stable(query)

    def options(self):
        summary = dict(self.db.execute(self.source(
            func.count(P.id).label("encounters"), func.count(func.distinct(self.code)).label("codes"),
            func.min(P.period).label("first_period"), func.max(P.period).label("last_period"),
            func.count(func.distinct(P.period)).label("period_count"),
        )).mappings().one())
        dimensions = list(self.db.execute(self.source(P.year, P.season, P.gender).distinct()))
        for index, name in enumerate(("years", "seasons", "genders")):
            summary[name] = sorted({row[index] for row in dimensions if row[index] is not None})
        provinces = self.db.execute(self.source(P.province_code.label("code"), func.min(P.province_name).label("name"))
            .where(P.province_code.is_not(None), P.province_code != "").group_by(P.province_code).order_by(P.province_code)).mappings()
        summary["provinces"] = [dict(row) for row in provinces]
        return summary

    def catalogue(self, search, offset, limit):
        # Select identities first. Search finds codes, never a subset of a code's encounters.
        codes = self.source(self.code.label("icd_code"))\
            .where(P.main_icd.is_not(None), P.main_icd != "").distinct()
        if search:
            term = search.lower().replace("!", "!!").replace("%", "!%").replace("_", "!_").replace("[", "![")
            matches = or_(func.lower(self.code).like("%" + term + "%", escape="!"),
                          func.lower(P.disease_name).like("%" + term + "%", escape="!"))
            codes = codes.where(matches)
        total = self.db.scalar(select(func.count()).select_from(self.stable(codes).subquery()))
        counts = self.source(self.code.label("icd_code"), func.count(P.id).label("encounters"))\
            .where(P.main_icd.is_not(None), P.main_icd != "")
        if search:
            counts = counts.where(self.code.in_(codes))
        page = self.stable(counts.group_by(self.code).order_by(func.count(P.id).desc(), self.code)
            .offset(offset).limit(limit))
        rows = [dict(row) for row in self.db.execute(page).mappings()]
        # Reduce names only for this bounded page, rather than joining all encounter rows
        # back into a wide COUNT(DISTINCT NVARCHAR(MAX)) + MIN aggregation.
        names = {row["icd_code"]: row for row in self.identities([row["icd_code"] for row in rows])} if rows else {}
        return {"items": [{**row, **names[row["icd_code"]]} for row in rows], "total": total, "offset": offset, "limit": limit}

    def names(self, codes=None, filters=None):
        query = self.source(self.code.label("icd_code"), self.name.label("recorded_name"))
        if filters is not None:
            query = self.scoped(query, filters, codes)
        elif codes is not None:
            query = query.where(self.code.in_(codes))
        return self.stable(query.where(P.main_icd.is_not(None), P.main_icd != "").distinct())

    def matching_names(self, term, filters, codes):
        # Match before DISTINCT to keep long name values out of the sort.
        pattern = "%" + term.replace("!", "!!").replace("%", "!%").replace("_", "!_").replace("[", "![") + "%"
        name = func.translate(self.name, "đĐ", "dD").collate("Latin1_General_100_CI_AI")
        query = self.scoped(self.source(self.code).where(P.main_icd.is_not(None), P.main_icd != "",
                                                       name.like(pattern, escape="!")), filters, codes)
        return set(self.db.scalars(query.distinct()))

    def identities(self, codes, *, filters=None):
        # Reduce large NVARCHAR(MAX) names before the final aggregates. COUNT(name)
        # still ignores NULL, exactly like COUNT(DISTINCT name) in the old query.
        names = self.names(codes, filters).subquery()
        query = select(names.c.icd_code, func.min(names.c.recorded_name).label("recorded_name"),
            func.count(names.c.recorded_name).label("name_variants")).group_by(names.c.icd_code)
        return [dict(row) for row in self.db.execute(query).mappings()]

    def summary(self, filters, codes):
        missing = lambda field: func.sum(case((or_(field.is_(None), field == ""), 1), else_=0))
        query = self.source(self.code.label("icd_code"), func.count(P.id).label("encounters"),
            func.count(func.distinct(P.period)).label("period_count"),
            func.sum(case((P.month_age.is_(None), 1), else_=0)).label("missing_month_age"),
            missing(P.gender).label("missing_gender"), missing(P.province_code).label("missing_province"),
            missing(P.period).label("missing_period"))
        return [dict(row) for row in self.db.execute(self.scoped(query, filters, codes).group_by(self.code)).mappings()]

    def overview(self, filters, limit=5):
        """One grouped scan supplies both scope totals and the bounded ranking.

        Windows run BEFORE limiting rows, so totals retain all ICDs and missing codes.
        Valid codes sort first; invalid-code buckets never displace a ranked code.
        """
        counts = self.scoped(self.source(self.code.label("icd_code"), func.count(P.id).label("encounters")), filters)\
            .group_by(self.code).subquery()
        valid = and_(counts.c.icd_code.is_not(None), counts.c.icd_code != "")
        ranked = select(counts.c.icd_code, counts.c.encounters, case((valid, 1), else_=0).label("valid_code"),
            func.sum(counts.c.encounters).over().label("total_encounters"),
            func.sum(case((valid, 1), else_=0)).over().label("disease_count"),
            func.sum(case((valid, 0), else_=counts.c.encounters)).over().label("missing_icd_encounters")).subquery()
        query = select(ranked).order_by(ranked.c.valid_code.desc(), ranked.c.encounters.desc(), ranked.c.icd_code).limit(limit)
        rows = list(self.db.execute(query).mappings())
        scope = {key: int(rows[0][key]) if rows else 0 for key in ("total_encounters", "disease_count", "missing_icd_encounters")}
        return scope, [row["icd_code"] for row in rows if row["valid_code"]]

    def aggregate_query(self, view, filters, codes):
        dimensions = {
            "seasonal": [("year", P.year), ("category", P.season)],
            "age": [("category", P.age_group)],
            "monthly": [("category", P.period)],
            "gender": [("category", P.gender)],
            "trend": [("category", P.period)],
            "areas": [("category", P.province_code), ("area_name", P.province_name)],
        }[view]
        columns = [self.code.label("icd_code"), *(field.label(key) for key, field in dimensions), func.count(P.id).label("encounters")]
        return self.scoped(self.source(*columns), filters, codes).group_by(self.code, *(field for _, field in dimensions))

    def aggregate(self, view, filters, codes):
        query = self.aggregate_query(view, filters, codes)
        query = query.order_by(*(column for column in query.selected_columns if column.key != "encounters")).limit(MAX_ROWS + 1)
        return [dict(row) for row in self.db.execute(query).mappings()]

    def coverage(self, filters):
        query = self.scoped(self.source(P.period), filters).where(P.period.is_not(None)).distinct().order_by(P.period)
        return list(self.db.scalars(query))
