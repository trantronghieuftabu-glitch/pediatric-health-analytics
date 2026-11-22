from fastapi import Depends, HTTPException
from sqlalchemy.orm import Session
from app.database import get_db
from app.security import require_staff_or_admin, require_staff_or_admin_read_only, user_has_permission


def _authorize(user, db):
    if not user_has_permission(db,user,"feature.medical_references"):
        raise HTTPException(403,detail="Bạn chưa được cấp quyền quản lý tài liệu tham khảo.")
    return user


def require_reference_manager(user=Depends(require_staff_or_admin),db: Session=Depends(get_db)):
    return _authorize(user,db)


def require_reference_reader(user=Depends(require_staff_or_admin_read_only),db: Session=Depends(get_db)):
    with db.no_autoflush:
        return _authorize(user,db)
