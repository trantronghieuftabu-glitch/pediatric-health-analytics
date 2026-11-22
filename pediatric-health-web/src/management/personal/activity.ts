import { useCallback, useEffect, useState } from "react";
import { useRead, useTask } from "../state/resources";
import { notificationApi } from "./notificationApi";
const changed = "sd-notifications-change";
const preferenceChanged = "graduation-notification-preference-change";
/** Invalidation only: trusted business events are created by the Backend. */
export function refreshActivity(userId: number) {
  window.dispatchEvent(new CustomEvent(changed, { detail: { userId } }));
}
export function activityKey(userId: number) {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error("Missing activity owner");
  return `graduation-notifications:${userId}`;
}
export function notificationPreferenceKey(userId: number) {
  return `${activityKey(userId)}:preference`;
}
export function notificationsEnabled(userId: number): boolean {
  const saved = localStorage.getItem(notificationPreferenceKey(userId));
  // The old device-wide setting has no owner; preserve it without inheriting it.
  if (saved === null) return true;
  const preference: unknown = JSON.parse(saved);
  if (!preference || typeof preference !== "object" || !("enabled" in preference) || typeof preference.enabled !== "boolean")
    throw new Error("Invalid notification preference");
  return preference.enabled;
}
export function setNotificationsEnabled(userId: number, enabled: boolean) {
  localStorage.setItem(notificationPreferenceKey(userId), JSON.stringify({ enabled }));
  window.dispatchEvent(new CustomEvent(preferenceChanged, { detail: { userId } }));
}
function preferenceSnapshot(userId: number) {
  try { return { userId, enabled: notificationsEnabled(userId), failed: false }; }
  catch { return { userId, enabled: false, failed: true }; }
}
/** Device-local badge preference only; server history is always retained. */
export function useNotificationPreference(userId: number) {
  const [state, setState] = useState(() => preferenceSnapshot(userId));
  const sync = useCallback((event?: Event) => {
    if (event instanceof CustomEvent && event.detail?.userId !== userId) return;
    if (event instanceof StorageEvent && event.key !== null && event.key !== notificationPreferenceKey(userId)) return;
    setState(preferenceSnapshot(userId));
  }, [userId]);
  useEffect(() => {
    sync();
    window.addEventListener(preferenceChanged, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(preferenceChanged, sync);
      window.removeEventListener("storage", sync);
    };
  }, [sync]);
  return {
    ...(state.userId === userId ? state : preferenceSnapshot(userId)),
    setEnabled: (enabled: boolean) => setNotificationsEnabled(userId, enabled),
    retry: () => sync(),
  };
}
/** Owner-scoped API reads shared by the header and inbox. No notice storage/cache. */
export function useActivity(userId: number, offset?: number) {
  const count = useRead(["notification-count", userId], signal => notificationApi.unread(signal));
  const page = useRead(["notification-page", userId, offset], signal => notificationApi.list(offset ?? 0, signal), offset !== undefined);
  const command = useTask(userId);
  useEffect(() => {
    const sync = (event: Event) => {
      if (!(event instanceof CustomEvent) || event.detail?.userId !== userId) return;
      count.reload(); page.reload();
    };
    window.addEventListener(changed, sync);
    return () => window.removeEventListener(changed, sync);
  }, [userId]);
  const change = (operation: () => Promise<unknown>) => command.perform(async () => {
    await operation();
    refreshActivity(userId);
  });
  return {
    items: page.value?.items ?? [], total: page.value?.total ?? 0,
    unread: count.value, failure: page.error || count.error, actionError: command.error,
    loading: count.loading || page.loading, busy: command.busy,
    retry: () => { command.clear(); refreshActivity(userId); },
    markRead: (id: number) => change(() => notificationApi.read(id)),
    markAllRead: () => change(notificationApi.readAll),
    clear: async () => { await notificationApi.clear(); refreshActivity(userId); },
  };
}
