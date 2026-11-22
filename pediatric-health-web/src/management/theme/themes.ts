export type ThemeSpec = {
  vi: string; en: string; description: string;
  primary: string; hover: string; ground: string; surface: string; elevated: string;
  ink: string; muted: string; border: string; mint: string; soft: string; input: string;
  rail: string; railText: string; railMuted: string; railActive: string; railActiveText: string;
  palette: readonly string[]; motion: boolean; dark: boolean; shadow: string;
};
export const themes = {
  light: { vi: "Healthcare Light", en: "Healthcare Light", description: "light healthcare",
    primary: "#007b7c", hover: "#006769", ground: "#f3f7fa", surface: "#ffffff", elevated: "#ffffff",
    ink: "#142b46", muted: "#52677e", border: "#dce6ec", mint: "#e1f3ef", soft: "#edf5f7", input: "#f8fbfd",
    rail: "#ffffff", railText: "#2e465c", railMuted: "#5c7286", railActive: "#e1f3ef", railActiveText: "#006769",
    palette: ["#008c87","#7160d7","#de951d","#2699b8","#ce6084","#5075ba","#388b67"], motion: true, dark: false,
    shadow: "0 3px 14px rgb(35 76 119 / 5%)" },
  ocean: { vi: "Ocean Healthcare", en: "Ocean Healthcare", description: "navy–teal",
    primary: "#007b7c", hover: "#006769", ground: "#f1f6fc", surface: "#ffffff", elevated: "#ffffff",
    ink: "#142b46", muted: "#52677e", border: "#dce6f0", mint: "#d9f3f1", soft: "#edf6fa", input: "#f8fbfe",
    rail: "linear-gradient(175deg,#073548,#064052)", railText: "#e8f7fa", railMuted: "#a9c9d4", railActive: "#007b7c", railActiveText: "#ffffff",
    palette: ["#008c87","#7160d7","#de951d","#2699b8","#ce6084","#5075ba","#388b67"], motion: true, dark: false,
    shadow: "0 4px 16px rgb(35 76 119 / 7%)" },
  minimal: { vi: "Clinical Minimal", en: "Clinical Minimal", description: "clinical",
    primary: "#32667d", hover: "#245269", ground: "#f5f7f9", surface: "#ffffff", elevated: "#ffffff",
    ink: "#243747", muted: "#5a6c7b", border: "#dce3e9", mint: "#e7eff4", soft: "#f1f5f8", input: "#ffffff",
    rail: "#ffffff", railText: "#314b60", railMuted: "#62778b", railActive: "#e7eff4", railActiveText: "#234f68",
    palette: ["#39758b","#7468a4","#a37527","#47898d","#ab647c","#5275a4","#578061"], motion: false, dark: false, shadow: "none" },
  aurora: { vi: "Aurora Future", en: "Aurora Future", description: "indigo–cyan",
    primary: "#6653c8", hover: "#5140b1", ground: "#f4f2fc", surface: "#ffffff", elevated: "#ffffff",
    ink: "#29264e", muted: "#65617c", border: "#e2dff1", mint: "#eee9ff", soft: "#f4f0fc", input: "#fcfaff",
    rail: "linear-gradient(165deg,#30236c,#49318b 65%,#234775)", railText: "#f7f3ff", railMuted: "#c5bce5", railActive: "#795de0", railActiveText: "#ffffff",
    palette: ["#6654d2","#2496ac","#c28527","#9464c5","#c65b8c","#4c7cc7","#378f78"], motion: true, dark: false,
    shadow: "0 5px 20px rgb(76 49 139 / 8%)" },
  midnight: { vi: "Midnight Intelligence", en: "Midnight Intelligence", description: "dark",
    primary: "#61cfc3", hover: "#8be2d8", ground: "#0c1526", surface: "#142137", elevated: "#1a2b43",
    ink: "#e2ecf7", muted: "#a7bbd1", border: "#30435c", mint: "#173c43", soft: "#1b2c43", input: "#101d30",
    rail: "linear-gradient(175deg,#081526,#10263a)", railText: "#e7f0fb", railMuted: "#a4bad3", railActive: "#174d61", railActiveText: "#9cece4",
    palette: ["#61cfc3","#b09afa","#f0bc62","#75c6ee","#f291b2","#93b0fa","#86d4a3"], motion: true, dark: true,
    shadow: "0 6px 22px rgb(0 0 0 / 18%)" },
} as const satisfies Record<string, ThemeSpec>;
export type AdminThemeId = keyof typeof themes;
export const themeStorageKey = "graduation-admin-theme";
export const accountThemeKey = (userId?: number) => userId == null ? themeStorageKey : `${themeStorageKey}:user:${userId}`;
export function validTheme(value: unknown): AdminThemeId {
  // Preserve a known choice from the former three-theme system.
  if (value === "healthcare") return "ocean";
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(themes, value) ? value as AdminThemeId : "light";
}
export const semanticTokens = {
  "--mc-success": "#13864c", "--mc-warning": "#d9a328", "--mc-unknown": "#6a7680",
  "--mc-error": "#a52d40", "--mc-error-bg": "#fff3f4",
  "--mc-chart-positive": "#248c78", "--mc-chart-negative": "#ba617c",
};
export function themeTokens(id: AdminThemeId) {
  const t = themes[id];
  const semantics = t.dark ? { "--mc-success": "#86d4a3", "--mc-warning": "#f0bc62", "--mc-unknown": "#acbdce",
    "--mc-error": "#ff9ab0", "--mc-error-bg": "#3d2435", "--mc-chart-positive": "#61cfc3", "--mc-chart-negative": "#f291b2" } : semanticTokens;
  return {
    ...semantics, "--mc-green": t.primary, "--mc-green-dark": t.hover, "--mc-accent": t.primary,
    "--mc-ground": t.ground, "--mc-surface": t.surface, "--mc-elevated": t.elevated,
    "--mc-ink": t.ink, "--mc-muted": t.muted, "--mc-placeholder": t.muted,
    "--mc-line": t.border, "--mc-chart-grid": t.border, "--mc-chart-tooltip": t.elevated,
    "--mc-mint": t.mint, "--mc-soft": t.soft, "--mc-input": t.input, "--mc-focus": t.primary,
    "--mc-disabled-bg": t.soft, "--mc-disabled-text": t.muted, "--mc-on-primary": t.dark ? "#10232f" : "#ffffff",
    "--mc-rail-bg": t.rail, "--mc-rail-text": t.railText, "--mc-rail-muted": t.railMuted,
    "--mc-rail-active": t.railActive, "--mc-rail-active-text": t.railActiveText,
    "--mc-radius": "16px", "--mc-shadow-panel": t.shadow,
    "--mc-shadow-menu": t.dark ? "0 14px 40px rgb(0 0 0 / 40%)" : "0 12px 32px rgb(25 48 65 / 12%)",
    "--mc-area-alpha-top": id === "minimal" ? "0.10" : "0.24", "--mc-area-alpha-bottom": "0.01",
    "--mc-backdrop": "rgb(7 20 35 / 48%)", "--mc-dot-shadow": id === "minimal" ? "none" : "drop-shadow(0 2px 3px rgb(25 48 65 / 16%))",
    "--mc-kpi-surface": id === "minimal" ? t.surface : `linear-gradient(130deg,${t.surface},${t.soft})`,
    "--mc-chart-green": t.palette[0], "--mc-chart-blue": t.palette[3], "--mc-chart-teal": t.palette[0],
    "--mc-chart-purple": t.palette[1], "--mc-chart-amber": t.palette[2], "--mc-chart-rose": t.palette[4], "--mc-chart-yellow": t.palette[6],
    ...Object.fromEntries(t.palette.map((color, index) => [`--mc-chart-series-${index + 1}`, color])),
  };
}
