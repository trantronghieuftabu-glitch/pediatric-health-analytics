import { useSavedState, stateRules as rules } from "../state/screenState";
import { useRef, useState } from "react";
import { useUnsavedChanges } from "../state/screenState";
import { gateway, type Row } from "../network/client";
import { useRead, useTask } from "../state/resources";
import { useWords } from "../state/locale";
import {
  Card,
  Field,
  ReadStatus,
  ConfirmAction,
  Failure,
} from "../interface/Elements";
import { RecordGrid, Pager } from "../interface/RecordGrid";
import { GlobalBibliographyControl, TopicPublicationControl, ManualLinkDialog } from "./BibliographyControls";
import { bibliographyReason } from "./bibliographyPresentation";
import {
  topicRoot,
  topicList,
  topicById,
  referenceOptions,
  httpsArticle,
  type ReferenceTopic,
  type Document,
} from "./referenceApi";
export default function ReferenceDesk() {
  const { say, language } = useWords();
  const [search, setSearch] = useSavedState('topic-search', '', rules.text(200)),
    [includeArchived, setIncludeArchived] = useSavedState('archived', false, rules.boolean),
    [offset, setOffset] = useSavedState('topic-offset', 0, rules.integer(0,1000000)),
    [selected, setSelected] = useSavedState('selected-topic', 0, rules.integer(0,2147483647)),
    [edit, setEdit] = useState<{ topic?: ReferenceTopic }>(),
    [disease, setDisease] = useState(""),
    [factorIndex, setFactorIndex] = useState(0),
    [factorValue, setFactorValue] = useState(""),
    [title, setTitle] = useState(""),
    [note, setNote] = useState(""),
    [archived, setArchived] = useState(false),
    [keyword, setKeyword] = useState(""),
    [providerSelection, setProviderSelection] = useState<string[]>(),
    [candidates, setCandidates] = useState<Document[]>([]),
    [manualTopic,setManualTopic] = useState<ReferenceTopic>(),
    [notice,setNotice] = useState(""),
    [diagnostics, setDiagnostics] = useState<Row[]>([]),
    [confirmation, setConfirmation] = useState<{
      document: Document;
      action: "add" | "visibility" | "delete";
    }>();
  const currentTopic = useRef(0);
  currentTopic.current = selected;
  const command = useTask(selected);
  useUnsavedChanges(Boolean(edit || manualTopic));
  const options = useRead("reference-selector-options", referenceOptions);
  const topics = useRead(
    ["reference-topics", search, includeArchived, offset],
    (signal) =>
      topicList(
        { search, include_archived: includeArchived, offset, limit: 20 },
        signal,
      ),
  );
  const detail = useRead(
    ["reference-detail", selected],
    (signal) => topicById(selected, signal),
    selected > 0,
  );
  const readyProviders = (detail.value?.providers || [])
    .filter((provider) => provider.enabled && provider.configured)
    .map((provider) => provider.provider_id);
  const providers = (providerSelection ?? readyProviders).filter((provider) =>
    readyProviders.includes(provider),
  );
  const factor = options.value?.explanation_factors[factorIndex];
  function openEditor(topic?: ReferenceTopic) {
    setTitle(topic?.title || "");
    setNote(topic?.note || "");
    setArchived(Boolean(topic?.archived));
    setDisease("");
    setFactorIndex(0);
    setFactorValue("");
    setEdit({ topic });
  }
  function chooseTopic(topicId: number) {
    setManualTopic(undefined);
    setConfirmation(undefined);
    currentTopic.current = topicId;
    setSelected(topicId);
    setCandidates([]);
    setDiagnostics([]);
    setKeyword("");
    setProviderSelection(undefined);
    command.clear();
  }
  async function discover(queue: boolean) {
    if (!detail.value || detail.value.archived) return;
    setCandidates([]);
    setDiagnostics([]);
    const topicId = selected;
    const result = await command.perform(async () => {
      if (!providers.length)
        throw new Error(
          say(
            "Không có provider sẵn sàng. Xem trạng thái từng provider bên dưới.",
            "No provider is ready. Review provider status below.",
          ),
        );
      const response = await gateway.send<
        Row & { documents?: Document[]; diagnostics?: Row[] }
      >(`${topicRoot}/${topicId}/${queue ? "search" : "documents/search"}`, {
        method: "POST",
        body: { provider_ids: providers, keyword },
      });
      if (queue && response.queued !== true) {
        const reason =
          response.reason || response.reason_code || response.error_code;
        throw new Error(
          reason === "ACTIVE_JOB"
            ? say(
                "Topic này đang được tìm nguồn.",
                "This topic is already being searched.",
              )
            : reason === "COOLDOWN"
              ? say(
                  "Chưa đến lần thử tiếp theo. Xem thời gian thử lại của topic.",
                  "The retry window is not open. Check this topic’s next retry time.",
                )
              : reason === "TOPIC_ARCHIVED"
                ? say(
                    "Topic đã được lưu trữ. Hãy mở lại trước khi tìm nguồn.",
                    "This topic is archived. Reopen it before searching.",
                  )
                : say(
                    "Không thể bắt đầu tìm nguồn. Vui lòng thử lại.",
                    "Unable to start discovery. Please retry.",
                  ),
        );
      }
      return response;
    });
    if (result && topicId === currentTopic.current) {
      setCandidates(result.value.documents || []);
      setDiagnostics(result.value.diagnostics || []);
      detail.reload();
    }
  }
  return (
    <div className="mc-stack mc-reference-desk">
      <GlobalBibliographyControl changed={()=>detail.reload()}/>
      {notice && <p role="status">{notice}</p>}
      <Card
        title={say("Topic tài liệu", "Document topics")}
        description={say("Tìm và chọn chủ đề để quản lý các nguồn đọc thêm liên quan.", "Find and select a topic to manage its related references.")}
        tools={
          <button
            className="mc-primary"
            disabled={!options.value}
            onClick={() => openEditor()}
          >
            {say("Thêm topic", "Create topic")}
          </button>
        }
      >
        <div className="mc-filters">
          <Field label={say("Tìm topic", "Search topics")}>
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setOffset(0);
              }}
            />
          </Field>
          <label className="mc-checkbox">
            <input
              type="checkbox"
              checked={includeArchived}
              onChange={(e) => {
                setIncludeArchived(e.target.checked);
                setOffset(0);
              }}
            />
            {say("Gồm topic đã lưu trữ", "Include archived topics")}
          </label>
        </div>
        <Failure error={options.error} retry={options.reload} />
        <ReadStatus data={topics}>
          <RecordGrid stateKey="ReferenceDesk-RecordGrid-0"
            title="Reference topics"
            records={topics.value?.items || []}
            columns={[
              { key: "title", label: say("Topic", "Topic") },
              { key: "disease_name", label: say("Nhóm bệnh", "Disease") },
              { key: "factor_key", label: say("Yếu tố", "Factor") },
              { key: "factor_value", label: say("Giá trị", "Value") },
              { key: "archived", label: say("Lưu trữ", "Archived") },
            ]}
            actions={(topic) => (
              <>
                <button onClick={() => chooseTopic(topic.id)}>
                  {say("Tài liệu", "Documents")}
                </button>
                <button onClick={() => openEditor(topic)}>
                  {say("Sửa topic", "Edit topic")}
                </button>
              </>
            )}
          />
          <Pager
            start={offset}
            count={topics.value?.items.length || 0}
            total={topics.value?.total || 0}
            change={setOffset}
          />
        </ReadStatus>
      </Card>
      {selected > 0 && (
        <ReadStatus data={detail}>
          {detail.value && (
            <Card
              title={detail.value.title || detail.value.disease_name}
              tools={
                <button onClick={() => chooseTopic(0)}>
                  {say("Đóng", "Close")}
                </button>
              }
            >
              <p className="mc-muted">{detail.value.note}</p>
              <TopicPublicationControl key={detail.value.id} topic={detail.value} changed={()=>{detail.reload();topics.reload();}}/>
              <div className="mc-bibliography-actions"><button type="button" disabled={detail.value.archived || !detail.value.bibliography_ready} onClick={()=>setManualTopic(detail.value)}>{say("Thêm nguồn bằng URL","Add reference URL")}</button></div>
              <div className="mc-provider-status">
                {detail.value.providers?.map((provider) => (
                  <span key={provider.provider_id}>
                    {provider.provider_id}:{" "}
                    {provider.enabled && provider.configured
                      ? say("Sẵn sàng", "Ready")
                      : provider.reason_code ||
                        say("Chưa sẵn sàng", "Unavailable")}
                  </span>
                ))}
              </div>
              {detail.value.discovery && (
                <dl className="mc-inline-metrics">
                  {["status", "last_run_at", "next_retry_at", "error_code"].map(
                    (key) => (
                      <div key={key}>
                        <dt>{key}</dt>
                        <dd>{String(detail.value!.discovery![key] ?? "—")}</dd>
                      </div>
                    ),
                  )}
                </dl>
              )}
              <div className="mc-filters">
                <Field label={say("Từ khóa bổ sung", "Additional keywords")}>
                  <input
                    maxLength={200}
                    value={keyword}
                    onChange={(e) => setKeyword(e.target.value)}
                  />
                </Field>
                {readyProviders.map((provider) => (
                  <label key={provider} className="mc-checkbox">
                    <input
                      type="checkbox"
                      checked={providers.includes(provider)}
                      onChange={(e) =>
                        setProviderSelection(
                          e.target.checked
                            ? [...providers, provider]
                            : providers.filter((p) => p !== provider),
                        )
                      }
                    />
                    {provider}
                  </label>
                ))}
                <button
                  disabled={command.busy || detail.value.archived}
                  onClick={() => void discover(false)}
                >
                  {say("Tìm tài liệu", "Search documents")}
                </button>
                <button
                  disabled={command.busy || detail.value.archived}
                  onClick={() => void discover(true)}
                >
                  {say("Tìm nguồn ngay", "Schedule discovery")}
                </button>
              </div>
              <Failure error={command.error} />
              {diagnostics.length > 0 && (
                <RecordGrid stateKey="ReferenceDesk-RecordGrid-1"
                  title="Provider diagnostics"
                  records={diagnostics}
                  columns={[
                    { key: "provider_id", label: "Provider" },
                    { key: "code", label: say("Kết quả", "Outcome") },
                    { key: "accepted", label: say("Đạt yêu cầu", "Accepted") },
                  ]}
                />
              )}
              {candidates.length > 0 && (
                <RecordGrid stateKey="ReferenceDesk-RecordGrid-2"
                  title="Search candidates"
                  records={candidates}
                  columns={[
                    { key: "title", label: say("Tiêu đề", "Title") },
                    { key: "provider_id", label: "Provider" },
                    { key: "publication_year", label: say("Năm", "Year") },
                  ]}
                  actions={(document) => (
                    <button
                      disabled={document.added}
                      onClick={() =>
                        setConfirmation({ document, action: "add" })
                      }
                    >
                      {document.added
                        ? say("Đã thêm", "Added")
                        : say("Thêm tài liệu", "Add document")}
                    </button>
                  )}
                />
              )}
              <RecordGrid stateKey="ReferenceDesk-RecordGrid-3"
                title="Topic documents"
                records={detail.value.documents || []}
                columns={[
                  {
                    key: "title",
                    label: say("Tài liệu", "Document"),
                    render: (document) => {
                      const url = httpsArticle(document.original_url);
                      return url ? (
                        <a href={url} target="_blank" rel="noopener noreferrer">
                          {document.title}
                        </a>
                      ) : (
                        document.title
                      );
                    },
                  },
                  { key: "provider_id", label: say("Nguồn","Source"), render: document=>document.organization || document.provider_id },
                  { key: "publication_year", label: say("Năm", "Year") },
                  { key: "visible", label: say("Hiển thị", "Visible") },
                  { key: "policy_reason_code", label: say("Điều kiện nguồn","Source eligibility"),render:document=>bibliographyReason(document.policy_reason_code,language) },
                  {
                    key: "source_id",
                    label: "Parent",
                    render: (document) =>
                      detail.value!.parent_references?.some(
                        (ref) => ref.source_id === document.source_id,
                      )
                        ? say("Được hiển thị", "Visible")
                        : say("Chưa đủ điều kiện", "Not eligible"),
                  },
                ]}
                actions={(document) => (
                  <>
                    <button
                      disabled={detail.value!.archived}
                      onClick={() =>
                        setConfirmation({ document, action: "visibility" })
                      }
                    >
                      {document.visible
                        ? say("Ẩn", "Hide")
                        : say("Hiện", "Show")}
                    </button>
                    <button
                      disabled={detail.value!.archived}
                      onClick={() =>
                        setConfirmation({ document, action: "delete" })
                      }
                    >
                      {say("Xóa khỏi topic", "Remove from topic")}
                    </button>
                  </>
                )}
              />
            </Card>
          )}
        </ReadStatus>
      )}
      {manualTopic && <ManualLinkDialog key={manualTopic.id} topic={manualTopic} close={()=>setManualTopic(undefined)} added={()=>{if(currentTopic.current!==manualTopic.id)return;setManualTopic(undefined);detail.reload();topics.reload();setNotice(say("Đã thêm nguồn tham khảo.","Reference added."));}}/>}
      {edit && (
        <ConfirmAction
          title={
            edit.topic
              ? say("Sửa topic", "Edit topic")
              : say("Tạo topic tài liệu", "Create document topic")
          }
          dismiss={() => setEdit(undefined)}
          blocked={!edit.topic && !options.value}
          accept={async () => {
            if (edit.topic)
              await gateway.send(`${topicRoot}/${edit.topic.id}`, {
                method: "PATCH",
                body: {
                  title,
                  note,
                  archived,
                  expected_version: edit.topic.version,
                },
              });
            else {
              const id = disease || options.value?.disease_groups[0]?.id;
              if (!id || !factor) throw new Error("Invalid canonical selector");
              const value = factor.values.length
                ? factorValue || factor.values[0]
                : null;
              await gateway.send(topicRoot, {
                method: "POST",
                body: {
                  disease_group_id: id,
                  factor_type: factor.type,
                  factor_key: factor.key,
                  factor_value: value,
                  title,
                  note,
                },
              });
            }
            topics.reload();
            detail.reload();
          }}
        >
          <div className="mc-form">
            {!edit.topic && (
              <>
                <Field label={say("Nhóm bệnh", "Disease group")}>
                  <select
                    value={
                      disease || options.value?.disease_groups[0]?.id || ""
                    }
                    onChange={(e) => setDisease(e.target.value)}
                  >
                    {options.value?.disease_groups.map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={say("Yếu tố", "Factor")}>
                  <select
                    value={factorIndex}
                    onChange={(e) => {
                      setFactorIndex(Number(e.target.value));
                      setFactorValue("");
                    }}
                  >
                    {options.value?.explanation_factors.map((row, i) => (
                      <option key={`${row.type}:${row.key}`} value={i}>
                        {row.label_vi}
                      </option>
                    ))}
                  </select>
                </Field>
                {factor && factor.values.length > 0 && (
                  <Field label={say("Giá trị", "Value")}>
                    <select
                      value={factorValue || factor.values[0]}
                      onChange={(e) => setFactorValue(e.target.value)}
                    >
                      {factor.values.map((value) => (
                        <option key={value}>{value}</option>
                      ))}
                    </select>
                  </Field>
                )}
              </>
            )}
            <Field label={say("Tiêu đề topic", "Topic title")}>
              <input
                maxLength={200}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </Field>
            <Field label={say("Ghi chú", "Note")}>
              <textarea
                maxLength={1000}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </Field>
            {edit.topic && (
              <label className="mc-checkbox">
                <input
                  type="checkbox"
                  checked={archived}
                  onChange={(e) => setArchived(e.target.checked)}
                />
                {say("Lưu trữ topic", "Archive topic")}
              </label>
            )}
          </div>
        </ConfirmAction>
      )}
      {confirmation && (
        <ConfirmAction
          title={say("Cập nhật tài liệu?", "Update document?")}
          dismiss={() => setConfirmation(undefined)}
          accept={async () => {
            const { document, action } = confirmation;
            const base = `${topicRoot}/${selected}/documents`;
            if (action === "add")
              await gateway.send(base, {
                method: "POST",
                body: {
                  source_id: document.source_id,
                  expected_version: document.version ?? undefined,
                },
              });
            else {
              if (!document.version)
                throw new Error("Missing document version");
              await gateway.send(`${base}/${document.source_id}`, {
                method: action === "delete" ? "DELETE" : "PATCH",
                query:
                  action === "delete"
                    ? { expected_version: document.version }
                    : undefined,
                body:
                  action === "visibility"
                    ? {
                        expected_version: document.version,
                        visible: !document.visible,
                      }
                    : undefined,
              });
            }
            if(selected===currentTopic.current){setCandidates([]);detail.reload();}
          }}
        >
          <p>{confirmation.document.title}</p>
        </ConfirmAction>
      )}
    </div>
  );
}
