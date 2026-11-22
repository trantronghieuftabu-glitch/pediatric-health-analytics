import {
  createContext,
  useContext,
  useState,
  useEffect,
  type ReactNode,
} from "react";
type Language = "vi" | "en";
type Preferences = Record<string, unknown>;
export function readAppearance(): Preferences {
  try {
    const value = JSON.parse(localStorage.getItem("sd_preferences") || "{}");
    return value && typeof value === "object" && !Array.isArray(value)
      ? value
      : {};
  } catch {
    return {};
  }
}
export function storeAppearance(update: Preferences) {
  localStorage.setItem(
    "sd_preferences",
    JSON.stringify({ ...readAppearance(), ...update }),
  );
  window.dispatchEvent(new Event("sd-preferences-change"));
}
const Translation = createContext({
  language: "vi" as Language,
  choose: (_language: Language) => {},
  say: (vi: string, _en: string) => vi,
});
export const useWords = () => useContext(Translation);
export function LanguageScope({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState<Language>(
    readAppearance().language === "en" ? "en" : "vi",
  );
  useEffect(() => {
    const sync = () =>
      setLanguage(readAppearance().language === "en" ? "en" : "vi");
    window.addEventListener("storage", sync);
    window.addEventListener("sd-preferences-change", sync);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener("sd-preferences-change", sync);
    };
  }, []);
  return (
    <Translation.Provider
      value={{
        language,
        choose: (next) => {
          storeAppearance({ language: next });
          setLanguage(next);
        },
        say: (vi, en) => (language === "vi" ? vi : en),
      }}
    >
      {children}
    </Translation.Provider>
  );
}
