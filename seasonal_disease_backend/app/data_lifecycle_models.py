"""SQL Server v028 metadata. Historical transfer still uses the frozen v1 model."""
from datetime import datetime

from sqlalchemy import BigInteger, CHAR, CheckConstraint, ForeignKey, Integer, JSON, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app.storage_types import DateTime, String

V028_VERSION = "graduation_data_lifecycle_v028"
V028_CHECKSUM = "38ba6e4bb203145897ad3424c7be31dfb69ec7b3a72346e959ad86bdd9999a7d"


class DatasetVersion(Base):
    __tablename__ = "dataset_versions"
    __table_args__ = (
        CheckConstraint("encounter_count >= 0 AND feature_rows >= 0 AND "
                        "((from_period IS NULL AND to_period IS NULL) OR "
                        "(from_period IS NOT NULL AND to_period IS NOT NULL AND from_period <= to_period))",
                        name="ck_dataset_version_shape"),
        {"info": {"sqlserver_extension": True}},
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    content_sha256: Mapped[str] = mapped_column(CHAR(64))
    encounter_count: Mapped[int] = mapped_column(BigInteger)
    feature_rows: Mapped[int] = mapped_column(Integer)
    from_period: Mapped[str | None] = mapped_column(String(7))
    to_period: Mapped[str | None] = mapped_column(String(7))
    import_log_id: Mapped[int | None] = mapped_column(ForeignKey("import_logs.id", name="fk_dataset_version_import"))
    created_at: Mapped[datetime] = mapped_column(DateTime)


class ForecastRun(Base):
    __tablename__ = "forecast_runs"
    __table_args__ = (
        CheckConstraint("horizon BETWEEN 1 AND 3 AND result_rows > 0", name="ck_forecast_run_shape"),
        {"info": {"sqlserver_extension": True}},
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    dataset_version_id: Mapped[int] = mapped_column(ForeignKey("dataset_versions.id", name="fk_forecast_run_dataset"))
    model_sha256: Mapped[str] = mapped_column(CHAR(64))
    model_training_cutoff: Mapped[str] = mapped_column(String(7))
    last_completed_period: Mapped[str] = mapped_column(String(7))
    horizon: Mapped[int] = mapped_column(Integer)
    result_rows: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime)


class ProvinceRegion(Base):
    __tablename__ = "province_regions"
    __table_args__ = (
        UniqueConstraint("display_order", name="uq_province_region_display_order"),
        CheckConstraint("region_code IN ('north', 'central', 'south') "
                        "AND LEN(LTRIM(RTRIM(region_name))) > 0 "
                        "AND LEN(LTRIM(RTRIM(display_name))) > 0 "
                        "AND ISJSON(aliases, ARRAY) = 1 AND display_order >= 0",
                        name="ck_province_region_shape").ddl_if(dialect="mssql"),
        {"info": {"sqlserver_extension": True}},
    )

    province_code: Mapped[str] = mapped_column(ForeignKey("area_provinces.code", name="fk_province_region_province"), primary_key=True)
    display_name: Mapped[str] = mapped_column(String(255))
    region_code: Mapped[str] = mapped_column(String(10))
    region_name: Mapped[str] = mapped_column(String(100))
    aliases: Mapped[list[str]] = mapped_column(JSON)
    display_order: Mapped[int] = mapped_column(Integer)
