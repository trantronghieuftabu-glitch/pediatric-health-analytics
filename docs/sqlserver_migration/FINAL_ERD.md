# ERD SQL Server đã triển khai

44 entities/65 FK lấy từ database thật, không phải ERD đề xuất. Chỉ PK/FK và selector UK
để dễ đọc; chi tiết toàn bộ columns trong [dictionary](DATA_DICTIONARY.md). `o|`=0..1,
`||`=1, `o{`=0..N. Auto jobs có thể nhiều/topic trong lịch sử; filtered unique chỉ giới hạn
**một active job**, không biến quan hệ toàn bộ thành1:1. Tất cả referential actions NO ACTION.
Mermaid đã kiểm tra cấu trúc; chưa render ảnh bằng browser.

```mermaid
erDiagram
    area_districts {
        nvarchar code PK
        nvarchar province_code FK
    }
    area_provinces {
        nvarchar code PK
    }
    area_wards {
        nvarchar code PK
        nvarchar district_code FK
        nvarchar province_code FK
    }
    auto_medical_knowledge_discoveries {
        int id PK
        int job_id FK
        int source_id FK
    }
    auto_medical_knowledge_jobs {
        int id PK
        int topic_id FK
    }
    auto_medical_knowledge_numeric_claims {
        int id PK
        int revision_id FK
        int source_id FK
        int evidence_content_id FK
    }
    auto_medical_knowledge_provider_cooldowns {
        nvarchar provider PK
    }
    auto_medical_knowledge_revision_sources {
        int revision_id PK,FK
        int source_id PK,FK
        int evidence_content_id FK
    }
    auto_medical_knowledge_revisions {
        int id PK
        int topic_id FK
        int job_id FK
    }
    auto_medical_knowledge_settings {
        int id PK
    }
    auto_medical_knowledge_topic_states {
        int topic_id PK,FK
        int current_revision_id FK
    }
    auto_medical_knowledge_visibility_audits {
        int id PK
        int topic_id FK
        int actor_user_id FK
    }
    bibliography_events {
        int id PK
        int topic_id FK
        int source_id FK
        int actor_id FK
    }
    bibliography_manual_links {
        int topic_id PK,FK
        int source_id PK,FK
        int confirmed_by FK
    }
    bibliography_settings {
        int id PK
        int updated_by FK
    }
    bibliography_topic_visibility {
        int topic_id PK,FK
        int updated_by FK
    }
    disease_codes {
        int id PK
    }
    disease_knowledge {
        int id PK
    }
    forecast_results {
        int id PK
    }
    import_logs {
        int id PK
    }
    login_sessions {
        int id PK
        int user_id FK
    }
    medical_evidence_contents {
        int id PK
        int source_id FK
    }
    medical_evidence_provider_setting_audits {
        int id PK
        int actor_user_id FK
    }
    medical_evidence_provider_settings {
        int id PK
        int updated_by FK
    }
    medical_evidence_sources {
        int id PK
    }
    medical_knowledge_publications {
        int id PK
        int topic_id FK
        int revision_id FK
        int published_by FK
    }
    medical_knowledge_revisions {
        int id PK
        int topic_id FK
        int created_by FK
        int reviewed_by FK
    }
    medical_knowledge_topic_sources {
        int topic_id PK,FK
        int source_id PK,FK
        int added_by FK
    }
    medical_knowledge_topics {
        int id PK
        int published_revision_id FK
        int created_by FK
        nvarchar disease_group_id UK
        nvarchar factor_type UK
        nvarchar factor_key UK
        nvarchar factor_value_key UK
    }
    medical_revision_sources {
        int revision_id PK,FK
        int source_id PK,FK
        int evidence_content_id FK
    }
    monthly_statistics {
        int id PK
    }
    parent_trusted_reference_approval_events {
        int id PK
        int approval_id FK
        int actor_user_id FK
    }
    parent_trusted_reference_approvals {
        int id PK
        int topic_id FK
        int source_id FK
        int evidence_content_id FK
        int created_by FK
        int approved_by FK
        int revoked_by FK
    }
    patient_records {
        int id PK
    }
    reference_discovery_jobs {
        int topic_id PK,FK
    }
    reference_document_schema_versions {
        int version PK
    }
    reference_document_states {
        int topic_id PK,FK
        int source_id PK,FK
        int updated_by FK
    }
    reference_topic_metadata {
        int topic_id PK,FK
        int updated_by FK
    }
    schema_migrations {
        varchar version_id PK
    }
    user_permissions {
        int id PK
        int user_id FK
    }
    user_profiles {
        int id PK
        int user_id FK
    }
    users {
        int id PK
    }
    weather_ai_parent_disease_policies {
        int id PK
        int created_by FK
        int updated_by FK
    }
    weather_ai_parent_disease_policy_events {
        int id PK
        int policy_id FK
        int actor_user_id FK
    }
    area_provinces ||--o{ area_districts : "province_code"
    area_districts ||--o{ area_wards : "district_code"
    area_provinces ||--o{ area_wards : "province_code"
    auto_medical_knowledge_jobs ||--o{ auto_medical_knowledge_discoveries : "job_id"
    medical_evidence_sources |o--o{ auto_medical_knowledge_discoveries : "source_id"
    medical_knowledge_topics ||--o{ auto_medical_knowledge_jobs : "topic_id"
    medical_evidence_contents ||--o{ auto_medical_knowledge_numeric_claims : "evidence_content_id"
    auto_medical_knowledge_revisions ||--o{ auto_medical_knowledge_numeric_claims : "revision_id"
    medical_evidence_sources ||--o{ auto_medical_knowledge_numeric_claims : "source_id"
    medical_evidence_contents ||--o{ auto_medical_knowledge_revision_sources : "evidence_content_id"
    auto_medical_knowledge_revisions ||--o{ auto_medical_knowledge_revision_sources : "revision_id"
    medical_evidence_sources ||--o{ auto_medical_knowledge_revision_sources : "source_id"
    auto_medical_knowledge_jobs ||--o| auto_medical_knowledge_revisions : "job_id"
    medical_knowledge_topics ||--o{ auto_medical_knowledge_revisions : "topic_id"
    auto_medical_knowledge_revisions |o--o{ auto_medical_knowledge_topic_states : "current_revision_id"
    medical_knowledge_topics ||--o| auto_medical_knowledge_topic_states : "topic_id"
    users |o--o{ auto_medical_knowledge_visibility_audits : "actor_user_id"
    medical_knowledge_topics ||--o{ auto_medical_knowledge_visibility_audits : "topic_id"
    users |o--o{ bibliography_events : "actor_id"
    medical_evidence_sources |o--o{ bibliography_events : "source_id"
    medical_knowledge_topics |o--o{ bibliography_events : "topic_id"
    users ||--o{ bibliography_manual_links : "confirmed_by"
    medical_evidence_sources ||--o{ bibliography_manual_links : "source_id"
    medical_knowledge_topics ||--o{ bibliography_manual_links : "topic_id"
    users |o--o{ bibliography_settings : "updated_by"
    medical_knowledge_topics ||--o| bibliography_topic_visibility : "topic_id"
    users |o--o{ bibliography_topic_visibility : "updated_by"
    users ||--o{ login_sessions : "user_id"
    medical_evidence_sources ||--o{ medical_evidence_contents : "source_id"
    users |o--o{ medical_evidence_provider_setting_audits : "actor_user_id"
    users |o--o{ medical_evidence_provider_settings : "updated_by"
    users |o--o{ medical_knowledge_publications : "published_by"
    medical_knowledge_revisions ||--o{ medical_knowledge_publications : "revision_id"
    medical_knowledge_topics ||--o{ medical_knowledge_publications : "topic_id"
    users |o--o{ medical_knowledge_revisions : "created_by"
    users |o--o{ medical_knowledge_revisions : "reviewed_by"
    medical_knowledge_topics ||--o{ medical_knowledge_revisions : "topic_id"
    users |o--o{ medical_knowledge_topic_sources : "added_by"
    medical_evidence_sources ||--o{ medical_knowledge_topic_sources : "source_id"
    medical_knowledge_topics ||--o{ medical_knowledge_topic_sources : "topic_id"
    users |o--o{ medical_knowledge_topics : "created_by"
    medical_knowledge_revisions |o--o{ medical_knowledge_topics : "published_revision_id"
    medical_evidence_contents |o--o{ medical_revision_sources : "evidence_content_id"
    medical_knowledge_revisions ||--o{ medical_revision_sources : "revision_id"
    medical_evidence_sources ||--o{ medical_revision_sources : "source_id"
    users |o--o{ parent_trusted_reference_approval_events : "actor_user_id"
    parent_trusted_reference_approvals ||--o{ parent_trusted_reference_approval_events : "approval_id"
    users |o--o{ parent_trusted_reference_approvals : "approved_by"
    users |o--o{ parent_trusted_reference_approvals : "created_by"
    medical_evidence_contents |o--o{ parent_trusted_reference_approvals : "evidence_content_id"
    users |o--o{ parent_trusted_reference_approvals : "revoked_by"
    medical_evidence_sources ||--o{ parent_trusted_reference_approvals : "source_id"
    medical_knowledge_topics ||--o{ parent_trusted_reference_approvals : "topic_id"
    medical_knowledge_topics ||--o| reference_discovery_jobs : "topic_id"
    medical_evidence_sources ||--o{ reference_document_states : "source_id"
    medical_knowledge_topics ||--o{ reference_document_states : "topic_id"
    users |o--o{ reference_document_states : "updated_by"
    medical_knowledge_topics ||--o| reference_topic_metadata : "topic_id"
    users |o--o{ reference_topic_metadata : "updated_by"
    users ||--o{ user_permissions : "user_id"
    users ||--o| user_profiles : "user_id"
    users ||--o{ weather_ai_parent_disease_policies : "created_by"
    users ||--o{ weather_ai_parent_disease_policies : "updated_by"
    users ||--o{ weather_ai_parent_disease_policy_events : "actor_user_id"
    weather_ai_parent_disease_policies ||--o{ weather_ai_parent_disease_policy_events : "policy_id"
```

Không có FK giả từ policy/topic tới model artifact hoặc disease_codes.id.
Patient-record names/ICD/area snapshots và monthly aggregates giữ read-model semantics;
Guidance tiếp tục lookup theo contract cũ. Các OPTIONAL ImportBatch/ForecastRun không được
triển khai trong migration này.
