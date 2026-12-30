# Chốt schema trước triển khai

Các type ở danh sách bên dưới là generic ORM; compiler/storage mapping tạo NVARCHAR/DATETIME2(6) trong frozen DDL. [Data dictionary](DATA_DICTIONARY.md) ghi kiểu native lấy trực tiếp từ SQL Server sau triển khai.

Baseline `graduation_mssql_v1`: 43 bảng nghiệp vụ/control + schema_migrations =44.
Giữ logic39 bảng, adapt storage/keys; thêm4 bảng R02. Không triển khai OPTIONAL.
Toàn bộ delete actions target NO ACTION;6 FK auth/area thêm sau preflight orphan=0.
Collation Latin1_General_100_BIN2, NVARCHAR, DATETIME2(6), BIT, JSON serialized NVARCHAR(MAX).
Topic unique computed COALESCE; active legacy job unique filtered;2 unique snapshot keys.
report_group_code255 (actual183), disease_group512 (actual205).

## area_districts

PK: `code`.

- Columns: code:VARCHAR(20) NOT NULL; province_code:VARCHAR(20) NOT NULL; name:VARCHAR(255) NOT NULL; latitude:FLOAT NULL; longitude:FLOAT NULL; is_active:BOOLEAN NOT NULL; updated_at:DATETIME NOT NULL
- FK: province_code → area_provinces.code
- Index: ix_area_districts_province_code; ix_area_districts_code

KEEP logic; ADAPT SQL storage/constraints.

## area_provinces

PK: `code`.

- Columns: code:VARCHAR(20) NOT NULL; name:VARCHAR(255) NOT NULL; latitude:FLOAT NULL; longitude:FLOAT NULL; is_active:BOOLEAN NOT NULL; updated_at:DATETIME NOT NULL
- FK:
- Index: ix_area_provinces_code

KEEP logic; ADAPT SQL storage/constraints.

## area_wards

PK: `code`.

- Columns: code:VARCHAR(20) NOT NULL; district_code:VARCHAR(20) NOT NULL; province_code:VARCHAR(20) NOT NULL; name:VARCHAR(255) NOT NULL; latitude:FLOAT NULL; longitude:FLOAT NULL; is_active:BOOLEAN NOT NULL; updated_at:DATETIME NOT NULL
- FK: province_code → area_provinces.code; district_code → area_districts.code
- Index: ix_area_wards_district_code; ix_area_wards_code; ix_area_wards_province_code

KEEP logic; ADAPT SQL storage/constraints.

## auto_medical_knowledge_discoveries

PK: `id`.

- Columns: id:INTEGER NOT NULL; job_id:INTEGER NOT NULL; source_id:INTEGER NULL; provider:VARCHAR(40) NOT NULL; trust_class:VARCHAR(40) NOT NULL; decision:VARCHAR(16) NOT NULL; reason_code:VARCHAR(100) NOT NULL; metadata_json:JSON NULL; discovered_at:DATETIME NOT NULL
- FK: source_id → medical_evidence_sources.id; job_id → auto_medical_knowledge_jobs.id
- Index: ix_auto_mk_discoveries_job

KEEP logic; ADAPT SQL storage/constraints.

## auto_medical_knowledge_jobs

PK: `id`.

- Columns: id:INTEGER NOT NULL; topic_id:INTEGER NOT NULL; status:VARCHAR(20) NOT NULL; attempt_count:INTEGER NOT NULL; trigger_type:VARCHAR(16) NOT NULL; created_at:DATETIME NOT NULL; started_at:DATETIME NULL; finished_at:DATETIME NULL; next_retry_at:DATETIME NULL; last_error_code:VARCHAR(100) NULL
- FK: topic_id → medical_knowledge_topics.id
- Index: ix_auto_mk_jobs_topic_id; ix_auto_mk_jobs_status_retry; uq_auto_mk_jobs_one_active_topic UNIQUE

KEEP logic; ADAPT SQL storage/constraints.

## auto_medical_knowledge_numeric_claims

PK: `id`.

