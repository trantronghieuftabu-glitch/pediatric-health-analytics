import { createContext, useContext, useEffect, useRef, useState, type Context, type ReactNode } from "react";
import { CircleAlert, CircleCheck, Clock, LoaderCircle, PlayCircle, RefreshCw, RotateCcw, TriangleAlert } from "lucide-react";
import { ConfirmAction } from "../interface/Elements";
import { refreshActivity } from "../personal/activity";
import { useWords } from "../state/locale";
import { useRead } from "../state/resources";
import { publishWorkspaceChange } from "../state/workspaceChanges";
import { useScreenMemory } from "../state/screenState";
import { PdfWorkspaceButton } from "../reporting/PdfExport";
import { readForecastDataStatus, readForecastJob, runForecast, type ForecastDataStatus } from "./forecastApi";

type ForecastJobState = {
  running: boolean;
  jobStatus?: "idle" | "running" | "completed" | "failed";
  owned: boolean;
  completedId?: string;
  start: () => Promise<void>;
};

// Keep a single Context identity if a dev server/HMR graph evaluates this module twice.
const FORECAST_JOB_CONTEXT_KEY = Symbol.for("pediatric-health.ForecastJobContext");
const globalContexts = globalThis as Record<symbol, unknown>;
const ForecastJobContext = (globalContexts[FORECAST_JOB_CONTEXT_KEY] ??=
  createContext<ForecastJobState | null>(null)) as Context<ForecastJobState | null>;

export function ForecastJobScope({ userId, watch, children }: { userId: number; watch: boolean; children: ReactNode }) {
  const [job, setJob] = useState<Awaited<ReturnType<typeof readForecastJob>>>();
  const [accepting, setAccepting] = useState(false);
  const [completedId, setCompletedId] = useState<string>();
  const revision = useRef(0);
  const submitting = useRef(false);
  const lastCompletion = useRef<string>();
  const runningId = useRef<string>();
  const monitoring = watch || job?.status === "running";

  useEffect(() => {
    if (!monitoring) return;
    const controller = new AbortController();
    let checking = false;
    let timer: ReturnType<typeof setTimeout>;

    async function poll() {
      if (checking || controller.signal.aborted) return;
      clearTimeout(timer);
      checking = true;
      const observedRevision = revision.current;
      let interval = 4000;
      try {
        const status = await readForecastJob(controller.signal);
        if (controller.signal.aborted || observedRevision !== revision.current || submitting.current) return;
        setJob(status);
        if (status.status === "running") {
          interval = 1500;
          runningId.current = status.id;
        }
        if (status.status === "completed" && status.id !== lastCompletion.current) {
          lastCompletion.current = status.id;
          setCompletedId(status.id);
          if (status.id && status.id === runningId.current) {
            runningId.current = undefined;
            publishWorkspaceChange({ kind: "forecast" }, false);
          }
          if (status.owned) refreshActivity(userId);
        }
      } catch {
        // A failed poll must not turn an accepted job into a failed job.
      } finally {
        checking = false;
        if (!controller.signal.aborted) timer = setTimeout(poll, interval);
      }
    }
    void poll();
    window.addEventListener("focus", poll);
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener("focus", poll);
    };
  }, [userId, monitoring]);

  async function start() {
    if (submitting.current) return;
    submitting.current = true;
    setAccepting(true);
    revision.current++;
    try {
      const accepted = await runForecast();
      runningId.current = accepted.id;
      setJob(accepted);
    } finally {
      submitting.current = false;
      setAccepting(false);
    }
  }

  return <ForecastJobContext.Provider value={{
    running: accepting || job?.status === "running", jobStatus: job?.status,
    owned: job?.owned === true, completedId, start,
  }}>{children}</ForecastJobContext.Provider>;
}

export function useForecastJob(): ForecastJobState {
  const value = useContext(ForecastJobContext);
  if (!value) throw new Error("ForecastJobContext is unavailable outside ForecastJobScope.");
  return value;
}

export function useForecastDataStatus(enabled = true) {
  const { completedId } = useForecastJob();
  return useRead(["forecast-data-status", completedId], readForecastDataStatus, enabled);
}

const formatForecastMonth = (period: string) => `${period.slice(5)}/${period.slice(0, 4)}`;

export function ForecastToolbar({ data, run, refresh, children }: {
  data: ReturnType<typeof useForecastDataStatus>;
  run?: () => void;
  refresh: () => void;
  children?: ReactNode;
}) {
  const { say } = useWords();
  const { running } = useForecastJob();
  const screen = useScreenMemory();
  return <section className="mc-panel mc-forecast-toolbar" aria-label={say("Thanh công cụ", "Toolbar")}>
    <div className="mc-forecast-toolbar-controls">
      {run && <button type="button" className="mc-primary" disabled={running || !data.value?.next_forecast_period} onClick={run}>
        {running ? <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden /> : <PlayCircle aria-hidden />}
        {running ? say("Đang dự đoán…", "Forecast running…") : say("Chạy dự đoán", "Run forecast")}
      </button>}
      <div className="mc-forecast-toolbar-end">
        {children}
        <div className="mc-forecast-toolbar-actions">
          {screen && <button type="button" onClick={screen.reset}>
            <RotateCcw aria-hidden />{say("Đặt lại mặc định", "Reset defaults")}
          </button>}
          <button type="button" onClick={refresh}>
            <RefreshCw aria-hidden />{say("Làm mới", "Refresh")}
          </button>
          <PdfWorkspaceButton inline />
        </div>
      </div>
    </div>
    {run && <>
      <ForecastStatusRow data={data} />
      {data.value && <ForecastSourceWarning data={data.value} />}
    </>}
  </section>;
}

