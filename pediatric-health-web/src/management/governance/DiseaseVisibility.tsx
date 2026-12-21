import { useSavedState, stateRules as rules } from "../state/screenState";
import { useState } from "react";
import { gateway, type Row } from "../network/client";
import { useRead } from "../state/resources";
import { useWords } from "../state/locale";
import { useOperator } from "../security/Identity";
import { can, PARENT_DISEASE_ELIGIBILITY } from "../security/authority";
import { Card, ReadStatus, Field, ConfirmAction } from "../interface/Elements";
import { RecordGrid } from "../interface/RecordGrid";
import { ParentDisplayLimit } from "./ParentDisplayLimit";
export interface DiseasePolicy extends Row {
  disease_group_id: string;
  disease_name: string;
  enabled: boolean;
  explicit_policy: boolean;
  policy_version: number;
  reason: string | null;
}
export function decisionPayload(policy: DiseasePolicy, reason: string) {
  const text = reason.trim();
  if (reason.length > 1000 || (!policy.enabled && !text))
    throw new Error(
      "Cần lý do khi hiện lại; tối đa 1.000 ký tự / A reason is required when enabling, max 1,000 characters",
    );
  return {
    enabled: !policy.enabled,
    expected_version: policy.policy_version,
    reason: text || null,
  };
}
const endpoint = "/api/admin/weather-ai/parent-eligibility";
export default function DiseaseVisibility() {
  const { say } = useWords(),
    { operator } = useOperator();
  const [filter, setFilter] = useSavedState('visibility-filter', 'all', rules.oneOf(['all','enabled','hidden'])),
    [decision, setDecision] = useState<DiseasePolicy>(),
    [reason, setReason] = useState(""),
    [historyId, setHistoryId] = useState(""),
    [message, setMessage] = useState("");
  const data = useRead("disease-visibility", async (signal) => {
    const response = await gateway.send<{
      total: number;
      items: DiseasePolicy[];
    }>(endpoint, { signal, query: { model_family: "count_v2" } });
    if (
      !Array.isArray(response.items) ||
      response.items.length !== response.total ||
      response.items.some(
        (row) =>
          typeof row.enabled !== "boolean" ||
          !Number.isInteger(row.policy_version),
      )
    )
      throw new Error("Invalid Count policy catalog");
    return response;
  });
  const history = useRead(
    ["policy-history", historyId],
    (signal) =>
      gateway.send<{ events: Row[] }>(
        `${endpoint}/${encodeURIComponent(historyId)}/history`,
        { signal, query: { model_family: "count_v2" } },
      ),
    Boolean(historyId),
  );
  const all = data.value?.items || [],
    enabled = all.filter((row) => row.enabled).length,
    hidden = all.length - enabled;
  const rows = all.filter(
    (row) =>
      filter === "all" || (filter === "enabled" ? row.enabled : !row.enabled),
  );
  return (
    <div className="mc-stack mc-disease-visibility">
      <ParentDisplayLimit />
      <Card
        title={say("Danh mục nhóm bệnh", "Disease group directory")}
      >
        <div className="mc-tabs">
          {[
            ["all", say("Tất cả", "All"), all.length],
            ["enabled", say("Đang hiển thị", "Visible"), enabled],
            ["hidden", say("Đã ẩn", "Hidden"), hidden],
          ].map(([id, label, count]) => (
            <button
              key={id}
              aria-pressed={filter === id}
              onClick={() => setFilter(String(id))}
            >
              {label} ({count})
            </button>
          ))}
        </div>
        <p className="mc-muted">
          {say(
            "Thiếu policy được hiểu là hiển thị. Chỉ quyết định Ẩn rõ ràng mới loại nhóm khỏi Parent.",
            "Missing policy means visible. Only an explicit hide decision excludes a group.",
          )}
        </p>
        {message && <p role="status">{message}</p>}
        <ReadStatus data={data}>
          <RecordGrid stateKey="DiseaseVisibility-RecordGrid-0"
            title="Count disease policies"
            pdf={{ title: say("Nhóm bệnh cho phụ huynh", "Parent disease group visibility") }}
            records={rows}
            columns={[
              { key: "disease_group_id", label: "ID" },
              { key: "disease_name", label: say("Nhóm bệnh", "Disease") },
              {
                key: "enabled",
                label: say("Hiển thị", "Visible"),
                render: (row) =>
                  row.enabled
                    ? say("Hiển thị", "Visible")
                    : say("Đã ẩn", "Hidden"),
              },
              { key: "reason", label: say("Lý do", "Reason"), pdf: false },
            ]}
            actions={(row) => (
              <>
                <button onClick={() => setHistoryId(row.disease_group_id)}>
                  {say("Lịch sử", "History")}
                </button>
                {can(operator!, PARENT_DISEASE_ELIGIBILITY) && (
                  <button
                    onClick={() => {
                      setReason("");
                      setMessage("");
                      setDecision(row);
                    }}
                  >
                    {row.enabled
                      ? say("Ẩn", "Hide")
                      : say("Hiện lại", "Show again")}
                  </button>
                )}
              </>
            )}
          />
        </ReadStatus>
      </Card>
      {historyId && (
        <Card
          title={`${say("Lịch sử quyết định", "Decision history")} · ${historyId}`}
          tools={
            <button onClick={() => setHistoryId("")}>
              {say("Đóng", "Close")}
            </button>
          }
        >
          <ReadStatus data={history}>
            <RecordGrid stateKey="DiseaseVisibility-RecordGrid-1"
              title="Policy history"
              pdf={false}
              records={history.value?.events || []}
              columns={[
                { key: "created_at", label: say("Thời điểm", "Time") },
                {
                  key: "actor_user_id",
                  label: say("Người thực hiện", "Actor"),
                },
                { key: "old_enabled", label: say("Trước", "Before") },
                { key: "new_enabled", label: say("Sau", "After") },
                { key: "new_version", label: say("Phiên bản", "Version") },
                { key: "reason", label: say("Lý do", "Reason") },
              ]}
            />
          </ReadStatus>
        </Card>
      )}
      {decision && (
        <ConfirmAction
          title={
            decision.enabled
              ? say("Ẩn nhóm bệnh?", "Hide disease group?")
              : say("Hiện lại nhóm bệnh?", "Show disease group again?")
          }
          dismiss={() => setDecision(undefined)}
          accept={async () => {
            await gateway.send(
              `${endpoint}/${encodeURIComponent(decision.disease_group_id)}`,
              {
                method: "PATCH",
                query: { model_family: "count_v2" },
                body: decisionPayload(decision, reason),
              },
            );
            setMessage(
              decision.enabled
                ? say("Đã ẩn nhóm bệnh", "Disease group hidden")
                : say("Đã hiện lại nhóm bệnh", "Disease group visible"),
            );
            data.reload();
            if (historyId === decision.disease_group_id) history.reload();
          }}
        >
          <strong>{decision.disease_name}</strong>
          <p>
            {decision.enabled
              ? say(
                  "Nhóm bệnh này sẽ không xuất hiện trong kết quả dành cho phụ huynh. Bạn có thể hiện lại sau.",
                  "This group will be excluded from Parent results. You can show it again later.",
                )
              : say(
                  "Nhóm bệnh sẽ được phép xuất hiện trong kết quả Parent.",
                  "This group will be eligible for Parent results.",
                )}
          </p>
          <Field
            label={
              decision.enabled
                ? say("Lý do (không bắt buộc)", "Reason (optional)")
                : say("Lý do", "Reason")
            }
          >
            <textarea
              maxLength={1000}
              required={!decision.enabled}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={say(
                "Nhập lý do nếu muốn…",
                "Enter a reason if desired…",
              )}
            />
          </Field>
        </ConfirmAction>
      )}
    </div>
  );
}