- Columns: id:INTEGER NOT NULL; revision_id:INTEGER NOT NULL; claim_order:INTEGER NOT NULL; claim_kind:VARCHAR(32) NOT NULL; value_text:VARCHAR(100) NOT NULL; unit:VARCHAR(100) NULL; source_id:INTEGER NOT NULL; evidence_content_id:INTEGER NOT NULL; support_start:INTEGER NOT NULL; support_end:INTEGER NOT NULL; support_sha256:VARCHAR(64) NOT NULL
- FK: revision_id → auto_medical_knowledge_revisions.id; evidence_content_id → medical_evidence_contents.id; source_id → medical_evidence_sources.id
- Index: ix_auto_mk_numeric_claim_revision; ix_auto_mk_numeric_claim_source; ix_auto_mk_numeric_claim_content

KEEP logic; ADAPT SQL storage/constraints.

## auto_medical_knowledge_provider_cooldowns

PK: `provider`.

- Columns: provider:VARCHAR(40) NOT NULL; cooldown_until:DATETIME NOT NULL; reason:VARCHAR(100) NOT NULL; updated_at:DATETIME NOT NULL
- FK:
- Index:

KEEP logic; ADAPT SQL storage/constraints.

## auto_medical_knowledge_revision_sources

PK: `revision_id,source_id`.

- Columns: revision_id:INTEGER NOT NULL; source_id:INTEGER NOT NULL; evidence_content_id:INTEGER NOT NULL; trust_class:VARCHAR(40) NOT NULL; source_role:VARCHAR(16) NOT NULL; sort_order:INTEGER NOT NULL; relevance_note:TEXT NOT NULL; population_relevance:VARCHAR(24) NOT NULL; population_note:TEXT NOT NULL
- FK: source_id → medical_evidence_sources.id; revision_id → auto_medical_knowledge_revisions.id; evidence_content_id → medical_evidence_contents.id
- Index: ix_auto_mk_revision_sources_content; ix_auto_mk_revision_sources_source

KEEP logic; ADAPT SQL storage/constraints.

## auto_medical_knowledge_revisions

PK: `id`.

- Columns: id:INTEGER NOT NULL; topic_id:INTEGER NOT NULL; job_id:INTEGER NOT NULL; revision_number:INTEGER NOT NULL; generation_status:VARCHAR(20) NOT NULL; evidence_level:VARCHAR(32) NOT NULL; evidence_scope:VARCHAR(20) NULL; short_explanation_vi:TEXT NULL; detailed_explanation_vi:TEXT NULL; limitations_vi:TEXT NULL; is_visible:BOOLEAN NOT NULL; llm_model:VARCHAR(100) NULL; prompt_version:VARCHAR(100) NOT NULL; generation_mode:VARCHAR(20) NULL; fallback_reason_code:VARCHAR(40) NULL; auto_tier:VARCHAR(12) NULL; generation_method:VARCHAR(20) NULL; strict_failure_code:VARCHAR(100) NULL; strict_failure_stage:VARCHAR(40) NULL; generated_at:DATETIME NOT NULL; source_retrieved_at:DATETIME NULL; created_at:DATETIME NOT NULL
- FK: job_id → auto_medical_knowledge_jobs.id; topic_id → medical_knowledge_topics.id
- Index: ix_auto_mk_revisions_topic_id

KEEP logic; ADAPT SQL storage/constraints.

## auto_medical_knowledge_settings

PK: `id`.

- Columns: id:INTEGER NOT NULL; enabled:BOOLEAN NOT NULL; display_mode:VARCHAR(40) NOT NULL; auto_visible_default:BOOLEAN NOT NULL; basic_fallback_enabled:BOOLEAN NOT NULL; updated_at:DATETIME NOT NULL
- FK:
- Index:

KEEP logic; ADAPT SQL storage/constraints.

## auto_medical_knowledge_topic_states

PK: `topic_id`.

- Columns: topic_id:INTEGER NOT NULL; current_revision_id:INTEGER NULL; request_count:INTEGER NOT NULL; first_requested_at:DATETIME NULL; last_requested_at:DATETIME NULL; is_hidden_by_staff:BOOLEAN NOT NULL; hidden_at:DATETIME NULL; created_at:DATETIME NOT NULL; updated_at:DATETIME NOT NULL
- FK: topic_id → medical_knowledge_topics.id; current_revision_id → auto_medical_knowledge_revisions.id
- Index: ix_auto_mk_states_last_requested

KEEP logic; ADAPT SQL storage/constraints.

## auto_medical_knowledge_visibility_audits

