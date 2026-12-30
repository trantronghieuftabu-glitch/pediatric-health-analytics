import { useState } from "react";
import { Pause, Play, History, RefreshCw } from "lucide-react";
import { gateway, type Row } from "../network/client";
import { useRead } from "../state/resources";
import { useWords } from "../state/locale";
import { useOperator } from "../security/Identity";
import { can } from "../security/authority";
import { ConfirmAction, ReadStatus } from "../interface/Elements";
import { topicRoot, type ReferenceTopic } from "./referenceApi";
import "./bibliography.css";
import { bibliographyTime, diseaseGroupName, referenceError, referenceMutation } from "./bibliographyPresentation";

export function GlobalBibliographyControl({ changed }: { changed: () => void }) {
  const { say, language } = useWords(), { operator } = useOperator();
  const state = useRead("bibliography-global", signal => gateway.send<{paused:boolean;version:number}>(topicRoot+"/settings",{signal}));
  const [confirm,setConfirm] = useState(false), [message,setMessage] = useState(""), [history,setHistory] = useState(false);
  const mayManage = operator !== null && can(operator, "feature.medical_references");
  const showHistory = history && mayManage && state.value !== undefined;
  const events = useRead(["bibliography-control-history",state.value?.version],signal=>gateway.send<{events:Row[]}>(topicRoot+"/settings/history",{signal}),showHistory);
  return <section className="mc-bibliography-overview" aria-label={say("Hiển thị tài liệu theo chủ đề", "Topic reference visibility")}>
    <ReadStatus data={{ ...state, error: referenceError(state.error, language) }}>{state.value && <div className="mc-bibliography-controls">
      <p>{state.value.paused ? say("Đang tạm ẩn tài liệu theo chủ đề", "Topic references are paused")
        : say("Tài liệu theo chủ đề đang hiển thị theo cấu hình", "Topic references follow visibility settings")}</p>
      {mayManage && <div className="mc-bibliography-actions">
        <button type="button" onClick={()=>setConfirm(true)} title={state.value.paused
          ? say("Hiển thị lại theo cấu hình của từng chủ đề.", "Resume visibility using each topic’s settings.")
          : say("Tạm ẩn mọi tài liệu theo chủ đề với phụ huynh.", "Pause all topic references for parents.")}>
          {state.value.paused ? <Play size={16} aria-hidden /> : <Pause size={16} aria-hidden />}
          {state.value.paused ? say("Khôi phục hiển thị", "Resume visibility") : say("Tạm ẩn với phụ huynh", "Pause for parents")}
        </button>
        <button type="button" aria-expanded={history} onClick={()=>setHistory(!history)}
          title={say("Xem các lần tạm ẩn và khôi phục.", "View pauses and resumptions.")}>
          <History size={16} aria-hidden />{say("Nhật ký hiển thị", "Visibility history")}
        </button>
        <button type="button" onClick={()=>{setMessage("");state.reload();changed();}}
          title={say("Tải lại trạng thái và số liệu hiển thị.", "Reload visibility and counts.")}>
          <RefreshCw size={16} aria-hidden />{say("Tải lại trạng thái", "Reload status")}
        </button>
      </div>}
    </div>}</ReadStatus>
    {message && <p role="status">{message}</p>}
    {showHistory && <ReadStatus data={{ ...events, error: referenceError(events.error, language) }}>
      {events.value?.events.length ? <ul className="mc-bibliography-history">{events.value.events.filter(event=>event.action==="GLOBAL_PAUSE").slice(0,10).map(event=><li key={String(event.id)}>{(event.after as Row | undefined)?.paused?say("Tạm ẩn","Paused"):say("Khôi phục","Resumed")} · {say("Người thực hiện","Actor")} #{String(event.actor_id)} · {bibliographyTime(event.created_at,language)}</li>)}</ul>
        : <p className="mc-muted">{say("Chưa có thay đổi được ghi lại.", "No changes recorded.")}</p>}
    </ReadStatus>}
    {confirm && mayManage && state.value && <ConfirmAction title={state.value.paused?say("Hiện lại nguồn đọc thêm?","Resume Parent references?"):say("Tạm ẩn toàn bộ tài liệu?","Pause all Parent references?")} dismiss={()=>setConfirm(false)} accept={async()=>{
      const paused=!state.value!.paused;
      await referenceMutation(() => gateway.send(topicRoot+"/settings",{method:"PATCH",body:{paused,expected_version:state.value!.version}}), language);
      setMessage(paused?say("Đã tạm ẩn tài liệu theo chủ đề với phụ huynh.","Topic references are now paused for parents."):say("Đã khôi phục hiển thị theo cấu hình riêng.","Individual visibility settings are active again."));
      state.reload();changed();
    }}><p>{say("Thao tác này giữ nguyên tài liệu và cấu hình riêng của từng chủ đề.","This action preserves documents and their individual topic settings.")}</p></ConfirmAction>}
  </section>;
}

export function TopicPublicationControl({ topic, changed }: { topic: ReferenceTopic; changed: () => void }) {
  const {say, language}=useWords();const [confirm,setConfirm]=useState(false);
  return <div className="mc-bibliography-topic-controls">
    <strong>{!topic.bibliography_ready?say("Cần cập nhật cấu trúc tài liệu","Bibliography upgrade required"):topic.enabled?say("Hiển thị chủ đề đang bật","Topic visibility is enabled"):say("Hiển thị chủ đề đang tắt","Topic visibility is disabled")}</strong>
    <div className="mc-bibliography-actions">
      <button type="button" onClick={changed}>{say("Làm mới chủ đề","Refresh topic")}</button>
      <button type="button" disabled={topic.archived || !topic.bibliography_ready} onClick={()=>setConfirm(true)}>{topic.enabled?say("Tắt hiển thị chủ đề","Disable topic visibility"):say("Bật hiển thị chủ đề","Enable topic visibility")}</button>
    </div>
    {confirm && <ConfirmAction title={topic.enabled?say("Tắt hiển thị chủ đề?","Disable this topic?"):say("Bật hiển thị chủ đề?","Enable this topic?")} dismiss={()=>setConfirm(false)} accept={async()=>{
      await referenceMutation(() => gateway.send(`${topicRoot}/${topic.id}/visibility`,{method:"PATCH",body:{enabled:!topic.enabled,expected_version:topic.visibility_version}}), language);changed();
    }}><p>{topic.title.trim() || diseaseGroupName(topic.disease_name, language)}</p><p>{say("Giữ nguyên trạng thái của từng tài liệu. Chỉ các nguồn đủ điều kiện mới được hiển thị.","Individual document states stay unchanged. Only eligible references can appear.")}</p></ConfirmAction>}
  </div>;
}

