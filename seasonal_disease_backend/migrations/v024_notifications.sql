-- Explicit optional extension. REVIEW/APPLY MANUALLY ONLY AFTER APPROVAL.
-- No startup execution, no baseline rewrite, no seeds or localStorage import.
-- checksum_sha256 below identifies the versioned schema contract, not this file's bytes.
SET XACT_ABORT ON;
BEGIN TRY
    BEGIN TRANSACTION;
    IF OBJECT_ID(N'dbo.schema_migrations', N'U') IS NULL
        THROW 50001, 'Graduation SQL Server baseline is required.', 1;
    IF NOT EXISTS (SELECT 1 FROM dbo.schema_migrations
        WHERE version_id='graduation_mssql_v1'
          AND checksum_sha256='2765153e924e63f73ac744af44423da084e421850a8d0fcaba0924325a894902')
        THROW 50002, 'Frozen baseline checksum does not match.', 1;

    IF EXISTS (SELECT 1 FROM dbo.schema_migrations WHERE version_id='graduation_notifications_v024')
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM dbo.schema_migrations
            WHERE version_id='graduation_notifications_v024'
              AND checksum_sha256='808c17b038415bbc89fbbf3f47c110b35ea957380a3bc35310b5e2e9f60ba077')
            THROW 50003, 'Notifications version/checksum mismatch.', 1;
        IF OBJECT_ID(N'dbo.notifications', N'U') IS NULL
            THROW 50004, 'Notifications marker exists without its table.', 1;
        -- A valid repeat is a no-op. Do not repair unknown schema/data here.
    END
    ELSE
    BEGIN
        IF OBJECT_ID(N'dbo.notifications', N'U') IS NOT NULL
            THROW 50005, 'Unmanaged notifications table exists; review it first.', 1;
        -- BEGIN NOTIFICATION DDL
        CREATE TABLE dbo.notifications (
            id INT IDENTITY(1,1) NOT NULL CONSTRAINT pk_notifications PRIMARY KEY,
            user_id INT NOT NULL,
            type NVARCHAR(40) NOT NULL,
            title NVARCHAR(200) NOT NULL,
            message NVARCHAR(1000) NOT NULL,
            created_at DATETIME2(6) NOT NULL,
            read_at DATETIME2(6) NULL,
            target_path NVARCHAR(300) NULL,
            event_key NVARCHAR(150) NULL,
            CONSTRAINT fk_notifications_user FOREIGN KEY(user_id) REFERENCES dbo.users(id) ON DELETE CASCADE,
            CONSTRAINT ck_notifications_type CHECK (type IN ('import_completed','forecast_completed')),
            CONSTRAINT ck_notifications_content CHECK (LEN(LTRIM(RTRIM(title)))>0 AND LEN(LTRIM(RTRIM(message)))>0)
        );
        CREATE INDEX ix_notifications_user_created ON dbo.notifications(user_id, created_at DESC, id DESC);
        CREATE UNIQUE INDEX uq_notifications_user_event ON dbo.notifications(user_id,event_key) WHERE event_key IS NOT NULL;
        -- END NOTIFICATION DDL
        INSERT INTO dbo.schema_migrations(version_id,checksum_sha256)
        VALUES ('graduation_notifications_v024','808c17b038415bbc89fbbf3f47c110b35ea957380a3bc35310b5e2e9f60ba077');
    END;
    COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
