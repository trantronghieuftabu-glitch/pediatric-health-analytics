import { createContext, useContext, type ReactNode } from "react";
const Context = createContext<string | null>(null);
const pages = new Set(["seasonal", "age-analysis", "monthly-disease-analysis", "gender-analysis", "disease-trend-analysis", "areas",
  "icd-seasonal", "icd-age", "icd-monthly", "icd-gender", "icd-trend", "icd-areas"]);
export function AnalyticsReadScope({ user, screen, children }: {
  user: { id: number; role: string; permissions: string[] }; screen: string; children: ReactNode;
}) {
  return <Context.Provider value={pages.has(screen) ? JSON.stringify([[user.id, user.role, [...user.permissions].sort()], screen]) : null}>{children}</Context.Provider>;
}
export const useAnalyticsReadScope = () => useContext(Context);
