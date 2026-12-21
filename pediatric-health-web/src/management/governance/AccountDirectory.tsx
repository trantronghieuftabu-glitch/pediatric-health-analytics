import { useState } from "react";
import { useUnsavedChanges } from "../state/screenState";
import { gateway, type Row } from "../network/client";
import { publishWorkspaceChange } from "../state/workspaceChanges";
import { useRead } from "../state/resources";
import { useWords } from "../state/locale";
import { can, LEGACY_PARENT_MANAGEMENT, type Operator } from "../security/authority";
import { destinations, groups } from "../application/destinations";
import { useOperator } from "../security/Identity";
import {
  Card,
  Field,
  ReadStatus,
  ConfirmAction,
  Failure,
} from "../interface/Elements";
import { RecordGrid } from "../interface/RecordGrid";
interface Grant {
  code: string;
  label: string;
  group: string;
}
type Operation = {
  type:
    "create" | "bulk" | "permissions" | "role" | "active" | "reset" | "delete";
  user?: Operator;
};
const grants = {
  create: "admin.create_user",
  bulk: "admin.create_user",
  permissions: "admin.assign_permissions",
  role: "admin.assign_permissions",
  active: "admin.toggle_user",
  reset: "admin.reset_password",
  delete: "admin.delete_user",
};
const permissionEntries = [...new Map(
  destinations.filter((page) => page[3].startsWith("feature."))
    .map(([, vi, en, code, group]) => [code, {
      code,
      vi: code === "feature.disease_analytics" ? "Phân tích bệnh cụ thể" : vi,
      en: code === "feature.disease_analytics" ? "Specific disease analysis" : en,
      group,
    }] as const),
).values(),
  { code: LEGACY_PARENT_MANAGEMENT, vi: "Quản lý nhóm bệnh và tài liệu cho phụ huynh", en: "Manage parent disease groups and references", group: 3 },
  { code: grants.create, vi: "Thêm tài khoản", en: "Create accounts", group: 4 },
  { code: grants.delete, vi: "Xóa tài khoản", en: "Delete accounts", group: 4 },
  { code: grants.active, vi: "Khóa hoặc mở khóa tài khoản", en: "Lock or unlock accounts", group: 4 },
  { code: grants.reset, vi: "Đặt lại mật khẩu", en: "Reset passwords", group: 4 },
  { code: grants.permissions, vi: "Đổi vai trò và phân quyền", en: "Change roles and permissions", group: 4 },
];
const belongsToRole = (code: string, role: string) => code.startsWith(role === "admin" ? "admin." : "feature.");
export default function AccountDirectory() {
  const { say } = useWords(),
    { operator, revalidate } = useOperator();
  const mayAssign = !!operator && can(operator, grants.permissions);
  const roleLabel = (value: string) => value === "admin" ? say("Quản trị viên", "Administrator") : say("Nhân viên", "Staff");
  const operationLabel = (type: Operation["type"], user?: Operator) => ({
    create: say("Tạo tài khoản", "Create account"), bulk: say("Tạo tài khoản hàng loạt", "Bulk account creation"),
    permissions: say("Phân quyền", "Permissions"), role: say("Đổi vai trò", "Change role"),
    active: user?.is_active ? say("Khóa tài khoản", "Lock account") : say("Mở khóa tài khoản", "Unlock account"),
    reset: say("Đặt lại mật khẩu", "Reset password"), delete: say("Xóa tài khoản", "Delete account"),
  })[type];
  const [operation, setOperation] = useState<Operation>(),
    [username, setUsername] = useState(""),
    [password, setPassword] = useState(""),
    [name, setName] = useState(""),
    [position, setPosition] = useState(""),
    [role, setRole] = useState("staff"),
    [count, setCount] = useState(1),
    [chosen, setChosen] = useState<string[]>([]),
    [sessionsId, setSessionsId] = useState(0),
    [success, setSuccess] = useState("");
  useUnsavedChanges(Boolean(operation));
  const users = useRead("directory-users", () =>
    gateway.send<(Operator & Row)[]>("/api/admin/users"),
  );
  const definitions = useRead("directory-definitions", async (signal) => {
    const [roles, permissions] = await Promise.all([
      gateway.send<{ roles: string[] }>("/api/admin/roles", { signal }),
      gateway.send<{
        permissions: Grant[];
        default_staff_permissions: string[];
      }>("/api/admin/permissions", { signal }),
    ]);
    if (
      !Array.isArray(roles.roles) ||
      !roles.roles.length ||
      roles.roles.some((value) => typeof value !== "string" || !value) ||
      !Array.isArray(permissions.permissions) ||
      !permissions.permissions.length ||
      permissions.permissions.some(
        (grant) =>
          !grant ||
          typeof grant.code !== "string" ||
          !grant.code ||
          typeof grant.label !== "string" ||
          typeof grant.group !== "string",
      ) ||
      !Array.isArray(permissions.default_staff_permissions) ||
      permissions.default_staff_permissions.some(
        (code) =>
          typeof code !== "string" ||
          !permissions.permissions.some((grant) => grant.code === code),
      )
    )
      throw new Error(
        say(
          "Danh mục vai trò và quyền chưa sẵn sàng.",
          "The roles and permissions catalog is unavailable.",
        ),
      );
    return { roles: roles.roles, ...permissions };
  });
  const sessions = useRead(
    ["directory-sessions", sessionsId],
    () => gateway.send<Row[]>(`/api/admin/users/${sessionsId}/sessions`),
    Boolean(sessionsId),
  );
  function open(type: Operation["type"], user?: Operator) {
    setOperation({ type, user });
    setUsername("");
    setPassword("");
    setName("");
    setPosition("");
    setRole(user?.role || "staff");
    setCount(1);
    setChosen(
      user
        ? user.permissions.filter((code) => belongsToRole(code, user.role))
        : mayAssign ? [...(definitions.value?.default_staff_permissions || [])] : [],
    );
    setSuccess("");
  }
  const needsCatalog =
    operation &&
    mayAssign && ["create", "bulk", "permissions", "role"].includes(operation.type);
  const pickPermissions = operation && mayAssign && ["create", "bulk", "permissions"].includes(operation.type);
  const visibleGrants = permissionEntries.filter((grant) => belongsToRole(grant.code, role) &&
    definitions.value?.permissions.some((entry) => entry.code === grant.code));
  async function execute() {
    if (!operation || !can(operator!, grants[operation.type]))
      throw new Error(say("Bạn chưa có quyền thực hiện thao tác này.", "You do not have permission for this action."));
    if (needsCatalog && !definitions.value)
      throw new Error(
        say(
          "Hãy tải lại danh mục quyền trước khi lưu.",
          "Load the permission catalog before saving.",
        ),
      );
    const type = operation.type,
      user = operation.user,
      url = `/api/admin/users/${user?.id}`;
    if (type === "create" || type === "bulk") {
      if (
        !username.trim() ||
        password.length < 6 ||
        (type === "bulk" &&
          (count < 1 ||
            count > 500 ||
            !Number.isInteger(count) ||
            !chosen.length))
      )
        throw new Error(
          say(
            "Kiểm tra tên, mật khẩu và phân quyền.",
            "Check username, password and permissions.",
          ),
        );
      if (type === "bulk") {
        const result = await gateway.send<{ created: { username: string }[] }>(
          "/api/admin/users/bulk",
          {
            method: "POST",
            body: {
              username_prefix: username.trim(),
              count,
              password,
              role,
              permissions: chosen,
              full_name_prefix: name || null,
              position: position || null,
            },
          },
        );
        setSuccess(
          say(
            `Đã tạo ${result.created.length} tài khoản.`,
            `Created ${result.created.length} accounts.`,
          ),
        );
      } else {
        await gateway.send("/api/admin/users", {
          method: "POST",
          body: {
            username: username.trim(),
            password,
            full_name: name || null,
            role,
            position: position || null,
            permissions: chosen,
          },
        });
        setSuccess(say("Đã tạo tài khoản.", "Account created."));
      }
    } else {
      if (!user) throw new Error("Missing user identity");
      if (type === "permissions")
        await gateway.send(url + "/permissions", {
          method: "PATCH",
          body: { permissions: chosen },
        });
      if (type === "role")
        await gateway.send(url + "/role", { method: "PATCH", body: { role } });
      if (type === "active")
        await gateway.send(url + "/active", {
          method: "PATCH",
          body: { is_active: !user.is_active },
        });
      if (type === "reset") {
        if (password.length < 6)
          throw new Error(
            say(
              "Mật khẩu cần ít nhất 6 ký tự.",
              "Password requires at least six characters.",
            ),
          );
        await gateway.send(url + "/reset-password", {
          method: "POST",
          body: { password },
        });
      }
      if (type === "delete") await gateway.send(url, { method: "DELETE" });
      const revalidateHere = user.id === operator!.id && (type === "permissions" || type === "role");
      publishWorkspaceChange({ kind: "access", userId: user.id }, !revalidateHere);
      if (revalidateHere) await revalidate();
      setSuccess(say("Đã lưu thay đổi.", "Changes saved."));
    }
    setPassword("");
    users.reload();
  }
  return (
    <div className="mc-stack mc-account-directory">
      <div className="mc-toolbar">
        {can(operator!, grants.create) && (
          <button
            className="mc-primary"
            disabled={mayAssign && !definitions.value}
            onClick={() => open("create")}
          >
            {say("Tạo tài khoản", "Create account")}
          </button>
        )}
        {mayAssign && can(operator!, grants.bulk) && (
          <button disabled={!definitions.value} onClick={() => open("bulk")}>
            {say("Tạo hàng loạt", "Bulk creation")}
          </button>
        )}
        <button
          onClick={() => {
            users.reload();
            definitions.reload();
          }}
        >
          {say("Làm mới", "Refresh")}
        </button>
      </div>
      <Failure error={definitions.error} retry={definitions.reload} />
      {success && <p role="status">{success}</p>}
      <Card className="mc-account-records" title={say("Danh sách tài khoản", "Account directory")}
        description={say("Quản lý tài khoản, quyền truy cập và phiên đăng nhập.", "Manage accounts, access permissions and sign-in sessions.")}>
        <ReadStatus data={users}>
          <RecordGrid stateKey="AccountDirectory-RecordGrid-0"
            title={say("Danh sách tài khoản", "Account directory")}
            records={users.value || []}
            exportable={false}
            columns={[
              { key: "username", label: say("Tên đăng nhập", "Username") },
              { key: "full_name", label: say("Họ tên", "Full name") },
              { key: "role", label: say("Vai trò", "Role"), render: (row) => roleLabel(row.role) },
              { key: "is_active", label: say("Trạng thái", "Status"), render: (row) => row.is_active ? say("Đang hoạt động", "Active") : say("Đã khóa", "Locked") },
            ]}
            actions={(user) => (
              <>
                {(
                  ["permissions", "role", "active", "reset", "delete"] as const
                ).map(
                  (type) =>
                    can(operator!, grants[type]) && (
                      <button key={type} onClick={() => open(type, user)}>
                        {operationLabel(type, user)}
                      </button>
                    ),
                )}
                <button onClick={() => setSessionsId(user.id)}>
                  {say("Phiên đăng nhập", "Sessions")}
                </button>
              </>
            )}
          />
        </ReadStatus>
      </Card>
      {sessionsId > 0 && (
        <Card
          title={`${say("Phiên tài khoản", "Account sessions")} #${sessionsId}`}
          tools={
            <button onClick={() => setSessionsId(0)}>
              {say("Đóng", "Close")}
            </button>
          }
        >
          <ReadStatus data={sessions}>
            <RecordGrid stateKey="AccountDirectory-RecordGrid-1"
              exportable={false}
              title={say("Phiên đăng nhập", "Account sessions")}
              records={sessions.value || []}
              columns={[
                { key: "id", label: "ID" },
                { key: "created_at", label: say("Tạo lúc", "Created") },
                {
                  key: "last_seen_at",
                  label: say("Hoạt động gần nhất", "Last seen"),
                },
                { key: "revoked_at", label: say("Thu hồi lúc", "Revoked") },
              ]}
            />
          </ReadStatus>
        </Card>
      )}
      {operation && (
        <ConfirmAction
          title={
            operation.user
              ? `${operationLabel(operation.type, operation.user)} – ${operation.user.username}`
              : operationLabel(operation.type)
          }
          blocked={Boolean(needsCatalog && !definitions.value)}
          dismiss={() => {
            setOperation(undefined);
            setPassword("");
          }}
          accept={execute}
        >
          <div className="mc-form">
            {needsCatalog && (
              <Failure error={definitions.error} retry={definitions.reload} />
            )}
            {["create", "bulk"].includes(operation.type) && (
              <>
                <Field
                  label={
                    operation.type === "bulk"
                      ? say("Tiền tố tên đăng nhập", "Username prefix")
                      : say("Tên đăng nhập", "Username")
                  }
                >
                  <input
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    autoComplete="off"
                  />
                </Field>
                <Field label={say("Họ tên", "Full name")}>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </Field>
                <Field label={say("Vị trí công tác", "Position")}>
                  <input
                    value={position}
                    onChange={(e) => setPosition(e.target.value)}
                  />
                </Field>
                {operation.type === "bulk" && (
                  <Field label={say("Số lượng tài khoản", "Account count")}>
                    <input
                      type="number"
                      min="1"
                      max="500"
                      required
                      value={count}
                      onChange={(e) => setCount(Number(e.target.value))}
                    />
                  </Field>
                )}
              </>
            )}
            {["create", "bulk", "reset"].includes(operation.type) && (
              <Field label={say("Mật khẩu mới", "New password")}>
                <input
                  type="password"
                  minLength={6}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password"
                />
              </Field>
            )}
            {mayAssign && ["create", "bulk", "role"].includes(operation.type) && (
              <Field label={say("Vai trò tài khoản", "Account role")}>
                <select
                  value={role}
                  onChange={(e) => {
                    const next = e.target.value;
                    setRole(next);
                    setChosen((codes) => codes.filter((code) => belongsToRole(code, next)));
                  }}
                  disabled={!definitions.value}
                >
                  {definitions.value?.roles.map((value) => (
                    <option key={value} value={value}>{roleLabel(value)}</option>
                  ))}
                </select>
              </Field>
            )}
            {pickPermissions && groups.map(([vi, en], group) => {
              const entries = visibleGrants.filter((grant) => grant.group === group);
              return entries.length > 0 && <fieldset key={vi} disabled={!definitions.value}>
                <legend>{say(vi, en)}</legend>
                {entries.map((grant) => (
                  <label key={grant.code} className="mc-checkbox">
                    <input
                      type="checkbox"
                      checked={chosen.includes(grant.code)}
                      onChange={(e) =>
                        setChosen(
                          e.target.checked
                            ? [...chosen, grant.code]
                            : chosen.filter((code) => code !== grant.code),
                        )
                      }
                    />
                    {say(grant.vi, grant.en)}
                  </label>
                ))}
              </fieldset>;
            })}
            {["active", "delete", "reset"].includes(operation.type) && (
              <p>
                {say(
                  "Xác nhận thao tác đối với đúng tài khoản này.",
                  "Confirm this action for the selected account.",
                )}
              </p>
            )}
          </div>
        </ConfirmAction>
      )}
    </div>
  );
}
