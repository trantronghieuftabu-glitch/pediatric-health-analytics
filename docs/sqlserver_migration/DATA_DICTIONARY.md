# Data dictionary — SQL Server thực tế

Ngày13/11/2026; `.\SQLEXPRESS` / `Graduation_PediatricHealth`, SQLServer17.0.1000.7.
Nguồn: introspection sys catalogs/SQLAlchemy reflection, không dump dữ liệu nhạy cảm.
44 bảng,44 PK,65 FK,147 indexes (gồm PK/UNIQUE),14 UNIQUE constraints,77 CHECK;
0 disabled/untrusted FK/CHECK,0 cascade. Collation database Latin1_General_100_BIN2.
DDL frozen: [sqlserver_baseline_v1.sql](../../seasonal_disease_backend/migrations/sqlserver_baseline_v1.sql).
Giữ39 bảng/IDs; thêm4 bảng R02 và1 ledger. Index count không so1:1 với107 SQLite
vì SQLServer có physical PK indexes và2 unique snapshot indexes bổ sung.

## `area_districts` — 7 rows

Danh mục quận/huyện và tỉnh cha; resolve/import khu vực.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| code | NVARCHAR(20) | NO | PK |  |
| province_code | NVARCHAR(20) | NO | FK |  |
| name | NVARCHAR(255) | NO |  |  |
| latitude | FLOAT | YES |  |  |
| longitude | FLOAT | YES |  |  |
| is_active | BIT | NO |  |  |
| updated_at | DATETIME2(6) | NO |  |  |

- PK: `pk_area_districts` (code).
- FK `fk_area_districts_province_code`: (province_code) → area_provinces(code); NO ACTION.
- Index `ix_area_districts_code` (code) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_area_districts_province_code` (province_code) — {'mssql_clustered': False, 'mssql_include': []}.

## `area_provinces` — 63 rows

Danh mục tỉnh và tọa độ/active dùng resolve khu vực, chọn thời tiết.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| code | NVARCHAR(20) | NO | PK |  |
| name | NVARCHAR(255) | NO |  |  |
| latitude | FLOAT | YES |  |  |
| longitude | FLOAT | YES |  |  |
| is_active | BIT | NO |  |  |
| updated_at | DATETIME2(6) | NO |  |  |

- PK: `pk_area_provinces` (code).
- Index `ix_area_provinces_code` (code) — {'mssql_clustered': False, 'mssql_include': []}.

## `area_wards` — 14 rows

Danh mục phường/xã, huyện/tỉnh cha.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| code | NVARCHAR(20) | NO | PK |  |
| district_code | NVARCHAR(20) | NO | FK |  |
| province_code | NVARCHAR(20) | NO | FK |  |
| name | NVARCHAR(255) | NO |  |  |
| latitude | FLOAT | YES |  |  |
| longitude | FLOAT | YES |  |  |
| is_active | BIT | NO |  |  |
| updated_at | DATETIME2(6) | NO |  |  |

- PK: `pk_area_wards` (code).
- FK `fk_area_wards_district_code`: (district_code) → area_districts(code); NO ACTION.
- FK `fk_area_wards_province_code`: (province_code) → area_provinces(code); NO ACTION.
- Index `ix_area_wards_code` (code) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_area_wards_district_code` (district_code) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_area_wards_province_code` (province_code) — {'mssql_clustered': False, 'mssql_include': []}.

## `auto_medical_knowledge_discoveries` — 0 rows

Legacy Auto selected/skipped discovery metadata.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| id | INT | NO | PK, IDENTITY |  |
| job_id | INT | NO | FK |  |
| source_id | INT | YES | FK |  |
| provider | NVARCHAR(40) | NO |  |  |
| trust_class | NVARCHAR(40) | NO |  |  |
| decision | NVARCHAR(16) | NO |  |  |
| reason_code | NVARCHAR(100) | NO |  |  |
| metadata_json | NVARCHAR(MAX) | YES |  |  |
| discovered_at | DATETIME2(6) | NO |  |  |

- PK: `pk_auto_medical_knowledge_discoveries` (id).
- FK `fk_auto_medical_knowledge_discoveries_job_id_cb309104`: (job_id) → auto_medical_knowledge_jobs(id); NO ACTION.
- FK `fk_auto_medical_knowledge_discoveries_source_id_b23b2ccf`: (source_id) → medical_evidence_sources(id); NO ACTION.
- Index `ix_auto_mk_discoveries_job` (job_id) — {'mssql_clustered': False, 'mssql_include': []}.
- CHECK `ck_auto_mk_discovery_trust`: `([trust_class]='ACADEMIC' OR [trust_class]='PROFESSIONAL_MEDICAL_ORG' OR [trust_class]='OFFICIAL_HEALTH_AGENCY' OR [trust_class]='CDC' OR [trust_class]='WHO' OR [trust_class]='PMC' OR [trust_class]='PUBMED')`.
- CHECK `ck_auto_mk_discovery_decision`: `([decision]='SKIPPED' OR [decision]='SELECTED')`.

## `auto_medical_knowledge_jobs` — 0 rows

Legacy prose Auto queue theo topic; không phải reference_discovery_jobs.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| id | INT | NO | PK, IDENTITY |  |
| topic_id | INT | NO | FK |  |
| status | NVARCHAR(20) | NO |  |  |
| attempt_count | INT | NO |  |  |
| trigger_type | NVARCHAR(16) | NO |  |  |
| created_at | DATETIME2(6) | NO |  |  |
| started_at | DATETIME2(6) | YES |  |  |
| finished_at | DATETIME2(6) | YES |  |  |
| next_retry_at | DATETIME2(6) | YES |  |  |
| last_error_code | NVARCHAR(100) | YES |  |  |

- PK: `pk_auto_medical_knowledge_jobs` (id).
- FK `fk_auto_medical_knowledge_jobs_topic_id_eac0f865`: (topic_id) → medical_knowledge_topics(id); NO ACTION.
- Index `ix_auto_mk_jobs_status_retry` (status,next_retry_at) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_auto_mk_jobs_topic_id` (topic_id) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `uq_auto_mk_jobs_one_active_topic` UNIQUE (topic_id) — {'mssql_clustered': False, 'mssql_where': "([status] IN ('QUEUED', 'SEARCHING', 'GENERATING'))", 'mssql_include': []}.
- CHECK `ck_auto_mk_jobs_status`: `([status]='CANCELLED' OR [status]='FAILED' OR [status]='INSUFFICIENT' OR [status]='READY' OR [status]='GENERATING' OR [status]='SEARCHING' OR [status]='QUEUED')`.
- CHECK `ck_auto_mk_jobs_trigger`: `([trigger_type]='ADMIN' OR [trigger_type]='PARENT')`.
- CHECK `ck_auto_mk_jobs_attempt_count`: `([attempt_count]>=(0))`.

## `auto_medical_knowledge_numeric_claims` — 0 rows

Legacy Auto per-revision evidence-backed numeric claims.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| id | INT | NO | PK, IDENTITY |  |
| revision_id | INT | NO | FK |  |
| claim_order | INT | NO |  |  |
| claim_kind | NVARCHAR(32) | NO |  |  |
| value_text | NVARCHAR(100) | NO |  |  |
| unit | NVARCHAR(100) | YES |  |  |
| source_id | INT | NO | FK |  |
| evidence_content_id | INT | NO | FK |  |
| support_start | INT | NO |  |  |
| support_end | INT | NO |  |  |
| support_sha256 | NVARCHAR(64) | NO |  |  |

