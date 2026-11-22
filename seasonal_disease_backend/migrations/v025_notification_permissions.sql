-- Explicit optional extension. Apply only after separate approval and verified backup.
-- v024 and the frozen baseline stay unchanged. No tables, seeds or business DML.
-- checksum_sha256 identifies the LF-normalized DDL section, as in v024.
SET XACT_ABORT ON;
BEGIN TRY
    BEGIN TRANSACTION;
    IF OBJECT_ID(N'dbo.notifications', N'U') IS NULL
        THROW 50025, 'Notifications v024 is required.', 1;
    IF NOT EXISTS (SELECT 1 FROM dbo.schema_migrations
        WHERE version_id='graduation_notifications_v024'
          AND checksum_sha256='808c17b038415bbc89fbbf3f47c110b35ea957380a3bc35310b5e2e9f60ba077')
        THROW 50026, 'Notifications v024 checksum does not match.', 1;
    IF NOT EXISTS (SELECT 1 FROM sys.check_constraints
        WHERE parent_object_id=OBJECT_ID(N'dbo.notifications') AND name=N'ck_notifications_type'
          AND is_disabled=0 AND is_not_trusted=0)
        THROW 50027, 'Notifications type constraint is missing or untrusted.', 1;
    IF EXISTS (SELECT 1 FROM dbo.schema_migrations WHERE version_id='graduation_notifications_v025')
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM dbo.schema_migrations
            WHERE version_id='graduation_notifications_v025'
              AND checksum_sha256='315516170ac3245a62a1bc9d30e40faf9cf90e111bde16730bd7a1fdcf3a4c98')
            THROW 50028, 'Notifications v025 checksum does not match.', 1;
        -- A valid repeat does not modify schema or data.
    END
    ELSE
    BEGIN
        -- BEGIN NOTIFICATION TYPE DDL
        ALTER TABLE dbo.notifications DROP CONSTRAINT ck_notifications_type;
        ALTER TABLE dbo.notifications WITH CHECK ADD CONSTRAINT ck_notifications_type
            CHECK (type IN ('import_completed','forecast_completed','permissions_changed'));
        -- END NOTIFICATION TYPE DDL
        INSERT INTO dbo.schema_migrations(version_id,checksum_sha256)
        VALUES ('graduation_notifications_v025','315516170ac3245a62a1bc9d30e40faf9cf90e111bde16730bd7a1fdcf3a4c98');
    END;
    COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
