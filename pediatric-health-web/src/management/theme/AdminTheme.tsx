import { createContext, useContext, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { themes, accountThemeKey, themeTokens, validTheme, type AdminThemeId } from "./themes";

const ThemeContext = createContext({ id: "light" as AdminThemeId, choose: (_id: AdminThemeId) => {}, motion: false, tokens: themeTokens("light") as CSSProperties, error: false });
export const useAdminTheme = () => useContext(ThemeContext);
export function AdminThemeProvider({ children, reducedMotion = false, userId }: { children: ReactNode; reducedMotion?: boolean; userId?: number }) {
  const storageKey = accountThemeKey(userId);
  const [id, setId] = useState<AdminThemeId>(() => {
    // This provider never persists a default: existing keys were written by an explicit choose().
    // Preserve those choices; an account without a choice gets Healthcare Light.
    // A legacy device-wide key cannot prove a choice for this signed-in account.
    try { return validTheme(localStorage.getItem(storageKey)); } catch { return "light"; }
  });
  const [systemReduced, setSystemReduced] = useState(() => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
  const [error, setError] = useState(false);
  useEffect(() => {
    const query = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const syncMotion = () => setSystemReduced(query?.matches ?? false);
    const syncTheme = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) {
        try { setId(validTheme(localStorage.getItem(storageKey))); } catch { setId("light"); }
      }
    };
    syncMotion(); query?.addEventListener?.("change", syncMotion);
    window.addEventListener("storage", syncTheme);
    return () => { query?.removeEventListener?.("change", syncMotion); window.removeEventListener("storage", syncTheme); };
  }, [storageKey]);
  const motion = themes[id].motion && !systemReduced && !reducedMotion;
  const tokens = { ...themeTokens(id), "--mc-motion-ui": motion ? "140ms" : "0ms" } as CSSProperties;
  return <ThemeContext.Provider value={{ id, tokens, motion, error, choose: (next) => {
    const safe = validTheme(next); setId(safe);
    try { localStorage.setItem(storageKey, safe); setError(false); } catch { setError(true); }
  } }}>{children}</ThemeContext.Provider>;
}
export function useChartMotion(points: number) {
  const { motion } = useAdminTheme();
  return { isAnimationActive: motion && points <= 160, animationDuration: 380, animationEasing: "ease-out" as const };
}