- PK: `pk_auto_medical_knowledge_numeric_claims` (id).
- FK `fk_auto_medical_knowledge_numeric_claims_evidence_content_id_ae9b6aa0`: (evidence_content_id) → medical_evidence_contents(id); NO ACTION.
- FK `fk_auto_medical_knowledge_numeric_claims_revision_id_368c5f58`: (revision_id) → auto_medical_knowledge_revisions(id); NO ACTION.
- FK `fk_auto_medical_knowledge_numeric_claims_source_id_551d5dcc`: (source_id) → medical_evidence_sources(id); NO ACTION.
- UNIQUE `uq_auto_mk_numeric_claim_order` (revision_id,claim_order).
- Index `ix_auto_mk_numeric_claim_content` (evidence_content_id) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_auto_mk_numeric_claim_revision` (revision_id) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_auto_mk_numeric_claim_source` (source_id) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `uq_auto_mk_numeric_claim_order` UNIQUE (revision_id,claim_order) — {'mssql_clustered': False, 'mssql_include': []}.
- CHECK `ck_auto_mk_numeric_claim_offsets`: `([support_start]>=(0) AND [support_end]>[support_start])`.
- CHECK `ck_auto_mk_numeric_claim_order`: `([claim_order]>=(0) AND [claim_order]<(10))`.
- CHECK `ck_auto_mk_numeric_claim_kind`: `([claim_kind]='OTHER_NUMERIC' OR [claim_kind]='TEMPORAL_PERIOD' OR [claim_kind]='DURATION' OR [claim_kind]='AGE' OR [claim_kind]='MEASUREMENT' OR [claim_kind]='RATIO_OR_EFFECT' OR [claim_kind]='RATE' OR [claim_kind]='PERCENTAGE' OR [claim_kind]='COUNT')`.

## `auto_medical_knowledge_provider_cooldowns` — 0 rows

Legacy Auto provider backoff/cooldown.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| provider | NVARCHAR(40) | NO | PK |  |
| cooldown_until | DATETIME2(6) | NO |  |  |
| reason | NVARCHAR(100) | NO |  |  |
| updated_at | DATETIME2(6) | NO |  |  |

- PK: `pk_auto_medical_knowledge_provider_cooldowns` (provider).

## `auto_medical_knowledge_revision_sources` — 0 rows

Legacy Auto revision-source/content liên kết và population/relevance.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| revision_id | INT | NO | PK, FK |  |
| source_id | INT | NO | PK, FK |  |
| evidence_content_id | INT | NO | FK |  |
| trust_class | NVARCHAR(40) | NO |  |  |
| source_role | NVARCHAR(16) | NO |  |  |
| sort_order | INT | NO |  |  |
| relevance_note | NVARCHAR(MAX) | NO |  |  |
| population_relevance | NVARCHAR(24) | NO |  |  |
| population_note | NVARCHAR(MAX) | NO |  |  |

- PK: `pk_auto_medical_knowledge_revision_sources` (revision_id,source_id).
- FK `fk_auto_medical_knowledge_revision_sources_evidence_content_id_012dc63a`: (evidence_content_id) → medical_evidence_contents(id); NO ACTION.
- FK `fk_auto_medical_knowledge_revision_sources_revision_id_a064e2f5`: (revision_id) → auto_medical_knowledge_revisions(id); NO ACTION.
- FK `fk_auto_medical_knowledge_revision_sources_source_id_bbe0424f`: (source_id) → medical_evidence_sources(id); NO ACTION.
- Index `ix_auto_mk_revision_sources_content` (evidence_content_id) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_auto_mk_revision_sources_source` (source_id) — {'mssql_clustered': False, 'mssql_include': []}.
- CHECK `ck_auto_mk_source_role`: `([source_role]='SUPPORTING' OR [source_role]='PRIMARY')`.
- CHECK `ck_auto_mk_source_sort`: `([sort_order]>=(0))`.
- CHECK `ck_auto_mk_source_trust`: `([trust_class]='ACADEMIC' OR [trust_class]='PROFESSIONAL_MEDICAL_ORG' OR [trust_class]='OFFICIAL_HEALTH_AGENCY' OR [trust_class]='CDC' OR [trust_class]='WHO' OR [trust_class]='PMC' OR [trust_class]='PUBMED')`.
- CHECK `ck_auto_mk_source_population`: `([population_relevance]='UNKNOWN' OR [population_relevance]='ELDERLY_ONLY' OR [population_relevance]='ADULT_ONLY' OR [population_relevance]='MIXED_AGE' OR [population_relevance]='PEDIATRIC_DIRECT')`.

## `auto_medical_knowledge_revisions` — 0 rows

Legacy Auto generated/fallback revisions, không dùng làm bibliography policy R02.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| id | INT | NO | PK, IDENTITY |  |
| topic_id | INT | NO | FK |  |
| job_id | INT | NO | FK |  |
| revision_number | INT | NO |  |  |
| generation_status | NVARCHAR(20) | NO |  |  |
| evidence_level | NVARCHAR(32) | NO |  |  |
| evidence_scope | NVARCHAR(20) | YES |  |  |
| short_explanation_vi | NVARCHAR(MAX) | YES |  |  |
| detailed_explanation_vi | NVARCHAR(MAX) | YES |  |  |
| limitations_vi | NVARCHAR(MAX) | YES |  |  |
| is_visible | BIT | NO |  |  |
| llm_model | NVARCHAR(100) | YES |  |  |
| prompt_version | NVARCHAR(100) | NO |  |  |
| generation_mode | NVARCHAR(20) | YES |  |  |
| fallback_reason_code | NVARCHAR(40) | YES |  |  |
| auto_tier | NVARCHAR(12) | YES |  |  |
| generation_method | NVARCHAR(20) | YES |  |  |
| strict_failure_code | NVARCHAR(100) | YES |  |  |
| strict_failure_stage | NVARCHAR(40) | YES |  |  |
| generated_at | DATETIME2(6) | NO |  |  |
| source_retrieved_at | DATETIME2(6) | YES |  |  |
| created_at | DATETIME2(6) | NO |  |  |

- PK: `pk_auto_medical_knowledge_revisions` (id).
- FK `fk_auto_medical_knowledge_revisions_job_id_08112c33`: (job_id) → auto_medical_knowledge_jobs(id); NO ACTION.
- FK `fk_auto_medical_knowledge_revisions_topic_id_3c434d8a`: (topic_id) → medical_knowledge_topics(id); NO ACTION.
- UNIQUE `uq_auto_mk_revision_job` (job_id).
- UNIQUE `uq_auto_mk_revision_number` (topic_id,revision_number).
- Index `ix_auto_mk_revisions_topic_id` (topic_id) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `uq_auto_mk_revision_job` UNIQUE (job_id) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `uq_auto_mk_revision_number` UNIQUE (topic_id,revision_number) — {'mssql_clustered': False, 'mssql_include': []}.
- CHECK `ck_auto_mk_fallback_reason`: `([fallback_reason_code] IS NULL OR ([fallback_reason_code]='REPAIR_STRUCTURAL_FAILURE' OR [fallback_reason_code]='REPAIR_PROVIDER_FAILURE' OR [fallback_reason_code]='CONTRACT_REPAIR_EXHAUSTED'))`.
- CHECK `ck_auto_mk_evidence`: `([evidence_level]='INSUFFICIENT' OR [evidence_level]='CONFLICTING' OR [evidence_level]='LIMITED_OR_INDIRECT' OR [evidence_level]='SUPPORTED')`.
- CHECK `ck_auto_mk_revision_status`: `([generation_status]='INSUFFICIENT' OR [generation_status]='READY')`.
- CHECK `ck_auto_mk_auto_tier`: `([auto_tier] IS NULL OR ([auto_tier]='BASIC' OR [auto_tier]='STRICT'))`.
- CHECK `ck_auto_mk_fallback_mode_reason`: `([generation_mode]='SAFE_FALLBACK' AND [fallback_reason_code] IS NOT NULL OR [generation_mode] IS NULL AND [fallback_reason_code] IS NULL OR [generation_mode]='AI_FULL' AND [fallback_reason_code] IS NULL)`.
- CHECK `ck_auto_mk_visible`: `([is_visible]=(1) OR [is_visible]=(0))`.
- CHECK `ck_auto_mk_revision_number`: `([revision_number]>(0))`.
- CHECK `ck_auto_mk_generation_method`: `([generation_method] IS NULL OR ([generation_method]='SAFE_TEMPLATE' OR [generation_method]='AI'))`.
- CHECK `ck_auto_mk_generation_mode`: `([generation_mode] IS NULL OR ([generation_mode]='SAFE_FALLBACK' OR [generation_mode]='AI_FULL'))`.

## `auto_medical_knowledge_settings` — 0 rows

Legacy Auto runtime/display settings singleton; hiện không có row.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| id | INT | NO | PK |  |
| enabled | BIT | NO |  |  |
| display_mode | NVARCHAR(40) | NO |  |  |
| auto_visible_default | BIT | NO |  |  |
| basic_fallback_enabled | BIT | NO |  |  |
| updated_at | DATETIME2(6) | NO |  |  |

- PK: `pk_auto_medical_knowledge_settings` (id).
- CHECK `ck_auto_mk_settings_display_mode`: `([display_mode]='REVIEWED_WITH_AUTO_FALLBACK' OR [display_mode]='REVIEWED_ONLY')`.
- CHECK `ck_auto_mk_settings_visible`: `([auto_visible_default]=(1) OR [auto_visible_default]=(0))`.
- CHECK `ck_auto_mk_settings_enabled`: `([enabled]=(1) OR [enabled]=(0))`.
- CHECK `ck_auto_mk_settings_singleton`: `([id]=(1))`.
- CHECK `ck_auto_mk_settings_basic_fallback_enabled`: `([basic_fallback_enabled]=(1) OR [basic_fallback_enabled]=(0))`.

## `auto_medical_knowledge_topic_states` — 0 rows

Legacy Auto counters/current revision/hidden topic.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| topic_id | INT | NO | PK, FK |  |
| current_revision_id | INT | YES | FK |  |
| request_count | INT | NO |  |  |
| first_requested_at | DATETIME2(6) | YES |  |  |
| last_requested_at | DATETIME2(6) | YES |  |  |
| is_hidden_by_staff | BIT | NO |  | ('0') |
| hidden_at | DATETIME2(6) | YES |  |  |
| created_at | DATETIME2(6) | NO |  |  |
| updated_at | DATETIME2(6) | NO |  |  |

- PK: `pk_auto_medical_knowledge_topic_states` (topic_id).
- FK `fk_auto_medical_knowledge_topic_states_current_revision_id_ec642c48`: (current_revision_id) → auto_medical_knowledge_revisions(id); NO ACTION.
- FK `fk_auto_medical_knowledge_topic_states_topic_id_b062ca25`: (topic_id) → medical_knowledge_topics(id); NO ACTION.
- Index `ix_auto_mk_states_last_requested` (last_requested_at) — {'mssql_clustered': False, 'mssql_include': []}.
- CHECK `ck_auto_mk_state_request_count`: `([request_count]>=(0))`.

## `auto_medical_knowledge_visibility_audits` — 0 rows

Legacy Auto topic hide/unhide audit.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| id | INT | NO | PK, IDENTITY |  |
| topic_id | INT | NO | FK |  |
| action | NVARCHAR(24) | NO |  |  |
| actor_user_id | INT | YES | FK |  |
| created_at | DATETIME2(6) | NO |  |  |

- PK: `pk_auto_medical_knowledge_visibility_audits` (id).
- FK `fk_auto_medical_knowledge_visibility_audits_actor_user_id_b1cbd343`: (actor_user_id) → users(id); NO ACTION.
- FK `fk_auto_medical_knowledge_visibility_audits_topic_id_228a889c`: (topic_id) → medical_knowledge_topics(id); NO ACTION.
- Index `ix_auto_mk_visibility_audits_actor` (actor_user_id) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_auto_mk_visibility_audits_topic` (topic_id,created_at) — {'mssql_clustered': False, 'mssql_include': []}.
- CHECK `ck_auto_mk_visibility_audit_action`: `([action]='UNHIDE_AUTO_TOPIC' OR [action]='HIDE_AUTO_TOPIC')`.

