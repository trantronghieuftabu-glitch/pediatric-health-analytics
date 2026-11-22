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
