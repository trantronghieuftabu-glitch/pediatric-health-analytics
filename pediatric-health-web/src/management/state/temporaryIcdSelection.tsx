import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { DiseaseView } from "../analytics/diseases/diseaseApi";
import { stateRules } from "./screenState";

type Choices = Partial<Record<DiseaseView, string[]>>;
const Context = createContext<{ choices: Choices; choose: (view: DiseaseView, codes: string[]) => void } | null>(null);
const validCodes = stateRules.strings(5, 50);

/** Owned by one authenticated React workspace. No browser storage or result data. */
export function TemporaryIcdSelectionScope({ userId, children }: { userId: number; children: ReactNode }) {
  return <TemporaryIcdSelectionSession key={userId}>{children}</TemporaryIcdSelectionSession>;
}

function TemporaryIcdSelectionSession({ children }: { children: ReactNode }) {
  const [choices, setChoices] = useState<Choices>({});
  useEffect(() => {
    const clear = () => setChoices({});
    const sessionChanged = (event: StorageEvent) => { if (event.key === "sd_token" || event.key === null) clear(); };
    window.addEventListener("storage", sessionChanged);
    window.addEventListener("graduation-auth-expired", clear);
    return () => { window.removeEventListener("storage", sessionChanged); window.removeEventListener("graduation-auth-expired", clear); };
  }, []);
  return <Context.Provider value={{ choices, choose: (view, codes) => {
    if (!validCodes(codes) || codes.some(code => !code || code !== code.trim())) return;
    setChoices(previous => ({ ...previous, [view]: [...codes] }));
  } }}>{children}</Context.Provider>;
}

export function useTemporaryIcdSelection(view: DiseaseView): [string[], (codes: string[]) => void] {
  const memory = useContext(Context);
  if (!memory) throw new Error("Temporary ICD selection requires an authenticated workspace");
  return [memory.choices[view] || [], codes => memory.choose(view, codes)];
}
