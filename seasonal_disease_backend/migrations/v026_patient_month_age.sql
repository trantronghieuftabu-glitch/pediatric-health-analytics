-- v1 stays frozen. Apply explicitly after a verified restore and a QA reconciliation.
SET XACT_ABORT ON;
SET NOCOUNT ON;
BEGIN TRY
    BEGIN TRANSACTION;
    IF NOT EXISTS (SELECT 1 FROM dbo.schema_migrations
        WHERE version_id='graduation_mssql_v1'
          AND checksum_sha256='2765153e924e63f73ac744af44423da084e421850a8d0fcaba0924325a894902')
        THROW 50126, 'Expected Graduation v1 baseline.', 1;

    IF EXISTS (SELECT 1 FROM dbo.schema_migrations WHERE version_id='graduation_patient_month_age_v026')
    BEGIN
        IF COL_LENGTH(N'dbo.patient_records', N'date_of_birth') IS NOT NULL
            OR NOT EXISTS (SELECT 1 FROM dbo.schema_migrations
                WHERE version_id='graduation_patient_month_age_v026' AND checksum_sha256='0ee880ff578b06943fd98d45cdaaaabef273e815b8796fffe76f9c8462000099')
            THROW 50127, 'Invalid existing patient month-age marker or schema.', 1;
    END
    ELSE
    BEGIN
        -- BEGIN PATIENT MONTH AGE MIGRATION
        DECLARE @column_id int = COLUMNPROPERTY(OBJECT_ID(N'dbo.patient_records'), N'date_of_birth', 'ColumnId');
        IF @column_id IS NULL
            THROW 50128, 'Expected legacy date_of_birth before v026.', 1;
        IF EXISTS (SELECT 1 FROM sys.sql_expression_dependencies
            WHERE referenced_id=OBJECT_ID(N'dbo.patient_records'))
            OR EXISTS (SELECT 1 FROM sys.index_columns WHERE object_id=OBJECT_ID(N'dbo.patient_records')
                AND column_id=@column_id)
            OR EXISTS (SELECT 1 FROM sys.triggers
                WHERE parent_id IN (OBJECT_ID(N'dbo.patient_records'), OBJECT_ID(N'dbo.monthly_statistics')))
            THROW 50129, 'Unexpected patient dependency. Review before migrating.', 1;

        -- Freeze both snapshots until the migration commits.
        DECLARE @patients_before bigint, @statistics_before bigint;
        SELECT @patients_before=COUNT_BIG(*) FROM dbo.patient_records WITH (TABLOCKX, HOLDLOCK);
        SELECT @statistics_before=COALESCE(SUM(CONVERT(bigint, case_count)), 0)
        FROM dbo.monthly_statistics WITH (TABLOCKX, HOLDLOCK);

        -- A pre-existing mismatch must never be overwritten by this migration.
        SELECT data_type, period, year, month, season, disease_group, age_group, COUNT_BIG(*) AS case_count
        INTO #before
        FROM dbo.patient_records
        GROUP BY data_type, period, year, month, season, disease_group, age_group;
        IF @patients_before<>@statistics_before OR EXISTS (
            SELECT data_type,period,year,month,season,disease_group,age_group,case_count FROM #before
            EXCEPT
            SELECT data_type,period,year,month,season,disease_group,age_group,case_count FROM dbo.monthly_statistics
        ) OR EXISTS (
            SELECT data_type,period,year,month,season,disease_group,age_group,case_count FROM dbo.monthly_statistics
            EXCEPT
            SELECT data_type,period,year,month,season,disease_group,age_group,case_count FROM #before
        )
            THROW 50130, 'Monthly statistics do not match the stored patient snapshot.', 1;

        -- Match Import's age-in-years thresholds, independently of the Forecast buckets.
        UPDATE p
        SET month_age=a.month_age, age=a.age, age_group=a.age_group
        FROM dbo.patient_records p
        CROSS APPLY (SELECT
            CASE WHEN p.month_age>=0 THEN p.month_age END AS month_age,
            CASE WHEN p.month_age>=0 THEN CONVERT(float, p.month_age)/12.0 END AS age,
            CASE WHEN p.month_age IS NULL OR p.month_age<0 THEN N'Không rõ'
                 WHEN p.month_age<12 THEN N'Dưới 1 tuổi'
                 WHEN p.month_age<=60 THEN N'1-5 tuổi'
                 WHEN p.month_age<=120 THEN N'6-10 tuổi'
                 WHEN p.month_age<=180 THEN N'11-15 tuổi'
                 ELSE N'Trên 15 tuổi' END AS age_group
        ) a
        WHERE EXISTS (SELECT p.month_age,p.age,p.age_group EXCEPT SELECT a.month_age,a.age,a.age_group);

        SELECT data_type, period, year, month, season, disease_group, age_group, COUNT_BIG(*) AS case_count
        INTO #after
        FROM dbo.patient_records
        GROUP BY data_type, period, year, month, season, disease_group, age_group;

        -- Merge just the changed aggregates, retaining IDs and timestamps for rows that remain.
        UPDATE m SET case_count=n.case_count
          FROM dbo.monthly_statistics m JOIN #after n
            ON m.data_type=n.data_type AND m.period=n.period AND m.disease_group=n.disease_group AND m.age_group=n.age_group
         WHERE m.case_count<>n.case_count;

        DELETE m FROM dbo.monthly_statistics m WHERE NOT EXISTS (
            SELECT 1 FROM #after n WHERE m.data_type=n.data_type AND m.period=n.period
                AND m.disease_group=n.disease_group AND m.age_group=n.age_group
        );

        INSERT INTO dbo.monthly_statistics(data_type,period,year,month,season,disease_group,age_group,case_count,created_at)
        SELECT n.data_type,n.period,n.year,n.month,n.season,n.disease_group,n.age_group,n.case_count,SYSUTCDATETIME()
        FROM #after n WHERE NOT EXISTS (
            SELECT 1 FROM dbo.monthly_statistics m WHERE m.data_type=n.data_type AND m.period=n.period
                AND m.disease_group=n.disease_group AND m.age_group=n.age_group
        );

        IF @patients_before<>(SELECT COUNT_BIG(*) FROM dbo.patient_records)
            OR @statistics_before<>(SELECT COALESCE(SUM(CONVERT(bigint, case_count)), 0) FROM dbo.monthly_statistics)
            OR EXISTS (
                SELECT data_type,period,year,month,season,disease_group,age_group,case_count FROM #after
                EXCEPT
                SELECT data_type,period,year,month,season,disease_group,age_group,case_count FROM dbo.monthly_statistics
            ) OR EXISTS (
                SELECT data_type,period,year,month,season,disease_group,age_group,case_count FROM dbo.monthly_statistics
                EXCEPT
                SELECT data_type,period,year,month,season,disease_group,age_group,case_count FROM #after
            )
            THROW 50131, 'Row counts or monthly statistics did not reconcile.', 1;

        ALTER TABLE dbo.patient_records DROP COLUMN date_of_birth;
        DROP TABLE #before, #after;
        -- END PATIENT MONTH AGE MIGRATION
        INSERT INTO dbo.schema_migrations(version_id,checksum_sha256)
        VALUES ('graduation_patient_month_age_v026','0ee880ff578b06943fd98d45cdaaaabef273e815b8796fffe76f9c8462000099');
    END;
    COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT>0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
