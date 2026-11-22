import { useEffect, useRef, useState, type RefObject } from "react";
import { Download } from "lucide-react";
import { useWords } from "../state/locale";
import { chartSvg, svgPng, downloadBlob, type ChartSnapshot } from "./chartExport";
import { Failure } from "../interface/Elements";

export function ReportChartDownload({ root, metadata, filename }: { root: RefObject<HTMLDivElement>; metadata: ChartSnapshot; filename: string }) {
  const { say } = useWords();
  const live = useRef(true), lock = useRef(false);
  const [format, setFormat] = useState("png"), [busy, setBusy] = useState(false), [error, setError] = useState<unknown>();
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  async function exportChart() {
    if (!root.current || lock.current) return;
    lock.current = true; setBusy(true); setError(undefined);
    try {
      const svg = await chartSvg(root.current, metadata);
      const blob = format === "png" ? await svgPng(svg) : new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
      if (live.current) {
        try { downloadBlob(blob, `${filename}.${format}`); }
        catch { throw new Error(say("Trình duyệt không cho phép tải tệp. Kiểm tra quyền tải xuống và thử lại.", "The browser could not start the download. Check download permissions and retry.")); }
      }
    } catch (failure) {
      if (live.current) setError(failure instanceof Error && !(failure instanceof TypeError) ? failure : new Error(say("Không thể xuất biểu đồ. Kiểm tra kết nối tới phông chữ cục bộ và thử lại.", "Chart export failed. Check access to the local fonts and retry.")));
    } finally { lock.current = false; if (live.current) setBusy(false); }
  }
  return <div><div className="mc-chart-export">
    <select aria-label={say("Định dạng ảnh biểu đồ", "Chart image format")} value={format} onChange={(event) => setFormat(event.target.value)} disabled={busy}>
      <option value="png">PNG</option><option value="svg">SVG</option>
    </select>
    <button type="button" disabled={busy} onClick={() => void exportChart()}><Download size={16} />{busy ? say("Đang xuất ảnh…", "Exporting…") : say("Tải biểu đồ", "Download chart")}</button>
  </div><Failure error={error} /></div>;
}
