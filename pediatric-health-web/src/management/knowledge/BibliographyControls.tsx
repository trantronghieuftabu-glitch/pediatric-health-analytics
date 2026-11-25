import { useState } from "react";
import { Pause, Play, History, RefreshCw } from "lucide-react";
import { gateway, type Row } from "../network/client";
import { useRead } from "../state/resources";
import { useWords } from "../state/locale";
import { useOperator } from "../security/Identity";
import { Card, ConfirmAction, ReadStatus } from "../interface/Elements";
import { topicRoot, type ReferenceTopic } from "./referenceApi";
import "./bibliography.css";
import { bibliographyTime } from "./bibliographyPresentation";

export function GlobalBibliographyControl({ changed }: { changed: () => void }) {
  const { say, language } = useWords(), { operator } = useOperator();
  const state = useRead("bibliography-global", signal => gateway.send<{paused:boolean;version:number}>(topicRoot+"/settings",{signal}));
  const [confirm,setConfirm] = useState(false), [message,setMessage] = useState(""), [history,setHistory] = useState(false);
  const events = useRead(["bibliography-control-history",state.value?.version],signal=>gateway.send<{events:Row[]}>(topicRoot+"/settings/history",{signal}),history && operator?.role==="admin");
  return <Card title={say("Hiển thị tài liệu theo Topic", "Topic reference visibility")}>
    <ReadStatus data={state}>{state.value && <div className="mc-bibliography-controls">
      <p>{state.value.paused ? say("Đang tạm ẩn tài liệu theo Topic cho phụ huynh. Trạng thái riêng của Topic và tài liệu được giữ nguyên.","Topic references are paused for parents. Individual topic and document settings are preserved.") : say("Tài liệu đủ điều kiện được hiển thị theo cài đặt riêng của từng Topic và tài liệu.","Eligible references appear subject to individual topic and document settings.")}</p>
      {operator?.role==="admin" && <div className="mc-bibliography-actions">
        <button type="button" onClick={()=>setConfirm(true)}>{state.value.paused?<Play size={16}/>:<Pause size={16}/>} {state.value.paused?say("Hiện lại theo cấu hình","Resume configured visibility"):say("Tạm ẩn toàn bộ","Pause all Parent references")}</button>
        <button type="button" aria-expanded={history} onClick={()=>setHistory(!history)}><History size={16}/>{say("Nhật ký", "History")}</button>
        <button type="button" onClick={()=>{setMessage("");state.reload();}}><RefreshCw size={16}/>{say("Làm mới trạng thái","Refresh state")}</button>
      </div>}
    </div>}</ReadStatus>
    {message && <p role="status">{message}</p>}
    {history && <ReadStatus data={events}><ul className="mc-bibliography-history">{events.value?.events.filter(event=>event.action==="GLOBAL_PAUSE").slice(0,10).map(event=><li key={String(event.id)}>{(event.after as Row).paused?say("Tạm ẩn","Paused"):say("Khôi phục","Resumed")} · {say("Người thực hiện","Actor")} #{String(event.actor_id)} · {bibliographyTime(event.created_at,language)}</li>)}</ul></ReadStatus>}
    {confirm && state.value && <ConfirmAction title={state.value.paused?say("Hiện lại nguồn đọc thêm?","Resume Parent references?"):say("Tạm ẩn toàn bộ tài liệu?","Pause all Parent references?")} dismiss={()=>setConfirm(false)} accept={async()=>{
      const paused=!state.value!.paused;
      await gateway.send(topicRoot+"/settings",{method:"PATCH",body:{paused,expected_version:state.value!.version}});
      setMessage(paused?say("Đã tạm ẩn tài liệu theo Topic với phụ huynh.","Topic references are now paused for parents."):say("Đã khôi phục hiển thị theo cấu hình riêng.","Individual visibility settings are active again."));
      state.reload();changed();
    }}><p>{say("Thao tác này không xóa tài liệu và không thay đổi cấu hình riêng của topic hoặc nguồn.","This does not delete references or change individual settings.")}</p></ConfirmAction>}
  </Card>;
}

export function TopicPublicationControl({ topic, changed }: { topic: ReferenceTopic; changed: () => void }) {
  const {say}=useWords();const [confirm,setConfirm]=useState(false);
  return <div className="mc-bibliography-topic-controls">
    <div><strong>{!topic.bibliography_ready?say("Cần cập nhật cấu trúc tài liệu","Bibliography upgrade required"):topic.enabled?say("Topic đang bật","Topic enabled"):say("Topic đang tắt","Topic disabled")}</strong><p>{say("Tài liệu đang bật / tắt", "Documents shown / hidden")}: {topic.documents_on ?? 0} / {topic.documents_off ?? 0}</p></div>
    <button type="button" onClick={changed}>{say("Làm mới topic","Refresh topic")}</button>
    <button type="button" disabled={topic.archived || !topic.bibliography_ready} onClick={()=>setConfirm(true)}>{topic.enabled?say("Tắt topic","Disable topic"):say("Bật topic","Enable topic")}</button>
    {confirm && <ConfirmAction title={topic.enabled?say("Tắt hiển thị topic?","Disable this topic?"):say("Bật hiển thị topic?","Enable this topic?")} dismiss={()=>setConfirm(false)} accept={async()=>{
      await gateway.send(`${topicRoot}/${topic.id}/visibility`,{method:"PATCH",body:{enabled:!topic.enabled,expected_version:topic.visibility_version}});changed();
    }}><p>{topic.title || topic.disease_name}</p><p>{say("Giữ nguyên trạng thái của từng tài liệu. Chỉ các nguồn đủ điều kiện mới được hiển thị.","Individual document states stay unchanged. Only eligible references can appear.")}</p></ConfirmAction>}
  </div>;
}

