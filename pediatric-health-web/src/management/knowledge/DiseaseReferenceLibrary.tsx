import { useState } from "react";
import type { ParentDiseaseReference } from "@/lib/parentDiseaseReferences";
import { Card, ConfirmAction, Field, ReadStatus } from "../interface/Elements";
import { RecordGrid } from "../interface/RecordGrid";
import { SearchableCombobox } from "../interface/SearchableCombobox";
import { useDiseaseGroupChoices } from "../interface/useDiseaseGroupChoices";
import { gateway, type Row } from "../network/client";
import { useWords } from "../state/locale";
import { useRead } from "../state/resources";
import { useUnsavedChanges } from "../state/screenState";
import { httpsArticle } from "./referenceApi";

const root = "/api/admin/parent-disease-references";
type Group = { disease_group_id: string; disease_name: string };
type Link = ParentDiseaseReference & Row & { visible: boolean; display_order: number; version: number };
type Draft = Pick<Link, "title" | "url" | "organization" | "description" | "visible" | "display_order">;

function linkDraft(link?: Link): Draft {
  return {
    title: link?.title ?? "", url: link?.url ?? "", organization: link?.organization ?? "",
    description: link?.description ?? "", visible: link?.visible ?? false, display_order: link?.display_order ?? 0,
  };
}

function EditLink({ link, endpoint, dismiss, saved }: {
  link?: Link; endpoint: string; dismiss: () => void; saved: () => void;
}) {
  const { say } = useWords();
  const [draft, setDraft] = useState(() => linkDraft(link));
  function change<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((previous) => ({ ...previous, [key]: value }));
  }
  return <ConfirmAction title={link ? say("Sửa liên kết", "Edit link") : say("Thêm liên kết", "Add link")}
    dismiss={dismiss} accept={async () => {
      if (!httpsArticle(draft.url)) throw new Error(say("Hãy nhập URL HTTPS hợp lệ.", "Enter a valid HTTPS URL."));
      const body = { ...draft, description: draft.description?.trim() || null };
      await gateway.send(link ? `${endpoint}/${link.id}` : endpoint, link
        ? { method: "PATCH", body: { ...body, expected_version: link.version } }
        : { method: "POST", body });
      saved();
    }}>
    <div className="mc-stack">
      <Field label={say("Tiêu đề", "Title")}><input required maxLength={300} value={draft.title} onChange={(event) => change("title", event.target.value)} /></Field>
      <Field label="URL HTTPS"><input required type="url" maxLength={2048} value={draft.url} onChange={(event) => change("url", event.target.value)} /></Field>
      <Field label={say("Đơn vị phát hành", "Publisher")}><input required maxLength={200} value={draft.organization} onChange={(event) => change("organization", event.target.value)} /></Field>
      <Field label={say("Mô tả ngắn", "Short description")}><textarea maxLength={2000} value={draft.description ?? ""} onChange={(event) => change("description", event.target.value)} /></Field>
      <Field label={say("Thứ tự hiển thị", "Display order")}><input required type="number" min={0} max={10000} value={Number.isNaN(draft.display_order) ? "" : draft.display_order} onChange={(event) => change("display_order", event.target.valueAsNumber)} /></Field>
      <label className="mc-checkbox"><input type="checkbox" checked={draft.visible} onChange={(event) => change("visible", event.target.checked)} />{say("Hiển thị cho phụ huynh", "Visible to parents")}</label>
    </div>
  </ConfirmAction>;
}

export default function DiseaseReferenceLibrary() {
  const { say } = useWords();
  const [groupId, setGroupId] = useState("");
  const [editor, setEditor] = useState<{ link?: Link }>();
  const [removal, setRemoval] = useState<Link>();
  const [notice, setNotice] = useState("");
  const groups = useRead("reference-library-groups", (signal) => gateway.send<Group[]>(`${root}/groups`, { signal }));
  const choices = useDiseaseGroupChoices((groups.value ?? []).map(group => ({
    value: group.disease_group_id, label: group.disease_name,
  })), "count");
  const endpoint = `${root}/${encodeURIComponent(groupId)}`;
  const links = useRead(["reference-library-links", groupId], (signal) => gateway.send<Link[]>(endpoint, { signal }), Boolean(groupId));
  useUnsavedChanges(Boolean(editor));

  return <Card title={say("Liên kết theo nhóm bệnh", "Links by disease group")}>
    <div className="mc-stack">
      <ReadStatus data={groups}>
        {groups.value && <SearchableCombobox label={say("Nhóm bệnh", "Disease group")}
          searchLabel={say("Tìm nhóm bệnh", "Find disease group")}
          placeholder={say("Chọn nhóm bệnh", "Select a disease group")}
          options={[{ value: "", label: say("Chọn nhóm bệnh", "Select a disease group") }, ...choices]}
          value={groupId} onChange={value => { setGroupId(value); setNotice(""); }} />}
      </ReadStatus>
      {groupId && <ReadStatus data={links}>
        {links.value && <div className="mc-stack">
          <div><button type="button" className="mc-primary" onClick={() => setEditor({})}>{say("Thêm liên kết", "Add link")}</button></div>
          <RecordGrid key={groupId} stateKey="DiseaseReferenceLibrary-Links" title={say("Liên kết", "Links")} records={links.value}
            pdf={{ title: say("Tài liệu tham khảo theo nhóm bệnh", "Disease group references"),
              filters: [{ label: say("Nhóm bệnh", "Disease group"), value: choices.find(choice => choice.value === groupId)?.label ?? groupId }] }}
            columns={[
              { key: "title", label: say("Tiêu đề", "Title"), render: (row) => {
                const url = httpsArticle(row.url);
                return url ? <a href={url} target="_blank" rel="noopener noreferrer">{row.title}</a> : row.title;
              } },
              { key: "organization", label: say("Đơn vị phát hành", "Publisher") },
              { key: "visible", label: say("Hiển thị", "Visibility"), render: (row) => row.visible ? say("Đang hiển thị", "Visible") : say("Đã ẩn", "Hidden") },
              { key: "display_order", label: say("Thứ tự", "Order") },
            ]} actions={(row) => <>
              <button type="button" onClick={() => setEditor({ link: row })}>{say("Sửa", "Edit")}</button>
              <button type="button" onClick={() => setRemoval(row)}>{say("Gỡ", "Remove")}</button>
            </>} />
        </div>}
      </ReadStatus>}
      {notice && <p role="status">{notice}</p>}
    </div>
    {editor && <EditLink link={editor.link} endpoint={endpoint} dismiss={() => setEditor(undefined)} saved={() => {
      setNotice(say("Đã lưu liên kết.", "Link saved.")); links.reload();
    }} />}
    {removal && <ConfirmAction title={say("Gỡ liên kết khỏi nhóm bệnh?", "Remove the link from this disease group?")}
      dismiss={() => setRemoval(undefined)} accept={async () => {
        await gateway.send(`${endpoint}/${removal.id}`, { method: "DELETE", query: { expected_version: removal.version } });
        setNotice(say("Đã gỡ liên kết.", "Link removed.")); links.reload();
      }}><p>{removal.title}</p></ConfirmAction>}
  </Card>;
}