PK: `id`.

- Columns: id:INTEGER NOT NULL; topic_id:INTEGER NOT NULL; action:VARCHAR(24) NOT NULL; actor_user_id:INTEGER NULL; created_at:DATETIME NOT NULL
- FK: actor_user_id → users.id; topic_id → medical_knowledge_topics.id
- Index: ix_auto_mk_visibility_audits_actor; ix_auto_mk_visibility_audits_topic

KEEP logic; ADAPT SQL storage/constraints.

## bibliography_events

PK: `id`.

- Columns: id:INTEGER NOT NULL; action:VARCHAR(40) NOT NULL; topic_id:INTEGER NULL; source_id:INTEGER NULL; actor_id:INTEGER NULL; before:JSON NULL; after:JSON NOT NULL; created_at:DATETIME NOT NULL
- FK: topic_id → medical_knowledge_topics.id; source_id → medical_evidence_sources.id; actor_id → users.id
- Index:

KEEP logic; ADAPT SQL storage/constraints.

## bibliography_manual_links

PK: `topic_id,source_id`.

- Columns: topic_id:INTEGER NOT NULL; source_id:INTEGER NOT NULL; organization:VARCHAR(200) NOT NULL; description:VARCHAR(2000) NOT NULL; identity_sha256:VARCHAR(64) NOT NULL; confirmed_by:INTEGER NOT NULL; confirmed_at:DATETIME NOT NULL
- FK: topic_id → medical_knowledge_topics.id; source_id → medical_evidence_sources.id; confirmed_by → users.id
- Index:

KEEP logic; ADAPT SQL storage/constraints.

## bibliography_settings

PK: `id`.

- Columns: id:INTEGER NOT NULL; paused:BOOLEAN NOT NULL; version:INTEGER NOT NULL; updated_by:INTEGER NULL; updated_at:DATETIME NOT NULL
- FK: updated_by → users.id
- Index:

KEEP logic; ADAPT SQL storage/constraints.

## bibliography_topic_visibility

PK: `topic_id`.

- Columns: topic_id:INTEGER NOT NULL; enabled:BOOLEAN NOT NULL; version:INTEGER NOT NULL; updated_by:INTEGER NULL; updated_at:DATETIME NOT NULL
- FK: topic_id → medical_knowledge_topics.id; updated_by → users.id
- Index:

KEEP logic; ADAPT SQL storage/constraints.

## disease_codes

PK: `id`.

- Columns: id:INTEGER NOT NULL; icd_code:VARCHAR(50) NOT NULL; disease_name:TEXT NULL; group_id:VARCHAR(100) NULL; group_name:TEXT NULL; report_group_code:VARCHAR(255) NULL; english_name:TEXT NULL
- FK:
- Index: ix_disease_codes_icd_code; ix_disease_codes_id

KEEP logic; ADAPT SQL storage/constraints.

## disease_knowledge

PK: `id`.

- Columns: id:INTEGER NOT NULL; disease_group:VARCHAR(512) NOT NULL; title:VARCHAR(255) NOT NULL; description:TEXT NULL; symptoms:TEXT NULL; warning_signs:TEXT NULL; prevention:TEXT NULL; source:TEXT NULL; created_at:DATETIME NOT NULL
- FK:
- Index: ix_disease_knowledge_disease_group; ix_disease_knowledge_id

KEEP logic; ADAPT SQL storage/constraints.

## forecast_results

PK: `id`.

- Columns: id:INTEGER NOT NULL; forecast_period:VARCHAR(7) NOT NULL; disease_group:VARCHAR(512) NOT NULL; age_group:VARCHAR(50) NOT NULL; previous_cases:INTEGER NOT NULL; predicted_cases:INTEGER NOT NULL; change_percent:FLOAT NULL; trend:VARCHAR(100) NOT NULL; risk_level:VARCHAR(50) NOT NULL; created_at:DATETIME NOT NULL
- FK:
- Index: ix_forecast_results_age_group; ix_forecast_results_risk_level; ix_forecast_results_id; ix_forecast_results_disease_group; uq_forecast_results_snapshot UNIQUE; ix_forecast_results_forecast_period

KEEP logic; ADAPT SQL storage/constraints.

## import_logs

PK: `id`.

