import { gateway } from "../network/client";

export interface Notification {
  id: number;
  type: string;
  title: string;
  message: string;
  created_at: string;
  read_at: string | null;
  target_path: string | null;
}
export interface NotificationPage {
  items: Notification[];
  total: number;
  offset: number;
  limit: number;
}
export const notificationPageSize = 25;
const root = "/api/notifications";
export const notificationApi = {
  async list(offset: number, signal: AbortSignal): Promise<NotificationPage> {
    const data = await gateway.send<NotificationPage>(root, {
      query: { offset, limit: notificationPageSize }, signal,
    });
    if (!data || !Array.isArray(data.items) || !Number.isInteger(data.total) || data.total < 0
      || data.offset !== offset || data.limit !== notificationPageSize || data.items.length > data.limit
      || data.items.some(item => !Number.isSafeInteger(item.id) || item.id <= 0
        || typeof item.title !== "string" || typeof item.message !== "string"
        || !Number.isFinite(Date.parse(item.created_at))
        || item.read_at !== null && !Number.isFinite(Date.parse(item.read_at)))) {
      throw new Error("Dữ liệu thông báo chưa hợp lệ. Vui lòng tải lại.");
    }
    return data;
  },
  async unread(signal: AbortSignal): Promise<number> {
    const data = await gateway.send<{ unread_count: number }>(root + "/unread-count", { signal });
    if (!data || !Number.isSafeInteger(data.unread_count) || data.unread_count < 0)
      throw new Error("Số thông báo chưa đọc không hợp lệ. Vui lòng tải lại.");
    return data.unread_count;
  },
  read: (id: number) => gateway.send(root + "/" + id + "/read", { method: "POST" }),
  readAll: () => gateway.send(root + "/read-all", { method: "POST" }),
  clear: () => gateway.send(root, { method: "DELETE" }),
};


const importDescriptions: Record<string, string> = {
  "dữ liệu bệnh viện": "hospital data",
  "bảng mã bệnh": "the disease code list",
  "hướng dẫn phụ huynh": "parent guidance",
  "phân miền tỉnh/thành": "province regions",
  "tài liệu tham khảo PubMed": "PubMed references",
  "tài liệu tham khảo từ nhà cung cấp": "provider references",
};
const permissionLabels: Record<string, string> = {
  "Phân tích bệnh cụ thể": "Disease analysis",
  "Quản lý tài liệu tham khảo": "Manage medical references",
  "Tài liệu y khoa": "Medical documents",
  "Tổng quan": "Overview",
  "Import dữ liệu": "Data import",
  "Phân tích theo mùa": "Seasonal analysis",
  "Phân tích độ tuổi": "Age analysis",
  "Nhóm bệnh theo tháng": "Disease groups by month",
  "Phân tích giới tính": "Gender analysis",
  "Xu hướng nhóm bệnh": "Disease group trends",
  "Dự báo": "Forecast",
  "Dự báo số ca bệnh": "Hospital Forecast",
  "AI thời tiết": "Weather AI",
  "Khu vực": "Regions",
  "Báo cáo": "Reports",
  "Quản lý nhóm bệnh Count cho phụ huynh": "Manage parent disease groups",
  "Quản lý nhóm bệnh và tài liệu cho phụ huynh": "Manage parent disease groups and references",
  "Nhóm bệnh cho phụ huynh": "Parent disease groups",
  "Tài liệu tham khảo theo nhóm bệnh": "Disease group references",
  "Thêm tài khoản": "Create accounts",
  "Xóa tài khoản": "Delete accounts",
  "Reset mật khẩu": "Reset passwords",
  "Phân quyền tài khoản": "Assign permissions",
  "Khóa/mở tài khoản": "Lock or unlock accounts",
};

function englishActor(actor: string) {
  return actor.replace(/^Quản trị viên(?= |$)/, "Administrator")
    .replace(/^Nhân viên(?= |$)/, "Staff member")
    .replace(/ \(tài khoản #(\d+)\)$/, " (account #$1)");
}

/** Localize the known stored formats without changing their events or data. */
export function presentNotification(item: Notification, language: "vi" | "en") {
  if (item.type === "forecast_completed" &&
      ["Forecast hoàn tất / Forecast completed", "Forecast hoàn tất", "Dự đoán đã hoàn thành"].includes(item.title)) {
    return { ...item,
      title: language === "vi" ? "Dự đoán đã hoàn thành" : "Forecast completed",
      message: language === "vi" ? "Kết quả dự đoán đã được lưu." : "Forecast results were saved.",
    };
  }
  if (item.type === "import_completed" && language === "en") {
    const label = /^Nhập (.+) thành công$/.exec(item.title)?.[1];
    const actor = /^(.+) đã nhập .+ thành công\.$/.exec(item.message)?.[1];
    if (label && actor && importDescriptions[label]) {
      return { ...item, title: "Import completed", message: `${englishActor(actor)} imported ${importDescriptions[label]}.` };
    }
  }
  if (item.type === "permissions_changed" && item.title === "Quyền tài khoản đã thay đổi") {
    if (language === "vi") return { ...item, message: item.message.replace(/Quản trị viên \(Admin\)/g, "Quản trị viên")
      .replace(/Nhân viên \(Staff\)/g, "Nhân viên").replace(/Import dữ liệu/g, "Nhập dữ liệu").replace(/Reset mật khẩu/g, "Đặt lại mật khẩu") };
    const change = /^(.+) đã thay đổi quyền tài khoản của bạn\.(.*)$/.exec(item.message);
    if (change) {
      const roles = /Vai trò chuyển từ (.+?) thành (.+?)\./.exec(change[2]);
      const roleName = (value: string) => value.includes("(Admin)") ? "Administrator" : "Staff member";
      let message = `${englishActor(change[1])} changed your account permissions.`;
      if (roles) message += ` Your role changed from ${roleName(roles[1])} to ${roleName(roles[2])}.`;
      for (const [, kind, labels] of change[2].matchAll(/(Được cấp|Đã thu hồi): ([^.]+)\./g)) {
        const translated = labels.split(", ").map(label => permissionLabels[label]).filter(Boolean);
        if (translated.length) message += ` ${kind === "Được cấp" ? "Granted" : "Revoked"}: ${translated.join(", ")}.`;
      }
      return { ...item, title: "Account permissions changed", message };
    }
  }
  return item;
}
