import { useSavedState, useScreenMemory, useUnsavedChanges, stateRules as rules } from "../state/screenState";
import { useEffect, useRef, useState } from "react";
import { FileUp } from "lucide-react";
import { gateway, type Row } from "../network/client";
import { useRead, useTask } from "../state/resources";
import { useWords } from "../state/locale";
import {
  Field,
  ReadStatus,
  Failure,
  ConfirmAction,
} from "../interface/Elements";
import { RecordGrid, Pager } from "../interface/RecordGrid";
import { publishWorkspaceChange } from "../state/workspaceChanges";
import { useForecastJob } from "../forecasting/ForecastJob";
import { importStatus, importLabel, importValue, importTable, importError, importWarning, importFileSize } from "./importPresentation";
import "./import-reports.css";

type ImportOutcome = { changed?: boolean; incomplete?: boolean; warning?: string; result?: { changed?: boolean; incomplete?: boolean; warning?: string } };

const kinds = [
  {
    id: "predict-current",
    vi: "Dữ liệu bệnh viện",
    en: "Hospital records",
    status: "patient-data",
  },
  {
    id: "disease-codes",
    vi: "Danh mục mã bệnh",
    en: "Disease codes",
    status: "disease-codes",
  },
  {
    id: "parent-guide",
    vi: "Hướng dẫn phụ huynh",
    en: "Parent guidance",
    status: "parent-guide",
  },
  {
    id: "province-regions",
    vi: "Phân miền địa phương",
    en: "Province regions",
    status: "province-regions",
  },
];

const previewMetrics = [
  "sheet", "current_rows", "total_rows", "valid_rows", "invalid_rows",
  "added_rows", "updated_rows", "removed_rows", "dependent_rows",
  "from_period", "to_period", "unmapped_icd_rows", "unmapped_icd_percent",
  "unknown_age_rows", "unknown_province_rows", "unknown_gender_rows",
];
const catalogPageSize = 20;

function ImportMetrics({ metrics }: {
  metrics: { key: string; label: string; value: string }[];
}) {
  return <dl className="mc-import-summary">
    {metrics.map(({ key, label, value }) => <div key={key}>
      <dt>{label}</dt>
      <dd title={key === "latest_file" ? value : undefined}>{value}</dd>
    </div>)}
  </dl>;
}