- Columns: id:INTEGER NOT NULL; file_name:VARCHAR(255) NOT NULL; data_type:VARCHAR(30) NOT NULL; total_rows:INTEGER NOT NULL; valid_rows:INTEGER NOT NULL; invalid_rows:INTEGER NOT NULL; imported_by:VARCHAR(100) NULL; created_at:DATETIME NOT NULL
- FK:
- Index: ix_import_logs_id

KEEP logic; ADAPT SQL storage/constraints.

## login_sessions

PK: `id`.

- Columns: id:INTEGER NOT NULL; user_id:INTEGER NOT NULL; ip_address:VARCHAR(64) NULL; user_agent:VARCHAR(500) NULL; created_at:DATETIME NOT NULL; last_seen_at:DATETIME NOT NULL; revoked_at:DATETIME NULL
- FK: user_id → users.id
- Index: ix_login_sessions_user_id; ix_login_sessions_id

KEEP logic; ADAPT SQL storage/constraints.

## medical_evidence_contents

PK: `id`.

- Columns: id:INTEGER NOT NULL; source_id:INTEGER NOT NULL; content_kind:VARCHAR(32) NOT NULL; content_origin:VARCHAR(32) NOT NULL; external_identifier:VARCHAR(64) NULL; evidence_text:TEXT NOT NULL; retrieved_at:DATETIME NOT NULL; is_truncated:BOOLEAN NOT NULL; license_name:VARCHAR(255) NULL; license_url:TEXT NULL; provenance_json:JSON NULL; content_sha256:VARCHAR(64) NOT NULL; created_at:DATETIME NOT NULL
- FK: source_id → medical_evidence_sources.id
- Index: ix_medical_evidence_contents_source_id; ix_medical_evidence_contents_external_id

KEEP logic; ADAPT SQL storage/constraints.

## medical_evidence_provider_setting_audits

PK: `id`.

- Columns: id:INTEGER NOT NULL; provider_id:VARCHAR(40) NOT NULL; workflow:VARCHAR(16) NOT NULL; old_enabled:BOOLEAN NOT NULL; new_enabled:BOOLEAN NOT NULL; action:VARCHAR(16) NOT NULL; actor_user_id:INTEGER NULL; created_at:DATETIME NOT NULL
- FK: actor_user_id → users.id
- Index: ix_medical_provider_audits_provider_workflow

KEEP logic; ADAPT SQL storage/constraints.

## medical_evidence_provider_settings

PK: `id`.

- Columns: id:INTEGER NOT NULL; provider_id:VARCHAR(40) NOT NULL; workflow:VARCHAR(16) NOT NULL; enabled:BOOLEAN NOT NULL; updated_at:DATETIME NOT NULL; updated_by:INTEGER NULL
- FK: updated_by → users.id
- Index: ix_medical_provider_settings_workflow

KEEP logic; ADAPT SQL storage/constraints.

## medical_evidence_sources

PK: `id`.

- Columns: id:INTEGER NOT NULL; source_type:VARCHAR(16) NOT NULL; provider_id:VARCHAR(40) NULL; external_id:VARCHAR(255) NULL; source_kind:VARCHAR(40) NULL; pmid:VARCHAR(32) NULL; doi:VARCHAR(255) NULL; title:TEXT NOT NULL; authors:TEXT NULL; journal:VARCHAR(255) NULL; publication_year:INTEGER NULL; abstract_text:TEXT NULL; url:TEXT NULL; retrieved_at:DATETIME NULL; raw_metadata_json:JSON NULL; created_at:DATETIME NOT NULL
- FK:
- Index: ix_medical_sources_kind; ix_medical_sources_provider_external; ix_medical_sources_pmid; ix_medical_sources_type; ix_medical_sources_doi

KEEP logic; ADAPT SQL storage/constraints.

## medical_knowledge_publications

PK: `id`.

- Columns: id:INTEGER NOT NULL; topic_id:INTEGER NOT NULL; revision_id:INTEGER NOT NULL; published_by:INTEGER NULL; published_at:DATETIME NOT NULL; action:VARCHAR(16) NOT NULL
- FK: published_by → users.id; revision_id → medical_knowledge_revisions.id; topic_id → medical_knowledge_topics.id
- Index: ix_medical_publications_topic_id; ix_medical_publications_revision_id; ix_medical_publications_published_by