function ForecastStatusRow({ data }: { data: ReturnType<typeof useForecastDataStatus> }) {
  const { say } = useWords();
  const { running, jobStatus, owned } = useForecastJob();
  const { status, latest_source_period: latest, next_forecast_period: next } = data.value ?? {};
  const [Icon, message, tone] = (() => {
    if (running) return [LoaderCircle, say("Đang dự đoán. Bạn có thể tiếp tục sử dụng hệ thống.", "Forecast is running. You can keep using the system."), "pending"] as const;
    if (owned && jobStatus === "failed") return [CircleAlert, say("Dự đoán không hoàn tất. Vui lòng thử lại.", "Forecast did not complete. Try again."), "error"] as const;
    if (data.error) return [CircleAlert, say("Không tải được trạng thái dự đoán.", "Could not load forecast status."), "error"] as const;
    if (data.loading) return [LoaderCircle, say("Đang tải trạng thái dự đoán…", "Loading forecast status…"), "pending"] as const;
    if (!latest || !next) return [Clock, say("Chưa có dữ liệu lượt khám để dự đoán.", "No encounter data is available for forecasting."), "neutral"] as const;
    if (status === "stale") return [TriangleAlert, say("Dữ liệu đã thay đổi. Cần chạy lại dự đoán.", "The data changed. Run the forecast again."), "warning"] as const;
    if (status === "unverified") return [TriangleAlert, say("Chưa xác minh được nguồn của kết quả dự đoán.", "The forecast source could not be verified."), "warning"] as const;
    if (status === "current") return [CircleCheck, say("Dự đoán đã hoàn thành", "Forecast completed"), "success"] as const;
    return [Clock, say("Chưa có kết quả dự đoán", "No forecast results yet"), "neutral"] as const;
  })();
  return <div className="mc-forecast-toolbar-status" role="status">
    <span className="mc-forecast-toolbar-message" data-tone={tone}>
      <Icon className={tone === "pending" ? "animate-spin motion-reduce:animate-none" : undefined} aria-hidden />
      {message}
    </span>
    <span className="mc-forecast-toolbar-months">
      <span>{say("Dữ liệu đến", "Data through")}: <strong>{latest ? formatForecastMonth(latest) : "—"}</strong></span>
      <span aria-hidden="true">→</span>
      <span>{say("Kỳ dự đoán", "Forecast period")}: <strong>{next ? formatForecastMonth(next) : "—"}</strong></span>
    </span>
  </div>;
}

function ForecastSourceWarning({ data }: { data: ForecastDataStatus }) {
  const { say } = useWords();
  const missing = data.source_missing_periods?.map(formatForecastMonth).join(", ");
  if (missing) return <p className="mc-muted" role="status">
    {say(`Chưa có số liệu cho các tháng cần thiết (${missing}). Hãy kiểm tra bộ dữ liệu đã nhập.`,
      `Required months are missing (${missing}). Check the imported dataset.`)}
  </p>;
  if (!data.source_coverage_warning) return null;
  return <p className="mc-muted" role="status">
    {say("Tháng cuối có ít lượt khám hơn hẳn các tháng trước. Hãy kiểm tra xem dữ liệu đã được nhập đủ chưa.",
      "The latest month has substantially fewer visits than earlier months. Check whether the import is complete.")}
  </p>;
}

export function ForecastRunConfirmation({ data, dismiss }: { data: ForecastDataStatus; dismiss: () => void }) {
  const { running, start } = useForecastJob();
  const { say } = useWords();
  const { latest_source_period: latest, next_forecast_period: next } = data;
  return <ConfirmAction
    title={say("Chạy dự đoán tháng tiếp theo?", "Run forecast for the next month?")}
    busyLabel={say("Đang dự đoán…", "Forecast running…")}
    blocked={running || !data.next_forecast_period}
    dismiss={dismiss}
    accept={start}
  >
    <p>{latest && next
      ? say(`Dữ liệu thực tế đến tháng ${formatForecastMonth(latest)}. Hệ thống sẽ dự đoán tháng ${formatForecastMonth(next)}.`,
        `Actual data through ${formatForecastMonth(latest)}. The system will forecast ${formatForecastMonth(next)}.`)
      : say("Chưa có dữ liệu lượt khám để dự đoán.", "No encounter data is available for forecasting.")}</p>
    <ForecastSourceWarning data={data} />
  </ConfirmAction>;
}