## `bibliography_events` — 0 rows

Audit append-only tại service cho controls/document actions.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| id | INT | NO | PK, IDENTITY |  |
| action | NVARCHAR(40) | NO |  |  |
| topic_id | INT | YES | FK |  |
| source_id | INT | YES | FK |  |
| actor_id | INT | YES | FK |  |
| before | NVARCHAR(MAX) | YES |  |  |
| after | NVARCHAR(MAX) | NO |  |  |
| created_at | DATETIME2(6) | NO |  |  |

- PK: `pk_bibliography_events` (id).
- FK `fk_bibliography_events_actor_id_775f51a2`: (actor_id) → users(id); NO ACTION.
- FK `fk_bibliography_events_source_id_f0267895`: (source_id) → medical_evidence_sources(id); NO ACTION.
- FK `fk_bibliography_events_topic_id_17b6cebc`: (topic_id) → medical_knowledge_topics(id); NO ACTION.

## `bibliography_manual_links` — 0 rows

Attribution/fingerprint xác nhận URL theo topic-source; không phải chứng nhận khoa học.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| topic_id | INT | NO | PK, FK |  |
| source_id | INT | NO | PK, FK |  |
| organization | NVARCHAR(200) | NO |  |  |
| description | NVARCHAR(2000) | NO |  |  |
| identity_sha256 | NVARCHAR(64) | NO |  |  |
| confirmed_by | INT | NO | FK |  |
| confirmed_at | DATETIME2(6) | NO |  |  |

- PK: `pk_bibliography_manual_links` (topic_id,source_id).
- FK `fk_bibliography_manual_links_confirmed_by_e4b4c0b3`: (confirmed_by) → users(id); NO ACTION.
- FK `fk_bibliography_manual_links_source_id_ef5b6660`: (source_id) → medical_evidence_sources(id); NO ACTION.
- FK `fk_bibliography_manual_links_topic_id_c3395bb2`: (topic_id) → medical_knowledge_topics(id); NO ACTION.

## `bibliography_settings` — 1 rows

Global pause riêng, version và actor/time; id=1.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| id | INT | NO | PK |  |
| paused | BIT | NO |  | ((0)) |
| version | INT | NO |  |  |
| updated_by | INT | YES | FK |  |
| updated_at | DATETIME2(6) | NO |  |  |

- PK: `pk_bibliography_settings` (id).
- FK `fk_bibliography_settings_updated_by_e711cae0`: (updated_by) → users(id); NO ACTION.
- CHECK `ck_bibliography_settings_singleton`: `([id]=(1) AND [version]>(0))`.

## `bibliography_topic_visibility` — 0 rows

Override bật/tắt theo topic; missing=enabled.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| topic_id | INT | NO | PK, FK |  |
| enabled | BIT | NO |  | ((1)) |
| version | INT | NO |  |  |
| updated_by | INT | YES | FK |  |
| updated_at | DATETIME2(6) | NO |  |  |

- PK: `pk_bibliography_topic_visibility` (topic_id).
- FK `fk_bibliography_topic_visibility_topic_id_5a3ca0f8`: (topic_id) → medical_knowledge_topics(id); NO ACTION.
- FK `fk_bibliography_topic_visibility_updated_by_e8a946ee`: (updated_by) → users(id); NO ACTION.
- CHECK `ck_bibliography_topic_version`: `([version]>(0))`.

## `disease_codes` — 12230 rows

