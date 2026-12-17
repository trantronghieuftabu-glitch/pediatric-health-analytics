import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { X, RotateCcw } from "lucide-react";
import { ApiFailure } from "../network/client";
import { useWords } from "../state/locale";
export function Card({
  title,
  description,
  tools,
  icon,
  children,
  className = "",
}: {
  title: string;
  description?: string;
  tools?: ReactNode;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`mc-panel ${className}`} aria-label={title}>
      <header>
        <div className="mc-panel-heading">
          <h2>{icon && <span className="mc-section-symbol" aria-hidden="true">{icon}</span>}{title}</h2>
          {description && <p className="mc-panel-description">{description}</p>}
        </div>
        {tools}
      </header>
      {children}
    </section>
  );
}
export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="mc-field">
      <span>{label}</span>
      {children}
    </label>
  );
}
const apiTranslations: Record<string, [string, string]> = {
  ANALYTICS_SCOPE_CHANGED: ["Dữ liệu vừa thay đổi. Vui lòng tải lại phân tích.", "The data just changed. Refresh this analysis."],
  "Phải giữ ít nhất một quản trị viên đang hoạt động có quyền phân quyền tài khoản.": ["Phải giữ ít nhất một quản trị viên đang hoạt động có quyền phân quyền tài khoản.", "Keep at least one active administrator who can assign account permissions."],
  "Đang có thay đổi quyền tài khoản. Vui lòng thử lại.": ["Đang có thay đổi quyền tài khoản. Vui lòng thử lại.", "Account permissions are being changed. Try again."],
  "Tài khoản quản trị phải có ít nhất một quyền quản trị nâng cao.": ["Tài khoản quản trị phải có ít nhất một quyền quản trị nâng cao.", "An administrator must have at least one administrative permission."],
  "Nhân viên không được cấp quyền quản trị.": ["Nhân viên không được cấp quyền quản trị.", "Staff accounts cannot be granted administrative permissions."],
  "Không tìm thấy tài khoản.": ["Không tìm thấy tài khoản.", "The account could not be found."],
  "Mật khẩu phải có ít nhất 6 ký tự.": ["Mật khẩu phải có ít nhất 6 ký tự.", "The password must have at least six characters."],
  "Sai tên đăng nhập hoặc mật khẩu.": ["Sai tên đăng nhập hoặc mật khẩu.", "Incorrect username or password."],
  "Tài khoản đã bị khóa.": ["Tài khoản đã bị khóa.", "This account is locked."],
  "Thử đăng nhập quá nhiều lần. Vui lòng thử lại sau.": ["Thử đăng nhập quá nhiều lần. Vui lòng thử lại sau.", "Too many sign-in attempts. Try again later."],
  "Mật khẩu hiện tại không đúng.": ["Mật khẩu hiện tại không đúng.", "The current password is incorrect."],
  "Mật khẩu mới phải khác mật khẩu cũ.": ["Mật khẩu mới phải khác mật khẩu cũ.", "The new password must differ from the old password."],
  "Thông tin đăng nhập vừa thay đổi. Vui lòng thử lại.": ["Thông tin đăng nhập vừa thay đổi. Vui lòng thử lại.", "The credentials just changed. Try again."],
  "Không xác thực được tài khoản.": ["Phiên đăng nhập không còn hợp lệ.", "Your session is no longer valid."],
  "Không tìm thấy session.": ["Không tìm thấy phiên đăng nhập.", "The session could not be found."],
  "Đang nhập dữ liệu, xem trước hoặc chạy một dự đoán khác. Vui lòng thử lại.": ["Đang nhập dữ liệu, xem trước hoặc chạy một dự đoán khác. Vui lòng thử lại.", "An import, preview or another forecast is running. Try again."],
  "Chưa thể tiếp nhận yêu cầu dự đoán. Vui lòng thử lại.": ["Chưa thể tiếp nhận yêu cầu dự đoán. Vui lòng thử lại.", "The forecast could not be started. Try again."],
  DATABASE_BUSY_RETRY: ["Dữ liệu đang bận. Vui lòng thử lại.", "The database is busy. Try again."],
  DATABASE_UNAVAILABLE: ["Kết nối dữ liệu tạm thời không khả dụng. Vui lòng thử lại.", "The database connection is temporarily unavailable. Try again."],
  "Failed to fetch": ["Không thể kết nối máy chủ. Vui lòng thử lại.", "Could not reach the server. Try again."],
  "Load failed": ["Không thể kết nối máy chủ. Vui lòng thử lại.", "Could not reach the server. Try again."],
};