KEEP logic; ADAPT SQL storage/constraints.

## medical_knowledge_revisions

PK: `id`.

- Columns: id:INTEGER NOT NULL; topic_id:INTEGER NOT NULL; revision_number:INTEGER NOT NULL; evidence_level:VARCHAR(32) NOT NULL; evidence_scope:VARCHAR(20) NOT NULL; short_explanation_vi:TEXT NOT NULL; detailed_explanation_vi:TEXT NOT NULL; limitations_vi:TEXT NOT NULL; status:VARCHAR(16) NOT NULL; parent_display_allowed:BOOLEAN NOT NULL; generated_by_llm:BOOLEAN NOT NULL; llm_model:VARCHAR(100) NULL; prompt_version:VARCHAR(100) NULL; created_by:INTEGER NULL; reviewed_by:INTEGER NULL; review_note:TEXT NULL; created_at:DATETIME NOT NULL; updated_at:DATETIME NOT NULL; reviewed_at:DATETIME NULL
- FK: topic_id → medical_knowledge_topics.id; reviewed_by → users.id; created_by → users.id
- Index: ix_medical_revisions_status; ix_medical_revisions_topic_id

KEEP logic; ADAPT SQL storage/constraints.

## medical_knowledge_topic_sources

PK: `topic_id,source_id`.

- Columns: topic_id:INTEGER NOT NULL; source_id:INTEGER NOT NULL; added_by:INTEGER NULL; added_at:DATETIME NOT NULL
- FK: source_id → medical_evidence_sources.id; added_by → users.id; topic_id → medical_knowledge_topics.id
- Index: ix_medical_topic_sources_topic_id; ix_medical_topic_sources_source_id

KEEP logic; ADAPT SQL storage/constraints.

## medical_knowledge_topics

PK: `id`.

- Columns: id:INTEGER NOT NULL; disease_group_id:VARCHAR(100) NOT NULL; weather_factor:VARCHAR(32) NULL; factor_type:VARCHAR(16) NOT NULL; factor_key:VARCHAR(32) NOT NULL; factor_value:VARCHAR(100) NULL; published_revision_id:INTEGER NULL; created_by:INTEGER NULL; created_at:DATETIME NOT NULL; updated_at:DATETIME NOT NULL; factor_value_key:VARCHAR(100) NULL
- FK: created_by → users.id; published_revision_id → medical_knowledge_revisions.id
- Index: uq_medical_topics_generic_selector UNIQUE; ix_medical_topics_disease_group_id

KEEP logic; ADAPT SQL storage/constraints.

## medical_revision_sources

PK: `revision_id,source_id`.

- Columns: revision_id:INTEGER NOT NULL; source_id:INTEGER NOT NULL; evidence_content_id:INTEGER NULL; source_role:VARCHAR(16) NOT NULL; sort_order:INTEGER NOT NULL; relevance_note:TEXT NULL; population_relevance:VARCHAR(24) NULL; population_note:TEXT NULL
- FK: source_id → medical_evidence_sources.id; revision_id → medical_knowledge_revisions.id; evidence_content_id → medical_evidence_contents.id
- Index: ix_medical_revision_sources_source_id; ix_medical_revision_sources_content_id

KEEP logic; ADAPT SQL storage/constraints.

## monthly_statistics

PK: `id`.

- Columns: id:INTEGER NOT NULL; data_type:VARCHAR(30) NOT NULL; period:VARCHAR(7) NOT NULL; year:INTEGER NOT NULL; month:INTEGER NOT NULL; season:VARCHAR(50) NOT NULL; disease_group:VARCHAR(512) NOT NULL; age_group:VARCHAR(50) NOT NULL; case_count:INTEGER NOT NULL; created_at:DATETIME NOT NULL
- FK:
- Index: ix_monthly_statistics_id; ix_monthly_statistics_period; ix_monthly_statistics_age_group; ix_monthly_statistics_data_type; ix_monthly_statistics_disease_group; uq_monthly_statistics_snapshot UNIQUE; ix_monthly_statistics_year; ix_monthly_statistics_month

KEEP logic; ADAPT SQL storage/constraints.

## parent_trusted_reference_approval_events

PK: `id`.