Catalog DS-MaBenh: ICD duy nhất, group_id/name/report code/English; một group có nhiều ICD.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| id | INT | NO | PK, IDENTITY |  |
| icd_code | NVARCHAR(50) | NO |  |  |
| disease_name | NVARCHAR(MAX) | YES |  |  |
| group_id | NVARCHAR(100) | YES |  |  |
| group_name | NVARCHAR(MAX) | YES |  |  |
| report_group_code | NVARCHAR(255) | YES |  |  |
| english_name | NVARCHAR(MAX) | YES |  |  |

- PK: `pk_disease_codes` (id).
- UNIQUE `uq_disease_codes_icd_code` (icd_code).
- Index `ix_disease_codes_icd_code` (icd_code) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_disease_codes_id` (id) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `uq_disease_codes_icd_code` UNIQUE (icd_code) — {'mssql_clustered': False, 'mssql_include': []}.

## `disease_knowledge` — 311 rows

Guidance Excel: symptoms, prevention, warning_signs; lookup theo tên nhóm.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| id | INT | NO | PK, IDENTITY |  |
| disease_group | NVARCHAR(512) | NO |  |  |
| title | NVARCHAR(255) | NO |  |  |
| description | NVARCHAR(MAX) | YES |  |  |
| symptoms | NVARCHAR(MAX) | YES |  |  |
| warning_signs | NVARCHAR(MAX) | YES |  |  |
| prevention | NVARCHAR(MAX) | YES |  |  |
| source | NVARCHAR(MAX) | YES |  |  |
| created_at | DATETIME2(6) | NO |  |  |

- PK: `pk_disease_knowledge` (id).
- Index `ix_disease_knowledge_disease_group` (disease_group) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_disease_knowledge_id` (id) — {'mssql_clustered': False, 'mssql_include': []}.

## `forecast_results` — 936 rows

Snapshot kết quả Forecast gần nhất; không phải lịch sử các lần chạy.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| id | INT | NO | PK, IDENTITY |  |
| forecast_period | NVARCHAR(7) | NO |  |  |
| disease_group | NVARCHAR(512) | NO |  |  |
| age_group | NVARCHAR(50) | NO |  |  |
| previous_cases | INT | NO |  |  |
| predicted_cases | INT | NO |  |  |
| change_percent | FLOAT | YES |  |  |
| trend | NVARCHAR(100) | NO |  |  |
| risk_level | NVARCHAR(50) | NO |  |  |
| created_at | DATETIME2(6) | NO |  |  |

- PK: `pk_forecast_results` (id).
- Index `ix_forecast_results_age_group` (age_group) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_forecast_results_disease_group` (disease_group) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_forecast_results_forecast_period` (forecast_period) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_forecast_results_id` (id) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_forecast_results_risk_level` (risk_level) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `uq_forecast_results_snapshot` UNIQUE (forecast_period,disease_group,age_group) — {'mssql_clustered': False, 'mssql_include': []}.

## `import_logs` — 4 rows

Audit tóm tắt import thành công, actor username dạng chuỗi; không chứa toàn bộ bản ghi lỗi.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| id | INT | NO | PK, IDENTITY |  |
| file_name | NVARCHAR(255) | NO |  |  |
| data_type | NVARCHAR(30) | NO |  |  |
| total_rows | INT | NO |  |  |
| valid_rows | INT | NO |  |  |
| invalid_rows | INT | NO |  |  |
| imported_by | NVARCHAR(100) | YES |  |  |
| created_at | DATETIME2(6) | NO |  |  |

- PK: `pk_import_logs` (id).
- Index `ix_import_logs_id` (id) — {'mssql_clustered': False, 'mssql_include': []}.

## `login_sessions` — 24 rows

Session ID liên kết JWT sid, IP/user-agent, last_seen/revoked; không lưu JWT.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| id | INT | NO | PK, IDENTITY |  |
| user_id | INT | NO | FK |  |
| ip_address | NVARCHAR(64) | YES |  |  |
| user_agent | NVARCHAR(500) | YES |  |  |
| created_at | DATETIME2(6) | NO |  |  |
| last_seen_at | DATETIME2(6) | NO |  |  |
| revoked_at | DATETIME2(6) | YES |  |  |

- PK: `pk_login_sessions` (id).
- FK `fk_login_sessions_user_id`: (user_id) → users(id); NO ACTION.
- Index `ix_login_sessions_id` (id) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_login_sessions_user_id` (user_id) — {'mssql_clustered': False, 'mssql_include': []}.

## `medical_evidence_contents` — 9 rows

Snapshot evidence/provenance và SHA256 theo source; source+hash unique.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| id | INT | NO | PK, IDENTITY |  |
| source_id | INT | NO | FK |  |
| content_kind | NVARCHAR(32) | NO |  |  |
| content_origin | NVARCHAR(32) | NO |  |  |
| external_identifier | NVARCHAR(64) | YES |  |  |
| evidence_text | NVARCHAR(MAX) | NO |  |  |
| retrieved_at | DATETIME2(6) | NO |  |  |
| is_truncated | BIT | NO |  |  |
| license_name | NVARCHAR(255) | YES |  |  |
| license_url | NVARCHAR(MAX) | YES |  |  |
| provenance_json | NVARCHAR(MAX) | YES |  |  |
| content_sha256 | NVARCHAR(64) | NO |  |  |
| created_at | DATETIME2(6) | NO |  |  |

- PK: `pk_medical_evidence_contents` (id).
- FK `fk_medical_evidence_contents_source_id_04b4884b`: (source_id) → medical_evidence_sources(id); NO ACTION.
- UNIQUE `uq_medical_evidence_content_hash` (source_id,content_sha256).
- Index `ix_medical_evidence_contents_external_id` (external_identifier) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_medical_evidence_contents_source_id` (source_id) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `uq_medical_evidence_content_hash` UNIQUE (source_id,content_sha256) — {'mssql_clustered': False, 'mssql_include': []}.
- CHECK `ck_medical_evidence_content_kind`: `([content_kind]='OFFICIAL_SUMMARY_EXCERPT' OR [content_kind]='PMC_FULL_TEXT_EXCERPT' OR [content_kind]='PMC_FULL_TEXT' OR [content_kind]='ABSTRACT')`.
- CHECK `ck_medical_evidence_content_truncated`: `([is_truncated]=(1) OR [is_truncated]=(0))`.
- CHECK `ck_medical_evidence_content_origin`: `([content_origin]='WHO_PUBLICATIONS_API' OR [content_origin]='NCBI_PMC' OR [content_origin]='NCBI_PUBMED')`.

## `medical_evidence_provider_setting_audits` — 2 rows

Audit thay provider controls.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| id | INT | NO | PK, IDENTITY |  |
| provider_id | NVARCHAR(40) | NO |  |  |
| workflow | NVARCHAR(16) | NO |  |  |
| old_enabled | BIT | NO |  |  |
| new_enabled | BIT | NO |  |  |
| action | NVARCHAR(16) | NO |  |  |
| actor_user_id | INT | YES | FK |  |
| created_at | DATETIME2(6) | NO |  |  |

- PK: `pk_medical_evidence_provider_setting_audits` (id).
- FK `fk_medical_evidence_provider_setting_audits_actor_user_id_c6a9ae0a`: (actor_user_id) → users(id); NO ACTION.
- Index `ix_medical_provider_audits_provider_workflow` (provider_id,workflow) — {'mssql_clustered': False, 'mssql_include': []}.
- CHECK `ck_medical_provider_audit_new`: `([new_enabled]=(1) OR [new_enabled]=(0))`.
- CHECK `ck_medical_provider_audit_old`: `([old_enabled]=(1) OR [old_enabled]=(0))`.
- CHECK `ck_medical_provider_audit_action`: `([action]='DISABLE' OR [action]='ENABLE')`.
- CHECK `ck_medical_provider_audit_workflow`: `([workflow]='REVIEWED' OR [workflow]='AUTO')`.

