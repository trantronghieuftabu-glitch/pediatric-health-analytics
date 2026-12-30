-- Frozen Graduation SQL Server baseline: graduation_mssql_v1
GO
CREATE TABLE area_districts (
	code NVARCHAR(20) NOT NULL, 
	province_code NVARCHAR(20) NOT NULL, 
	name NVARCHAR(255) NOT NULL, 
	latitude FLOAT NULL, 
	longitude FLOAT NULL, 
	is_active BIT NOT NULL, 
	updated_at DATETIME2(6) NOT NULL, 
	CONSTRAINT pk_area_districts PRIMARY KEY (code)
)
GO
CREATE TABLE area_provinces (
	code NVARCHAR(20) NOT NULL, 
	name NVARCHAR(255) NOT NULL, 
	latitude FLOAT NULL, 
	longitude FLOAT NULL, 
	is_active BIT NOT NULL, 
	updated_at DATETIME2(6) NOT NULL, 
	CONSTRAINT pk_area_provinces PRIMARY KEY (code)
)
GO
CREATE TABLE area_wards (
	code NVARCHAR(20) NOT NULL, 
	district_code NVARCHAR(20) NOT NULL, 
	province_code NVARCHAR(20) NOT NULL, 
	name NVARCHAR(255) NOT NULL, 
	latitude FLOAT NULL, 
	longitude FLOAT NULL, 
	is_active BIT NOT NULL, 
	updated_at DATETIME2(6) NOT NULL, 
	CONSTRAINT pk_area_wards PRIMARY KEY (code)
)
GO
CREATE TABLE auto_medical_knowledge_discoveries (
	id INTEGER NOT NULL IDENTITY, 
	job_id INTEGER NOT NULL, 
	source_id INTEGER NULL, 
	provider NVARCHAR(40) NOT NULL, 
	trust_class NVARCHAR(40) NOT NULL, 
	decision NVARCHAR(16) NOT NULL, 
	reason_code NVARCHAR(100) NOT NULL, 
	metadata_json NVARCHAR(max) NULL, 
	discovered_at DATETIME2(6) NOT NULL, 
	CONSTRAINT pk_auto_medical_knowledge_discoveries PRIMARY KEY (id), 
	CONSTRAINT ck_auto_mk_discovery_trust CHECK (trust_class IN ('PUBMED', 'PMC', 'WHO', 'CDC', 'OFFICIAL_HEALTH_AGENCY', 'PROFESSIONAL_MEDICAL_ORG', 'ACADEMIC')), 
	CONSTRAINT ck_auto_mk_discovery_decision CHECK (decision IN ('SELECTED', 'SKIPPED'))
)
GO
CREATE TABLE auto_medical_knowledge_jobs (
	id INTEGER NOT NULL IDENTITY, 
	topic_id INTEGER NOT NULL, 
	status NVARCHAR(20) NOT NULL, 
	attempt_count INTEGER NOT NULL, 
	trigger_type NVARCHAR(16) NOT NULL, 
	created_at DATETIME2(6) NOT NULL, 
	started_at DATETIME2(6) NULL, 
	finished_at DATETIME2(6) NULL, 
	next_retry_at DATETIME2(6) NULL, 
	last_error_code NVARCHAR(100) NULL, 
	CONSTRAINT pk_auto_medical_knowledge_jobs PRIMARY KEY (id), 
	CONSTRAINT ck_auto_mk_jobs_status CHECK (status IN ('QUEUED', 'SEARCHING', 'GENERATING', 'READY', 'INSUFFICIENT', 'FAILED', 'CANCELLED')), 
	CONSTRAINT ck_auto_mk_jobs_trigger CHECK (trigger_type IN ('PARENT','ADMIN')), 
	CONSTRAINT ck_auto_mk_jobs_attempt_count CHECK (attempt_count >= 0)
)
GO
CREATE TABLE auto_medical_knowledge_numeric_claims (
	id INTEGER NOT NULL IDENTITY, 
	revision_id INTEGER NOT NULL, 
	claim_order INTEGER NOT NULL, 
	claim_kind NVARCHAR(32) NOT NULL, 
	value_text NVARCHAR(100) NOT NULL, 
	unit NVARCHAR(100) NULL, 
	source_id INTEGER NOT NULL, 
	evidence_content_id INTEGER NOT NULL, 
	support_start INTEGER NOT NULL, 
	support_end INTEGER NOT NULL, 
	support_sha256 NVARCHAR(64) NOT NULL, 
	CONSTRAINT pk_auto_medical_knowledge_numeric_claims PRIMARY KEY (id), 
	CONSTRAINT uq_auto_mk_numeric_claim_order UNIQUE (revision_id, claim_order), 
	CONSTRAINT ck_auto_mk_numeric_claim_offsets CHECK (support_start >= 0 AND support_end > support_start), 
	CONSTRAINT ck_auto_mk_numeric_claim_order CHECK (claim_order >= 0 AND claim_order < 10), 
	CONSTRAINT ck_auto_mk_numeric_claim_kind CHECK (claim_kind IN ('COUNT', 'PERCENTAGE', 'RATE', 'RATIO_OR_EFFECT', 'MEASUREMENT', 'AGE', 'DURATION', 'TEMPORAL_PERIOD', 'OTHER_NUMERIC'))
)
GO
CREATE TABLE auto_medical_knowledge_provider_cooldowns (
	provider NVARCHAR(40) NOT NULL, 
	cooldown_until DATETIME2(6) NOT NULL, 
	reason NVARCHAR(100) NOT NULL, 
	updated_at DATETIME2(6) NOT NULL, 
	CONSTRAINT pk_auto_medical_knowledge_provider_cooldowns PRIMARY KEY (provider)
)
GO
CREATE TABLE auto_medical_knowledge_revision_sources (
	revision_id INTEGER NOT NULL, 
	source_id INTEGER NOT NULL, 
	evidence_content_id INTEGER NOT NULL, 
	trust_class NVARCHAR(40) NOT NULL, 
	source_role NVARCHAR(16) NOT NULL, 
	sort_order INTEGER NOT NULL, 
	relevance_note NVARCHAR(max) NOT NULL, 
	population_relevance NVARCHAR(24) NOT NULL, 
	population_note NVARCHAR(max) NOT NULL, 
	CONSTRAINT pk_auto_medical_knowledge_revision_sources PRIMARY KEY (revision_id, source_id), 
	CONSTRAINT ck_auto_mk_source_role CHECK (source_role IN ('PRIMARY', 'SUPPORTING')), 
	CONSTRAINT ck_auto_mk_source_sort CHECK (sort_order >= 0), 
	CONSTRAINT ck_auto_mk_source_trust CHECK (trust_class IN ('PUBMED', 'PMC', 'WHO', 'CDC', 'OFFICIAL_HEALTH_AGENCY', 'PROFESSIONAL_MEDICAL_ORG', 'ACADEMIC')), 
	CONSTRAINT ck_auto_mk_source_population CHECK (population_relevance IN ('PEDIATRIC_DIRECT', 'MIXED_AGE', 'ADULT_ONLY', 'ELDERLY_ONLY', 'UNKNOWN'))
)
GO
CREATE TABLE auto_medical_knowledge_revisions (
	id INTEGER NOT NULL IDENTITY, 
	topic_id INTEGER NOT NULL, 
	job_id INTEGER NOT NULL, 
	revision_number INTEGER NOT NULL, 
	generation_status NVARCHAR(20) NOT NULL, 
	evidence_level NVARCHAR(32) NOT NULL, 
	evidence_scope NVARCHAR(20) NULL, 
	short_explanation_vi NVARCHAR(max) NULL, 
	detailed_explanation_vi NVARCHAR(max) NULL, 
	limitations_vi NVARCHAR(max) NULL, 
	is_visible BIT NOT NULL, 
	llm_model NVARCHAR(100) NULL, 
	prompt_version NVARCHAR(100) NOT NULL, 
	generation_mode NVARCHAR(20) NULL, 
	fallback_reason_code NVARCHAR(40) NULL, 
	auto_tier NVARCHAR(12) NULL, 
	generation_method NVARCHAR(20) NULL, 
	strict_failure_code NVARCHAR(100) NULL, 
	strict_failure_stage NVARCHAR(40) NULL, 
	generated_at DATETIME2(6) NOT NULL, 
	source_retrieved_at DATETIME2(6) NULL, 
	created_at DATETIME2(6) NOT NULL, 
	CONSTRAINT pk_auto_medical_knowledge_revisions PRIMARY KEY (id), 
	CONSTRAINT ck_auto_mk_fallback_reason CHECK (fallback_reason_code IS NULL OR fallback_reason_code IN ('CONTRACT_REPAIR_EXHAUSTED','REPAIR_PROVIDER_FAILURE','REPAIR_STRUCTURAL_FAILURE')), 
	CONSTRAINT uq_auto_mk_revision_job UNIQUE (job_id), 
	CONSTRAINT ck_auto_mk_evidence CHECK (evidence_level IN ('SUPPORTED', 'LIMITED_OR_INDIRECT', 'CONFLICTING', 'INSUFFICIENT')), 
	CONSTRAINT ck_auto_mk_revision_status CHECK (generation_status IN ('READY', 'INSUFFICIENT')), 
	CONSTRAINT ck_auto_mk_auto_tier CHECK (auto_tier IS NULL OR auto_tier IN ('STRICT','BASIC')), 
	CONSTRAINT ck_auto_mk_fallback_mode_reason CHECK ((generation_mode = 'SAFE_FALLBACK' AND fallback_reason_code IS NOT NULL) OR (generation_mode IS NULL AND fallback_reason_code IS NULL) OR (generation_mode = 'AI_FULL' AND fallback_reason_code IS NULL)), 
	CONSTRAINT uq_auto_mk_revision_number UNIQUE (topic_id, revision_number), 
	CONSTRAINT ck_auto_mk_visible CHECK (is_visible IN (0,1)), 
	CONSTRAINT ck_auto_mk_revision_number CHECK (revision_number > 0), 
	CONSTRAINT ck_auto_mk_generation_method CHECK (generation_method IS NULL OR generation_method IN ('AI','SAFE_TEMPLATE')), 
	CONSTRAINT ck_auto_mk_generation_mode CHECK (generation_mode IS NULL OR generation_mode IN ('AI_FULL','SAFE_FALLBACK'))
)
GO
CREATE TABLE auto_medical_knowledge_settings (
	id INTEGER NOT NULL, 
	enabled BIT NOT NULL, 
	display_mode NVARCHAR(40) NOT NULL, 
	auto_visible_default BIT NOT NULL, 
	basic_fallback_enabled BIT NOT NULL, 
	updated_at DATETIME2(6) NOT NULL, 
	CONSTRAINT pk_auto_medical_knowledge_settings PRIMARY KEY (id), 
	CONSTRAINT ck_auto_mk_settings_display_mode CHECK (display_mode IN ('REVIEWED_ONLY', 'REVIEWED_WITH_AUTO_FALLBACK')), 
	CONSTRAINT ck_auto_mk_settings_visible CHECK (auto_visible_default IN (0,1)), 
	CONSTRAINT ck_auto_mk_settings_enabled CHECK (enabled IN (0,1)), 
	CONSTRAINT ck_auto_mk_settings_singleton CHECK (id = 1), 
	CONSTRAINT ck_auto_mk_settings_basic_fallback_enabled CHECK (basic_fallback_enabled IN (0,1))
)
GO
CREATE TABLE auto_medical_knowledge_topic_states (
	topic_id INTEGER NOT NULL, 
	current_revision_id INTEGER NULL, 
	request_count INTEGER NOT NULL, 
	first_requested_at DATETIME2(6) NULL, 
	last_requested_at DATETIME2(6) NULL, 
	is_hidden_by_staff BIT NOT NULL DEFAULT '0', 
	hidden_at DATETIME2(6) NULL, 
	created_at DATETIME2(6) NOT NULL, 
	updated_at DATETIME2(6) NOT NULL, 
	CONSTRAINT pk_auto_medical_knowledge_topic_states PRIMARY KEY (topic_id), 
	CONSTRAINT ck_auto_mk_state_request_count CHECK (request_count >= 0)
)
GO
CREATE TABLE auto_medical_knowledge_visibility_audits (
	id INTEGER NOT NULL IDENTITY, 
	topic_id INTEGER NOT NULL, 
	action NVARCHAR(24) NOT NULL, 
	actor_user_id INTEGER NULL, 
	created_at DATETIME2(6) NOT NULL, 
	CONSTRAINT pk_auto_medical_knowledge_visibility_audits PRIMARY KEY (id), 
	CONSTRAINT ck_auto_mk_visibility_audit_action CHECK (action IN ('HIDE_AUTO_TOPIC', 'UNHIDE_AUTO_TOPIC'))
)
GO
CREATE TABLE bibliography_events (
	id INTEGER NOT NULL IDENTITY, 
	action NVARCHAR(40) NOT NULL, 
	topic_id INTEGER NULL, 
	source_id INTEGER NULL, 
	actor_id INTEGER NULL, 
	before NVARCHAR(max) NULL, 
	after NVARCHAR(max) NOT NULL, 
	created_at DATETIME2(6) NOT NULL, 
	CONSTRAINT pk_bibliography_events PRIMARY KEY (id)
)
GO
CREATE TABLE bibliography_manual_links (
	topic_id INTEGER NOT NULL, 
	source_id INTEGER NOT NULL, 
	organization NVARCHAR(200) NOT NULL, 
	description NVARCHAR(2000) NOT NULL, 
	identity_sha256 NVARCHAR(64) NOT NULL, 
	confirmed_by INTEGER NOT NULL, 
	confirmed_at DATETIME2(6) NOT NULL, 
	CONSTRAINT pk_bibliography_manual_links PRIMARY KEY (topic_id, source_id)
)
GO
CREATE TABLE bibliography_settings (
	id INTEGER NOT NULL, 
	paused BIT NOT NULL DEFAULT 0, 
	version INTEGER NOT NULL, 
	updated_by INTEGER NULL, 
	updated_at DATETIME2(6) NOT NULL, 
	CONSTRAINT pk_bibliography_settings PRIMARY KEY (id), 
	CONSTRAINT ck_bibliography_settings_singleton CHECK (id = 1 AND version > 0)
)
GO
CREATE TABLE bibliography_topic_visibility (
	topic_id INTEGER NOT NULL, 
	enabled BIT NOT NULL DEFAULT 1, 
	version INTEGER NOT NULL, 
	updated_by INTEGER NULL, 
	updated_at DATETIME2(6) NOT NULL, 
	CONSTRAINT pk_bibliography_topic_visibility PRIMARY KEY (topic_id), 
	CONSTRAINT ck_bibliography_topic_version CHECK (version > 0)
)
GO
CREATE TABLE disease_codes (
	id INTEGER NOT NULL IDENTITY, 
	icd_code NVARCHAR(50) NOT NULL, 
	disease_name NVARCHAR(max) NULL, 
	group_id NVARCHAR(100) NULL, 
	group_name NVARCHAR(max) NULL, 
	report_group_code NVARCHAR(255) NULL, 
	english_name NVARCHAR(max) NULL, 
	CONSTRAINT pk_disease_codes PRIMARY KEY (id), 
	CONSTRAINT uq_disease_codes_icd_code UNIQUE (icd_code)
)
GO
CREATE TABLE disease_knowledge (
	id INTEGER NOT NULL IDENTITY, 
	disease_group NVARCHAR(512) NOT NULL, 
	title NVARCHAR(255) NOT NULL, 
	description NVARCHAR(max) NULL, 
	symptoms NVARCHAR(max) NULL, 
	warning_signs NVARCHAR(max) NULL, 
	prevention NVARCHAR(max) NULL, 
	source NVARCHAR(max) NULL, 
	created_at DATETIME2(6) NOT NULL, 
	CONSTRAINT pk_disease_knowledge PRIMARY KEY (id)
)
GO
CREATE TABLE forecast_results (
	id INTEGER NOT NULL IDENTITY, 
	forecast_period NVARCHAR(7) NOT NULL, 
	disease_group NVARCHAR(512) NOT NULL, 
	age_group NVARCHAR(50) NOT NULL, 
	previous_cases INTEGER NOT NULL, 
	predicted_cases INTEGER NOT NULL, 
	change_percent FLOAT NULL, 
	trend NVARCHAR(100) NOT NULL, 
	risk_level NVARCHAR(50) NOT NULL, 
	created_at DATETIME2(6) NOT NULL, 
	CONSTRAINT pk_forecast_results PRIMARY KEY (id)
)
GO
CREATE TABLE import_logs (
	id INTEGER NOT NULL IDENTITY, 
	file_name NVARCHAR(255) NOT NULL, 
	data_type NVARCHAR(30) NOT NULL, 
	total_rows INTEGER NOT NULL, 
	valid_rows INTEGER NOT NULL, 
	invalid_rows INTEGER NOT NULL, 
	imported_by NVARCHAR(100) NULL, 
	created_at DATETIME2(6) NOT NULL, 
	CONSTRAINT pk_import_logs PRIMARY KEY (id)
)
GO
CREATE TABLE login_sessions (
	id INTEGER NOT NULL IDENTITY, 
	user_id INTEGER NOT NULL, 
	ip_address NVARCHAR(64) NULL, 
	user_agent NVARCHAR(500) NULL, 
	created_at DATETIME2(6) NOT NULL, 
	last_seen_at DATETIME2(6) NOT NULL, 
	revoked_at DATETIME2(6) NULL, 
	CONSTRAINT pk_login_sessions PRIMARY KEY (id)
)
GO
CREATE TABLE medical_evidence_contents (
	id INTEGER NOT NULL IDENTITY, 
	source_id INTEGER NOT NULL, 
	content_kind NVARCHAR(32) NOT NULL, 
	content_origin NVARCHAR(32) NOT NULL, 
	external_identifier NVARCHAR(64) NULL, 
	evidence_text NVARCHAR(max) NOT NULL, 
	retrieved_at DATETIME2(6) NOT NULL, 
	is_truncated BIT NOT NULL, 
	license_name NVARCHAR(255) NULL, 
	license_url NVARCHAR(max) NULL, 
	provenance_json NVARCHAR(max) NULL, 
	content_sha256 NVARCHAR(64) NOT NULL, 
	created_at DATETIME2(6) NOT NULL, 
	CONSTRAINT pk_medical_evidence_contents PRIMARY KEY (id), 
	CONSTRAINT ck_medical_evidence_content_kind CHECK (content_kind IN ('ABSTRACT', 'PMC_FULL_TEXT', 'PMC_FULL_TEXT_EXCERPT', 'OFFICIAL_SUMMARY_EXCERPT')), 
	CONSTRAINT ck_medical_evidence_content_truncated CHECK (is_truncated IN (0, 1)), 
	CONSTRAINT ck_medical_evidence_content_origin CHECK (content_origin IN ('NCBI_PUBMED', 'NCBI_PMC', 'WHO_PUBLICATIONS_API')), 
	CONSTRAINT uq_medical_evidence_content_hash UNIQUE (source_id, content_sha256)
)
GO
CREATE TABLE medical_evidence_provider_setting_audits (
	id INTEGER NOT NULL IDENTITY, 
	provider_id NVARCHAR(40) NOT NULL, 
	workflow NVARCHAR(16) NOT NULL, 
	old_enabled BIT NOT NULL, 
	new_enabled BIT NOT NULL, 
	action NVARCHAR(16) NOT NULL, 
	actor_user_id INTEGER NULL, 
	created_at DATETIME2(6) NOT NULL, 
	CONSTRAINT pk_medical_evidence_provider_setting_audits PRIMARY KEY (id), 
	CONSTRAINT ck_medical_provider_audit_new CHECK (new_enabled IN (0,1)), 
	CONSTRAINT ck_medical_provider_audit_old CHECK (old_enabled IN (0,1)), 
	CONSTRAINT ck_medical_provider_audit_action CHECK (action IN ('ENABLE','DISABLE')), 
	CONSTRAINT ck_medical_provider_audit_workflow CHECK (workflow IN ('AUTO', 'REVIEWED'))
)
GO
CREATE TABLE medical_evidence_provider_settings (
	id INTEGER NOT NULL IDENTITY, 
	provider_id NVARCHAR(40) NOT NULL, 
	workflow NVARCHAR(16) NOT NULL, 
	enabled BIT NOT NULL, 
	updated_at DATETIME2(6) NOT NULL, 
	updated_by INTEGER NULL, 
	CONSTRAINT pk_medical_evidence_provider_settings PRIMARY KEY (id), 
	CONSTRAINT uq_medical_provider_setting UNIQUE (provider_id, workflow), 
	CONSTRAINT ck_medical_provider_setting_workflow CHECK (workflow IN ('AUTO', 'REVIEWED')), 
	CONSTRAINT ck_medical_provider_setting_enabled CHECK (enabled IN (0,1))
)
GO
CREATE TABLE medical_evidence_sources (
	id INTEGER NOT NULL IDENTITY, 
	source_type NVARCHAR(16) NOT NULL, 
	provider_id NVARCHAR(40) NULL, 
	external_id NVARCHAR(255) NULL, 
	source_kind NVARCHAR(40) NULL, 
	pmid NVARCHAR(32) NULL, 
	doi NVARCHAR(255) NULL, 
	title NVARCHAR(max) NOT NULL, 
	authors NVARCHAR(max) NULL, 
	journal NVARCHAR(255) NULL, 
	publication_year INTEGER NULL, 
	abstract_text NVARCHAR(max) NULL, 
	url NVARCHAR(max) NULL, 
	retrieved_at DATETIME2(6) NULL, 
	raw_metadata_json NVARCHAR(max) NULL, 
	created_at DATETIME2(6) NOT NULL, 
	CONSTRAINT pk_medical_evidence_sources PRIMARY KEY (id), 
	CONSTRAINT ck_medical_sources_type CHECK (source_type IN ('PUBMED', 'WHO', 'CDC', 'OTHER'))
)
GO
CREATE TABLE medical_knowledge_publications (
	id INTEGER NOT NULL IDENTITY, 
	topic_id INTEGER NOT NULL, 
	revision_id INTEGER NOT NULL, 
	published_by INTEGER NULL, 
	published_at DATETIME2(6) NOT NULL, 
	action NVARCHAR(16) NOT NULL DEFAULT 'PUBLISH', 
	CONSTRAINT pk_medical_knowledge_publications PRIMARY KEY (id), 
	CONSTRAINT ck_medical_publications_action CHECK (action IN ('PUBLISH', 'UNPUBLISH'))
)
GO
CREATE TABLE medical_knowledge_revisions (
	id INTEGER NOT NULL IDENTITY, 
	topic_id INTEGER NOT NULL, 
	revision_number INTEGER NOT NULL, 
	evidence_level NVARCHAR(32) NOT NULL, 
	evidence_scope NVARCHAR(20) NOT NULL, 
	short_explanation_vi NVARCHAR(max) NOT NULL, 
	detailed_explanation_vi NVARCHAR(max) NOT NULL, 
	limitations_vi NVARCHAR(max) NOT NULL, 
	status NVARCHAR(16) NOT NULL, 
	parent_display_allowed BIT NOT NULL, 
	generated_by_llm BIT NOT NULL, 
	llm_model NVARCHAR(100) NULL, 
	prompt_version NVARCHAR(100) NULL, 
	created_by INTEGER NULL, 
	reviewed_by INTEGER NULL, 
	review_note NVARCHAR(max) NULL, 
	created_at DATETIME2(6) NOT NULL, 
	updated_at DATETIME2(6) NOT NULL, 
	reviewed_at DATETIME2(6) NULL, 
	CONSTRAINT pk_medical_knowledge_revisions PRIMARY KEY (id), 
	CONSTRAINT ck_medical_revisions_evidence_level CHECK (evidence_level IN ('SUPPORTED', 'LIMITED_OR_INDIRECT', 'CONFLICTING', 'INSUFFICIENT')), 
	CONSTRAINT ck_medical_revisions_parent_display CHECK (parent_display_allowed IN (0, 1)), 
	CONSTRAINT uq_medical_revisions_topic_number UNIQUE (topic_id, revision_number), 
	CONSTRAINT ck_medical_revisions_status CHECK (status IN ('DRAFT', 'APPROVED', 'REJECTED')), 
	CONSTRAINT ck_medical_revisions_evidence_scope CHECK (evidence_scope IN ('WHOLE_GROUP', 'PARTIAL_GROUP')), 
	CONSTRAINT ck_medical_revisions_positive_number CHECK (revision_number > 0), 
	CONSTRAINT ck_medical_revisions_generated_by_llm CHECK (generated_by_llm IN (0, 1))
)
GO
CREATE TABLE medical_knowledge_topic_sources (
	topic_id INTEGER NOT NULL, 
	source_id INTEGER NOT NULL, 
	added_by INTEGER NULL, 
	added_at DATETIME2(6) NOT NULL, 
	CONSTRAINT pk_medical_knowledge_topic_sources PRIMARY KEY (topic_id, source_id), 
	CONSTRAINT uq_medical_topic_sources_pair UNIQUE (topic_id, source_id)
)
GO
CREATE TABLE medical_knowledge_topics (
	id INTEGER NOT NULL IDENTITY, 
	disease_group_id NVARCHAR(100) NOT NULL, 
	weather_factor NVARCHAR(32) NULL, 
	factor_type NVARCHAR(16) NOT NULL, 
	factor_key NVARCHAR(32) NOT NULL, 
	factor_value NVARCHAR(100) NULL, 
	published_revision_id INTEGER NULL, 
	created_by INTEGER NULL, 
	created_at DATETIME2(6) NOT NULL, 
	updated_at DATETIME2(6) NOT NULL, 
	factor_value_key AS (COALESCE(factor_value, N'')) PERSISTED, 
	CONSTRAINT pk_medical_knowledge_topics PRIMARY KEY (id), 
	CONSTRAINT ck_medical_topics_legacy_weather CHECK ((factor_type = 'WEATHER' AND weather_factor = factor_key AND factor_value IS NULL) OR (factor_type <> 'WEATHER' AND weather_factor IS NULL)), 
	CONSTRAINT ck_medical_topics_factor_type CHECK (factor_type IN ('WEATHER', 'AGE', 'SEX', 'SEASONALITY'))
)
GO
CREATE TABLE medical_revision_sources (
	revision_id INTEGER NOT NULL, 
	source_id INTEGER NOT NULL, 
	evidence_content_id INTEGER NULL, 
	source_role NVARCHAR(16) NOT NULL, 
	sort_order INTEGER NOT NULL, 
	relevance_note NVARCHAR(max) NULL, 
	population_relevance NVARCHAR(24) NULL, 
	population_note NVARCHAR(max) NULL, 
	CONSTRAINT pk_medical_revision_sources PRIMARY KEY (revision_id, source_id), 
	CONSTRAINT ck_medical_revision_sources_population_relevance CHECK (population_relevance IN ('PEDIATRIC_DIRECT', 'MIXED_AGE', 'ADULT_ONLY', 'ELDERLY_ONLY', 'UNKNOWN')), 
	CONSTRAINT ck_medical_revision_sources_role CHECK (source_role IN ('PRIMARY', 'SUPPORTING')), 
	CONSTRAINT ck_medical_revision_sources_sort_order CHECK (sort_order >= 0), 
	CONSTRAINT uq_medical_revision_sources_pair UNIQUE (revision_id, source_id)
)
GO
CREATE TABLE monthly_statistics (
	id INTEGER NOT NULL IDENTITY, 
	data_type NVARCHAR(30) NOT NULL, 
	period NVARCHAR(7) NOT NULL, 
	year INTEGER NOT NULL, 
	month INTEGER NOT NULL, 
	season NVARCHAR(50) NOT NULL, 
	disease_group NVARCHAR(512) NOT NULL, 
	age_group NVARCHAR(50) NOT NULL, 
	case_count INTEGER NOT NULL, 
	created_at DATETIME2(6) NOT NULL, 
	CONSTRAINT pk_monthly_statistics PRIMARY KEY (id)
)
GO
CREATE TABLE parent_trusted_reference_approval_events (
	id INTEGER NOT NULL IDENTITY, 
	approval_id INTEGER NOT NULL, 
	action NVARCHAR(24) NOT NULL, 
	from_status NVARCHAR(16) NULL, 
	to_status NVARCHAR(16) NOT NULL, 
	actor_user_id INTEGER NULL, 
	created_at DATETIME2(6) NOT NULL, 
	review_note NVARCHAR(1000) NULL, 
	resulting_version INTEGER NOT NULL, 
	identity_snapshot_json NVARCHAR(max) NULL, 
	identity_sha256 NVARCHAR(64) NULL, 
	policy_version NVARCHAR(64) NULL, 
	CONSTRAINT pk_parent_ref_event PRIMARY KEY (id), 
	CONSTRAINT ck_parent_ref_event_to_status CHECK (to_status IN ('DRAFT', 'APPROVED', 'REVOKED')), 
	CONSTRAINT ck_parent_ref_event_review_note_length CHECK (LEN(review_note) <= 1000), 
	CONSTRAINT ck_parent_ref_event_action CHECK (action IN ('CREATE_DRAFT', 'APPROVE', 'REVOKE', 'REOPEN_DRAFT', 'UPDATE_DRAFT')), 
	CONSTRAINT ck_parent_ref_event_version CHECK (resulting_version > 0), 
	CONSTRAINT uq_parent_ref_event_approval_version UNIQUE (approval_id, resulting_version), 
	CONSTRAINT ck_parent_ref_event_from_status CHECK (from_status IS NULL OR from_status IN ('DRAFT', 'APPROVED', 'REVOKED')), 
	CONSTRAINT ck_parent_ref_event_identity_hash_length CHECK (identity_sha256 IS NULL OR LEN(identity_sha256) = 64)
)
GO
CREATE TABLE parent_trusted_reference_approvals (
	id INTEGER NOT NULL IDENTITY, 
	topic_id INTEGER NOT NULL, 
	source_id INTEGER NOT NULL, 
	status NVARCHAR(16) NOT NULL DEFAULT 'DRAFT', 
	evidence_content_id INTEGER NULL, 
	identity_snapshot_json NVARCHAR(max) NULL, 
	identity_sha256 NVARCHAR(64) NULL, 
	policy_version NVARCHAR(64) NULL, 
	sort_order INTEGER NOT NULL DEFAULT 0, 
	version INTEGER NOT NULL DEFAULT 1, 
	created_by INTEGER NULL, 
	approved_by INTEGER NULL, 
	revoked_by INTEGER NULL, 
	created_at DATETIME2(6) NOT NULL, 
	approved_at DATETIME2(6) NULL, 
	revoked_at DATETIME2(6) NULL, 
	updated_at DATETIME2(6) NOT NULL, 
	CONSTRAINT pk_parent_ref_approval PRIMARY KEY (id), 
	CONSTRAINT ck_parent_ref_approval_identity_hash_length CHECK (identity_sha256 IS NULL OR LEN(identity_sha256) = 64), 
	CONSTRAINT ck_parent_ref_approval_version CHECK (version > 0), 
	CONSTRAINT uq_parent_ref_approval_topic_source UNIQUE (topic_id, source_id), 
	CONSTRAINT ck_parent_ref_approval_status CHECK (status IN ('DRAFT', 'APPROVED', 'REVOKED')), 
	CONSTRAINT ck_parent_ref_approval_sort_order CHECK (sort_order >= 0)
)
GO
CREATE TABLE patient_records (
	id INTEGER NOT NULL IDENTITY, 
	data_type NVARCHAR(30) NOT NULL, 
	source_file NVARCHAR(255) NULL, 
	icd_admission NVARCHAR(50) NULL, 
	icd_discharge NVARCHAR(50) NULL, 
	main_icd NVARCHAR(50) NULL, 
	check_in_date DATETIME2(6) NULL, 
	date_of_birth DATETIME2(6) NULL, 
	age FLOAT NULL, 
	age_group NVARCHAR(50) NULL, 
	month_age INTEGER NULL, 
	gender NVARCHAR(50) NULL, 
	province_code NVARCHAR(20) NULL, 
	province_name NVARCHAR(255) NULL, 
	district_code NVARCHAR(20) NULL, 
	district_name NVARCHAR(255) NULL, 
	ward_code NVARCHAR(20) NULL, 
	ward_name NVARCHAR(255) NULL, 
	year INTEGER NULL, 
	month INTEGER NULL, 
	period NVARCHAR(7) NULL, 
	season NVARCHAR(50) NULL, 
	disease_name NVARCHAR(max) NULL, 
	disease_group NVARCHAR(512) NULL, 
	created_at DATETIME2(6) NOT NULL, 
	CONSTRAINT pk_patient_records PRIMARY KEY (id)
)
GO
CREATE TABLE reference_discovery_jobs (
	topic_id INTEGER NOT NULL, 
	status NVARCHAR(16) NOT NULL, 
	workflow NVARCHAR(16) NOT NULL, 
	provider_ids NVARCHAR(max) NOT NULL, 
	keyword NVARCHAR(200) NOT NULL, 
	attempt_count INTEGER NOT NULL, 
	source_count INTEGER NOT NULL, 
	error_code NVARCHAR(64) NULL, 
	diagnostics NVARCHAR(max) NOT NULL, 
	next_retry_at DATETIME2(6) NULL, 
	lease_until DATETIME2(6) NULL, 
	lease_token NVARCHAR(36) NULL, 
	last_run_at DATETIME2(6) NULL, 
	updated_at DATETIME2(6) NOT NULL, 
	CONSTRAINT pk_reference_discovery_jobs PRIMARY KEY (topic_id), 
	CONSTRAINT ck_reference_discovery_status CHECK (status IN ('PENDING','RUNNING','SUCCEEDED','NO_RESULT','FAILED')), 
	CONSTRAINT ck_reference_discovery_attempts CHECK (attempt_count >= 0), 
	CONSTRAINT ck_reference_discovery_count CHECK (source_count >= 0)
)
GO
CREATE TABLE reference_document_schema_versions (
	version INTEGER NOT NULL, 
	CONSTRAINT pk_reference_document_schema_versions PRIMARY KEY (version)
)
GO
CREATE TABLE reference_document_states (
	topic_id INTEGER NOT NULL, 
	source_id INTEGER NOT NULL, 
	visible BIT NOT NULL DEFAULT 1, 
	deleted BIT NOT NULL DEFAULT 0, 
	version INTEGER NOT NULL DEFAULT 1, 
	updated_at DATETIME2(6) NOT NULL, 
	updated_by INTEGER NULL, 
	CONSTRAINT pk_reference_document_states PRIMARY KEY (topic_id, source_id), 
	CONSTRAINT ck_reference_document_version CHECK (version > 0)
)
GO
CREATE TABLE reference_topic_metadata (
	topic_id INTEGER NOT NULL, 
	title NVARCHAR(200) NOT NULL, 
	note NVARCHAR(1000) NOT NULL, 
	archived BIT NOT NULL DEFAULT 0, 
	version INTEGER NOT NULL, 
	updated_at DATETIME2(6) NOT NULL, 
	updated_by INTEGER NULL, 
	CONSTRAINT pk_reference_topic_metadata PRIMARY KEY (topic_id), 
	CONSTRAINT ck_reference_topic_version CHECK (version > 0)
)
GO
CREATE TABLE user_permissions (
	id INTEGER NOT NULL IDENTITY, 
	user_id INTEGER NOT NULL, 
	permission_code NVARCHAR(100) NOT NULL, 
	created_at DATETIME2(6) NOT NULL, 
	CONSTRAINT pk_user_permissions PRIMARY KEY (id), 
	CONSTRAINT uq_user_permissions_user_code UNIQUE (user_id, permission_code)
)
GO
CREATE TABLE user_profiles (
	id INTEGER NOT NULL IDENTITY, 
	user_id INTEGER NOT NULL, 
	birth_date NVARCHAR(20) NULL, 
	gender NVARCHAR(50) NULL, 
	position NVARCHAR(100) NULL, 
	updated_at DATETIME2(6) NOT NULL, 
	CONSTRAINT pk_user_profiles PRIMARY KEY (id)
)
GO
CREATE TABLE users (
	id INTEGER NOT NULL IDENTITY, 
	username NVARCHAR(100) NOT NULL, 
	password_hash NVARCHAR(255) NOT NULL, 
	full_name NVARCHAR(255) NULL, 
	role NVARCHAR(30) NOT NULL, 
	is_active BIT NOT NULL, 
	created_at DATETIME2(6) NOT NULL, 
	CONSTRAINT pk_users PRIMARY KEY (id)
)
GO
CREATE TABLE weather_ai_parent_disease_policies (
	id INTEGER NOT NULL IDENTITY, 
	model_family NVARCHAR(32) NOT NULL, 
	disease_group_id NVARCHAR(100) NOT NULL, 
	enabled BIT NOT NULL DEFAULT 0, 
	version INTEGER NOT NULL DEFAULT 1, 
	reason NVARCHAR(1000) NULL, 
	created_at DATETIME2(6) NOT NULL, 
	updated_at DATETIME2(6) NOT NULL, 
	created_by INTEGER NOT NULL, 
	updated_by INTEGER NOT NULL, 
	CONSTRAINT pk_weather_ai_parent_disease_policies PRIMARY KEY (id), 
	CONSTRAINT ck_weather_parent_policy_family CHECK (model_family = 'count_v2'), 
	CONSTRAINT ck_weather_parent_policy_reason_length CHECK (LEN(reason) <= 1000), 
	CONSTRAINT uq_weather_parent_policy_family_disease UNIQUE (model_family, disease_group_id), 
	CONSTRAINT ck_weather_parent_policy_reason_when_enabled CHECK (enabled = 0 OR reason IS NOT NULL), 
	CONSTRAINT ck_weather_parent_policy_version CHECK (version >= 1), 
	CONSTRAINT ck_weather_parent_policy_reason_nonempty CHECK (LEN(trim(reason)) > 0)
)
GO
CREATE TABLE weather_ai_parent_disease_policy_events (
	id INTEGER NOT NULL IDENTITY, 
	policy_id INTEGER NOT NULL, 
	old_enabled BIT NULL, 
	new_enabled BIT NOT NULL, 
	old_version INTEGER NOT NULL, 
	new_version INTEGER NOT NULL, 
	reason NVARCHAR(1000) NULL, 
	actor_user_id INTEGER NOT NULL, 
	created_at DATETIME2(6) NOT NULL, 
	CONSTRAINT pk_weather_ai_parent_disease_policy_events PRIMARY KEY (id), 
	CONSTRAINT ck_weather_parent_event_initial CHECK ((old_version = 0 AND old_enabled IS NULL) OR (old_version > 0 AND old_enabled IS NOT NULL)), 
	CONSTRAINT uq_weather_parent_event_policy_version UNIQUE (policy_id, new_version), 
	CONSTRAINT ck_weather_parent_event_reason_nonempty CHECK (LEN(trim(reason)) > 0), 
	CONSTRAINT ck_weather_parent_event_reason_length CHECK (LEN(reason) <= 1000), 
	CONSTRAINT ck_weather_parent_event_reason_when_enabled CHECK (new_enabled = 0 OR reason IS NOT NULL), 
	CONSTRAINT ck_weather_parent_event_version CHECK (old_version >= 0 AND new_version = old_version + 1)
)
GO
ALTER TABLE area_districts ADD CONSTRAINT fk_area_districts_province_code FOREIGN KEY(province_code) REFERENCES area_provinces (code) ON DELETE NO ACTION
GO
CREATE INDEX ix_area_districts_code ON area_districts (code)
GO
CREATE INDEX ix_area_districts_province_code ON area_districts (province_code)
GO
CREATE INDEX ix_area_provinces_code ON area_provinces (code)
GO
ALTER TABLE area_wards ADD CONSTRAINT fk_area_wards_district_code FOREIGN KEY(district_code) REFERENCES area_districts (code) ON DELETE NO ACTION
GO
ALTER TABLE area_wards ADD CONSTRAINT fk_area_wards_province_code FOREIGN KEY(province_code) REFERENCES area_provinces (code) ON DELETE NO ACTION
GO
CREATE INDEX ix_area_wards_code ON area_wards (code)
GO
CREATE INDEX ix_area_wards_district_code ON area_wards (district_code)
GO
CREATE INDEX ix_area_wards_province_code ON area_wards (province_code)
GO
ALTER TABLE auto_medical_knowledge_discoveries ADD CONSTRAINT fk_auto_medical_knowledge_discoveries_job_id_cb309104 FOREIGN KEY(job_id) REFERENCES auto_medical_knowledge_jobs (id) ON DELETE NO ACTION
GO
ALTER TABLE auto_medical_knowledge_discoveries ADD CONSTRAINT fk_auto_medical_knowledge_discoveries_source_id_b23b2ccf FOREIGN KEY(source_id) REFERENCES medical_evidence_sources (id) ON DELETE NO ACTION
GO
CREATE INDEX ix_auto_mk_discoveries_job ON auto_medical_knowledge_discoveries (job_id)
GO
ALTER TABLE auto_medical_knowledge_jobs ADD CONSTRAINT fk_auto_medical_knowledge_jobs_topic_id_eac0f865 FOREIGN KEY(topic_id) REFERENCES medical_knowledge_topics (id) ON DELETE NO ACTION
GO
CREATE INDEX ix_auto_mk_jobs_status_retry ON auto_medical_knowledge_jobs (status, next_retry_at)
GO
CREATE INDEX ix_auto_mk_jobs_topic_id ON auto_medical_knowledge_jobs (topic_id)
GO
CREATE UNIQUE INDEX uq_auto_mk_jobs_one_active_topic ON auto_medical_knowledge_jobs (topic_id) WHERE status IN ('QUEUED','SEARCHING','GENERATING')
GO
ALTER TABLE auto_medical_knowledge_numeric_claims ADD CONSTRAINT fk_auto_medical_knowledge_numeric_claims_evidence_content_id_ae9b6aa0 FOREIGN KEY(evidence_content_id) REFERENCES medical_evidence_contents (id) ON DELETE NO ACTION
GO
ALTER TABLE auto_medical_knowledge_numeric_claims ADD CONSTRAINT fk_auto_medical_knowledge_numeric_claims_revision_id_368c5f58 FOREIGN KEY(revision_id) REFERENCES auto_medical_knowledge_revisions (id) ON DELETE NO ACTION
GO
ALTER TABLE auto_medical_knowledge_numeric_claims ADD CONSTRAINT fk_auto_medical_knowledge_numeric_claims_source_id_551d5dcc FOREIGN KEY(source_id) REFERENCES medical_evidence_sources (id) ON DELETE NO ACTION
GO
CREATE INDEX ix_auto_mk_numeric_claim_content ON auto_medical_knowledge_numeric_claims (evidence_content_id)
GO
CREATE INDEX ix_auto_mk_numeric_claim_revision ON auto_medical_knowledge_numeric_claims (revision_id)
GO
CREATE INDEX ix_auto_mk_numeric_claim_source ON auto_medical_knowledge_numeric_claims (source_id)
GO
ALTER TABLE auto_medical_knowledge_revision_sources ADD CONSTRAINT fk_auto_medical_knowledge_revision_sources_evidence_content_id_012dc63a FOREIGN KEY(evidence_content_id) REFERENCES medical_evidence_contents (id) ON DELETE NO ACTION
GO
ALTER TABLE auto_medical_knowledge_revision_sources ADD CONSTRAINT fk_auto_medical_knowledge_revision_sources_revision_id_a064e2f5 FOREIGN KEY(revision_id) REFERENCES auto_medical_knowledge_revisions (id) ON DELETE NO ACTION
GO
ALTER TABLE auto_medical_knowledge_revision_sources ADD CONSTRAINT fk_auto_medical_knowledge_revision_sources_source_id_bbe0424f FOREIGN KEY(source_id) REFERENCES medical_evidence_sources (id) ON DELETE NO ACTION
GO
CREATE INDEX ix_auto_mk_revision_sources_content ON auto_medical_knowledge_revision_sources (evidence_content_id)
GO
CREATE INDEX ix_auto_mk_revision_sources_source ON auto_medical_knowledge_revision_sources (source_id)
GO
ALTER TABLE auto_medical_knowledge_revisions ADD CONSTRAINT fk_auto_medical_knowledge_revisions_job_id_08112c33 FOREIGN KEY(job_id) REFERENCES auto_medical_knowledge_jobs (id) ON DELETE NO ACTION
GO
ALTER TABLE auto_medical_knowledge_revisions ADD CONSTRAINT fk_auto_medical_knowledge_revisions_topic_id_3c434d8a FOREIGN KEY(topic_id) REFERENCES medical_knowledge_topics (id) ON DELETE NO ACTION
GO
CREATE INDEX ix_auto_mk_revisions_topic_id ON auto_medical_knowledge_revisions (topic_id)
GO
ALTER TABLE auto_medical_knowledge_topic_states ADD CONSTRAINT fk_auto_medical_knowledge_topic_states_current_revision_id_ec642c48 FOREIGN KEY(current_revision_id) REFERENCES auto_medical_knowledge_revisions (id) ON DELETE NO ACTION
GO
ALTER TABLE auto_medical_knowledge_topic_states ADD CONSTRAINT fk_auto_medical_knowledge_topic_states_topic_id_b062ca25 FOREIGN KEY(topic_id) REFERENCES medical_knowledge_topics (id) ON DELETE NO ACTION
GO
CREATE INDEX ix_auto_mk_states_last_requested ON auto_medical_knowledge_topic_states (last_requested_at)
GO
ALTER TABLE auto_medical_knowledge_visibility_audits ADD CONSTRAINT fk_auto_medical_knowledge_visibility_audits_actor_user_id_b1cbd343 FOREIGN KEY(actor_user_id) REFERENCES users (id) ON DELETE NO ACTION
GO
ALTER TABLE auto_medical_knowledge_visibility_audits ADD CONSTRAINT fk_auto_medical_knowledge_visibility_audits_topic_id_228a889c FOREIGN KEY(topic_id) REFERENCES medical_knowledge_topics (id) ON DELETE NO ACTION
GO
CREATE INDEX ix_auto_mk_visibility_audits_actor ON auto_medical_knowledge_visibility_audits (actor_user_id)
GO
CREATE INDEX ix_auto_mk_visibility_audits_topic ON auto_medical_knowledge_visibility_audits (topic_id, created_at)
GO
ALTER TABLE bibliography_events ADD CONSTRAINT fk_bibliography_events_actor_id_775f51a2 FOREIGN KEY(actor_id) REFERENCES users (id) ON DELETE NO ACTION
GO
ALTER TABLE bibliography_events ADD CONSTRAINT fk_bibliography_events_source_id_f0267895 FOREIGN KEY(source_id) REFERENCES medical_evidence_sources (id) ON DELETE NO ACTION
GO
ALTER TABLE bibliography_events ADD CONSTRAINT fk_bibliography_events_topic_id_17b6cebc FOREIGN KEY(topic_id) REFERENCES medical_knowledge_topics (id) ON DELETE NO ACTION
GO
ALTER TABLE bibliography_manual_links ADD CONSTRAINT fk_bibliography_manual_links_confirmed_by_e4b4c0b3 FOREIGN KEY(confirmed_by) REFERENCES users (id) ON DELETE NO ACTION
GO
ALTER TABLE bibliography_manual_links ADD CONSTRAINT fk_bibliography_manual_links_source_id_ef5b6660 FOREIGN KEY(source_id) REFERENCES medical_evidence_sources (id) ON DELETE NO ACTION
GO
ALTER TABLE bibliography_manual_links ADD CONSTRAINT fk_bibliography_manual_links_topic_id_c3395bb2 FOREIGN KEY(topic_id) REFERENCES medical_knowledge_topics (id) ON DELETE NO ACTION
GO
ALTER TABLE bibliography_settings ADD CONSTRAINT fk_bibliography_settings_updated_by_e711cae0 FOREIGN KEY(updated_by) REFERENCES users (id) ON DELETE NO ACTION
GO
ALTER TABLE bibliography_topic_visibility ADD CONSTRAINT fk_bibliography_topic_visibility_topic_id_5a3ca0f8 FOREIGN KEY(topic_id) REFERENCES medical_knowledge_topics (id) ON DELETE NO ACTION
GO
ALTER TABLE bibliography_topic_visibility ADD CONSTRAINT fk_bibliography_topic_visibility_updated_by_e8a946ee FOREIGN KEY(updated_by) REFERENCES users (id) ON DELETE NO ACTION
GO
CREATE INDEX ix_disease_codes_icd_code ON disease_codes (icd_code)
GO
CREATE INDEX ix_disease_codes_id ON disease_codes (id)
GO
CREATE INDEX ix_disease_knowledge_disease_group ON disease_knowledge (disease_group)
GO
CREATE INDEX ix_disease_knowledge_id ON disease_knowledge (id)
GO
CREATE INDEX ix_forecast_results_age_group ON forecast_results (age_group)
GO
CREATE INDEX ix_forecast_results_disease_group ON forecast_results (disease_group)
GO
CREATE INDEX ix_forecast_results_forecast_period ON forecast_results (forecast_period)
GO
CREATE INDEX ix_forecast_results_id ON forecast_results (id)
GO
CREATE INDEX ix_forecast_results_risk_level ON forecast_results (risk_level)
GO
CREATE UNIQUE INDEX uq_forecast_results_snapshot ON forecast_results (forecast_period, disease_group, age_group)
GO
CREATE INDEX ix_import_logs_id ON import_logs (id)
GO
ALTER TABLE login_sessions ADD CONSTRAINT fk_login_sessions_user_id FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE NO ACTION
GO
CREATE INDEX ix_login_sessions_id ON login_sessions (id)
GO
CREATE INDEX ix_login_sessions_user_id ON login_sessions (user_id)
GO
ALTER TABLE medical_evidence_contents ADD CONSTRAINT fk_medical_evidence_contents_source_id_04b4884b FOREIGN KEY(source_id) REFERENCES medical_evidence_sources (id) ON DELETE NO ACTION
GO
CREATE INDEX ix_medical_evidence_contents_external_id ON medical_evidence_contents (external_identifier)
GO
CREATE INDEX ix_medical_evidence_contents_source_id ON medical_evidence_contents (source_id)
GO
ALTER TABLE medical_evidence_provider_setting_audits ADD CONSTRAINT fk_medical_evidence_provider_setting_audits_actor_user_id_c6a9ae0a FOREIGN KEY(actor_user_id) REFERENCES users (id) ON DELETE NO ACTION
GO
CREATE INDEX ix_medical_provider_audits_provider_workflow ON medical_evidence_provider_setting_audits (provider_id, workflow)
GO
ALTER TABLE medical_evidence_provider_settings ADD CONSTRAINT fk_medical_evidence_provider_settings_updated_by_2c4dfe85 FOREIGN KEY(updated_by) REFERENCES users (id) ON DELETE NO ACTION
GO
CREATE INDEX ix_medical_provider_settings_workflow ON medical_evidence_provider_settings (workflow, enabled)
GO
CREATE INDEX ix_medical_sources_doi ON medical_evidence_sources (doi)
GO
CREATE INDEX ix_medical_sources_kind ON medical_evidence_sources (source_kind)
GO
CREATE INDEX ix_medical_sources_pmid ON medical_evidence_sources (pmid)
GO
CREATE INDEX ix_medical_sources_provider_external ON medical_evidence_sources (provider_id, external_id)
GO
CREATE INDEX ix_medical_sources_type ON medical_evidence_sources (source_type)
GO
ALTER TABLE medical_knowledge_publications ADD CONSTRAINT fk_medical_knowledge_publications_published_by_d10cac14 FOREIGN KEY(published_by) REFERENCES users (id) ON DELETE NO ACTION
GO
ALTER TABLE medical_knowledge_publications ADD CONSTRAINT fk_medical_knowledge_publications_revision_id_7e5a6eed FOREIGN KEY(revision_id) REFERENCES medical_knowledge_revisions (id) ON DELETE NO ACTION
GO
ALTER TABLE medical_knowledge_publications ADD CONSTRAINT fk_medical_knowledge_publications_topic_id_b60147af FOREIGN KEY(topic_id) REFERENCES medical_knowledge_topics (id) ON DELETE NO ACTION
GO
CREATE INDEX ix_medical_publications_published_by ON medical_knowledge_publications (published_by)
GO
CREATE INDEX ix_medical_publications_revision_id ON medical_knowledge_publications (revision_id)
GO
CREATE INDEX ix_medical_publications_topic_id ON medical_knowledge_publications (topic_id)
GO
ALTER TABLE medical_knowledge_revisions ADD CONSTRAINT fk_medical_knowledge_revisions_created_by_cbfebce7 FOREIGN KEY(created_by) REFERENCES users (id) ON DELETE NO ACTION
GO
ALTER TABLE medical_knowledge_revisions ADD CONSTRAINT fk_medical_knowledge_revisions_reviewed_by_d3e512be FOREIGN KEY(reviewed_by) REFERENCES users (id) ON DELETE NO ACTION
GO
ALTER TABLE medical_knowledge_revisions ADD CONSTRAINT fk_medical_knowledge_revisions_topic_id_0e974f60 FOREIGN KEY(topic_id) REFERENCES medical_knowledge_topics (id) ON DELETE NO ACTION
GO
CREATE INDEX ix_medical_revisions_status ON medical_knowledge_revisions (status)
GO
CREATE INDEX ix_medical_revisions_topic_id ON medical_knowledge_revisions (topic_id)
GO
ALTER TABLE medical_knowledge_topic_sources ADD CONSTRAINT fk_medical_knowledge_topic_sources_added_by_5a3516d1 FOREIGN KEY(added_by) REFERENCES users (id) ON DELETE NO ACTION
GO
ALTER TABLE medical_knowledge_topic_sources ADD CONSTRAINT fk_medical_knowledge_topic_sources_source_id_b2d07af9 FOREIGN KEY(source_id) REFERENCES medical_evidence_sources (id) ON DELETE NO ACTION
GO
ALTER TABLE medical_knowledge_topic_sources ADD CONSTRAINT fk_medical_knowledge_topic_sources_topic_id_2207ef6f FOREIGN KEY(topic_id) REFERENCES medical_knowledge_topics (id) ON DELETE NO ACTION
GO
CREATE INDEX ix_medical_topic_sources_source_id ON medical_knowledge_topic_sources (source_id)
GO
CREATE INDEX ix_medical_topic_sources_topic_id ON medical_knowledge_topic_sources (topic_id)
GO
ALTER TABLE medical_knowledge_topics ADD CONSTRAINT fk_medical_knowledge_topics_created_by_0088d1da FOREIGN KEY(created_by) REFERENCES users (id) ON DELETE NO ACTION
GO
ALTER TABLE medical_knowledge_topics ADD CONSTRAINT fk_medical_knowledge_topics_published_revision_id_c7bf02bc FOREIGN KEY(published_revision_id) REFERENCES medical_knowledge_revisions (id) ON DELETE NO ACTION
GO
CREATE INDEX ix_medical_topics_disease_group_id ON medical_knowledge_topics (disease_group_id)
GO
CREATE UNIQUE INDEX uq_medical_topics_generic_selector ON medical_knowledge_topics (disease_group_id, factor_type, factor_key, factor_value_key)
GO
ALTER TABLE medical_revision_sources ADD CONSTRAINT fk_medical_revision_sources_evidence_content_id_f370be4c FOREIGN KEY(evidence_content_id) REFERENCES medical_evidence_contents (id) ON DELETE NO ACTION
GO
ALTER TABLE medical_revision_sources ADD CONSTRAINT fk_medical_revision_sources_revision_id_b7fd7f2b FOREIGN KEY(revision_id) REFERENCES medical_knowledge_revisions (id) ON DELETE NO ACTION
GO
ALTER TABLE medical_revision_sources ADD CONSTRAINT fk_medical_revision_sources_source_id_14542a27 FOREIGN KEY(source_id) REFERENCES medical_evidence_sources (id) ON DELETE NO ACTION
GO
CREATE INDEX ix_medical_revision_sources_content_id ON medical_revision_sources (evidence_content_id)
GO
CREATE INDEX ix_medical_revision_sources_source_id ON medical_revision_sources (source_id)
GO
CREATE INDEX ix_monthly_statistics_age_group ON monthly_statistics (age_group)
GO
CREATE INDEX ix_monthly_statistics_data_type ON monthly_statistics (data_type)
GO
CREATE INDEX ix_monthly_statistics_disease_group ON monthly_statistics (disease_group)
GO
CREATE INDEX ix_monthly_statistics_id ON monthly_statistics (id)
GO
CREATE INDEX ix_monthly_statistics_month ON monthly_statistics (month)
GO
CREATE INDEX ix_monthly_statistics_period ON monthly_statistics (period)
GO
CREATE INDEX ix_monthly_statistics_year ON monthly_statistics (year)
GO
CREATE UNIQUE INDEX uq_monthly_statistics_snapshot ON monthly_statistics (data_type, period, disease_group, age_group)
GO
ALTER TABLE parent_trusted_reference_approval_events ADD CONSTRAINT fk_parent_ref_event_actor FOREIGN KEY(actor_user_id) REFERENCES users (id) ON DELETE NO ACTION
GO
ALTER TABLE parent_trusted_reference_approval_events ADD CONSTRAINT fk_parent_ref_event_approval FOREIGN KEY(approval_id) REFERENCES parent_trusted_reference_approvals (id) ON DELETE NO ACTION
GO
CREATE INDEX ix_parent_ref_event_actor_time ON parent_trusted_reference_approval_events (actor_user_id, created_at)
GO
ALTER TABLE parent_trusted_reference_approvals ADD CONSTRAINT fk_parent_ref_approval_approver FOREIGN KEY(approved_by) REFERENCES users (id) ON DELETE NO ACTION
GO
ALTER TABLE parent_trusted_reference_approvals ADD CONSTRAINT fk_parent_ref_approval_creator FOREIGN KEY(created_by) REFERENCES users (id) ON DELETE NO ACTION
GO
ALTER TABLE parent_trusted_reference_approvals ADD CONSTRAINT fk_parent_ref_approval_proof FOREIGN KEY(evidence_content_id) REFERENCES medical_evidence_contents (id) ON DELETE NO ACTION
GO
ALTER TABLE parent_trusted_reference_approvals ADD CONSTRAINT fk_parent_ref_approval_revoker FOREIGN KEY(revoked_by) REFERENCES users (id) ON DELETE NO ACTION
GO
ALTER TABLE parent_trusted_reference_approvals ADD CONSTRAINT fk_parent_ref_approval_source FOREIGN KEY(source_id) REFERENCES medical_evidence_sources (id) ON DELETE NO ACTION
GO
ALTER TABLE parent_trusted_reference_approvals ADD CONSTRAINT fk_parent_ref_approval_topic FOREIGN KEY(topic_id) REFERENCES medical_knowledge_topics (id) ON DELETE NO ACTION
GO
CREATE INDEX ix_parent_ref_approval_source ON parent_trusted_reference_approvals (source_id)
GO
CREATE INDEX ix_parent_ref_approval_topic_status_order ON parent_trusted_reference_approvals (topic_id, status, sort_order, source_id)
GO
CREATE INDEX ix_patient_records_age_group ON patient_records (age_group)
GO
CREATE INDEX ix_patient_records_check_in_date ON patient_records (check_in_date)
GO
CREATE INDEX ix_patient_records_data_type ON patient_records (data_type)
GO
CREATE INDEX ix_patient_records_disease_group ON patient_records (disease_group)
GO
CREATE INDEX ix_patient_records_district_code ON patient_records (district_code)
GO
CREATE INDEX ix_patient_records_district_name ON patient_records (district_name)
GO
CREATE INDEX ix_patient_records_id ON patient_records (id)
GO
CREATE INDEX ix_patient_records_main_icd ON patient_records (main_icd)
GO
CREATE INDEX ix_patient_records_month ON patient_records (month)
GO
CREATE INDEX ix_patient_records_month_age ON patient_records (month_age)
GO
CREATE INDEX ix_patient_records_period ON patient_records (period)
GO
CREATE INDEX ix_patient_records_province_code ON patient_records (province_code)
GO
CREATE INDEX ix_patient_records_province_name ON patient_records (province_name)
GO
CREATE INDEX ix_patient_records_ward_code ON patient_records (ward_code)
GO
CREATE INDEX ix_patient_records_ward_name ON patient_records (ward_name)
GO
CREATE INDEX ix_patient_records_year ON patient_records (year)
GO
ALTER TABLE reference_discovery_jobs ADD CONSTRAINT fk_reference_discovery_jobs_topic_id_c33b9220 FOREIGN KEY(topic_id) REFERENCES medical_knowledge_topics (id) ON DELETE NO ACTION
GO
CREATE INDEX ix_reference_discovery_jobs_next_retry_at ON reference_discovery_jobs (next_retry_at)
GO
ALTER TABLE reference_document_states ADD CONSTRAINT fk_reference_document_states_source_id_38f9f09e FOREIGN KEY(source_id) REFERENCES medical_evidence_sources (id) ON DELETE NO ACTION
GO
ALTER TABLE reference_document_states ADD CONSTRAINT fk_reference_document_states_topic_id_dc38a81c FOREIGN KEY(topic_id) REFERENCES medical_knowledge_topics (id) ON DELETE NO ACTION
GO
ALTER TABLE reference_document_states ADD CONSTRAINT fk_reference_document_states_updated_by_72a5eab6 FOREIGN KEY(updated_by) REFERENCES users (id) ON DELETE NO ACTION
GO
ALTER TABLE reference_topic_metadata ADD CONSTRAINT fk_reference_topic_metadata_topic_id_9f579d95 FOREIGN KEY(topic_id) REFERENCES medical_knowledge_topics (id) ON DELETE NO ACTION
GO
ALTER TABLE reference_topic_metadata ADD CONSTRAINT fk_reference_topic_metadata_updated_by_4fabe21f FOREIGN KEY(updated_by) REFERENCES users (id) ON DELETE NO ACTION
GO
ALTER TABLE user_permissions ADD CONSTRAINT fk_user_permissions_user_id FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE NO ACTION
GO
CREATE INDEX ix_user_permissions_id ON user_permissions (id)
GO
CREATE INDEX ix_user_permissions_permission_code ON user_permissions (permission_code)
GO
CREATE INDEX ix_user_permissions_user_id ON user_permissions (user_id)
GO
ALTER TABLE user_profiles ADD CONSTRAINT fk_user_profiles_user_id FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE NO ACTION
GO
CREATE INDEX ix_user_profiles_id ON user_profiles (id)
GO
CREATE UNIQUE INDEX ix_user_profiles_user_id ON user_profiles (user_id)
GO
CREATE INDEX ix_users_id ON users (id)
GO
CREATE UNIQUE INDEX ix_users_username ON users (username)
GO
ALTER TABLE weather_ai_parent_disease_policies ADD CONSTRAINT fk_weather_ai_parent_disease_policies_created_by_47a1b59b FOREIGN KEY(created_by) REFERENCES users (id) ON DELETE NO ACTION
GO
ALTER TABLE weather_ai_parent_disease_policies ADD CONSTRAINT fk_weather_ai_parent_disease_policies_updated_by_7f75e863 FOREIGN KEY(updated_by) REFERENCES users (id) ON DELETE NO ACTION
GO
CREATE INDEX ix_weather_parent_policy_family_enabled ON weather_ai_parent_disease_policies (model_family, enabled)
GO
ALTER TABLE weather_ai_parent_disease_policy_events ADD CONSTRAINT fk_weather_ai_parent_disease_policy_events_actor_user_id_e186bb95 FOREIGN KEY(actor_user_id) REFERENCES users (id) ON DELETE NO ACTION
GO
ALTER TABLE weather_ai_parent_disease_policy_events ADD CONSTRAINT fk_weather_ai_parent_disease_policy_events_policy_id_e132ea9e FOREIGN KEY(policy_id) REFERENCES weather_ai_parent_disease_policies (id) ON DELETE NO ACTION
GO
CREATE INDEX ix_weather_parent_event_actor_time ON weather_ai_parent_disease_policy_events (actor_user_id, created_at)
GO
CREATE TABLE schema_migrations (version_id VARCHAR(100) NOT NULL PRIMARY KEY, checksum_sha256 VARCHAR(64) NOT NULL, applied_at DATETIME2(6) NOT NULL DEFAULT SYSUTCDATETIME())