- Columns: id:INTEGER NOT NULL; approval_id:INTEGER NOT NULL; action:VARCHAR(24) NOT NULL; from_status:VARCHAR(16) NULL; to_status:VARCHAR(16) NOT NULL; actor_user_id:INTEGER NULL; created_at:DATETIME NOT NULL; review_note:VARCHAR(1000) NULL; resulting_version:INTEGER NOT NULL; identity_snapshot_json:JSON NULL; identity_sha256:VARCHAR(64) NULL; policy_version:VARCHAR(64) NULL
- FK: approval_id → parent_trusted_reference_approvals.id; actor_user_id → users.id
- Index: ix_parent_ref_event_actor_time

KEEP logic; ADAPT SQL storage/constraints.

## parent_trusted_reference_approvals

PK: `id`.

- Columns: id:INTEGER NOT NULL; topic_id:INTEGER NOT NULL; source_id:INTEGER NOT NULL; status:VARCHAR(16) NOT NULL; evidence_content_id:INTEGER NULL; identity_snapshot_json:JSON NULL; identity_sha256:VARCHAR(64) NULL; policy_version:VARCHAR(64) NULL; sort_order:INTEGER NOT NULL; version:INTEGER NOT NULL; created_by:INTEGER NULL; approved_by:INTEGER NULL; revoked_by:INTEGER NULL; created_at:DATETIME NOT NULL; approved_at:DATETIME NULL; revoked_at:DATETIME NULL; updated_at:DATETIME NOT NULL
- FK: topic_id → medical_knowledge_topics.id; evidence_content_id → medical_evidence_contents.id; approved_by → users.id; source_id → medical_evidence_sources.id; created_by → users.id; revoked_by → users.id
- Index: ix_parent_ref_approval_topic_status_order; ix_parent_ref_approval_source

KEEP logic; ADAPT SQL storage/constraints.

## patient_records

PK: `id`.

- Columns: id:INTEGER NOT NULL; data_type:VARCHAR(30) NOT NULL; source_file:VARCHAR(255) NULL; icd_admission:VARCHAR(50) NULL; icd_discharge:VARCHAR(50) NULL; main_icd:VARCHAR(50) NULL; check_in_date:DATETIME NULL; date_of_birth:DATETIME NULL; age:FLOAT NULL; age_group:VARCHAR(50) NULL; month_age:INTEGER NULL; gender:VARCHAR(50) NULL; province_code:VARCHAR(20) NULL; province_name:VARCHAR(255) NULL; district_code:VARCHAR(20) NULL; district_name:VARCHAR(255) NULL; ward_code:VARCHAR(20) NULL; ward_name:VARCHAR(255) NULL; year:INTEGER NULL; month:INTEGER NULL; period:VARCHAR(7) NULL; season:VARCHAR(50) NULL; disease_name:TEXT NULL; disease_group:VARCHAR(512) NULL; created_at:DATETIME NOT NULL
- FK:
- Index: ix_patient_records_ward_code; ix_patient_records_month; ix_patient_records_data_type; ix_patient_records_check_in_date; ix_patient_records_month_age; ix_patient_records_district_code; ix_patient_records_ward_name; ix_patient_records_period; ix_patient_records_main_icd; ix_patient_records_province_code; ix_patient_records_district_name; ix_patient_records_year; ix_patient_records_disease_group; ix_patient_records_id; ix_patient_records_age_group; ix_patient_records_province_name

KEEP logic; ADAPT SQL storage/constraints.

## reference_discovery_jobs

PK: `topic_id`.

- Columns: topic_id:INTEGER NOT NULL; status:VARCHAR(16) NOT NULL; workflow:VARCHAR(16) NOT NULL; provider_ids:JSON NOT NULL; keyword:VARCHAR(200) NOT NULL; attempt_count:INTEGER NOT NULL; source_count:INTEGER NOT NULL; error_code:VARCHAR(64) NULL; diagnostics:JSON NOT NULL; next_retry_at:DATETIME NULL; lease_until:DATETIME NULL; lease_token:VARCHAR(36) NULL; last_run_at:DATETIME NULL; updated_at:DATETIME NOT NULL
- FK: topic_id → medical_knowledge_topics.id
- Index: ix_reference_discovery_jobs_next_retry_at

KEEP logic; ADAPT SQL storage/constraints.

## reference_document_schema_versions

PK: `version`.

- Columns: version:INTEGER NOT NULL
- FK:
- Index:

KEEP logic; ADAPT SQL storage/constraints.

## reference_document_states

PK: `topic_id,source_id`.

- Columns: topic_id:INTEGER NOT NULL; source_id:INTEGER NOT NULL; visible:BOOLEAN NOT NULL; deleted:BOOLEAN NOT NULL; version:INTEGER NOT NULL; updated_at:DATETIME NOT NULL; updated_by:INTEGER NULL
- FK: topic_id → medical_knowledge_topics.id; updated_by → users.id; source_id → medical_evidence_sources.id
- Index:

KEEP logic; ADAPT SQL storage/constraints.

## reference_topic_metadata

PK: `topic_id`.

- Columns: topic_id:INTEGER NOT NULL; title:VARCHAR(200) NOT NULL; note:VARCHAR(1000) NOT NULL; archived:BOOLEAN NOT NULL; version:INTEGER NOT NULL; updated_at:DATETIME NOT NULL; updated_by:INTEGER NULL
- FK: topic_id → medical_knowledge_topics.id; updated_by → users.id
- Index:

KEEP logic; ADAPT SQL storage/constraints.

## user_permissions

PK: `id`.

- Columns: id:INTEGER NOT NULL; user_id:INTEGER NOT NULL; permission_code:VARCHAR(100) NOT NULL; created_at:DATETIME NOT NULL
- FK: user_id → users.id
- Index: ix_user_permissions_permission_code; ix_user_permissions_id; ix_user_permissions_user_id

KEEP logic; ADAPT SQL storage/constraints.

## user_profiles

PK: `id`.

- Columns: id:INTEGER NOT NULL; user_id:INTEGER NOT NULL; birth_date:VARCHAR(20) NULL; gender:VARCHAR(50) NULL; position:VARCHAR(100) NULL; updated_at:DATETIME NOT NULL
- FK: user_id → users.id
- Index: ix_user_profiles_id; ix_user_profiles_user_id UNIQUE

KEEP logic; ADAPT SQL storage/constraints.

## users

PK: `id`.

- Columns: id:INTEGER NOT NULL; username:VARCHAR(100) NOT NULL; password_hash:VARCHAR(255) NOT NULL; full_name:VARCHAR(255) NULL; role:VARCHAR(30) NOT NULL; is_active:BOOLEAN NOT NULL; created_at:DATETIME NOT NULL
- FK:
- Index: ix_users_username UNIQUE; ix_users_id

KEEP logic; ADAPT SQL storage/constraints.

## weather_ai_parent_disease_policies

PK: `id`.

- Columns: id:INTEGER NOT NULL; model_family:VARCHAR(32) NOT NULL; disease_group_id:VARCHAR(100) NOT NULL; enabled:BOOLEAN NOT NULL; version:INTEGER NOT NULL; reason:VARCHAR(1000) NULL; created_at:DATETIME NOT NULL; updated_at:DATETIME NOT NULL; created_by:INTEGER NOT NULL; updated_by:INTEGER NOT NULL
- FK: updated_by → users.id; created_by → users.id
- Index: ix_weather_parent_policy_family_enabled

KEEP logic; ADAPT SQL storage/constraints.

## weather_ai_parent_disease_policy_events

PK: `id`.

- Columns: id:INTEGER NOT NULL; policy_id:INTEGER NOT NULL; old_enabled:BOOLEAN NULL; new_enabled:BOOLEAN NOT NULL; old_version:INTEGER NOT NULL; new_version:INTEGER NOT NULL; reason:VARCHAR(1000) NULL; actor_user_id:INTEGER NOT NULL; created_at:DATETIME NOT NULL
- FK: policy_id → weather_ai_parent_disease_policies.id; actor_user_id → users.id
- Index: ix_weather_parent_event_actor_time

KEEP logic; ADAPT SQL storage/constraints.

## Mapping/transfer

Giữ nguyên39 bảng/IDs/rows. FK cycles chỉ hoãn trong transaction load mới rồi WITH CHECK.
Không duplicate hoặc seed legacy settings/policy. v023 settings singleton1 mới, các bảng R02 mới khác rỗng.
Ledger có baseline checksum và source snapshot hash; không replay v001–v023 SQL SQLite.
Khóa/conflicts dùng repository adapter; không đổi AI/API/Parent hoặc flags.