## `medical_evidence_provider_settings` — 4 rows

PUBMED/WHO controls theo AUTO/REVIEWED; được reference workflow tái sử dụng.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| id | INT | NO | PK, IDENTITY |  |
| provider_id | NVARCHAR(40) | NO |  |  |
| workflow | NVARCHAR(16) | NO |  |  |
| enabled | BIT | NO |  |  |
| updated_at | DATETIME2(6) | NO |  |  |
| updated_by | INT | YES | FK |  |

- PK: `pk_medical_evidence_provider_settings` (id).
- FK `fk_medical_evidence_provider_settings_updated_by_2c4dfe85`: (updated_by) → users(id); NO ACTION.
- UNIQUE `uq_medical_provider_setting` (provider_id,workflow).
- Index `ix_medical_provider_settings_workflow` (workflow,enabled) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `uq_medical_provider_setting` UNIQUE (provider_id,workflow) — {'mssql_clustered': False, 'mssql_include': []}.
- CHECK `ck_medical_provider_setting_workflow`: `([workflow]='REVIEWED' OR [workflow]='AUTO')`.
- CHECK `ck_medical_provider_setting_enabled`: `([enabled]=(1) OR [enabled]=(0))`.

## `medical_evidence_sources` — 9 rows

Metadata nguồn dùng chung, định danh PMID/DOI/provider/URL, abstract và raw metadata.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| id | INT | NO | PK, IDENTITY |  |
| source_type | NVARCHAR(16) | NO |  |  |
| provider_id | NVARCHAR(40) | YES |  |  |
| external_id | NVARCHAR(255) | YES |  |  |
| source_kind | NVARCHAR(40) | YES |  |  |
| pmid | NVARCHAR(32) | YES |  |  |
| doi | NVARCHAR(255) | YES |  |  |
| title | NVARCHAR(MAX) | NO |  |  |
| authors | NVARCHAR(MAX) | YES |  |  |
| journal | NVARCHAR(255) | YES |  |  |
| publication_year | INT | YES |  |  |
| abstract_text | NVARCHAR(MAX) | YES |  |  |
| url | NVARCHAR(MAX) | YES |  |  |
| retrieved_at | DATETIME2(6) | YES |  |  |
| raw_metadata_json | NVARCHAR(MAX) | YES |  |  |
| created_at | DATETIME2(6) | NO |  |  |

- PK: `pk_medical_evidence_sources` (id).
- Index `ix_medical_sources_doi` (doi) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_medical_sources_kind` (source_kind) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_medical_sources_pmid` (pmid) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_medical_sources_provider_external` (provider_id,external_id) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_medical_sources_type` (source_type) — {'mssql_clustered': False, 'mssql_include': []}.
- CHECK `ck_medical_sources_type`: `([source_type]='OTHER' OR [source_type]='CDC' OR [source_type]='WHO' OR [source_type]='PUBMED')`.

## `medical_knowledge_publications` — 0 rows

Legacy publish/unpublish audit, không phải bibliography visibility mới.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| id | INT | NO | PK, IDENTITY |  |
| topic_id | INT | NO | FK |  |
| revision_id | INT | NO | FK |  |
| published_by | INT | YES | FK |  |
| published_at | DATETIME2(6) | NO |  |  |
| action | NVARCHAR(16) | NO |  | ('PUBLISH') |

- PK: `pk_medical_knowledge_publications` (id).
- FK `fk_medical_knowledge_publications_published_by_d10cac14`: (published_by) → users(id); NO ACTION.
- FK `fk_medical_knowledge_publications_revision_id_7e5a6eed`: (revision_id) → medical_knowledge_revisions(id); NO ACTION.
- FK `fk_medical_knowledge_publications_topic_id_b60147af`: (topic_id) → medical_knowledge_topics(id); NO ACTION.
- Index `ix_medical_publications_published_by` (published_by) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_medical_publications_revision_id` (revision_id) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_medical_publications_topic_id` (topic_id) — {'mssql_clustered': False, 'mssql_include': []}.
- CHECK `ck_medical_publications_action`: `([action]='UNPUBLISH' OR [action]='PUBLISH')`.

## `medical_knowledge_revisions` — 0 rows

Legacy generated/reviewed prose revision, evidence và trạng thái.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| id | INT | NO | PK, IDENTITY |  |
| topic_id | INT | NO | FK |  |
| revision_number | INT | NO |  |  |
| evidence_level | NVARCHAR(32) | NO |  |  |
| evidence_scope | NVARCHAR(20) | NO |  |  |
| short_explanation_vi | NVARCHAR(MAX) | NO |  |  |
| detailed_explanation_vi | NVARCHAR(MAX) | NO |  |  |
| limitations_vi | NVARCHAR(MAX) | NO |  |  |
| status | NVARCHAR(16) | NO |  |  |
| parent_display_allowed | BIT | NO |  |  |
| generated_by_llm | BIT | NO |  |  |
| llm_model | NVARCHAR(100) | YES |  |  |
| prompt_version | NVARCHAR(100) | YES |  |  |
| created_by | INT | YES | FK |  |
| reviewed_by | INT | YES | FK |  |
| review_note | NVARCHAR(MAX) | YES |  |  |
| created_at | DATETIME2(6) | NO |  |  |
| updated_at | DATETIME2(6) | NO |  |  |
| reviewed_at | DATETIME2(6) | YES |  |  |

- PK: `pk_medical_knowledge_revisions` (id).
- FK `fk_medical_knowledge_revisions_created_by_cbfebce7`: (created_by) → users(id); NO ACTION.
- FK `fk_medical_knowledge_revisions_reviewed_by_d3e512be`: (reviewed_by) → users(id); NO ACTION.
- FK `fk_medical_knowledge_revisions_topic_id_0e974f60`: (topic_id) → medical_knowledge_topics(id); NO ACTION.
- UNIQUE `uq_medical_revisions_topic_number` (topic_id,revision_number).
- Index `ix_medical_revisions_status` (status) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_medical_revisions_topic_id` (topic_id) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `uq_medical_revisions_topic_number` UNIQUE (topic_id,revision_number) — {'mssql_clustered': False, 'mssql_include': []}.
- CHECK `ck_medical_revisions_evidence_level`: `([evidence_level]='INSUFFICIENT' OR [evidence_level]='CONFLICTING' OR [evidence_level]='LIMITED_OR_INDIRECT' OR [evidence_level]='SUPPORTED')`.
- CHECK `ck_medical_revisions_parent_display`: `([parent_display_allowed]=(1) OR [parent_display_allowed]=(0))`.
- CHECK `ck_medical_revisions_status`: `([status]='REJECTED' OR [status]='APPROVED' OR [status]='DRAFT')`.
- CHECK `ck_medical_revisions_evidence_scope`: `([evidence_scope]='PARTIAL_GROUP' OR [evidence_scope]='WHOLE_GROUP')`.
- CHECK `ck_medical_revisions_positive_number`: `([revision_number]>(0))`.
- CHECK `ck_medical_revisions_generated_by_llm`: `([generated_by_llm]=(1) OR [generated_by_llm]=(0))`.

## `medical_knowledge_topic_sources` — 9 rows

Membership topic-source, added_by/time; không phải approval.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| topic_id | INT | NO | PK, FK |  |
| source_id | INT | NO | PK, FK |  |
| added_by | INT | YES | FK |  |
| added_at | DATETIME2(6) | NO |  |  |

- PK: `pk_medical_knowledge_topic_sources` (topic_id,source_id).
- FK `fk_medical_knowledge_topic_sources_added_by_5a3516d1`: (added_by) → users(id); NO ACTION.
- FK `fk_medical_knowledge_topic_sources_source_id_b2d07af9`: (source_id) → medical_evidence_sources(id); NO ACTION.
- FK `fk_medical_knowledge_topic_sources_topic_id_2207ef6f`: (topic_id) → medical_knowledge_topics(id); NO ACTION.
- UNIQUE `uq_medical_topic_sources_pair` (topic_id,source_id).
- Index `ix_medical_topic_sources_source_id` (source_id) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_medical_topic_sources_topic_id` (topic_id) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `uq_medical_topic_sources_pair` UNIQUE (topic_id,source_id) — {'mssql_clustered': False, 'mssql_include': []}.

