import { useEffect, useId, useRef, useState } from "react";
import { Palette, Check, X } from "lucide-react";
import { useAdminTheme } from "./AdminTheme";
import { themes, type AdminThemeId, type ThemeSpec } from "./themes";
import { useWords } from "../state/locale";

function ThemePreview({ theme }: { theme: ThemeSpec }) {
  return <span className="mc-theme-preview" style={{ background: theme.ground }} aria-hidden="true">
    <span className="mc-theme-preview-rail" style={{ background: theme.rail }}>
      <i style={{ background: theme.railActive }} /><i /><i /><i />
    </span>
    <span className="mc-theme-preview-content">
      <span className="mc-theme-preview-header" style={{ background: theme.surface }} />
      <span className="mc-theme-preview-kpis">{theme.palette.slice(0,3).map(color => <i key={color} style={{ background: theme.surface, borderBottomColor: color }} />)}</span>
      <span className="mc-theme-preview-chart" style={{ background: theme.surface }}>
        <svg viewBox="0 0 120 38"><path d="M0 34 L13 28 L24 29 L36 14 L48 21 L62 6 L74 19 L86 10 L99 16 L120 3 L120 38 L0 38Z" fill={theme.palette[0]} opacity=".15" />
          <path d="M0 34 L13 28 L24 29 L36 14 L48 21 L62 6 L74 19 L86 10 L99 16 L120 3" stroke={theme.palette[0]} fill="none" strokeWidth="2" />
          <path d="M0 35 L23 31 L36 26 L48 29 L62 21 L74 25 L86 18 L99 23 L120 14" stroke={theme.palette[1]} fill="none" strokeWidth="2" />
        </svg>
      </span>
    </span>
  </span>;
}
export function ThemeSelector() {
  const { say } = useWords();
  const { id, choose, error } = useAdminTheme();
  const [opened, open] = useState(false), titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null), trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!opened) return;
    const node = dialog.current!; node.showModal(); node.querySelector<HTMLButtonElement>("button")?.focus();
    return () => { node.close(); trigger.current?.focus(); };
  }, [opened]);
  return <>
    <button type="button" className="mc-theme-trigger" ref={trigger} aria-label={say("Giao diện / Chủ đề", "Appearance / Theme")} aria-haspopup="dialog" aria-expanded={opened} onClick={() => open(true)}>
      <Palette size={19} /><span>{say("Giao diện", "Appearance")}</span>
    </button>
    {opened && <dialog className="mc-modal mc-theme-drawer" ref={dialog} aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); open(false); }}
      onClick={event => { if (event.target === event.currentTarget) { const r = event.currentTarget.getBoundingClientRect(); if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) open(false); } }}>
      <header><Palette size={21} /><h2 id={titleId}>{say("Chọn chủ đề giao diện", "Choose appearance")}</h2>
        <button type="button" aria-label={say("Đóng giao diện", "Close appearance")} onClick={() => open(false)}><X size={20} /></button>
      </header>
      <div className="mc-modal-body mc-theme-options" role="group" aria-label={say("Chọn chủ đề Admin", "Choose Admin theme")}>
        {(Object.keys(themes) as AdminThemeId[]).map(key => <button key={key} type="button" aria-pressed={id === key} onClick={() => choose(key)}>
          <ThemePreview theme={themes[key]} />
          <span className="mc-theme-option-copy"><b>{say(themes[key].vi, themes[key].en)}</b><small>{key === "light" ? say("Sáng, dễ đọc · mặc định", "Light and readable · default") : key === "ocean" ? say("Sidebar navy–teal", "Navy–teal sidebar") : key === "minimal" ? say("Sáng, tối giản, dễ đọc", "Light, minimal, readable") : key === "aurora" ? say("Indigo, violet và cyan", "Indigo, violet and cyan") : say("Nền tối, tương phản rõ", "Dark with clear contrast")}</small></span>
          <span className="mc-theme-check">{id === key && <Check size={16} />}</span>
        </button>)}
        {error && <p role="alert">{say("Đã đổi giao diện nhưng chưa lưu được trên thiết bị.", "Theme changed, but could not be saved on this device.")}</p>}
      </div>
    </dialog>}
  </>;
}
