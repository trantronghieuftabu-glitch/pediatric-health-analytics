"""Private inbox: identity always comes from the authenticated session."""
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.database import get_db
from app.security import require_staff_or_admin_read_only
from app.notification_schemas import NotificationChange, NotificationList, UnreadCount
from app.services.notification_service import NotificationService, NotificationNotFound, NotificationSchemaRequired

router = APIRouter(prefix="/api/notifications", tags=["Notifications"])


def service(response: Response, db: Session = Depends(get_db), user=Depends(require_staff_or_admin_read_only)):
    response.headers["Cache-Control"] = "no-store"
    return NotificationService(db, user.id)


def perform(inbox, operation, *, write=False):
    try:
        result = operation()
        if write:
            inbox.db.commit()
        return result
    except NotificationNotFound:
        inbox.db.rollback()
        raise HTTPException(404, detail="Thông báo không tồn tại.") from None
    except (NotificationSchemaRequired, SQLAlchemyError):
        inbox.db.rollback()
        raise HTTPException(503, detail={"code": "NOTIFICATIONS_UNAVAILABLE",
            "message": "Thông báo chưa sẵn sàng. Vui lòng thử lại sau hoặc liên hệ quản trị viên."}) from None


@router.get("", response_model=NotificationList)
def list_notifications(offset: int = Query(0, ge=0, le=1000000), limit: int = Query(25, ge=1, le=100),
                       inbox=Depends(service)):
    return perform(inbox, lambda: inbox.list(offset, limit))


@router.get("/unread-count", response_model=UnreadCount)
def unread_count(inbox=Depends(service)):
    return perform(inbox, lambda: {"unread_count": inbox.unread_count()})


@router.post("/read-all", response_model=NotificationChange)
def read_all(inbox=Depends(service)):
    return perform(inbox, lambda: {"changed": inbox.mark_all_read()}, write=True)


@router.post("/{notification_id}/read", response_model=NotificationChange)
def read_one(notification_id: int, inbox=Depends(service)):
    return perform(inbox, lambda: {"changed": inbox.mark_read(notification_id)}, write=True)


@router.delete("", response_model=NotificationChange)
def clear_notifications(inbox=Depends(service)):
    return perform(inbox, lambda: {"changed": inbox.clear()}, write=True)