## `medical_knowledge_topics` — 66 rows

Canonical selector disease_group_id/factor_type/factor_key/factor_value dùng chung bibliography và legacy prose.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| id | INT | NO | PK, IDENTITY |  |
| disease_group_id | NVARCHAR(100) | NO |  |  |
| weather_factor | NVARCHAR(32) | YES |  |  |
| factor_type | NVARCHAR(16) | NO |  |  |
| factor_key | NVARCHAR(32) | NO |  |  |
| factor_value | NVARCHAR(100) | YES |  |  |
| published_revision_id | INT | YES | FK |  |
| created_by | INT | YES | FK |  |
| created_at | DATETIME2(6) | NO |  |  |
| updated_at | DATETIME2(6) | NO |  |  |
| factor_value_key | NVARCHAR(100) | YES | COMPUTED PERSISTED |  |

- PK: `pk_medical_knowledge_topics` (id).
- FK `fk_medical_knowledge_topics_created_by_0088d1da`: (created_by) → users(id); NO ACTION.
- FK `fk_medical_knowledge_topics_published_revision_id_c7bf02bc`: (published_revision_id) → medical_knowledge_revisions(id); NO ACTION.
- Index `ix_medical_topics_disease_group_id` (disease_group_id) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `uq_medical_topics_generic_selector` UNIQUE (disease_group_id,factor_type,factor_key,factor_value_key) — {'mssql_clustered': False, 'mssql_include': []}.
- CHECK `ck_medical_topics_legacy_weather`: `([factor_type]='WEATHER' AND [weather_factor]=[factor_key] AND [factor_value] IS NULL OR [factor_type]<>'WEATHER' AND [weather_factor] IS NULL)`.
- CHECK `ck_medical_topics_factor_type`: `([factor_type]='SEASONALITY' OR [factor_type]='SEX' OR [factor_type]='AGE' OR [factor_type]='WEATHER')`.

## `medical_revision_sources` — 0 rows

Legacy prose revision-source links, evidence content và population assessment.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| revision_id | INT | NO | PK, FK |  |
| source_id | INT | NO | PK, FK |  |
| evidence_content_id | INT | YES | FK |  |
| source_role | NVARCHAR(16) | NO |  |  |
| sort_order | INT | NO |  |  |
| relevance_note | NVARCHAR(MAX) | YES |  |  |
| population_relevance | NVARCHAR(24) | YES |  |  |
| population_note | NVARCHAR(MAX) | YES |  |  |

- PK: `pk_medical_revision_sources` (revision_id,source_id).
- FK `fk_medical_revision_sources_evidence_content_id_f370be4c`: (evidence_content_id) → medical_evidence_contents(id); NO ACTION.
- FK `fk_medical_revision_sources_revision_id_b7fd7f2b`: (revision_id) → medical_knowledge_revisions(id); NO ACTION.
- FK `fk_medical_revision_sources_source_id_14542a27`: (source_id) → medical_evidence_sources(id); NO ACTION.
- UNIQUE `uq_medical_revision_sources_pair` (revision_id,source_id).
- Index `ix_medical_revision_sources_content_id` (evidence_content_id) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_medical_revision_sources_source_id` (source_id) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `uq_medical_revision_sources_pair` UNIQUE (revision_id,source_id) — {'mssql_clustered': False, 'mssql_include': []}.
- CHECK `ck_medical_revision_sources_population_relevance`: `([population_relevance]='UNKNOWN' OR [population_relevance]='ELDERLY_ONLY' OR [population_relevance]='ADULT_ONLY' OR [population_relevance]='MIXED_AGE' OR [population_relevance]='PEDIATRIC_DIRECT')`.
- CHECK `ck_medical_revision_sources_role`: `([source_role]='SUPPORTING' OR [source_role]='PRIMARY')`.
- CHECK `ck_medical_revision_sources_sort_order`: `([sort_order]>=(0))`.

## `monthly_statistics` — 19429 rows

Read model tổng hợp theo partition, kỳ, bệnh, nhóm tuổi; tái tạo từ encounter.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| id | INT | NO | PK, IDENTITY |  |
| data_type | NVARCHAR(30) | NO |  |  |
| period | NVARCHAR(7) | NO |  |  |
| year | INT | NO |  |  |
| month | INT | NO |  |  |
| season | NVARCHAR(50) | NO |  |  |
| disease_group | NVARCHAR(512) | NO |  |  |
| age_group | NVARCHAR(50) | NO |  |  |
| case_count | INT | NO |  |  |
| created_at | DATETIME2(6) | NO |  |  |

- PK: `pk_monthly_statistics` (id).
- Index `ix_monthly_statistics_age_group` (age_group) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_monthly_statistics_data_type` (data_type) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_monthly_statistics_disease_group` (disease_group) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_monthly_statistics_id` (id) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_monthly_statistics_month` (month) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_monthly_statistics_period` (period) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_monthly_statistics_year` (year) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `uq_monthly_statistics_snapshot` UNIQUE (data_type,period,disease_group,age_group) — {'mssql_clustered': False, 'mssql_include': []}.

## `parent_trusted_reference_approval_events` — 3 rows

Legacy curation state transition audit; cần giữ lịch sử.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| id | INT | NO | PK, IDENTITY |  |
| approval_id | INT | NO | FK |  |
| action | NVARCHAR(24) | NO |  |  |
| from_status | NVARCHAR(16) | YES |  |  |
| to_status | NVARCHAR(16) | NO |  |  |
| actor_user_id | INT | YES | FK |  |
| created_at | DATETIME2(6) | NO |  |  |
| review_note | NVARCHAR(1000) | YES |  |  |
| resulting_version | INT | NO |  |  |
| identity_snapshot_json | NVARCHAR(MAX) | YES |  |  |
| identity_sha256 | NVARCHAR(64) | YES |  |  |
| policy_version | NVARCHAR(64) | YES |  |  |

- PK: `pk_parent_ref_event` (id).
- FK `fk_parent_ref_event_actor`: (actor_user_id) → users(id); NO ACTION.
- FK `fk_parent_ref_event_approval`: (approval_id) → parent_trusted_reference_approvals(id); NO ACTION.
- UNIQUE `uq_parent_ref_event_approval_version` (approval_id,resulting_version).
- Index `ix_parent_ref_event_actor_time` (actor_user_id,created_at) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `uq_parent_ref_event_approval_version` UNIQUE (approval_id,resulting_version) — {'mssql_clustered': False, 'mssql_include': []}.
- CHECK `ck_parent_ref_event_to_status`: `([to_status]='REVOKED' OR [to_status]='APPROVED' OR [to_status]='DRAFT')`.
- CHECK `ck_parent_ref_event_review_note_length`: `(len([review_note])<=(1000))`.
- CHECK `ck_parent_ref_event_action`: `([action]='UPDATE_DRAFT' OR [action]='REOPEN_DRAFT' OR [action]='REVOKE' OR [action]='APPROVE' OR [action]='CREATE_DRAFT')`.
- CHECK `ck_parent_ref_event_version`: `([resulting_version]>(0))`.
- CHECK `ck_parent_ref_event_from_status`: `([from_status] IS NULL OR ([from_status]='REVOKED' OR [from_status]='APPROVED' OR [from_status]='DRAFT'))`.
- CHECK `ck_parent_ref_event_identity_hash_length`: `([identity_sha256] IS NULL OR len([identity_sha256])=(64))`.

## `parent_trusted_reference_approvals` — 3 rows

Legacy manual curation approvals và identity fingerprint; reader R02 không sử dụng.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| id | INT | NO | PK, IDENTITY |  |
| topic_id | INT | NO | FK |  |
| source_id | INT | NO | FK |  |
| status | NVARCHAR(16) | NO |  | ('DRAFT') |
| evidence_content_id | INT | YES | FK |  |
| identity_snapshot_json | NVARCHAR(MAX) | YES |  |  |
| identity_sha256 | NVARCHAR(64) | YES |  |  |
| policy_version | NVARCHAR(64) | YES |  |  |
| sort_order | INT | NO |  | ((0)) |
| version | INT | NO |  | ((1)) |
| created_by | INT | YES | FK |  |
| approved_by | INT | YES | FK |  |
| revoked_by | INT | YES | FK |  |
| created_at | DATETIME2(6) | NO |  |  |
| approved_at | DATETIME2(6) | YES |  |  |
| revoked_at | DATETIME2(6) | YES |  |  |
| updated_at | DATETIME2(6) | NO |  |  |

- PK: `pk_parent_ref_approval` (id).
- FK `fk_parent_ref_approval_approver`: (approved_by) → users(id); NO ACTION.
- FK `fk_parent_ref_approval_creator`: (created_by) → users(id); NO ACTION.
- FK `fk_parent_ref_approval_proof`: (evidence_content_id) → medical_evidence_contents(id); NO ACTION.
- FK `fk_parent_ref_approval_revoker`: (revoked_by) → users(id); NO ACTION.
- FK `fk_parent_ref_approval_source`: (source_id) → medical_evidence_sources(id); NO ACTION.
- FK `fk_parent_ref_approval_topic`: (topic_id) → medical_knowledge_topics(id); NO ACTION.
- UNIQUE `uq_parent_ref_approval_topic_source` (topic_id,source_id).
- Index `ix_parent_ref_approval_source` (source_id) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_parent_ref_approval_topic_status_order` (topic_id,status,sort_order,source_id) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `uq_parent_ref_approval_topic_source` UNIQUE (topic_id,source_id) — {'mssql_clustered': False, 'mssql_include': []}.
- CHECK `ck_parent_ref_approval_identity_hash_length`: `([identity_sha256] IS NULL OR len([identity_sha256])=(64))`.
- CHECK `ck_parent_ref_approval_version`: `([version]>(0))`.
- CHECK `ck_parent_ref_approval_status`: `([status]='REVOKED' OR [status]='APPROVED' OR [status]='DRAFT')`.
- CHECK `ck_parent_ref_approval_sort_order`: `([sort_order]>=(0))`.

