import type { Row } from "../network/client";
import { useWords } from "../state/locale";
import { Field } from "../interface/Elements";
import { chartLimits } from "../interface/chartPolicy";
export function PeriodChoice({
  records,
  value,
  change,
  all = true,
}: {
  records: Row[];
  value: string;
  change: (value: string) => void;
  all?: boolean;
}) {
  const { say } = useWords();
  return (
    <Field label={say("Kỳ dữ liệu", "Observation period")}>
      <select value={value} onChange={(event) => change(event.target.value)}>
        {all && <option value="">{say("Tất cả kỳ", "All periods")}</option>}
        {records.map((record) => (
          <option key={String(record.period)} value={String(record.period)}>
            {String(record.period)}
          </option>
        ))}
      </select>
    </Field>
  );
}
export function TopChoice({
  value,
  change,
  label,
  disabled,
}: {
  value: number;
  change: (value: number) => void;
  label?: string;
  disabled?: boolean;
}) {
  const { say } = useWords();
  return (
    <Field label={label ?? say("Số nhóm hiển thị", "Displayed disease groups")}>
      <select
        value={value}
        disabled={disabled}
        onChange={(event) => change(Number(event.target.value))}
      >
        {chartLimits.map((value) => (
          <option key={value} value={value}>
            Top {value}
          </option>
        ))}
      </select>
    </Field>
  );
}
export const groupColumns = [
  { key: "disease_group", label: "Nhóm bệnh / Disease group" },
  { key: "case_count", label: "Lượt bệnh viện / Encounters" },
];
