import { useSavedState, useScreenMemory, useUnsavedChanges, stateRules as rules } from "../state/screenState";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { gateway, type Row } from "../network/client";
import { useRead, useTask } from "../state/resources";
import { useWords } from "../state/locale";
import {
  Card,
  Field,
  ReadStatus,
  ConfirmAction,
  Failure,
  Empty,
} from "../interface/Elements";
import { RecordGrid, Pager } from "../interface/RecordGrid";
import { SearchableCombobox } from "../interface/SearchableCombobox";
import { useDiseaseGroupChoices } from "../interface/useDiseaseGroupChoices";
import { GlobalBibliographyControl, TopicPublicationControl } from "./BibliographyControls";
import {
  bibliographyProvider, bibliographyReason, bibliographyState, bibliographyTime, diseaseGroupName, factorName,
  factorValueName, referenceError, referenceMutation, topicDocumentTotal, topicFactor,
} from "./bibliographyPresentation";
import {
  topicRoot,
  topicList,
  topicById,
  referenceOptions,
  httpsArticle,
  type ReferenceTopic,
  type ReferenceTopicSummary,
  type Document,
} from "./referenceApi";

const topicsPerPage = 20;
type DocumentFilter = "" | "with" | "without";

function ReferenceStats({ items }: { items: [string, number | null | undefined][] }) {
  const { language } = useWords();
  const formatter = new Intl.NumberFormat(language === "vi" ? "vi-VN" : "en");
  return <dl className="mc-reference-stats">{items.map(([label, value]) =>
    <div key={label}><dt>{label}</dt><dd>{value == null ? "—" : formatter.format(value)}</dd></div>
  )}</dl>;
}

function TopicDocumentsDialog({ close, children }: { close: () => void; children: ReactNode }) {
  const { say } = useWords();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const node = dialog.current!;
    node.showModal();
    return () => { node.close(); opener?.focus({ preventScroll: true }); };
  }, []);
  return <dialog className="mc-modal mc-reference-documents" ref={dialog} aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); close(); }}>
    <header>
      <h2 id={titleId}>{say("Tài liệu của chủ đề", "Topic documents")}</h2>
      <button type="button" onClick={close}>{say("Đóng", "Close")}</button>
    </header>
    <div className="mc-modal-body">{children}</div>
  </dialog>;
}

