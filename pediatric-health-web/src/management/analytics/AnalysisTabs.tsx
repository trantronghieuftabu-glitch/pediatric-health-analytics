import { useId, type KeyboardEvent, type ReactNode } from "react";
import { useSavedState, stateRules as rules } from "../state/screenState";

export function useAnalysisTab<T extends string>(tabs: readonly T[]) {
  return useSavedState("analysis-tab", tabs[0], rules.oneOf(tabs));
}

export function AnalysisTabs<T extends string>({ tabs, titles, value, change, label, children }: {
  tabs: readonly T[]; titles: Record<NoInfer<T>, string>; value: NoInfer<T>; change: (tab: NoInfer<T>) => void;
  label: string; children: ReactNode;
}) {
  const id = useId();
  const tabId = (tab: T) => `${id}-${tab}`;
  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = { ArrowRight: (index + 1) % tabs.length, ArrowLeft: (index + tabs.length - 1) % tabs.length,
      Home: 0, End: tabs.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    change(tabs[next]);
    document.getElementById(tabId(tabs[next]))?.focus();
  }
  return <>
    <div className="mc-analysis-tabs" role="tablist" aria-label={label}>
      {tabs.map((tab, index) => <button key={tab} type="button" role="tab" id={tabId(tab)}
        aria-selected={tab === value} aria-controls={`${tabId(tab)}-panel`}
        tabIndex={tab === value ? 0 : -1} onClick={() => change(tab)}
        onKeyDown={event => navigate(event, index)}>{titles[tab]}</button>)}
    </div>
    {tabs.map(tab => <div key={tab} className="mc-analysis-tabpanel" role="tabpanel" hidden={tab !== value}
      id={`${tabId(tab)}-panel`} aria-labelledby={tabId(tab)} tabIndex={0}>{tab === value && children}</div>)}
  </>;
}
