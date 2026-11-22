export interface Operator {
  id: number;
  username: string;
  full_name: string | null;
  role: "admin" | "staff";
  is_active: boolean;
  permissions: string[];
  birth_date?: string | null;
  gender?: string | null;
  position?: string | null;
}
export function verifiedOperator(response: unknown): Operator {
  const user = response as Operator;
  if (
    !user ||
    !Number.isInteger(user.id) ||
    user.id < 1 ||
    typeof user.username !== "string" ||
    !user.username ||
    !["admin", "staff"].includes(user.role) ||
    user.is_active !== true ||
    !Array.isArray(user.permissions) ||
    user.permissions.some((grant) => typeof grant !== "string")
  )
    throw new Error("Phiên đăng nhập không hợp lệ / Invalid session");
  return user;
}
export function can(operator: Operator, requirement: string) {
  if (requirement === "") return true;
  if (requirement === "ADMIN") return operator.role === "admin";
  if (requirement.startsWith("admin.") && operator.role !== "admin")
    return false;
  if (
    operator.role === "admin" &&
    (requirement.startsWith("feature.") || operator.permissions.length === 0)
  )
    return true;
  return operator.permissions.includes(requirement);
}
