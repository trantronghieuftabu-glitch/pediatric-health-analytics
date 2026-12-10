import { useId, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { useWords } from "../state/locale";
import { useSavedState, stateRules as rules } from "../state/screenState";
import "./chart-data-details.css";

/** Local disclosure only: retain table controls after the first reveal. */
export function ChartDataDetails({ title, children, stateKey, label, mountOnDemand = false, heading, summary, icon }: {
  title: string; children: ReactNode; stateKey?: string; label?: string; mountOnDemand?: boolean;
  heading?: string; summary?: ReactNode; icon?: ReactNode;
}) {
  const { say } = useWords();
  const contentId = useId();
  const [expanded, setExpanded] = useSavedState(`details:${stateKey || title}`, false, rules.boolean);
  const [visited, setVisited] = useState(expanded);
  const action = expanded ? say("Thu gọn số liệu", "Hide data") : label || say("Xem số liệu", "View data");
  const decorated = !!(icon || heading || summary);
  return <div className={`mc-chart-data${decorated ? " mc-chart-data-decorated" : ""}`}>
    <div className="mc-chart-data-heading">
      {(icon || heading || summary) && <div className="mc-chart-data-title">
        {icon && <span className="mc-chart-data-icon" aria-hidden="true">{icon}</span>}
        <div>
          {heading && <h2>{heading}</h2>}
          {summary && <p>{summary}</p>}
        </div>
      </div>}
      <button type="button" className="mc-chart-data-toggle" aria-expanded={expanded}
        aria-controls={contentId} aria-label={`${action} · ${title}`}
        onClick={() => { setVisited(true); setExpanded(!expanded); }}>
        <ChevronRight size={16} aria-hidden="true" />{action}
      </button>
    </div>
    <div id={contentId} hidden={!expanded}>
      {(mountOnDemand ? expanded : visited) && children}
    </div>
  </div>;
}
