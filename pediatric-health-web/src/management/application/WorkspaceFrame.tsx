import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type MouseEvent,
} from "react";
import {
  HeartPulse,
  LayoutDashboard,
  CalendarDays,
  UsersRound,
  ChartColumn,
  VenusAndMars,
  ChartNoAxesCombined,
  MapPinned,
  CloudSun,
  Layers,
  BookOpenText,
  Library,
  FileUp,
  Files,
  ShieldCheck,
  Bell,
  ChevronsLeft,
  ChevronsRight,
  Menu,
  X,
  ChevronDown,
} from "lucide-react";
import { useAdminTheme } from "../theme/AdminTheme";
import { ThemeSelector } from "../theme/ThemeSelector";
import { useWords } from "../state/locale";
import { useOperator } from "../security/Identity";
import { useActivity, useNotificationPreference } from "../personal/activity";
import {
  destinations,
  groups,
  locationFor,
  permittedDestinations,
  type Destination,
  type DestinationId,
} from "./destinations";
const icons = [
  LayoutDashboard,
  CalendarDays,
  UsersRound,
  ChartColumn,
  VenusAndMars,
  ChartNoAxesCombined,
  MapPinned,
  CalendarDays,
  UsersRound,
  ChartColumn,
  VenusAndMars,
  ChartNoAxesCombined,
  MapPinned,
  ChartNoAxesCombined,
  CloudSun,
  Layers,
  BookOpenText,
  Library,
  FileUp,
  Files,
  ShieldCheck,
];
export default function WorkspaceFrame({
  active,
  navigate,
  children,
}: {
  active: Destination;
  navigate: (id: DestinationId) => void;
  children: ReactNode;
}) {
  const theme = useAdminTheme();
  const { say, language, choose } = useWords(),
    { operator, signOut } = useOperator();
  const [compact, setCompact] = useState(
      () => localStorage.getItem("graduation-console-compact") === "yes",
    ),
    [mobile, setMobile] = useState(false);
  const activity = useActivity(operator!.id);
  const unread = activity.unread;
  const badge = useNotificationPreference(operator!.id);
  const drawer = useRef<HTMLDialogElement>(null),
    menu = useRef<HTMLDetailsElement>(null);
  const allowed = permittedDestinations(operator!);
  useEffect(() => {
    if (!mobile) return;
    const focused = document.activeElement as HTMLElement | null,
      bodyOverflow = document.body.style.overflow;
    drawer.current?.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      drawer.current?.close();
      document.body.style.overflow = bodyOverflow;
      focused?.focus();
    };
  }, [mobile]);
  function follow(event: MouseEvent<HTMLAnchorElement>, id: DestinationId) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    setMobile(false);
    if (menu.current) menu.current.open = false;
    navigate(id);
  }
  function navigation() {
    return (
      <nav aria-label={say("Chức năng quản trị", "Administration navigation")}>
        {groups.map(([vi, en], group) => {
          const links = allowed.filter((page) => page[4] === group);
          return (
            links.length > 0 && (
              <section key={group}>
                <h2>{say(vi, en)}</h2>
                {links.map((page) => {
                  const index = destinations.findIndex(
                      (item) => item[0] === page[0],
                    ),
                    Icon = icons[index];
                  return (
                    <a
                      key={page[0]}
                      href={locationFor(page[0])}
                      onClick={(event) => follow(event, page[0])}
                      aria-current={active[0] === page[0] ? "page" : undefined}
                      aria-label={say(page[1], page[2])}
                      title={compact ? say(page[1], page[2]) : undefined}
                    >
                      {Icon && <Icon size={19} />}
                      <span>{say(page[1], page[2])}</span>
                    </a>
                  );
                })}
              </section>
            )
          );
        })}
      </nav>
    );
  }
  const title = say(active[1], active[2]);
  const group = active[4] >= 0 ? groups[active[4]] : undefined;
  const groupTitle = group ? say(group[0], group[1]) : "";
  const context = active[0] === "forecast"
    ? say("Dự báo lượt bệnh viện theo kỳ dữ liệu đã nhập", "Hospital encounter forecasts for the imported data period")
    : active[0] === "weather-risk"
      ? say("Ước lượng lượt bệnh viện trong 14 ngày theo bối cảnh thời tiết", "14-day hospital encounter estimates from weather context")
      : active[0] === "dashboard"
        ? say("Dữ liệu bệnh viện và kết quả dự báo đã lưu", "Hospital data and saved forecasts")
        : "";
  const ActiveIcon = icons[destinations.findIndex((page) => page[0] === active[0])];
  return (
    <div className="mc-workspace" data-compact={compact} data-page={active[0]} data-admin-theme={theme.id} data-admin-motion={theme.motion ? "normal" : "reduced"} style={theme.tokens}>
      <aside className="mc-rail">
        <a href="/" className="mc-brand">
          <HeartPulse size={27} />
          <span>
            <strong>Sức Khỏe Trẻ Em</strong>
            <small>
              {say("Hệ thống phân tích dữ liệu", "Data analysis system")}
            </small>
          </span>
        </a>
        {navigation()}
        <button
          className="mc-collapse"
          aria-label={
            compact
              ? say("Mở rộng điều hướng", "Expand navigation")
              : say("Thu gọn điều hướng", "Collapse navigation")
          }
          onClick={() => {
            const next = !compact;
            setCompact(next);
            try {
              localStorage.setItem(
                "graduation-console-compact",
                next ? "yes" : "no",
              );
            } catch {
              /* Current layout remains usable. */
            }
          }}
        >
          {compact ? <ChevronsRight size={20} /> : <ChevronsLeft size={20} />}
          <span>{say("Thu gọn", "Collapse")}</span>
        </button>
      </aside>
      <div className="mc-workspace-body">
        <a className="mc-skip-link" href="#management-content">{say("Chuyển đến nội dung", "Skip to content")}</a>
        <header className="mc-topbar">
          <div className="mc-page-heading">
            <button
              className="mc-mobile-toggle"
              aria-label={say("Mở menu", "Open menu")}
              onClick={() => setMobile(true)}
            >
              <Menu size={22} />
            </button>
            {ActiveIcon && <span className="mc-page-symbol" aria-hidden="true"><ActiveIcon size={23} /></span>}
            <div className="mc-page-titles">
              {groupTitle && groupTitle !== title && <p className="mc-page-group">{groupTitle}</p>}
              <h1>{title}</h1>
              {context && <p className="mc-page-subtitle">{context}</p>}
            </div>
          </div>
          <div className="mc-topbar-tools">
            <ThemeSelector />
            <select
              aria-label={say("Ngôn ngữ", "Language")}
              value={language}
              onChange={(e) => choose(e.target.value as "vi" | "en")}
            >
              <option value="vi">VI</option>
              <option value="en">EN</option>
            </select>
            <a
              className="mc-bell"
              href={locationFor("notifications")}
              aria-label={say("Thông báo", "Notifications")}
              aria-describedby="mc-notification-count"
              onClick={(e) => follow(e, "notifications")}
            >
              <Bell size={22} />
              {badge.enabled && (activity.failure || (unread ?? 0) > 0) && <span aria-hidden="true">{activity.failure ? "!" : unread}</span>}
            </a>
            <span id="mc-notification-count" className="mc-sr" aria-live="polite">
              {activity.failure
                ? say("Chưa thể tải thông báo. Mở danh sách để thử lại.", "Notifications unavailable. Open the inbox to retry.")
                : unread === undefined ? say("Đang tải số thông báo chưa đọc…", "Loading unread count…")
                : say(`${unread} thông báo chưa đọc`, `${unread} unread notifications`)}
            </span>
            <details className="mc-account-menu" ref={menu}>
              <summary>
                <span className="mc-avatar">
                  {(operator!.full_name || operator!.username)
                    .slice(0, 2)
                    .toUpperCase()}
                </span>
                <span>
                  <strong>{operator!.full_name || operator!.username}</strong>
                  <small>
                    {operator!.role === "admin"
                      ? say("Quản trị viên", "Administrator")
                      : say("Nhân viên", "Staff")}
                  </small>
                </span>
                <ChevronDown size={16} />
              </summary>
              <div>
                {(["account", "settings", "notifications"] as const).map(
                  (id) => {
                    const page = destinations.find((item) => item[0] === id)!;
                    return (
                      <a
                        key={id}
                        href={locationFor(id)}
                        onClick={(e) => follow(e, id)}
                      >
                        {say(page[1], page[2])}
                      </a>
                    );
                  },
                )}
                <button
                  onClick={() => {
                    void signOut().catch(() => {
                      /* Local identity is already removed even if server revocation failed. */
                    });
                  }}
                >
                  {say("Đăng xuất", "Sign out")}
                </button>
              </div>
            </details>
          </div>
        </header>
        <main id="management-content" tabIndex={-1}>
          {children}
        </main>
      </div>
      {mobile && (
        <dialog
          ref={drawer}
          className="mc-mobile-drawer"
          aria-label={say("Menu quản trị", "Administration menu")}
          onCancel={(event) => {
            event.preventDefault();
            setMobile(false);
          }}
        >
          <button
            aria-label={say("Đóng menu", "Close menu")}
            onClick={() => setMobile(false)}
          >
            <X size={22} />
          </button>
          {navigation()}
        </dialog>
      )}
    </div>
  );
}