export function Failure({
  error,
  retry,
}: {
  error?: unknown;
  retry?: () => void;
}) {
  const { say } = useWords();
  if (!error) return null;
  const key = error instanceof ApiFailure && error.code ? error.code : error instanceof Error ? error.message : "";
  const translated = Object.hasOwn(apiTranslations, key) ? apiTranslations[key] : undefined;
  return (
    <div role="alert" className="mc-error">
      <span>
        {translated ? say(...translated) : error instanceof Error
          ? error.message
          : say(
              "Không thể hoàn tất thao tác.",
              "The operation could not be completed.",
            )}
        {error instanceof ApiFailure && error.code && !translated && (
          <small>{error.code}</small>
        )}
      </span>
      {retry && (
        <button onClick={retry}>
          <RotateCcw size={15} />
          {say("Thử lại", "Retry")}
        </button>
      )}
    </div>
  );
}
export function ReadStatus({
  data,
  children,
}: {
  data: { loading: boolean; error?: unknown; reload: () => void; refreshing?: boolean; refreshError?: unknown; updatedAt?: number };
  children: ReactNode;
}) {
  const { say, language } = useWords();
  if (data.loading)
    return (
      <div className="mc-loading" role="status" aria-live="polite">
        <span>{say("Đang tải dữ liệu…", "Loading records…")}</span>
        <span className="mc-loading-lines" aria-hidden="true"><i /><i /><i /></span>
      </div>
    );
  if (data.error) return <Failure error={data.error} retry={data.reload} />;
  return <>
    {data.refreshing && <p role="status" className="mc-muted">{say("Đang cập nhật dữ liệu…", "Updating records…")}</p>}
    {data.refreshError && <>
      <p className="mc-muted">{say("Chưa thể cập nhật. Đang hiển thị số liệu đã tải trước đó.", "Update unavailable. Showing previously loaded records.")}
        {data.updatedAt !== undefined && ` · ${say("Đã tải lúc", "Loaded at")} ${new Date(data.updatedAt).toLocaleTimeString(language === "vi" ? "vi-VN" : "en")}`}</p>
      <Failure error={data.refreshError} retry={data.reload} />
    </>}
    {children}
  </>;
}
export function ConfirmAction({
  title,
  children,
  accept,
  dismiss,
  blocked = false,
  busyLabel,
}: {
  title: string;
  children: ReactNode;
  accept: () => Promise<void>;
  dismiss: () => void;
  blocked?: boolean;
  busyLabel?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    lock = useRef(false);
  const [error, setError] = useState<unknown>(),
    [busy, setBusy] = useState(false);
  const { say } = useWords();
  const id = useId();
  useEffect(() => {
    const focused = document.activeElement as HTMLElement | null;
    const node = dialog.current!;
    if (!node.open) node.showModal();
    return () => {
      node.close();
      focused?.focus();
    };
  }, []);
  return (
    <dialog
      className="mc-modal mc-dialog"
      ref={dialog}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        if (!lock.current) dismiss();
      }}
    >
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (lock.current || blocked) return;
          lock.current = true;
          setBusy(true);
          setError(undefined);
          try {
            await accept();
            dismiss();
          } catch (failure) {
            setError(failure);
          } finally {
            lock.current = false;
            setBusy(false);
          }
        }}
      >
        <header>
          <h2 id={id}>{title}</h2>
          <button
            type="button"
            aria-label={say("Đóng hộp thoại", "Close dialog")}
            disabled={busy}
            onClick={dismiss}
          >
            <X size={19} />
          </button>
        </header>
        <div className="mc-modal-body mc-dialog-body">
          {children}
          <Failure error={error} />
        </div>
        <footer>
          <button type="button" disabled={busy} onClick={dismiss}>
            {say("Hủy", "Cancel")}
          </button>
          <button className="mc-primary" disabled={busy || blocked}>
            {busy ? (busyLabel ?? say("Đang lưu…", "Saving…")) : say("Xác nhận", "Confirm")}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
export function Empty({ children }: { children?: ReactNode }) {
  const { say } = useWords();
  return (
    <p className="mc-empty">
      {children || say("Chưa có dữ liệu phù hợp.", "No matching records.")}
    </p>
  );
}