export function validImportPreview(preview: Row | undefined) {
  return Boolean(
    preview &&
    typeof preview.preview_token === "string" && preview.preview_token &&
    Array.isArray(preview.missing_columns) &&
    preview.missing_columns.length === 0 &&
    Number(preview.valid_rows) > 0,
  );
}
export default function DataWorkbench() {
  const { say, language } = useWords();
  const forecast = useForecastJob();
  const screen = useScreenMemory();
  const [kindId, setKindId] = useSavedState('kind', 'predict-current', rules.oneOf(['predict-current','disease-codes','parent-guide','province-regions'])),
    [file, setFile] = useState<File>(),
    [dragging, setDragging] = useState(false),
    [multipleFiles, setMultipleFiles] = useState(false),
    [preview, setPreview] = useState<Row>(),
    [search, setSearch] = useState(""),
    [offset, setOffset] = useSavedState('offset', 0, rules.integer(0,1000000)),
    [missingOnly, setMissingOnly] = useSavedState('missing-only', false, rules.boolean),
    [confirm, setConfirm] = useState(false),
    [importing, setImporting] = useState(false),
    [outcome, setOutcome] = useState<ImportOutcome>();
  useUnsavedChanges(Boolean(file && !outcome));
  const fileRevision = useRef(0),
    fileInput = useRef<HTMLInputElement>(null),
    chooseFileButton = useRef<HTMLButtonElement>(null),
    dragDepth = useRef(0),
    command = useTask([kindId, fileRevision.current]);
  const kind = kinds.find((row) => row.id === kindId)!;
  const status = useRead(["import-status", kindId], () =>
    gateway.send<Row>(`/api/import/${kind.status}/status`),
  );
  const job = useRead("import-job", () =>
    gateway.send<{ active: boolean; job: Row | null; last_finished?: Row }>(
      "/api/import/job-status",
    ),
  );
  useEffect(() => {
    if (!job.value?.active) return;
    const timer = setTimeout(job.reload, 2000);
    return () => clearTimeout(timer);
  }, [job.value]);
  const rows = useRead(
    ["import-records", kindId, search, offset, missingOnly],
    (signal) =>
      gateway.send<{ rows: Row[]; total: number }>(`/api/import/${kindId}`, {
        query: {
          search,
          offset,
          limit: catalogPageSize,
          only_missing_group:
            kindId === "disease-codes" ? missingOnly : undefined,
        },
        signal,
      }),
    ["disease-codes", "parent-guide"].includes(kindId),
  );
  function selectFile(next?: File) {
    fileRevision.current++;
    if (fileInput.current) fileInput.current.value = "";
    setFile(next);
    setPreview(undefined);
    setOutcome(undefined);
    setMultipleFiles(false);
    command.clear();
  }
  function chooseKind(value: string) {
    selectFile();
    dragDepth.current = 0;
    setDragging(false);
    setKindId(value);
    setSearch("");
    setOffset(0);
  }
  async function inspect() {
    if (!file) return;
    const revision = fileRevision.current;
    const form = new FormData();
    form.append("file", file);
    const response = await command.perform(() =>
      gateway.send<Row>(`/api/import/${kindId}/preview`, {
        method: "POST",
        body: form,
      }),
    );
    if (response && revision === fileRevision.current)
      setPreview(response.value);
  }
  const sampleSource = Array.isArray(preview?.sample_rows)
      ? (preview.sample_rows as Row[])
      : [];
  const sample = importTable(kindId, sampleSource, true);
  const catalog = rows.value?.rows || [], catalogTable = importTable(kindId, catalog);
  const blocked = forecast.running || command.busy || importing || job.loading || Boolean(job.error) || Boolean(job.value?.active);
  const selectingLocked = command.busy || importing;
  const invalidFile = Boolean(file && !/\.xlsx$/i.test(file.name));
  const hasData = status.value?.[`has_${kind.status.replaceAll("-", "_")}`];
  const latestFile = status.value?.latest_import_file || status.value?.uploaded_file;
  const currentMetrics = status.value ? importStatus(kindId, status.value, language) : [];
  if (typeof latestFile === "string" && latestFile) {
    currentMetrics.push({ key: "latest_file", label: say("Tệp gần nhất", "Latest workbook"), value: latestFile });
  }
  const warnings = Array.isArray(preview?.warnings)
    ? preview.warnings.filter((warning): warning is string => typeof warning === "string")
    : [];
  const outcomeWarning = outcome?.warning || outcome?.result?.warning;
  const fileLabel = say("Chọn tệp Excel (.xlsx)", "Choose Excel workbook (.xlsx)");
  return (
    <div className="mc-data-workbench">
      <div className="mc-import-tabs" role="group" aria-label={say("Loại dữ liệu", "Data type")}>
        {kinds.map((row) => (
          <button
            key={row.id}
            type="button"
            aria-pressed={row.id === kindId}
            disabled={selectingLocked}
            onClick={() => chooseKind(row.id)}
          >
            {say(row.vi, row.en)}
          </button>
        ))}
      </div>
      <section className="mc-panel mc-import-surface" aria-label={say(kind.vi, kind.en)}>
        <div className="mc-import-current">
          <ReadStatus data={{ ...status, error: importError(status.error, language, "read") }}>
            {hasData === false && <p className="mc-muted">{say("Chưa có dữ liệu được nhập", "No data has been imported")}</p>}
            {currentMetrics.length > 0 && <ImportMetrics metrics={currentMetrics} />}
          </ReadStatus>
        </div>
        <Failure error={importError(job.error, language, "read")} retry={job.reload} />
        {forecast.running && <p role="status" className="mc-import-notice">
          {say("Dự báo đang chạy. Hãy chờ hoàn tất để xem trước hoặc nhập dữ liệu.", "Forecast is running. Wait for it to finish before previewing or importing data.")}
        </p>}
        {job.value?.active && (
          <p role="status" className="mc-import-notice">
            {say(
              "Đang có tác vụ nhập dữ liệu. Vui lòng chờ hoàn tất.",
              "An import job is active. Wait until it completes.",
            )}
          </p>
        )}
        <div
          className="mc-import-dropzone"
          data-dragging={dragging && !selectingLocked}
          onDragEnter={(event) => {
            if (!event.dataTransfer.types.includes("Files")) return;
            event.preventDefault();
            if (selectingLocked) return;
            dragDepth.current++;
            setDragging(true);
          }}
          onDragOver={(event) => {
            if (!event.dataTransfer.types.includes("Files")) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = selectingLocked ? "none" : "copy";
          }}
          onDragLeave={() => {
            dragDepth.current = Math.max(0, dragDepth.current - 1);
            if (dragDepth.current === 0) setDragging(false);
          }}
          onDrop={(event) => {
            const { files, types } = event.dataTransfer;
            if (!files.length && !types.includes("Files")) return;
            event.preventDefault();
            dragDepth.current = 0;
            setDragging(false);
            if (selectingLocked || !files.length) return;
            selectFile(files.length === 1 ? files[0] : undefined);
            if (files.length > 1) setMultipleFiles(true);
          }}
        >
          <FileUp size={28} strokeWidth={1.65} aria-hidden="true" />
          <div className="mc-import-dropzone-caption">
            <h2>{say("Kéo thả tệp hoặc chọn tệp", "Drag and drop or choose a file")}</h2>
            <p>{say("Định dạng Excel (.xlsx)", "Excel format (.xlsx)")}</p>
          </div>
          <input
            key={kindId}
            ref={fileInput}
            hidden
            type="file"
            aria-label={fileLabel}
            accept=".xlsx"
            disabled={selectingLocked}
            onChange={(event) => {
              const next = event.currentTarget.files?.[0];
              if (next) selectFile(next);
            }}
          />
          <button
            ref={chooseFileButton}
            type="button"
            className="mc-primary"
            disabled={selectingLocked}
            onClick={() => fileInput.current?.click()}
          >
            {say("Chọn tệp", "Choose file")}
          </button>
        </div>
        {file && <div className="mc-import-selection">
          <p className="mc-import-file-info" aria-live="polite">
            <strong title={file.name}>{file.name}</strong>
            <span>{importFileSize(file.size, language)}</span>
          </p>
          <button type="button" disabled={selectingLocked} onClick={() => {
            selectFile();
            chooseFileButton.current?.focus();
          }}>
            {say("Bỏ chọn", "Remove file")}
          </button>
        </div>}
        {invalidFile && <p role="alert" className="mc-import-notice">{say("Chỉ hỗ trợ tệp Excel .xlsx.", "Only Excel .xlsx workbooks are supported.")}</p>}
        {multipleFiles && <p role="alert" className="mc-import-notice">{say("Mỗi lần chỉ chọn một tệp Excel.", "Choose one Excel workbook at a time.")}</p>}
        <div className="mc-import-controls">
          <p className="mc-import-note">{say("Dữ liệu mới sẽ thay thế bộ dữ liệu hiện tại.", "The new data will replace the current dataset.")}</p>
          <div className="mc-import-actions">
            {screen && <button type="button" onClick={screen.reset}>{say("Đặt lại", "Reset")}</button>}
            <button
              type="button"
              disabled={!file || invalidFile || blocked}
              onClick={() => void inspect()}
            >
              {command.busy ? say("Đang kiểm tra…", "Checking…") : say("Xem trước", "Preview")}
            </button>
            <button
              type="button"
              className="mc-primary"
              disabled={!file || invalidFile || blocked || !validImportPreview(preview)}
              onClick={() => { setOutcome(undefined); setConfirm(true); }}
            >
              {importing ? say("Đang nhập dữ liệu…", "Importing…") : say("Nhập dữ liệu", "Import data")}
            </button>
          </div>
        </div>
        <Failure error={importError(command.error, language)} />
        {preview && (
          <section className="mc-import-section">
            <h2>{say("Kết quả kiểm tra tệp", "Workbook review")}</h2>
            <ImportMetrics metrics={previewMetrics.filter(key => Object.hasOwn(preview, key)).map(key => ({
              key, label: importLabel(key, language), value: importValue(preview[key], language),
            }))} />
            {warnings.length > 0 && <div className="mc-import-notice" role="status">
              <ul className="mc-import-warnings">
                {warnings.map((warning, index) => <li key={index}>{importWarning(warning, language)}</li>)}
              </ul>
            </div>}
            {Array.isArray(preview.missing_columns) &&
              preview.missing_columns.length > 0 && (
                <p role="alert" className="mc-import-notice">
                  {say("Thiếu cột", "Missing columns")}:{" "}
                  {preview.missing_columns.map((key) => importLabel(String(key), language)).join(", ")}
                </p>
              )}
            {sample.rows.length > 0 && <RecordGrid stateKey="DataWorkbench-RecordGrid-0"
              title={say("Bản xem trước", "Workbook preview")}
              exportable={false}
              records={sample.rows}
              columns={sample.keys.map((key) => ({ key, label: importLabel(key, language), render: (row) => importValue(row[key], language) }))}
            />}
          </section>
        )}
        {outcome && (
          <p role="status" className={outcomeWarning ? "mc-import-notice" : "mc-import-success"}>
            {outcomeWarning ? importWarning(outcomeWarning, language) : (outcome.changed === false || outcome.result?.changed === false
              ? say("Dữ liệu nhập trùng với dữ liệu hiện tại.", "The workbook matches the current data.")
              : say("Đã nhập dữ liệu thành công.", "Import completed successfully."))}
          </p>
        )}
        {["disease-codes", "parent-guide"].includes(kindId) && (
          <section className="mc-import-section">
            <h2>{say("Dữ liệu đã lưu", "Stored records")}</h2>
            <div className="mc-filters">
              <Field label={say("Tìm trong toàn bộ dữ liệu", "Search all stored records")}>
                <input
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setOffset(0);
                  }}
                />
              </Field>
              {kindId === "disease-codes" && (
                <label className="mc-checkbox">
                  <input
                    type="checkbox"
                    checked={missingOnly}
                    onChange={(e) => {
                      setMissingOnly(e.target.checked);
                      setOffset(0);
                    }}
                  />
                  {say("Chỉ mã chưa có nhóm bệnh", "Only codes missing a disease group")}
                </label>
              )}
            </div>
            <ReadStatus data={{ ...rows, error: importError(rows.error, language, "read") }}>
              <RecordGrid stateKey="DataWorkbench-RecordGrid-1"
                title={say("Bản ghi trên trang", "Records on this page")}
                records={catalogTable.rows}
                columns={catalogTable.keys.map((key) => ({ key, label: importLabel(key, language), render: (row) => importValue(row[key], language) }))}
              />
              {rows.value && (offset > 0 || rows.value.total > catalogPageSize) && <Pager
                label={say("Phân trang toàn bộ dữ liệu", "All stored records pagination")}
                start={offset}
                size={catalogPageSize}
                count={catalog.length}
                total={rows.value.total}
                change={setOffset}
              />}
            </ReadStatus>
          </section>
        )}
      </section>
      {confirm && (
        <ConfirmAction
          blocked={forecast.running}
          title={say("Xác nhận thay thế dữ liệu?", "Replace the current dataset?")}
          busyLabel={say("Đang nhập dữ liệu…", "Importing…")}
          dismiss={() => setConfirm(false)}
          accept={async () => {
            if (
              !file ||
              !/\.xlsx$/i.test(file.name) ||
              job.value?.active ||
              !validImportPreview(preview)
            )
              throw new Error(
                say(
                  "Tệp hoặc bản xem trước không hợp lệ.",
                  "Invalid workbook or preview.",
                ),
              );
            const form = new FormData();
            form.append("file", file);
            form.append("preview_token", String(preview!.preview_token));
            form.append("confirm_replacement", "true");
            setImporting(true);
            try {
              const response = await gateway.send<ImportOutcome>(`/api/import/${kindId}`, {
                method: "POST",
                body: form,
              });
              setOutcome(response);
              setPreview(undefined);
              status.reload();
              rows.reload();
              job.reload();
              const result = response.result ?? response;
              if (result.changed && !result.incomplete) publishWorkspaceChange({ kind: "import" });
            } catch (error) {
              throw importError(error, language);
            } finally {
              setImporting(false);
            }
          }}
        >
          <p>{file?.name}</p>
          <p>
            {say(
              "Tệp này thay thế toàn bộ dữ liệu hiện hành của mục đang chọn. Dùng tệp đầy đủ và kiểm tra số dòng bị loại bỏ trước khi xác nhận.",
              "This workbook replaces the entire dataset for the selected section. Use a complete workbook and review the rows to be removed before confirming.",
            )}
          </p>
        </ConfirmAction>
      )}
    </div>
  );
}
