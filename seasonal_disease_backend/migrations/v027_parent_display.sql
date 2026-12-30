-- Apply explicitly after a verified backup. Only adds two tables and its marker.
-- checksum_sha256 identifies the LF-normalized text between the DDL markers.
SET XACT_ABORT ON;
SET NOCOUNT ON;
BEGIN TRY
    BEGIN TRANSACTION;
    IF NOT EXISTS (SELECT 1 FROM dbo.schema_migrations WHERE version_id='graduation_patient_month_age_v026'
        AND checksum_sha256='0ee880ff578b06943fd98d45cdaaaabef273e815b8796fffe76f9c8462000099')
       OR COL_LENGTH(N'dbo.patient_records', N'date_of_birth') IS NOT NULL
       OR NOT EXISTS (SELECT 1 FROM dbo.schema_migrations WHERE version_id='graduation_mssql_v1'
        AND checksum_sha256='2765153e924e63f73ac744af44423da084e421850a8d0fcaba0924325a894902')
       OR NOT EXISTS (SELECT 1 FROM dbo.schema_migrations WHERE version_id='graduation_notifications_v025'
        AND checksum_sha256='315516170ac3245a62a1bc9d30e40faf9cf90e111bde16730bd7a1fdcf3a4c98')
        THROW 50270, 'Expected the Graduation SQL Server baseline through v026.', 1;

    IF EXISTS (SELECT 1 FROM dbo.schema_migrations WHERE version_id='graduation_parent_display_v027')
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM dbo.schema_migrations WHERE version_id='graduation_parent_display_v027'
            AND checksum_sha256='db3c5271bb1414fc99917dc47dfdd1d855b53e28a51d68e73ba2860b16c8434f')
            THROW 50271, 'The v027 marker checksum does not match.', 1;
    END
    ELSE
    BEGIN
        IF (SELECT COUNT(*) FROM sys.tables WHERE is_ms_shipped=0) <> 45
           OR OBJECT_ID(N'dbo.parent_display_settings', N'U') IS NOT NULL
           OR OBJECT_ID(N'dbo.parent_disease_references', N'U') IS NOT NULL
            THROW 50272, 'Unexpected pre-v027 table inventory.', 1;

        -- BEGIN PARENT DISPLAY DDL
        CREATE TABLE dbo.parent_display_settings (
            id INT NOT NULL PRIMARY KEY,
            max_groups INT NOT NULL,
            version INT NOT NULL,
            updated_by INT NOT NULL REFERENCES dbo.users(id),
            updated_at DATETIME2(6) NOT NULL,
            CONSTRAINT ck_parent_display_settings CHECK (id = 1 AND version > 0 AND max_groups IN (3, 5, 8, 10))
        );

        CREATE TABLE dbo.parent_disease_references (
            id INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
            disease_group_id NVARCHAR(64) NOT NULL,
            title NVARCHAR(300) NOT NULL,
            url NVARCHAR(2048) NOT NULL,
            url_sha256 NVARCHAR(64) NOT NULL,
            organization NVARCHAR(200) NOT NULL,
            description NVARCHAR(2000) NULL,
            visible BIT NOT NULL,
            display_order INT NOT NULL,
            version INT NOT NULL,
            created_by INT NOT NULL REFERENCES dbo.users(id),
            created_at DATETIME2(6) NOT NULL,
            updated_at DATETIME2(6) NOT NULL,
            CONSTRAINT uq_parent_disease_reference_url UNIQUE (disease_group_id, url_sha256),
            CONSTRAINT ck_parent_disease_reference_order CHECK (display_order BETWEEN 0 AND 10000 AND version > 0)
        );
        CREATE INDEX ix_parent_disease_reference_order
            ON dbo.parent_disease_references(disease_group_id, display_order, id);
        -- END PARENT DISPLAY DDL

        INSERT INTO dbo.schema_migrations(version_id,checksum_sha256)
        VALUES ('graduation_parent_display_v027','db3c5271bb1414fc99917dc47dfdd1d855b53e28a51d68e73ba2860b16c8434f');
    END;

    IF (SELECT COUNT(*) FROM sys.tables WHERE is_ms_shipped=0) <> 47
       OR OBJECT_ID(N'dbo.parent_display_settings', N'U') IS NULL
       OR OBJECT_ID(N'dbo.parent_disease_references', N'U') IS NULL
       OR (SELECT COUNT(*) FROM sys.check_constraints WHERE is_disabled=0 AND is_not_trusted=0
           AND ((parent_object_id=OBJECT_ID(N'dbo.parent_display_settings') AND name=N'ck_parent_display_settings')
           OR (parent_object_id=OBJECT_ID(N'dbo.parent_disease_references') AND name=N'ck_parent_disease_reference_order'))) <> 2
       OR (SELECT COUNT(*) FROM sys.foreign_keys WHERE is_disabled=0 AND is_not_trusted=0
           AND parent_object_id IN (OBJECT_ID(N'dbo.parent_display_settings'), OBJECT_ID(N'dbo.parent_disease_references'))
           AND referenced_object_id=OBJECT_ID(N'dbo.users')) <> 2
       OR NOT EXISTS (SELECT 1 FROM sys.key_constraints WHERE parent_object_id=OBJECT_ID(N'dbo.parent_disease_references')
           AND name=N'uq_parent_disease_reference_url' AND type=N'UQ')
        THROW 50273, 'Invalid v027 schema or constraints.', 1;
    COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