## `patient_records` — 257771 rows

Encounter đã làm sạch của snapshot import; DOB/ngày khám/ICD/tuổi/giới/khu vực và nhãn nhóm.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| id | INT | NO | PK, IDENTITY |  |
| data_type | NVARCHAR(30) | NO |  |  |
| source_file | NVARCHAR(255) | YES |  |  |
| icd_admission | NVARCHAR(50) | YES |  |  |
| icd_discharge | NVARCHAR(50) | YES |  |  |
| main_icd | NVARCHAR(50) | YES |  |  |
| check_in_date | DATETIME2(6) | YES |  |  |
| date_of_birth | DATETIME2(6) | YES |  |  |
| age | FLOAT | YES |  |  |
| age_group | NVARCHAR(50) | YES |  |  |
| month_age | INT | YES |  |  |
| gender | NVARCHAR(50) | YES |  |  |
| province_code | NVARCHAR(20) | YES |  |  |
| province_name | NVARCHAR(255) | YES |  |  |
| district_code | NVARCHAR(20) | YES |  |  |
| district_name | NVARCHAR(255) | YES |  |  |
| ward_code | NVARCHAR(20) | YES |  |  |
| ward_name | NVARCHAR(255) | YES |  |  |
| year | INT | YES |  |  |
| month | INT | YES |  |  |
| period | NVARCHAR(7) | YES |  |  |
| season | NVARCHAR(50) | YES |  |  |
| disease_name | NVARCHAR(MAX) | YES |  |  |
| disease_group | NVARCHAR(512) | YES |  |  |
| created_at | DATETIME2(6) | NO |  |  |

- PK: `pk_patient_records` (id).
- Index `ix_patient_records_age_group` (age_group) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_patient_records_check_in_date` (check_in_date) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_patient_records_data_type` (data_type) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_patient_records_disease_group` (disease_group) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_patient_records_district_code` (district_code) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_patient_records_district_name` (district_name) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_patient_records_id` (id) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_patient_records_main_icd` (main_icd) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_patient_records_month` (month) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_patient_records_month_age` (month_age) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_patient_records_period` (period) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_patient_records_province_code` (province_code) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_patient_records_province_name` (province_name) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_patient_records_ward_code` (ward_code) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_patient_records_ward_name` (ward_name) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_patient_records_year` (year) — {'mssql_clustered': False, 'mssql_include': []}.

## `reference_discovery_jobs` — 66 rows

Một durable job slot/topic: lease, token, retry/cooldown, diagnostics; không phải bảng mọi lần chạy.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| topic_id | INT | NO | PK, FK |  |
| status | NVARCHAR(16) | NO |  |  |
| workflow | NVARCHAR(16) | NO |  |  |
| provider_ids | NVARCHAR(MAX) | NO |  |  |
| keyword | NVARCHAR(200) | NO |  |  |
| attempt_count | INT | NO |  |  |
| source_count | INT | NO |  |  |
| error_code | NVARCHAR(64) | YES |  |  |
| diagnostics | NVARCHAR(MAX) | NO |  |  |
| next_retry_at | DATETIME2(6) | YES |  |  |
| lease_until | DATETIME2(6) | YES |  |  |
| lease_token | NVARCHAR(36) | YES |  |  |
| last_run_at | DATETIME2(6) | YES |  |  |
| updated_at | DATETIME2(6) | NO |  |  |

- PK: `pk_reference_discovery_jobs` (topic_id).
- FK `fk_reference_discovery_jobs_topic_id_c33b9220`: (topic_id) → medical_knowledge_topics(id); NO ACTION.
- Index `ix_reference_discovery_jobs_next_retry_at` (next_retry_at) — {'mssql_clustered': False, 'mssql_include': []}.
- CHECK `ck_reference_discovery_status`: `([status]='FAILED' OR [status]='NO_RESULT' OR [status]='SUCCEEDED' OR [status]='RUNNING' OR [status]='PENDING')`.
- CHECK `ck_reference_discovery_attempts`: `([attempt_count]>=(0))`.
- CHECK `ck_reference_discovery_count`: `([source_count]>=(0))`.

## `reference_document_schema_versions` — 1 rows

Marker migration v020; consumer là migration, không phải dữ liệu UI.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| version | INT | NO | PK |  |

- PK: `pk_reference_document_schema_versions` (version).

## `reference_document_states` — 9 rows

Visible/deleted/version theo membership topic-source, độc lập giữa các topic.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| topic_id | INT | NO | PK, FK |  |
| source_id | INT | NO | PK, FK |  |
| visible | BIT | NO |  | ((1)) |
| deleted | BIT | NO |  | ((0)) |
| version | INT | NO |  | ((1)) |
| updated_at | DATETIME2(6) | NO |  |  |
| updated_by | INT | YES | FK |  |

- PK: `pk_reference_document_states` (topic_id,source_id).
- FK `fk_reference_document_states_source_id_38f9f09e`: (source_id) → medical_evidence_sources(id); NO ACTION.
- FK `fk_reference_document_states_topic_id_dc38a81c`: (topic_id) → medical_knowledge_topics(id); NO ACTION.
- FK `fk_reference_document_states_updated_by_72a5eab6`: (updated_by) → users(id); NO ACTION.
- CHECK `ck_reference_document_version`: `([version]>(0))`.

## `reference_topic_metadata` — 66 rows

Title/note/archive/version riêng topic; không đổi canonical selector.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| topic_id | INT | NO | PK, FK |  |
| title | NVARCHAR(200) | NO |  |  |
| note | NVARCHAR(1000) | NO |  |  |
| archived | BIT | NO |  | ((0)) |
| version | INT | NO |  |  |
| updated_at | DATETIME2(6) | NO |  |  |
| updated_by | INT | YES | FK |  |

- PK: `pk_reference_topic_metadata` (topic_id).
- FK `fk_reference_topic_metadata_topic_id_9f579d95`: (topic_id) → medical_knowledge_topics(id); NO ACTION.
- FK `fk_reference_topic_metadata_updated_by_4fabe21f`: (updated_by) → users(id); NO ACTION.
- CHECK `ck_reference_topic_version`: `([version]>(0))`.

## `schema_migrations` — 2 rows

Ledger baseline checksum và snapshot import đã đối chiếu, không phải dữ liệu bệnh viện.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| version_id | VARCHAR(100) | NO | PK |  |
| checksum_sha256 | VARCHAR(64) | NO |  |  |
| applied_at | DATETIME2(6) | NO |  | (sysutcdatetime()) |

- PK: `PK__schema_m__07A58869ADB234B5` (version_id).

## `user_permissions` — 66 rows

Grant permission_code cho từng tài khoản; definitions nằm trong permissions.py.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| id | INT | NO | PK, IDENTITY |  |
| user_id | INT | NO | FK |  |
| permission_code | NVARCHAR(100) | NO |  |  |
| created_at | DATETIME2(6) | NO |  |  |

- PK: `pk_user_permissions` (id).
- FK `fk_user_permissions_user_id`: (user_id) → users(id); NO ACTION.
- UNIQUE `uq_user_permissions_user_code` (user_id,permission_code).
- Index `ix_user_permissions_id` (id) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_user_permissions_permission_code` (permission_code) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_user_permissions_user_id` (user_id) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `uq_user_permissions_user_code` UNIQUE (user_id,permission_code) — {'mssql_clustered': False, 'mssql_include': []}.

## `user_profiles` — 0 rows

Thông tin hồ sơ mở rộng theo user (không phải tài khoản đăng nhập riêng).

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| id | INT | NO | PK, IDENTITY |  |
| user_id | INT | NO | FK |  |
| birth_date | NVARCHAR(20) | YES |  |  |
| gender | NVARCHAR(50) | YES |  |  |
| position | NVARCHAR(100) | YES |  |  |
| updated_at | DATETIME2(6) | NO |  |  |

- PK: `pk_user_profiles` (id).
- FK `fk_user_profiles_user_id`: (user_id) → users(id); NO ACTION.
- Index `ix_user_profiles_id` (id) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_user_profiles_user_id` UNIQUE (user_id) — {'mssql_clustered': False, 'mssql_include': []}.

