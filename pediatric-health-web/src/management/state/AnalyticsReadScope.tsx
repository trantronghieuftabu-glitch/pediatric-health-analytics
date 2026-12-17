import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { subscribeWorkspaceChange } from "./workspaceChanges";
const Context = createContext<string | null>(null);
const DatasetRevision = createContext(0);
const pages = new Set(["seasonal", "age-analysis", "monthly-disease-analysis", "gender-analysis", "disease-trend-analysis", "areas",
  "icd-seasonal", "icd-age", "icd-monthly", "icd-gender", "icd-trend", "icd-areas"]);
export function AnalyticsReadScope({ user, screen, children }: {
  user: { id: number; role: string; permissions: string[] }; screen: string; children: ReactNode;
}) {
  const [dataRevision, setDataRevision] = useState(0);
  useEffect(() => subscribeWorkspaceChange(change => {
    if (change.kind === "import" ||
        (change.kind === "forecast" && ["dashboard", "forecast", "reports", "areas"].includes(screen)))
      setDataRevision(revision => revision + 1);
  }), [screen]);
  const analytics = pages.has(screen);
  const usesDataset = analytics || screen === "dashboard" || screen === "forecast" || screen === "reports";
  return <Context.Provider value={analytics ? JSON.stringify([[user.id, user.role, [...user.permissions].sort()], screen]) : null}>
    <DatasetRevision.Provider value={usesDataset ? dataRevision : 0}>{children}</DatasetRevision.Provider>
  </Context.Provider>;
}
export const useAnalyticsReadScope = () => useContext(Context);
export const useDatasetRevision = () => useContext(DatasetRevision);
