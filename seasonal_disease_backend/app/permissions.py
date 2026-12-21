from dataclasses import dataclass

PARENT_DISEASE_ELIGIBILITY = "feature.parent_disease_eligibility"
PARENT_DISEASE_REFERENCES = "feature.parent_disease_references"
LEGACY_PARENT_MANAGEMENT = "admin.weather_ai_parent_eligibility"
PARENT_MANAGEMENT_PERMISSIONS = {PARENT_DISEASE_ELIGIBILITY, PARENT_DISEASE_REFERENCES}


@dataclass(frozen=True)
class PermissionDef:
    code: str
    label: str
    group: str
    description: str = ""


FEATURE_PERMISSIONS = [
    PermissionDef("feature.disease_analytics", "Phân tích bệnh cụ thể", "Chức năng nhân viên"),
    PermissionDef("feature.medical_references", "Tài liệu y khoa", "Chức năng nhân viên"),
    PermissionDef("feature.dashboard", "Tổng quan", "Chức năng nhân viên"),
    PermissionDef("feature.data_import", "Import dữ liệu", "Chức năng nhân viên"),
    PermissionDef("feature.seasonal", "Phân tích theo mùa", "Chức năng nhân viên"),
    PermissionDef("feature.age_analysis", "Phân tích độ tuổi", "Chức năng nhân viên"),
    PermissionDef("feature.monthly_disease", "Nhóm bệnh theo tháng", "Chức năng nhân viên"),
    PermissionDef("feature.gender_analysis", "Phân tích giới tính", "Chức năng nhân viên"),
    PermissionDef("feature.disease_trend", "Xu hướng nhóm bệnh", "Chức năng nhân viên"),
    PermissionDef("feature.forecast", "Dự báo số ca bệnh", "Chức năng nhân viên"),
    PermissionDef("feature.weather_risk", "AI thời tiết", "Chức năng nhân viên"),
    PermissionDef(PARENT_DISEASE_ELIGIBILITY, "Nhóm bệnh cho phụ huynh", "Chức năng nhân viên"),
    PermissionDef(PARENT_DISEASE_REFERENCES, "Tài liệu tham khảo theo nhóm bệnh", "Chức năng nhân viên"),
    PermissionDef("feature.areas", "Khu vực", "Chức năng nhân viên"),
    PermissionDef("feature.reports", "Báo cáo", "Chức năng nhân viên"),
]

ADMIN_PERMISSIONS = [
    PermissionDef(LEGACY_PARENT_MANAGEMENT, "Quản lý nhóm bệnh và tài liệu cho phụ huynh", "Quản trị"),
    PermissionDef("admin.create_user", "Thêm tài khoản", "Quản trị"),
    PermissionDef("admin.delete_user", "Xóa tài khoản", "Quản trị"),
    PermissionDef("admin.reset_password", "Reset mật khẩu", "Quản trị"),
    PermissionDef("admin.assign_permissions", "Phân quyền tài khoản", "Quản trị"),
    PermissionDef("admin.toggle_user", "Khóa/mở tài khoản", "Quản trị"),
]

PERMISSIONS = [*FEATURE_PERMISSIONS, *ADMIN_PERMISSIONS]
PERMISSION_CODES = {p.code for p in PERMISSIONS}
FEATURE_PERMISSION_CODES = {p.code for p in FEATURE_PERMISSIONS}
ADMIN_PERMISSION_CODES = {p.code for p in ADMIN_PERMISSIONS}


def permission_dicts() -> list[dict]:
    return [
        {
            "code": p.code,
            "label": p.label,
            "group": p.group,
            "description": p.description,
        }
        for p in PERMISSIONS
    ]


def feature_permission_codes() -> list[str]:
    # The two new Staff grants require an explicit choice.
    return [p.code for p in FEATURE_PERMISSIONS if p.code not in PARENT_MANAGEMENT_PERMISSIONS]
