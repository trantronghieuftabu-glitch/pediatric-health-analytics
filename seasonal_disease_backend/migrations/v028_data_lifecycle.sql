-- Executed by scripts/migrate_v028.py in one transaction with seed data and marker.
-- The runner verifies the SHA-256 of this LF-normalized file.
CREATE TABLE dbo.dataset_versions (
    id BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT pk_dataset_versions PRIMARY KEY,
    content_sha256 CHAR(64) NOT NULL,
    encounter_count BIGINT NOT NULL,
    feature_rows INT NOT NULL,
    from_period NVARCHAR(7) NULL,
    to_period NVARCHAR(7) NULL,
    import_log_id INT NULL CONSTRAINT fk_dataset_version_import REFERENCES dbo.import_logs(id),
    created_at DATETIME2(6) NOT NULL,
    CONSTRAINT ck_dataset_version_shape CHECK (
        encounter_count >= 0 AND feature_rows >= 0 AND
        ((from_period IS NULL AND to_period IS NULL) OR
         (from_period IS NOT NULL AND to_period IS NOT NULL AND from_period <= to_period))
    )
);

CREATE TABLE dbo.forecast_runs (
    id BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT pk_forecast_runs PRIMARY KEY,
    dataset_version_id BIGINT NOT NULL CONSTRAINT fk_forecast_run_dataset REFERENCES dbo.dataset_versions(id),
    model_sha256 CHAR(64) NOT NULL,
    model_training_cutoff NVARCHAR(7) NOT NULL,
    last_completed_period NVARCHAR(7) NOT NULL,
    horizon INT NOT NULL,
    result_rows INT NOT NULL,
    created_at DATETIME2(6) NOT NULL,
    CONSTRAINT ck_forecast_run_shape CHECK (horizon BETWEEN 1 AND 3 AND result_rows > 0)
);

CREATE TABLE dbo.province_regions (
    province_code NVARCHAR(20) NOT NULL CONSTRAINT pk_province_regions PRIMARY KEY
        CONSTRAINT fk_province_region_province REFERENCES dbo.area_provinces(code),
    display_name NVARCHAR(255) NOT NULL,
    region_code NVARCHAR(10) NOT NULL,
    region_name NVARCHAR(100) NOT NULL,
    aliases NVARCHAR(MAX) NOT NULL,
    display_order INT NOT NULL,
    CONSTRAINT ck_province_region_shape CHECK (
        region_code IN (N'north', N'central', N'south') AND LEN(LTRIM(RTRIM(region_name))) > 0
        AND LEN(LTRIM(RTRIM(display_name))) > 0
        AND ISJSON(aliases, ARRAY) = 1 AND display_order >= 0
    ),
    CONSTRAINT uq_province_region_display_order UNIQUE (display_order)
);

ALTER TABLE dbo.forecast_results ADD forecast_run_id BIGINT NULL
    CONSTRAINT fk_forecast_result_run REFERENCES dbo.forecast_runs(id);

DROP INDEX uq_forecast_results_snapshot ON dbo.forecast_results;
GO
CREATE UNIQUE INDEX uq_forecast_results_snapshot ON dbo.forecast_results (forecast_period, disease_group, age_group)
    WHERE forecast_run_id IS NULL;
CREATE UNIQUE INDEX uq_forecast_results_run_snapshot ON dbo.forecast_results (forecast_run_id, forecast_period, disease_group, age_group)
    WHERE forecast_run_id IS NOT NULL;
