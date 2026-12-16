import { useState } from "react";
import { useUnsavedChanges } from "../state/screenState";
import { gateway, type Row } from "../network/client";
import { useRead } from "../state/resources";
import { useWords, readAppearance, storeAppearance } from "../state/locale";
import { useOperator } from "../security/Identity";
import {
  Card,
  Field,
  ReadStatus,
  ConfirmAction,
  Failure,
} from "../interface/Elements";
import { Pager, RecordGrid } from "../interface/RecordGrid";
import { useActivity, useNotificationPreference } from "./activity";
import { notificationPageSize, presentNotification } from "./notificationApi";
function Profile() {
  const { say } = useWords(),
    { operator, revalidate, signOut } = useOperator();
  const [fullName, setFullName] = useState(operator?.full_name || ""),
    [birthday, setBirthday] = useState(operator?.birth_date || ""),
    [gender, setGender] = useState(operator?.gender || ""),
    [position, setPosition] = useState(operator?.position || ""),
    [password, setPassword] = useState(""),
    [confirmation, setConfirmation] = useState(""),
    [currentPassword, setCurrentPassword] = useState(""),
    [action, setAction] = useState<{
      type: "profile" | "password" | "session" | "others";
      session?: Row;
    }>(),
    [message, setMessage] = useState("");
  useUnsavedChanges(Boolean(password || confirmation || currentPassword || fullName !== (operator?.full_name || "") || birthday !== (operator?.birth_date || "") || gender !== (operator?.gender || "") || position !== (operator?.position || "")));
  const sessions = useRead("own-sessions", (signal) =>
    gateway.send<Row[]>("/api/auth/sessions", { signal }),
  );
  return (
    <div className="mc-stack mc-profile">
      {message && <p role="status">{message}</p>}
      <div className="mc-two">
        <Card title={say("Thông tin tài khoản", "Account profile")}>
          <div className="mc-form">
            <Field label={say("Tên đăng nhập", "Username")}>
              <input readOnly value={operator?.username || ""} />
            </Field>
            <Field label={say("Họ tên", "Full name")}>
              <input
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
              />
            </Field>
            <Field label={say("Ngày sinh", "Birth date")}>
              <input
                type="date"
                value={birthday}
                onChange={(e) => setBirthday(e.target.value)}
              />
            </Field>
            <Field label={say("Giới tính", "Gender")}>
              <input
                value={gender}
                onChange={(e) => setGender(e.target.value)}
              />
            </Field>
            <Field label={say("Vị trí công tác", "Position")}>
              <input
                value={position}
                onChange={(e) => setPosition(e.target.value)}
              />
            </Field>
            <button
              className="mc-primary"
              onClick={() => setAction({ type: "profile" })}
            >
              {say("Lưu thông tin", "Save profile")}
            </button>
          </div>
        </Card>
        <Card title={say("Đổi mật khẩu", "Change password")}>
          <div className="mc-form">
            <Field label={say("Mật khẩu hiện tại", "Current password")}>
              <input
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
              />
            </Field>
            <Field label={say("Mật khẩu mới", "New password")}>
              <input
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
            <Field label={say("Xác nhận mật khẩu", "Confirm password")}>
              <input
                type="password"
                autoComplete="new-password"
                value={confirmation}
                onChange={(e) => setConfirmation(e.target.value)}
              />
            </Field>
            <button onClick={() => setAction({ type: "password" })}>
              {say("Đổi mật khẩu", "Change password")}
            </button>
          </div>
        </Card>
      </div>
      <Card
        title={say("Phiên đăng nhập", "Login sessions")}
        tools={
          <button onClick={() => setAction({ type: "others" })}>
            {say("Thu hồi các phiên khác", "Revoke other sessions")}
          </button>
        }
      >
        <ReadStatus data={sessions}>
          <RecordGrid stateKey="PersonalWorkspace-RecordGrid-0"
            title="My sessions"
            exportable={false}
            records={sessions.value || []}
            columns={[
              { key: "id", label: "ID" },
              {
                key: "last_seen_at",
                label: say("Hoạt động gần nhất", "Last seen"),
              },
              {
                key: "is_current",
                label: say("Phiên hiện tại", "Current session"),
              },
              { key: "revoked_at", label: say("Thu hồi lúc", "Revoked at") },
            ]}
            actions={(session) => (
              <button
                disabled={Boolean(session.revoked_at)}
                onClick={() => setAction({ type: "session", session })}
              >
                {say("Thu hồi", "Revoke")}
              </button>
            )}
          />
        </ReadStatus>
      </Card>
      {action && (
        <ConfirmAction
          title={say("Xác nhận thay đổi tài khoản?", "Confirm account change?")}
          dismiss={() => setAction(undefined)}
          accept={async () => {
            if (action.type === "profile") {
              await gateway.send("/api/auth/profile", {
                method: "PATCH",
                body: {
                  full_name: fullName || null,
                  birth_date: birthday || null,
                  gender: gender || null,
                  position: position || null,
                },
              });
              await revalidate();
            }
            if (action.type === "password") {
              if (
                !currentPassword ||
                password.length < 6 ||
                password !== confirmation
              )
                throw new Error(
                  say(
                    "Kiểm tra mật khẩu hiện tại và hai mật khẩu mới khớp nhau, tối thiểu 6 ký tự.",
                    "Check current password and matching new passwords, at least six characters.",
                  ),
                );
              await gateway.send("/api/auth/change-password", {
                method: "POST",
                body: {
                  current_password: currentPassword,
                  new_password: password,
                },
              });
              setPassword("");
              setConfirmation("");
              setCurrentPassword("");
              sessions.reload();
            }
            if (action.type === "others")
              await gateway.send("/api/auth/sessions/revoke-others", {
                method: "POST",
              });
            if (action.type === "session") {
              if (!action.session?.id)
                throw new Error("Missing session identity");
              if (action.session.is_current) {
                await signOut();
                return;
              }
              await gateway.send(
                `/api/auth/sessions/${action.session.id}/revoke`,
                { method: "POST" },
              );
            }
            setMessage(say("Đã lưu thay đổi.", "Changes saved."));
            sessions.reload();
          }}
        >
          <p>{operator?.username}</p>
        </ConfirmAction>
      )}
    </div>
  );
}
function Inbox() {
  const { say, language } = useWords();
  const { operator } = useOperator();
  const [offset, setOffset] = useState(0), [confirmClear, setConfirmClear] = useState(false);
  const activity = useActivity(operator!.id, offset);
  const { items, failure, retry, loading, busy, unread, total } = activity;
  const disabled = loading || busy || !!failure;
  return (
    <Card
      title={say("Thông báo", "Notifications")}
      tools={
        <div className="mc-row-actions">
          <button
            onClick={() => void activity.markAllRead()}
            disabled={disabled || !unread}
          >
            {say("Đánh dấu tất cả đã đọc", "Mark all read")}
          </button>
          <button disabled={disabled || !total} onClick={() => setConfirmClear(true)}>
            {say("Xóa tất cả thông báo", "Clear all notifications")}
          </button>
          <button disabled={loading || busy} onClick={retry}>{say("Tải lại", "Refresh")}</button>
        </div>
      }
    >
      <p className="mc-muted">{say("Thông báo của tài khoản về nhập dữ liệu dùng chung, các dự đoán bạn thực hiện và thay đổi quyền truy cập.", "Account notifications for shared imports, your Forecast runs and access changes.")}</p>
      <p className="mc-muted">{say("Lịch sử cũ trên trình duyệt được giữ nguyên và không tự nhập vào danh sách này.", "Old browser history is preserved and is not imported into this inbox.")}</p>
      <p role="status">{unread === undefined ? say("Chưa tải được số chưa đọc.", "Unread count is unavailable.") : say(`${unread} thông báo chưa đọc`, `${unread} unread notifications`)}</p>
      <Failure error={activity.actionError} retry={retry} />
      <ReadStatus data={{ loading, error: failure, reload: retry }}>
      <RecordGrid stateKey="PersonalWorkspace-RecordGrid-1"
        title={say("Danh sách thông báo", "Notification list")}
        exportLabels
        exportFilename="graduation-notifications.csv"
        records={items.map((item) => ({ ...presentNotification(item, language), readStatus: item.read_at ? say("Đã đọc", "Read") : say("Chưa đọc", "Unread") })) as unknown as Row[]}
        columns={[
          { key: "title", label: say("Nội dung", "Message") },
          { key: "message", label: say("Chi tiết", "Details") },
          { key: "created_at", label: say("Thời gian", "Time") },
          { key: "readStatus", label: say("Trạng thái", "Status") },
        ]}
        actions={(row) => (
          <button
            onClick={() => void activity.markRead(Number(row.id))}
            disabled={disabled || Boolean(row.read_at)}
          >
            {row.read_at ? say("Đã đọc", "Read") : say("Đánh dấu đã đọc", "Mark read")}
          </button>
        )}
      />
      <p className="mc-muted">{say("Tìm kiếm và CSV áp dụng cho trang đang tải.", "Search and CSV apply to the loaded page.")}</p>
      <Pager start={offset} count={items.length} total={total} size={notificationPageSize}
        label={say("Trang thông báo", "Notification pages")} change={setOffset} />
      {offset > 0 && items.length === 0 && <button onClick={() => setOffset(0)}>{say("Về trang đầu", "First page")}</button>}
      </ReadStatus>
      {confirmClear && <ConfirmAction title={say("Xóa tất cả thông báo của tài khoản?", "Clear this account's notifications?")}
        dismiss={() => setConfirmClear(false)} accept={async () => { await activity.clear(); setOffset(0); }}>
        <p>{say("Lịch sử thông báo trên máy chủ sẽ bị xóa. Dữ liệu nghiệp vụ được giữ nguyên.", "Server notifications will be deleted. Business records remain unchanged.")}</p>
      </ConfirmAction>}
    </Card>
  );
}
function Preferences() {
  const { say, language, choose } = useWords();
  const { operator } = useOperator();
  const notificationPreference = useNotificationPreference(operator!.id);
  const [preferences, setPreferences] = useState(readAppearance()),
    [message, setMessage] = useState(""),
    [failure, setFailure] = useState<unknown>();
  const save = (update: Record<string, unknown>) => {
    try {
      storeAppearance(update);
      setPreferences(readAppearance());
      setMessage(
        say(
          "Đã lưu tùy chọn trên thiết bị.",
          "Preferences saved on this device.",
        ),
      );
      setFailure(undefined);
    } catch (error) {
      setFailure(error);
    }
  };
  return (
    <Card title={say("Tùy chọn cá nhân", "Personal preferences")}>
      <div className="mc-form">
        <Field label={say("Ngôn ngữ", "Language")}>
          <select
            value={language}
            onChange={(e) => {
              try {
                choose(e.target.value as "vi" | "en");
              } catch (error) {
                setFailure(error);
              }
            }}
          >
            <option value="vi">Tiếng Việt</option>
            <option value="en">English</option>
          </select>
        </Field>
        <Field label={say("Mật độ hiển thị Admin", "Admin spacing")}>
          <select
            value={String(preferences.adminDensity || "comfortable")}
            onChange={(e) => save({ adminDensity: e.target.value })}
          >
            <option value="comfortable">{say("Thoáng", "Comfortable")}</option>
            <option value="compact">{say("Gọn", "Compact")}</option>
          </select>
        </Field>
        <label className="mc-checkbox">
          <input
            type="checkbox"
            checked={preferences.reducedMotion === true}
            onChange={(e) => save({ reducedMotion: e.target.checked })}
          />
          {say("Giảm chuyển động", "Reduce motion")}
        </label>
        <label className="mc-checkbox">
          <input
            type="checkbox"
            checked={notificationPreference.enabled}
            onChange={(e) => {
              try {
                notificationPreference.setEnabled(e.target.checked);
                setFailure(undefined);
                setMessage(say("Đã lưu tùy chọn thông báo cho tài khoản này.", "Notification preference saved for this account."));
              } catch {
                setMessage("");
                setFailure(new Error(say("Không thể lưu tùy chọn thông báo. Thay đổi chưa được lưu.", "Cannot save notification preference. The change has not been saved.")));
              }
            }}
          />
          {say("Hiển thị huy hiệu thông báo", "Show notification badge")}
        </label>
        <p className="mc-muted">{say("Tùy chọn trên thiết bị này chỉ ẩn hoặc hiện huy hiệu; thông báo vẫn được lưu trong tài khoản.", "This device preference only controls the badge; account notifications are still saved.")}</p>
        {notificationPreference.failed && <Failure
          error={new Error(say("Không thể đọc tùy chọn thông báo của tài khoản. Thử lại hoặc chọn lại để lưu tùy chọn.", "Cannot read this account's notification preference. Retry or choose a setting to save."))}
          retry={notificationPreference.retry}
        />}
        <Failure error={failure} />
        {message && <p role="status">{message}</p>}
      </div>
    </Card>
  );
}
export default function PersonalWorkspace({
  section,
}: {
  section: "account" | "notifications" | "settings";
}) {
  return section === "account" ? (
    <Profile />
  ) : section === "notifications" ? (
    <Inbox />
  ) : (
    <Preferences />
  );
}
