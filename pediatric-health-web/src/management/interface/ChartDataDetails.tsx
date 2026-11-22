import { useId, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { useWords } from "../state/locale";
import { useSavedState, stateRules as rules } from "../state/screenState";
import "./chart-data-details.css";

/** Local disclosure only: retain table controls after the first reveal. */
export function ChartDataDetails({ title, children, stateKey }: { title: string; children: ReactNode; stateKey?: string }) {
  const { say } = useWords();
  const contentId = useId();
  const [expanded, setExpanded] = useSavedState(`details:${stateKey || title}`, false, rules.boolean);
  const [visited, setVisited] = useState(expanded);
  const action = expanded ? say("Thu gọn số liệu", "Hide data") : say("Xem số liệu", "View data");
  return <div className="mc-chart-data">
    <button type="button" className="mc-chart-data-toggle" aria-expanded={expanded}
      aria-controls={contentId} aria-label={`${action} · ${title}`}
      onClick={() => { setVisited(true); setExpanded(!expanded); }}>
      <ChevronRight size={16} aria-hidden="true" />{action}
    </button>
    <div id={contentId} hidden={!expanded}>
      {visited && children}
    </div>
  </div>;
}
