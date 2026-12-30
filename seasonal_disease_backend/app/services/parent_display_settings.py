from sqlalchemy import inspect, select, update
from sqlalchemy.exc import IntegrityError, SQLAlchemyError

from app.parent_display_models import DEFAULT_MAX_GROUPS, ParentDisplaySettings, utc_now
from app.parent_display_schemas import DisplaySettings
from app.services.weather_ai_parent_policy_service import PolicyConflictError, PolicyStorageError


def read_display_settings(db, *, allow_legacy=False):
    try:
        # Earlier deployments can still serve Count at its default until v027 is approved.
        with db.no_autoflush:
            if (allow_legacy and db.get_bind().dialect.name == "mssql"
                    and not inspect(db.connection()).has_table(ParentDisplaySettings.__tablename__, schema="dbo")):
                return DisplaySettings(max_groups=DEFAULT_MAX_GROUPS, version=0)
            row = db.scalar(select(ParentDisplaySettings).where(ParentDisplaySettings.id == 1)
                            .execution_options(populate_existing=True))
    except SQLAlchemyError as exc:
        raise PolicyStorageError("Chưa đọc được cấu hình số nhóm bệnh. Kiểm tra migration v027.") from exc
    return DisplaySettings(max_groups=row.max_groups, version=row.version) if row else DisplaySettings(
        max_groups=DEFAULT_MAX_GROUPS, version=0)


def save_display_settings(db, payload, actor_id):
    version = payload.expected_version
    conflict = "Cấu hình đã thay đổi. Hãy tải lại trước khi lưu."
    try:
        if version == 0:
            db.add(ParentDisplaySettings(id=1, max_groups=payload.max_groups, version=1, updated_by=actor_id))
        else:
            result = db.execute(update(ParentDisplaySettings).where(
                ParentDisplaySettings.id == 1, ParentDisplaySettings.version == version).values(
                max_groups=payload.max_groups, version=version + 1, updated_by=actor_id, updated_at=utc_now()))
            if result.rowcount != 1:
                db.rollback()
                raise PolicyConflictError(conflict)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise PolicyConflictError(conflict) from exc
    except SQLAlchemyError as exc:
        db.rollback()
        raise PolicyStorageError("Chưa lưu được cấu hình số nhóm bệnh. Kiểm tra migration v027.") from exc
    return DisplaySettings(max_groups=payload.max_groups, version=version + 1)
