import { useState } from "react";
import { gateway } from "../network/client";
import { useWords } from "../state/locale";
import { useRead, useTask } from "../state/resources";
import { Card, Failure, Field, ReadStatus } from "../interface/Elements";

const endpoint = "/api/admin/weather-ai/parent-eligibility/display-settings";
type Settings = { max_groups: number; version: number };

function LimitForm({ settings, reload }: { settings: Settings; reload: () => void }) {
  const { say } = useWords();
  const [limit, setLimit] = useState(settings.max_groups);
  const [saved, setSaved] = useState(settings);
  const task = useTask();
  const [notice, setNotice] = useState("");
  return <form className="mc-stack" onSubmit={async (event) => {
    event.preventDefault();
    setNotice("");
    const result = await task.perform(() => gateway.send<Settings>(endpoint, {
      method: "PATCH", body: { max_groups: limit, expected_version: saved.version },
    }));
    if (result) {
      setSaved(result.value);
      setNotice(say("Đã lưu cấu hình.", "Display limit saved."));
    }
  }}>
    <p className="mc-muted">{say("Áp dụng cho mọi lượt dự báo mới của phụ huynh. Nếu có ít nhóm đủ điều kiện hơn, chỉ hiển thị các nhóm đó.",
      "Applies to new Parent forecasts. If fewer groups are eligible, only those groups appear.")}</p>
    <div className="mc-filters">
      <Field label={say("Số nhóm bệnh tối đa hiển thị", "Maximum disease groups to show")}>
        <select value={limit} disabled={task.busy} onChange={(event) => { setLimit(Number(event.target.value)); setNotice(""); }}>
          {[3, 5, 8, 10].map((value) => <option key={value} value={value}>{value}</option>)}
        </select>
      </Field>
      <button className="mc-primary" type="submit" disabled={task.busy || limit === saved.max_groups}>
        {say("Lưu giới hạn", "Save limit")}
      </button>
    </div>
    <Failure error={task.error} retry={reload} />
    {notice && <p role="status">{notice}</p>}
  </form>;
}

export function ParentDisplayLimit() {
  const { say } = useWords();
  const data = useRead("parent-display-limit", (signal) => gateway.send<Settings>(endpoint, { signal }));
  return <Card title={say("Giới hạn kết quả cho phụ huynh", "Parent result limit")}>
    <ReadStatus data={data}>
      {data.value && <LimitForm key={data.value.version} settings={data.value} reload={data.reload} />}
    </ReadStatus>
  </Card>;
}
