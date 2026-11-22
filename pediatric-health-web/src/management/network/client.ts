export type Row = Record<string, unknown>;
export type Query = Record<
  string,
  string | number | boolean | null | undefined
>;
export type Request = {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  query?: Query;
  body?: unknown;
  signal?: AbortSignal;
  credential?: string | null;
};
export class ApiFailure extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}
class GraduationGateway {
  private credential: string | null = null;
  private revision = 0;
  identify(credential: string | null) {
    this.credential = credential;
    this.revision++;
  }
  async send<T>(resource: string, request: Request = {}): Promise<T> {
    const authorization =
      request.credential === undefined ? this.credential : request.credential;
    const revision = this.revision;
    const query = new URLSearchParams();
    Object.entries(request.query || {}).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== "")
        query.append(key, String(value));
    });
    const headers = new Headers({ Accept: "application/json" });
    if (authorization) headers.set("Authorization", `Bearer ${authorization}`);
    let body: BodyInit | undefined;
    if (
      request.body instanceof FormData ||
      request.body instanceof URLSearchParams
    )
      body = request.body;
    else if (request.body !== undefined) {
      headers.set("Content-Type", "application/json");
      body = JSON.stringify(request.body);
    }
    const response = await fetch(
      resource + (query.size ? "?" + query.toString() : ""),
      {
        method: request.method || "GET",
        body,
        headers,
        signal: request.signal,
      },
    );
    if (!response.ok) {
      if (
        response.status === 401 &&
        authorization &&
        revision === this.revision &&
        authorization === this.credential
      )
        window.dispatchEvent(new Event("graduation-auth-expired"));
      let explanation = `HTTP ${response.status}`,
        code: string | undefined;
      try {
        const { detail } = await response.json();
        if (typeof detail === "string") explanation = detail;
        else if (Array.isArray(detail))
          explanation =
            detail
              .map((item) => item.msg)
              .filter(Boolean)
              .join("; ") || explanation;
        else if (detail && typeof detail === "object") {
          explanation = detail.message || explanation;
          code = detail.code;
        }
      } catch {
        /* Non-JSON proxy failures retain their actual HTTP status. */
      }
      throw new ApiFailure(response.status, explanation, code);
    }
    return response.status === 204 ? (undefined as T) : response.json();
  }
}
export const gateway = new GraduationGateway();
export function collection(value: unknown): Row[] {
  if (
    !Array.isArray(value) ||
    value.some(
      (row) => row === null || typeof row !== "object" || Array.isArray(row),
    )
  )
    throw new Error("Invalid record collection");
  return value;
}
export async function readRows(
  resource: string,
  query?: Query,
  signal?: AbortSignal,
) {
  return collection(await gateway.send(resource, { query, signal }));
}
export const display = (value: unknown) =>
  value == null
    ? "—"
    : typeof value === "object"
      ? JSON.stringify(value)
      : String(value);
export function numeric(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value))
    throw new Error("Invalid numeric response");
  return value;
}
export const normalized = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLocaleLowerCase();
export function periodIsValid(value: string) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}