## `users` — 7 rows

Tài khoản, bcrypt hash, role chuỗi, active và thời điểm tạo.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| id | INT | NO | PK, IDENTITY |  |
| username | NVARCHAR(100) | NO |  |  |
| password_hash | NVARCHAR(255) | NO |  |  |
| full_name | NVARCHAR(255) | YES |  |  |
| role | NVARCHAR(30) | NO |  |  |
| is_active | BIT | NO |  |  |
| created_at | DATETIME2(6) | NO |  |  |

- PK: `pk_users` (id).
- Index `ix_users_id` (id) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `ix_users_username` UNIQUE (username) — {'mssql_clustered': False, 'mssql_include': []}.

## `weather_ai_parent_disease_policies` — 6 rows

Override eligibility Count V2 theo model family và ID trong pinned catalog; missing=enabled.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| id | INT | NO | PK, IDENTITY |  |
| model_family | NVARCHAR(32) | NO |  |  |
| disease_group_id | NVARCHAR(100) | NO |  |  |
| enabled | BIT | NO |  | ((0)) |
| version | INT | NO |  | ((1)) |
| reason | NVARCHAR(1000) | YES |  |  |
| created_at | DATETIME2(6) | NO |  |  |
| updated_at | DATETIME2(6) | NO |  |  |
| created_by | INT | NO | FK |  |
| updated_by | INT | NO | FK |  |

- PK: `pk_weather_ai_parent_disease_policies` (id).
- FK `fk_weather_ai_parent_disease_policies_created_by_47a1b59b`: (created_by) → users(id); NO ACTION.
- FK `fk_weather_ai_parent_disease_policies_updated_by_7f75e863`: (updated_by) → users(id); NO ACTION.
- UNIQUE `uq_weather_parent_policy_family_disease` (model_family,disease_group_id).
- Index `ix_weather_parent_policy_family_enabled` (model_family,enabled) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `uq_weather_parent_policy_family_disease` UNIQUE (model_family,disease_group_id) — {'mssql_clustered': False, 'mssql_include': []}.
- CHECK `ck_weather_parent_policy_family`: `([model_family]='count_v2')`.
- CHECK `ck_weather_parent_policy_reason_length`: `(len([reason])<=(1000))`.
- CHECK `ck_weather_parent_policy_reason_when_enabled`: `([enabled]=(0) OR [reason] IS NOT NULL)`.
- CHECK `ck_weather_parent_policy_version`: `([version]>=(1))`.
- CHECK `ck_weather_parent_policy_reason_nonempty`: `(len(Trim([reason]))>(0))`.

## `weather_ai_parent_disease_policy_events` — 7 rows

Audit quyết định eligibility, actor/time, old/new version và trạng thái.

| Column | SQL type | Nullable | Key / generated | Default |
|---|---|---|---|---|
| id | INT | NO | PK, IDENTITY |  |
| policy_id | INT | NO | FK |  |
| old_enabled | BIT | YES |  |  |
| new_enabled | BIT | NO |  |  |
| old_version | INT | NO |  |  |
| new_version | INT | NO |  |  |
| reason | NVARCHAR(1000) | YES |  |  |
| actor_user_id | INT | NO | FK |  |
| created_at | DATETIME2(6) | NO |  |  |

- PK: `pk_weather_ai_parent_disease_policy_events` (id).
- FK `fk_weather_ai_parent_disease_policy_events_actor_user_id_e186bb95`: (actor_user_id) → users(id); NO ACTION.
- FK `fk_weather_ai_parent_disease_policy_events_policy_id_e132ea9e`: (policy_id) → weather_ai_parent_disease_policies(id); NO ACTION.
- UNIQUE `uq_weather_parent_event_policy_version` (policy_id,new_version).
- Index `ix_weather_parent_event_actor_time` (actor_user_id,created_at) — {'mssql_clustered': False, 'mssql_include': []}.
- Index `uq_weather_parent_event_policy_version` UNIQUE (policy_id,new_version) — {'mssql_clustered': False, 'mssql_include': []}.
- CHECK `ck_weather_parent_event_initial`: `([old_version]=(0) AND [old_enabled] IS NULL OR [old_version]>(0) AND [old_enabled] IS NOT NULL)`.
- CHECK `ck_weather_parent_event_reason_nonempty`: `(len(Trim([reason]))>(0))`.
- CHECK `ck_weather_parent_event_reason_length`: `(len([reason])<=(1000))`.
- CHECK `ck_weather_parent_event_reason_when_enabled`: `([new_enabled]=(0) OR [reason] IS NOT NULL)`.
- CHECK `ck_weather_parent_event_version`: `([old_version]>=(0) AND [new_version]=([old_version]+(1)))`.

