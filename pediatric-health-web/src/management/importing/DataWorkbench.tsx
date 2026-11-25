import { useSavedState, stateRules as rules } from "../state/screenState";
import { useEffect, useRef, useState } from "react";
import { useUnsavedChanges } from "../state/screenState";
import { gateway, type Row } from "../network/client";
import { useRead, useTask } from "../state/resources";
import { useWords } from "../state/locale";
import {
  Card,
  Field,
  ReadStatus,
  Failure,
  ConfirmAction,
} from "../interface/Elements";
import { RecordGrid, Pager } from "../interface/RecordGrid";
import { refreshActivity } from "../personal/activity";
import { useOperator } from "../security/Identity";
import { importStatus, importLabel, importValue, importTable, importError } from "./importPresentation";
import "./import-reports.css";

type ImportOutcome = { changed?: boolean; result?: { changed?: boolean } };

const kinds = [
  {
    id: "predict-current",
    vi: "Dữ liệu bệnh viện",
    en: "Hospital records",
    status: "patient-data",
    preview: false,
  },
  {
    id: "disease-codes",
    vi: "Danh mục mã bệnh",
    en: "Disease codes",
    status: "disease-codes",
    preview: false,
  },
  {
    id: "parent-guide",
    vi: "Hướng dẫn phụ huynh",
    en: "Parent guidance",
    status: "parent-guide",
    preview: true,
  },
  {
    id: "province-regions",
    vi: "Phân miền địa phương",
    en: "Province regions",
    status: "province-regions",
    preview: true,
  },
];
export function validImportPreview(preview: Row | undefined) {
  return Boolean(
    preview &&
    Array.isArray(preview.missing_columns) &&
    preview.missing_columns.length === 0 &&
    Number(preview.valid_rows) > 0,
  );
}
export default function DataWorkbench() {
  const { say, language } = useWords();
  const { operator } = useOperator();
  const [kindId, setKindId] = useSavedState('kind', 'predict-current', rules.oneOf(['predict-current','disease-codes','parent-guide','province-regions'])),
    [file, setFile] = useState<File>(),
    [preview, setPreview] = useState<Row>(),
    [search, setSearch] = useState(""),
    [offset, setOffset] = useSavedState('offset', 0, rules.integer(0,1000000)),
    [missingOnly, setMissingOnly] = useSavedState('missing-only', false, rules.boolean),
    [confirm, setConfirm] = useState(false),
    [importing, setImporting] = useState(false),
    [outcome, setOutcome] = useState<ImportOutcome>();
  useUnsavedChanges(Boolean(file && !outcome));
  const fileRevision = useRef(0),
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
          limit: 20,
          only_missing_group:
            kindId === "disease-codes" ? missingOnly : undefined,
        },
        signal,
      }),
    ["disease-codes", "parent-guide"].includes(kindId),
  );
  function chooseKind(value: string) {
    fileRevision.current++;
    setKindId(value);
    setFile(undefined);
    setPreview(undefined);
    setOutcome(undefined);
    setSearch("");
    setOffset(0);
    command.clear();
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
  const blocked = command.busy || importing || job.loading || Boolean(job.error) || Boolean(job.value?.active);
  const invalidFile = Boolean(file && !/\.xlsx$/i.test(file.name));
  return (
    <div className="mc-stack mc-data-workbench">
      <div className="mc-tabs">
        {kinds.map((row) => (
          <button
            key={row.id}
            aria-pressed={row.id === kindId}
            disabled={command.busy || importing}
            onClick={() => chooseKind(row.id)}
          >
            {say(row.vi, row.en)}
          </button>
        ))}
      </div>
      <Card title={say(kind.vi, kind.en)}>
        <ReadStatus data={status}>
          {status.value && (
            <>
              {typeof status.value[`has_${kindId === "predict-current" ? "patient_data" : kindId.replaceAll("-", "_")}`] === "boolean" && <p className="mc-import-state">{status.value[`has_${kindId === "predict-current" ? "patient_data" : kindId.replaceAll("-", "_")}`] ? say("Đã có dữ liệu trong hệ thống", "Data is available") : say("Chưa có dữ liệu được nhập", "No data has been imported")}</p>}
              <dl className="mc-import-summary">{importStatus(kindId, status.value, language).map((metric) => <div key={metric.key}><dt>{metric.label}</dt><dd>{metric.value}</dd></div>)}</dl>
              {(status.value.latest_import_file || status.value.uploaded_file) && <p className="mc-import-file"><span>{say("Tệp gần nhất", "Latest workbook")}</span><span className="mc-file-name" title={String(status.value.latest_import_file || status.value.uploaded_file)}>{String(status.value.latest_import_file || status.value.uploaded_file)}</span></p>}
            </>
          )}
        </ReadStatus>
        <Failure error={job.error} retry={job.reload} />
        {job.value?.active && (
          <p role="status">
            {say(
              "Đang có tác vụ nhập dữ liệu. Vui lòng chờ hoàn tất.",
              "An import job is active. Wait until it completes.",
            )}
          </p>
        )}
        <div className="mc-upload-panel">
          <Field
            label={say("Workbook Excel (.xlsx)", "Excel workbook (.xlsx)")}
          >
            <input
              key={kindId}
              type="file"
              accept=".xlsx"
              disabled={command.busy || importing}
              onChange={(event) => {
                fileRevision.current++;
                setFile(event.target.files?.[0]);
                setPreview(undefined);
                setOutcome(undefined);
                command.clear();
              }}
            />
          </Field>
          {file && <p className="mc-import-file"><span>{say("Đã chọn", "Selected")}</span><span className="mc-file-name" title={file.name}>{file.name}</span></p>}
          {invalidFile && <p role="alert">{say("Chỉ hỗ trợ file Excel .xlsx.", "Only Excel .xlsx workbooks are supported.")}</p>}
          <p className="mc-upload-note">{kind.preview ? say("Xem trước cấu trúc và các dòng mẫu trước khi xác nhận nhập.", "Review the structure and sample rows before confirming import.") : say("Kiểm tra tệp Excel trước khi nhập. Loại dữ liệu này chưa hỗ trợ xem trước.", "Review the Excel file before importing. Preview is not available for this data type.")}</p>
          <div className="mc-upload-actions">
          {kind.preview && (
            <button
              disabled={!file || invalidFile || blocked}
              onClick={() => void inspect()}
            >
              {command.busy ? say("Đang kiểm tra…", "Checking…") : say("Xem trước", "Preview")}
            </button>
          )}
          <button
            className="mc-primary"
            disabled={
              !file ||
              invalidFile || blocked ||
              (kind.preview && !validImportPreview(preview))
            }
            onClick={() => { setOutcome(undefined); setConfirm(true); }}
          >
            {importing ? say("Đang nhập dữ liệu…", "Importing…") : say("Nhập dữ liệu", "Import data")}
          </button>
          </div>
        </div>
        <Failure error={importError(command.error, language)} />
        {preview && (
          <div className="mc-import-preview">
            <h3>{say("Kết quả kiểm tra tệp", "Workbook review")}</h3>
            <dl className="mc-import-summary">
              {["sheet", "total_rows", "valid_rows", "invalid_rows"].map(
                (key) => (
                  <div key={key}>
                    <dt>{importLabel(key, language)}</dt>
                    <dd>{importValue(preview[key], language)}</dd>
                  </div>
                ),
              )}
            </dl>
            {Array.isArray(preview.missing_columns) &&
              preview.missing_columns.length > 0 && (
                <p role="alert">
                  {say("Thiếu cột", "Missing columns")}:{" "}
                  {preview.missing_columns.map((key) => importLabel(String(key), language)).join(", ")}
                </p>
              )}
            <RecordGrid stateKey="DataWorkbench-RecordGrid-0"
              title="Workbook preview"
              exportable={false}
              records={sample.rows}
              columns={sample.keys.map((key) => ({ key, label: importLabel(key, language), render: (row) => importValue(row[key], language) }))}
            />
          </div>
        )}
        {outcome && (
          <p role="status" className="mc-import-success">
            {outcome.changed === false || outcome.result?.changed === false
              ? say("Dữ liệu nhập trùng với dữ liệu hiện tại.", "The workbook matches the current data.")
              : say("Đã nhập dữ liệu thành công.", "Import completed successfully.")}
          </p>
        )}
      </Card>
      {["disease-codes", "parent-guide"].includes(kindId) && (
        <Card title={say("Dữ liệu đã lưu", "Stored records")}>
          <div className="mc-filters">
            <Field
              label={say("Tìm kiếm trên Backend", "Search stored records")}
            >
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
                {say(
                  "Chỉ mã chưa có nhóm bệnh",
                  "Only codes missing a disease group",
                )}
              </label>
            )}
          </div>
          <ReadStatus data={rows}>
            <RecordGrid stateKey="DataWorkbench-RecordGrid-1"
              title="Imported catalog"
              records={catalogTable.rows}
              columns={catalogTable.keys.map((key) => ({ key, label: importLabel(key, language), render: (row) => importValue(row[key], language) }))}
            />
            <Pager
              start={offset}
              count={catalog.length}
              total={rows.value?.total || 0}
              change={setOffset}
            />
          </ReadStatus>
        </Card>
      )}
      {confirm && (
        <ConfirmAction
          title={say("Xác nhận nhập workbook?", "Confirm workbook import?")}
          dismiss={() => setConfirm(false)}
          accept={async () => {
            if (
              !file ||
              !/\.xlsx$/i.test(file.name) ||
              job.value?.active ||
              (kind.preview && !validImportPreview(preview))
            )
              throw new Error(
                say(
                  "File hoặc preview không hợp lệ.",
                  "Invalid workbook or preview.",
                ),
              );
            const form = new FormData();
            form.append("file", file);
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
            refreshActivity(operator!.id);
            } catch (error) { throw importError(error, language); }
            finally { setImporting(false); }
          }}
        >
          <p>{file?.name}</p>
          <p>
            {say(
              "Dữ liệu workbook sẽ được ghi theo quy tắc import của Backend. Không tự chạy Forecast.",
              "The workbook will be stored according to Backend import rules. Forecast is not run automatically.",
            )}
          </p>
        </ConfirmAction>
      )}
    </div>
  );
}