export default function ReferenceDesk() {
  const { say, language } = useWords();
  const topicRows = (items: ReferenceTopic[]) => items.map(topic => ({
    ...topic,
    topic_name: topic.title?.trim() || diseaseGroupName(topic.disease_name, language),
    factor_text: topicFactor(topic, language),
    document_count: topicDocumentTotal(topic),
    parent_count: topic.documents_visible_to_parent,
    archive_label: topic.archived ? say("Đã lưu trữ", "Archived") : say("Hoạt động", "Active"),
  }));
  const screen = useScreenMemory();
  const [search, setSearch] = useSavedState('topic-search', '', rules.text(200)),
    [includeArchived, setIncludeArchived] = useState(false),
    [factorFilter, setFactorFilter] = useSavedState("topic-factor-filter", "", rules.text(32)),
    [documentFilter, setDocumentFilter] = useState<DocumentFilter>("with"),
    [offset, setOffset] = useState(0),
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
    [diagnostics, setDiagnostics] = useState<Row[]>([]),
    [confirmation, setConfirmation] = useState<{
      document: Document;
      action: "add" | "visibility" | "delete";
    }>();
  const currentTopic = useRef(0);
  const lastSummary = useRef<{ scope: string; counts: ReferenceTopicSummary }>();
  currentTopic.current = selected;
  const command = useTask(selected);
  useUnsavedChanges(Boolean(edit));
  const options = useRead("reference-selector-options", referenceOptions);
  const diseaseChoices = useDiseaseGroupChoices(edit && !edit.topic
    ? (options.value?.disease_groups ?? []).map(row => ({
      value: row.id, label: diseaseGroupName(row.name, language), keywords: [row.name],
    })) : [], "count");
  const topics = useRead(
    ["reference-topics", search, factorFilter, documentFilter, includeArchived, offset],
    (signal) =>
      topicList(
        { search, factor_key: factorFilter, documents: documentFilter,
          include_archived: includeArchived, offset, limit: topicsPerPage },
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
  const scope = JSON.stringify([search, factorFilter, includeArchived]);
  const counts = topics.value?.summary;
  useEffect(() => {
    if (counts) lastSummary.current = { scope, counts };
  }, [scope, counts]);
  const summary = counts ?? (topics.loading && lastSummary.current?.scope === scope
    ? lastSummary.current.counts : undefined);
  const formatter = new Intl.NumberFormat(language === "vi" ? "vi-VN" : "en");
  const documentFilters: { value: DocumentFilter; label: string; count?: number }[] = [
    { value: "", label: say("Tất cả", "All"), count: summary?.total },
    { value: "with", label: say("Có tài liệu", "With documents"), count: summary?.with_documents },
    { value: "without", label: say("Chưa có tài liệu", "Without documents"), count: summary?.without_documents },
  ];
  const parentSources = new Set(detail.value?.parent_references?.map(ref => ref.source_id));
  const documentTotal = detail.value ? topicDocumentTotal(detail.value) : undefined;
  const parentTotal = detail.value?.bibliography_ready
    ? detail.value.documents_visible_to_parent ?? parentSources.size : undefined;
  const reloadReferences = () => { detail.reload(); topics.reload(); };
  useEffect(() => {
    if (topics.value && offset > 0 && offset >= topics.value.total)
      setOffset(Math.max(0, Math.floor((topics.value.total - 1) / topicsPerPage) * topicsPerPage));
  }, [offset, topics.value, setOffset]);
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
            "Chưa có nguồn sẵn sàng. Hãy kiểm tra trạng thái nguồn.",
            "No source is ready. Check the source status.",
          ),
        );
      const response = await referenceMutation(() => gateway.send<
        Row & { documents?: Document[]; diagnostics?: Row[] }
      >(`${topicRoot}/${topicId}/${queue ? "search" : "documents/search"}`, {
        method: "POST",
        body: { provider_ids: providers, keyword },
      }), language);
      if (queue && response.queued !== true) {
        const reason =
          response.reason || response.reason_code || response.error_code;
        throw new Error(
          reason === "ACTIVE_JOB"
            ? say(
                "Chủ đề này đang được tìm nguồn.",
                "This topic is already being searched.",
              )
            : reason === "COOLDOWN"
              ? say(
                  "Chưa đến lần thử tiếp theo. Hãy kiểm tra thời gian thử lại.",
                  "The retry window is not open. Check this topic’s next retry time.",
                )
              : reason === "TOPIC_ARCHIVED"
                ? say(
                    "Chủ đề đã lưu trữ. Hãy mở lại trước khi tìm nguồn.",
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
      reloadReferences();
    }
  }
  return (
    <div className="mc-stack mc-reference-desk">
      <GlobalBibliographyControl changed={reloadReferences} />
      <Card
        className="mc-reference-manager"
        title={say("Quản lý chủ đề", "Manage topics")}
        tools={
          <div className="mc-bibliography-actions">
            {screen && <button type="button" onClick={screen.reset}>{say("Đặt lại mặc định", "Reset defaults")}</button>}
            <button type="button"
            className="mc-primary"
            disabled={!options.value}
            onClick={() => openEditor()}
          >
            {say("Thêm chủ đề", "Create topic")}
          </button>
          </div>
        }
      >
        <div className="mc-filters mc-reference-filters">
          <Field label={say("Tìm chủ đề", "Search topics")}>
            <input
              value={search}
              maxLength={200}
              onChange={(e) => {
                setSearch(e.target.value);
                setOffset(0);
              }}
            />
          </Field>
          <Field label={say("Yếu tố", "Factor")}>
            <select value={factorFilter} onChange={event => { setFactorFilter(event.target.value); setOffset(0); }}>
              <option value="">{say("Tất cả yếu tố", "All factors")}</option>
              {options.value?.explanation_factors.map(item =>
                <option key={item.key} value={item.key}>{factorName(item.key, language)}</option>)}
            </select>
          </Field>
          <Field label={say("Trạng thái chủ đề", "Topic status")}>
            <select value={includeArchived ? "all" : "active"} onChange={event => {
              setIncludeArchived(event.target.value === "all");
              setOffset(0);
            }}>
              <option value="active">{say("Chỉ đang hoạt động", "Active only")}</option>
              <option value="all">{say("Gồm chủ đề đã lưu trữ", "Include archived topics")}</option>
            </select>
          </Field>
        </div>
        <div className="mc-segments mc-reference-document-filters" role="group" aria-label={say("Lọc theo tài liệu", "Filter by documents")}>
          {documentFilters.map(({ value, label, count }) => (
            <button key={value} type="button" aria-pressed={documentFilter === value} onClick={() => {
              setDocumentFilter(value);
              setOffset(0);
            }}>
              {label} ({count === undefined ? "—" : formatter.format(count)})
            </button>
          ))}
        </div>
        <Failure error={referenceError(options.error, language)} retry={options.reload} />
        <ReadStatus data={{ ...topics, error: referenceError(topics.error, language) }}>
          <RecordGrid stateKey="ReferenceDesk-RecordGrid-0"
            fixedPage
            title={say("Danh sách chủ đề", "Reference topics")}
            records={topicRows(topics.value?.items ?? [])}
            pdf={topics.value ? {
              offset, total: topics.value.total,
              filters: [
                { label: say("Tìm kiếm", "Search"), value: search || say("Tất cả", "All") },
                { label: say("Yếu tố", "Factor"), value: factorFilter ? factorName(factorFilter, language) : say("Tất cả", "All") },
                { label: say("Tài liệu", "Documents"), value: documentFilters.find(entry => entry.value === documentFilter)!.label },
                { label: say("Trạng thái", "Status"), value: includeArchived ? say("Gồm chủ đề đã lưu trữ", "Archived topics included") : say("Chỉ đang hoạt động", "Active only") },
              ],
              load: async (limit, signal) => {
                const items: ReferenceTopic[] = [];
                while (items.length < limit) {
                  const page = await topicList({ search, factor_key: factorFilter, documents: documentFilter,
                    include_archived: includeArchived, offset: items.length, limit: Math.min(100, limit - items.length) }, signal);
                  if (page.total !== topics.value?.total || !page.items.length) break;
                  items.push(...page.items);
                }
                return topicRows(items);
              },
              loadSlice: async (startOffset, limit, signal) => {
                const expectedTotal = topics.value?.total;
                const items: ReferenceTopic[] = [];
                let currentOffset = startOffset;
                while (items.length < limit) {
                  signal.throwIfAborted();
                  const page = await topicList({ search, factor_key: factorFilter, documents: documentFilter,
                    include_archived: includeArchived, offset: currentOffset, limit: Math.min(100, limit - items.length) }, signal);
                  if (page.total !== expectedTotal || !page.items.length) break;
                  const batch = page.items.slice(0, limit - items.length);
                  items.push(...batch);
                  currentOffset += batch.length;
                }
                return { rows: topicRows(items), total: expectedTotal ?? items.length, keys: items.map(item => String(item.id)) };
              },
            } : false}
            columns={[
              { key: "topic_name", label: say("Chủ đề / nhóm bệnh", "Topic / disease group"), render: topic =>
                <div className="mc-reference-identity"><strong>{topic.topic_name}</strong>
                  {topic.title?.trim() && <small>{diseaseGroupName(topic.disease_name, language)}</small>}
                </div> },
              { key: "factor_text", label: say("Yếu tố", "Factor") },
              { key: "document_count", label: say("Tài liệu liên kết", "Linked documents") },
              { key: "parent_count", label: say("Hiển thị cho phụ huynh", "Visible to parents"), render: topic =>
                <div className="mc-reference-identity">
                  <strong>{topic.parent_count ?? "—"}</strong>
                  {topic.document_count === 0 ? <small>{say("Chưa có tài liệu", "No documents yet")}</small>
                    : topic.bibliography_paused ? <small>{say("Tạm ẩn toàn bộ", "All paused")}</small>
                    : topic.archived ? <small>{say("Chủ đề đã lưu trữ", "Topic archived")}</small>
                    : topic.bibliography_ready && topic.enabled === false ? <small>{say("Đã tắt hiển thị chủ đề", "Topic visibility disabled")}</small>
                    : topic.document_count && topic.documents_off === topic.document_count
                      ? <small>{say("Tất cả tài liệu đang ẩn", "All documents hidden")}</small>
                    : topic.parent_count === 0 && <small>{say("Đang ẩn hoặc chưa đủ điều kiện", "Hidden or ineligible")}</small>}
                </div> },
              { key: "archive_label", label: say("Trạng thái", "Status") },
            ]}
            actions={(topic) => (
              <>
                <button onClick={() => chooseTopic(topic.id)}>
                  {say("Tài liệu", "Documents")}
                </button>
                <button onClick={() => openEditor(topic)}>
                  {say("Chỉnh sửa", "Edit")}
                </button>
              </>
            )}
          />
          <Pager
            start={offset}
            count={topics.value?.items.length || 0}
            total={topics.value?.total || 0}
            size={topicsPerPage}
            change={setOffset}
          />
        </ReadStatus>
      </Card>
      {selected > 0 && (
        <TopicDocumentsDialog close={() => chooseTopic(0)}>
        <ReadStatus data={{ ...detail, error: referenceError(detail.error, language) }}>
          {detail.value && (
            <div className="mc-reference-detail">
              <div className="mc-reference-identity">
                <h3>{detail.value.title?.trim() || diseaseGroupName(detail.value.disease_name, language)}</h3>
                {detail.value.title?.trim() && <p>{diseaseGroupName(detail.value.disease_name, language)}</p>}
                <p>{topicFactor(detail.value, language)}</p>
                {detail.value.note && <p>{detail.value.note}</p>}
              </div>
              <ReferenceStats items={[
                [say("Tổng tài liệu liên kết", "Total linked documents"), documentTotal],
                [say("Hiển thị cho phụ huynh", "Visible to parents"), parentTotal],
                [say("Ẩn hoặc chưa đủ điều kiện", "Hidden or ineligible"),
                  documentTotal != null && parentTotal != null ? documentTotal - parentTotal : undefined],
              ]} />
              {detail.value.bibliography_paused && <p role="status">{say("Đang tạm ẩn toàn bộ tài liệu với phụ huynh.", "All references for parents are paused.")}</p>}
              <TopicPublicationControl key={detail.value.id} topic={detail.value} changed={reloadReferences} />
              <div className="mc-provider-status">
                {detail.value.providers?.map((provider) => (
                  <span key={provider.provider_id}>
                    {bibliographyProvider(provider.provider_id, language)}:{" "}
                    {provider.enabled && provider.configured
                      ? say("Sẵn sàng", "Ready")
                      : provider.reason_code ? bibliographyState(provider.reason_code, language) :
                        say("Chưa sẵn sàng", "Unavailable")}
                  </span>
                ))}
              </div>
              {detail.value.discovery && (
                <dl className="mc-reference-stats">
                  <div><dt>{say("Trạng thái tìm nguồn", "Discovery status")}</dt>
                    <dd>{bibliographyState(detail.value.discovery.status, language)}</dd></div>
                  <div><dt>{say("Lần chạy gần nhất", "Last run")}</dt>
                    <dd>{bibliographyTime(detail.value.discovery.last_run_at, language)}</dd></div>
                  <div><dt>{say("Có thể thử lại từ", "Next retry")}</dt>
                    <dd>{bibliographyTime(detail.value.discovery.next_retry_at, language)}</dd></div>
                  {Boolean(detail.value.discovery.error_code) && <div>
                    <dt>{say("Lý do", "Reason")}</dt>
                    <dd>{bibliographyState(detail.value.discovery.error_code, language)}</dd>
                  </div>}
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
                    {bibliographyProvider(provider, language)}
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
              <Failure error={referenceError(command.error, language)} />
              {diagnostics.length > 0 && (
                <RecordGrid stateKey="ReferenceDesk-RecordGrid-1"
                  pdf={false}
                  title={say("Trạng thái tìm kiếm", "Search diagnostics")}
                  records={diagnostics}
                  columns={[
                    { key: "provider_id", label: say("Nguồn", "Source"),
                      render: row => bibliographyProvider(String(row.provider_id), language) },
                    { key: "code", label: say("Kết quả", "Outcome"),
                      render: row => bibliographyState(row.code, language) },
                    { key: "accepted", label: say("Đạt yêu cầu", "Accepted") },
                  ]}
                />
              )}
              {candidates.length > 0 && (
                <RecordGrid stateKey="ReferenceDesk-RecordGrid-2"
                  pdf={false}
                  title={say("Kết quả tìm tài liệu", "Document search results")}
                  records={candidates}
                  columns={[
                    { key: "title", label: say("Tiêu đề", "Title") },
                    { key: "provider_id", label: say("Nguồn", "Source"),
                      render: row => bibliographyProvider(row.provider_id, language) },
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
              {detail.value.documents?.length ? <RecordGrid stateKey="ReferenceDesk-RecordGrid-3"
                pdf={{ filters: [{ label: say("Chủ đề", "Topic"),
                  value: detail.value.title?.trim() || diseaseGroupName(detail.value.disease_name, language) }] }}
                title={say("Tài liệu đã liên kết", "Linked documents")}
                records={detail.value.documents || []}
                columns={[
                  {
                    key: "title",
                    label: say("Tài liệu", "Document"),
                    render: (document) => {
                      const url = httpsArticle(document.original_url);
                      const pmid = document.pmid || (document.provider_id === "PUBMED" ? document.external_id : undefined);
                      return <div className="mc-reference-identity">
                        {url ? <a href={url} target="_blank" rel="noopener noreferrer">{document.title}</a> : document.title}
                        {pmid && <small>PMID {pmid}</small>}
                        {document.doi && <small>DOI {document.doi}</small>}
                      </div>;
                    },
                  },
                  { key: "provider_id", label: say("Nguồn","Source"),
                    pdf: { value: document => [document.organization || bibliographyProvider(document.provider_id, language), document.journal].filter(Boolean).join(" · ") },
                    render: document =>
                    <div className="mc-reference-identity">{document.organization || bibliographyProvider(document.provider_id, language)}
                      {document.journal && <small>{document.journal}</small>}
                    </div> },
                  { key: "publication_year", label: say("Năm", "Year") },
                  { key: "visible", label: say("Cài đặt tài liệu", "Document setting"), render: document =>
                    document.visible ? say("Đang bật", "Enabled") : say("Đang ẩn", "Hidden") },
                  { key: "policy_reason_code", label: say("Điều kiện nguồn","Source eligibility"),render:document=>bibliographyReason(document.policy_reason_code,language) },
                  {
                    key: "source_id",
                    label: say("Đối với phụ huynh", "For parents"),
                    pdf: {
                      value: (document) =>
                        parentSources.has(document.source_id)
                          ? say("Đang hiển thị", "Visible")
                          : !document.visible || detail.value!.bibliography_paused ||
                              detail.value!.enabled === false || detail.value!.archived
                            ? say("Đang ẩn", "Hidden")
                          : document.provider_id === "MANUAL"
                          ? say("Liên kết thủ công cũ · chờ rà soát", "Legacy manual link · needs review")
                          : say("Chưa đủ điều kiện", "Not eligible"),
                    },
                    render: (document) =>
                      parentSources.has(document.source_id)
                        ? say("Đang hiển thị", "Visible")
                        : !document.visible || detail.value!.bibliography_paused ||
                            detail.value!.enabled === false || detail.value!.archived
                          ? say("Đang ẩn", "Hidden")
                        : document.provider_id === "MANUAL"
                        ? say("Liên kết thủ công cũ · chờ rà soát", "Legacy manual link · needs review")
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
                      {say("Gỡ khỏi chủ đề", "Remove from topic")}
                    </button>
                  </>
                )}
              /> : <Empty>{say("Chủ đề chưa có tài liệu liên kết.", "This topic has no linked documents.")}</Empty>}
            </div>
          )}
        </ReadStatus>
        </TopicDocumentsDialog>
      )}
      {edit && (
        <ConfirmAction
          title={
            edit.topic
              ? say("Chỉnh sửa chủ đề", "Edit topic")
              : say("Tạo chủ đề tài liệu", "Create document topic")
          }
          dismiss={() => setEdit(undefined)}
          blocked={!edit.topic && !options.value}
          accept={() => referenceMutation(async () => {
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
              if (!id || !factor) throw new Error(say("Chọn nhóm bệnh và yếu tố.", "Select a disease group and factor."));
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
            reloadReferences();
          }, language)}
        >
          <div className="mc-form">
            {edit.topic && <p className="mc-muted">
              {diseaseGroupName(edit.topic.disease_name, language)} · {topicFactor(edit.topic, language)}
            </p>}
            {!edit.topic && (
              <>
                <SearchableCombobox label={say("Nhóm bệnh", "Disease group")}
                  searchLabel={say("Tìm nhóm bệnh", "Find disease group")}
                  placeholder={say("Chọn nhóm bệnh", "Select a disease group")}
                  options={diseaseChoices} disabled={!diseaseChoices.length}
                  value={disease || options.value?.disease_groups[0]?.id || ""} onChange={setDisease} />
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
                        {factorName(row.key, language)}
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
                        <option key={value} value={value}>{factorValueName(value, language)}</option>
                      ))}
                    </select>
                  </Field>
                )}
              </>
            )}
            <Field label={say("Tiêu đề chủ đề (không bắt buộc)", "Topic title (optional)")}>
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
                {say("Lưu trữ chủ đề", "Archive topic")}
              </label>
            )}
          </div>
        </ConfirmAction>
      )}
      {confirmation && (
        <ConfirmAction
          title={say("Cập nhật tài liệu?", "Update document?")}
          dismiss={() => setConfirmation(undefined)}
          accept={() => referenceMutation(async () => {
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
                throw new Error(say("Chưa có phiên bản tài liệu. Hãy làm mới.", "The document version is unavailable. Refresh first."));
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
            if (selected === currentTopic.current) {
              setCandidates([]);
              reloadReferences();
            } else {
              topics.reload();
            }
          }, language)}
        >
          <p>{confirmation.document.title}</p>
        </ConfirmAction>
      )}
    </div>
  );
}
