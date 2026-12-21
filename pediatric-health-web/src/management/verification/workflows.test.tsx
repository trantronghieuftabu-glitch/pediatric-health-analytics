import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  backend,
  mount,
  prepareDom,
  response,
  policyRows,
  countResult,
  operator,
  topic,
  document,
  routeScenario,
} from "./backendScenario";
beforeEach(prepareDom);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const change = (label: string, value: string) =>
  fireEvent.change(
    screen.getByLabelText(label, { selector: "input,select,textarea" }),
    { target: { value } },
  );
const confirm = (dialog: HTMLElement) =>
  fireEvent.click(within(dialog).getByRole("button", { name: "Xác nhận" }));
it("hide accepts null reason, keeps actor/version history and refreshes counts", async () => {
  const rows = policyRows();
  const requests = backend((url, request) => {
    if (url.pathname === "/api/admin/weather-ai/parent-eligibility")
      return response({ total: rows.length, items: rows });
    if (
      url.pathname === "/api/admin/weather-ai/parent-eligibility/1" &&
      request.method === "PATCH"
    ) {
      expect(JSON.parse(String(request.body))).toEqual({
        enabled: false,
        expected_version: 1,
        reason: null,
      });
      rows[0] = { ...rows[0], enabled: false, policy_version: 2 };
      return response(rows[0]);
    }
  });
  mount("parent-disease-eligibility");
  fireEvent.click((await screen.findAllByRole("button", { name: "Ẩn" }))[0]);
  const dialog = screen.getByRole("dialog", { name: "Ẩn nhóm bệnh?" });
  change("Lý do (không bắt buộc)", "   ");
  confirm(dialog);
  await screen.findByRole("button", { name: "Đã ẩn (1)" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("status")).toHaveTextContent("Đã ẩn nhóm bệnh");
  fireEvent.click(screen.getByRole("button", { name: "Đã ẩn (1)" }));
  fireEvent.click(screen.getByRole("button", { name: "Lịch sử" }));
  expect(
    await screen.findByRole("region", { name: "Lịch sử quyết định · 1" }),
  ).toHaveTextContent("Phiên bản");
  expect(
    requests.mock.calls.filter(([, req]) => req.method === "PATCH"),
  ).toHaveLength(1);
});
it.each(["Operational reason", "x".repeat(1000)])(
  "hide accepts a supplied reason of allowed length",
  async (reason) => {
    const requests = backend((url, request) =>
      request.method === "PATCH" ? response({}) : undefined,
    );
    mount("parent-disease-eligibility");
    fireEvent.click((await screen.findAllByRole("button", { name: "Ẩn" }))[0]);
    change("Lý do (không bắt buộc)", reason);
    confirm(screen.getByRole("dialog"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      JSON.parse(
        String(
          requests.mock.calls.find(([, req]) => req.method === "PATCH")![1]
            .body,
        ),
      ).reason,
    ).toBe(reason);
  },
);
it("CAS failure keeps decision modal, entered reason and current list", async () => {
  backend((_url, request) =>
    request.method === "PATCH"
      ? response(
          {
            detail: {
              code: "VERSION_CONFLICT",
              message: "Decision changed; reload.",
            },
          },
          409,
        )
      : undefined,
  );
  mount("parent-disease-eligibility");
  fireEvent.click((await screen.findAllByRole("button", { name: "Ẩn" }))[0]);
  change("Lý do (không bắt buộc)", "Keep this reason");
  const dialog = screen.getByRole("dialog");
  confirm(dialog);
  expect(await within(dialog).findByRole("alert")).toHaveTextContent(
    "VERSION_CONFLICT",
  );
  expect(screen.getByLabelText("Lý do (không bắt buộc)")).toHaveValue(
    "Keep this reason",
  );
  expect(
    screen.getByRole("button", { name: "Đang hiển thị (221)" }),
  ).toBeVisible();
});
it("role catalog failure blocks unsafe save; retry preserves existing permission choices", async () => {
  let unavailable = true;
  const staff = {
    ...operator,
    id: 8,
    username: "qa-staff",
    role: "staff",
    permissions: ["feature.dashboard"],
  };
  const requests = backend((url, request) => {
    if (url.pathname === "/api/admin/users") return response([staff]);
    if (url.pathname === "/api/admin/permissions" && unavailable)
      return response({ detail: "Catalog offline" }, 503);
    if (
      url.pathname === "/api/admin/users/8/permissions" &&
      request.method === "PATCH"
    )
      return response(staff);
  });
  mount("users");
  const table = await screen.findByRole("table", { name: "Danh sách tài khoản" });
  fireEvent.click(within(table).getByRole("button", { name: "Phân quyền" }));
  const dialog = screen.getByRole("dialog");
  expect(
    within(dialog).getByRole("button", { name: "Xác nhận" }),
  ).toBeDisabled();
  unavailable = false;
  fireEvent.click(within(dialog).getByRole("button", { name: "Thử lại" }));
  const granted = await within(dialog).findByLabelText(/Tổng quan/);
  expect(granted).toBeChecked();
  fireEvent.click(within(dialog).getByLabelText(/Báo cáo/));
  confirm(dialog);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const patch = requests.mock.calls.find(([, req]) => req.method === "PATCH")!;
  expect(JSON.parse(String(patch[1].body))).toEqual({
    permissions: ["feature.dashboard", "feature.reports"],
  });
});
it("bulk creation preserves exact contract without persisting returned passwords", async () => {
  const requests = backend((url, request) =>
    url.pathname === "/api/admin/users/bulk" && request.method === "POST"
      ? response({
          created: [
            { username: "qa001", password: "never-persist-this" },
            { username: "qa002", password: "never-persist-this" },
          ],
        })
      : undefined,
  );
  mount("users");
  const create = await screen.findByRole("button", { name: "Tạo hàng loạt" });
  await waitFor(() => expect(create).toBeEnabled());
  fireEvent.click(create);
  change("Tiền tố tên đăng nhập", " qa ");
  change("Mật khẩu mới", "never-persist-this");
  change("Số lượng tài khoản", "2");
  const dialog = screen.getByRole("dialog");
  await within(dialog).findByLabelText(/Tổng quan/);
  confirm(dialog);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByRole("status")).toHaveTextContent("Đã tạo 2 tài khoản");
  const body = JSON.parse(
    String(
      requests.mock.calls.find(
        ([url]) => String(url) === "/api/admin/users/bulk",
      )![1].body,
    ),
  );
  expect(body).toMatchObject({
    username_prefix: "qa",
    count: 2,
    role: "staff",
    permissions: ["feature.dashboard"],
  });
  expect(JSON.stringify(localStorage)).not.toContain("never-persist-this");
});
it("password reset failure keeps secret input without a false success", async () => {
  backend((url) =>
    url.pathname.endsWith("/reset-password")
      ? response({ detail: "Reset denied" }, 403)
      : undefined,
  );
  mount("users");
  const table = await screen.findByRole("table", { name: "Danh sách tài khoản" });
  fireEvent.click(
    within(table).getByRole("button", { name: "Đặt lại mật khẩu" }),
  );
  change("Mật khẩu mới", "test-only-secret");
  const dialog = screen.getByRole("dialog");
  confirm(dialog);
  expect(await within(dialog).findByRole("alert")).toHaveTextContent(
    "Reset denied",
  );
  expect(screen.getByLabelText("Mật khẩu mới")).toHaveValue("test-only-secret");
  expect(screen.queryByRole("status")).toBeNull();
});
it.each(["dashboard", "forecast"])("%s confirms and submits the next month automatically", async (page) => {
  if (page === "dashboard") await import("../dashboard/Dashboard");
  const task = { id: "test-forecast", status: "idle", owned: true };
  const requests = backend((url) => {
    if (url.pathname === "/api/dashboard/overview") return response({
      ...(routeScenario(url.pathname, url.searchParams) as Record<string, unknown>),
      max_month: { period: "2025-02", case_count: 26 },
    });
    if (url.pathname === "/api/forecast/job-status") return response({ ...task });
    if (url.pathname === "/api/forecast/data-status") return response({
      latest_source_period: "2025-04",
      next_forecast_period: "2025-05",
      status: task.status === "completed" ? "current" : "empty",
    });
    if (url.pathname === "/api/forecast/run") {
      task.status = "running";
      return response({ ...task }, 202);
    }
  });
  mount(page);
  const toolbar = within(await screen.findByRole("region", { name: "Thanh công cụ" }));
  expect(await toolbar.findByText("Chưa có kết quả dự đoán")).toBeVisible();
  expect(toolbar.getByRole("status")).toHaveTextContent(/Dữ liệu đến:\s*04\/2025.*Kỳ dự đoán:\s*05\/2025/);
  expect(toolbar.getAllByRole("button").map(button => button.textContent)).toEqual([
    "Chạy dự đoán", "Đặt lại mặc định", "Làm mới",
  ]);
  expect(screen.getAllByRole("button", { name: "Đặt lại mặc định" })).toHaveLength(1);
  await waitFor(() => expect(requests.mock.calls.some(([url]) =>
    String(url) === "/api/forecast/group-summary?forecast_period=2025-05")).toBe(true));
  expect(screen.queryByLabelText("Kỳ kết quả")).not.toBeInTheDocument();
  if (page === "forecast") {
    change("Kỳ đánh giá", "2025-04");
    fireEvent.click(screen.getByRole("button", { name: "Xem đánh giá" }));
    await screen.findByRole("table", { name: "Độ chính xác dự đoán" });
    expect(requests.mock.calls.some(([url]) => String(url) === "/api/forecast/accuracy?forecast_period=2025-04")).toBe(true);
  }
  fireEvent.click(await screen.findByRole("button", { name: "Chạy dự đoán" }));
  expect(requests.mock.calls.some(([, req]) => req.method === "POST")).toBe(
    false,
  );
  const dialog = screen.getByRole("dialog");
  expect(dialog).toHaveTextContent("Dữ liệu thực tế đến tháng 04/2025. Hệ thống sẽ dự đoán tháng 05/2025.");
  expect(dialog.querySelector("input, select")).toBeNull();
  confirm(dialog);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByRole("button", { name: "Đang dự đoán…" })).toBeDisabled();
  expect(screen.getByText(/Bạn có thể tiếp tục sử dụng hệ thống/)).toBeVisible();
  const url = new URL(
    String(requests.mock.calls.find(([, req]) => req.method === "POST")![0]),
    "http://localhost",
  );
  expect(url.pathname).toBe("/api/forecast/run");
  expect(url.searchParams.get("forecast_horizon")).toBe("1");
  expect(url.searchParams.get("last_completed_period")).toBe("auto");
  expect(localStorage.getItem(`graduation-notifications:${operator.id}`)).toBeNull();
  const unreadReads = () => requests.mock.calls.filter(([input]) => String(input).includes("/api/notifications/unread-count")).length;
  const initialReads = unreadReads();
  expect(toolbar.queryByText("Dự đoán đã hoàn thành")).not.toBeInTheDocument();
  task.status = "completed";
  fireEvent.focus(window);
  expect(await toolbar.findByText("Dự đoán đã hoàn thành")).toBeVisible();
  await waitFor(() => expect(unreadReads()).toBeGreaterThan(initialReads));
});
async function countForm() {
  mount("weather-risk");
  await screen.findByRole("form", { name: "AI thời tiết" });
  change("Vĩ độ", "10.8");
  change("Kinh độ", "106.6");
}
const submitCount = () =>
  fireEvent.submit(screen.getByRole("form", { name: "AI thời tiết" }));
it("Count response A cannot overwrite B after context changes", async () => {
  let releaseA!: (value: Response) => void;
  let previews = 0;
  backend((url) => {
    if (url.pathname !== "/api/weather-ai/count/preview") return;
    previews++;
    if (previews === 1)
      return new Promise<Response>((resolve) => {
        releaseA = resolve;
      });
    const value = countResult();
    value.gender = "Nữ";
    value.results[0].disease_name = "Current context B";
    return response(value);
  });
  await countForm();
  submitCount();
  change("Giới tính", "Nữ");
  submitCount();
  await screen.findByText("Current context B");
  await act(async () => releaseA(response(countResult())));
  expect(screen.queryByText("Nhóm kiểm thử A")).toBeNull();
  expect(screen.getByText("Current context B")).toBeVisible();
});
it("stale Count rejection/finally cannot clear the pending current request", async () => {
  let rejectA!: (error: Error) => void, releaseB!: (value: Response) => void;
  let previews = 0;
  backend((url) => {
    if (url.pathname !== "/api/weather-ai/count/preview") return;
    return previews++ === 0
      ? new Promise<Response>((_resolve, reject) => {
          rejectA = reject;
        })
      : new Promise<Response>((resolve) => {
          releaseB = resolve;
        });
  });
  await countForm();
  submitCount();
  change("Giới tính", "Nữ");
  submitCount();
  await act(async () => rejectA(new Error("Old failure")));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(
    screen.getByRole("button", { name: "Đang phân tích…" }),
  ).toBeDisabled();
  const value = countResult();
  value.gender = "Nữ";
  await act(async () => releaseB(response(value)));
  await screen.findByText("Nhóm kiểm thử A");
});
it("retry HTTP failure clears old Count/SHAP result and retains the form", async () => {
  let failed = false;
  backend((url) =>
    url.pathname === "/api/weather-ai/count/preview"
      ? failed
        ? response({ detail: "Weather unavailable" }, 502)
        : response(countResult())
      : undefined,
  );
  await countForm();
  submitCount();
  await screen.findByText("Nhóm kiểm thử A");
  failed = true;
  submitCount();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Không lấy được dữ liệu thời tiết",
  );
  expect(screen.queryByText("Nhóm kiểm thử A")).toBeNull();
  expect(screen.queryByRole("region", { name: /Yếu tố ảnh hưởng/ })).toBeNull();
  expect(screen.getByLabelText("Vĩ độ")).toHaveValue(10.8);
});
it("a stale GPS callback cannot overwrite manually changed coordinates", async () => {
  let location!: PositionCallback;
  const original = navigator.geolocation;
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: {
      getCurrentPosition: (success: PositionCallback) => {
        location = success;
      },
    },
  });
  try {
    backend();
    await countForm();
    fireEvent.click(screen.getByRole("button", { name: "Vị trí hiện tại" }));
    change("Vĩ độ", "11");
    act(() =>
      location({
        coords: { latitude: 22, longitude: 33 },
      } as GeolocationPosition),
    );
    expect(screen.getByLabelText("Vĩ độ")).toHaveValue(11);
    expect(screen.getByLabelText("Kinh độ")).toHaveValue(106.6);
  } finally {
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: original,
    });
  }
});
it("obsolete Backend gate is explained without raw codes or V3 fallback, and retry recovers", async () => {
  let upgraded = false;
  const requests = backend((url) =>
    url.pathname === "/api/weather-ai/count/options" && !upgraded
      ? response(
          {
            detail: {
              code: "COUNT_PREVIEW_DISABLED",
              message: "Count is disabled",
            },
          },
          404,
        )
      : undefined,
  );
  mount("weather-risk");
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "kiểm tra phiên bản Backend",
  );
  expect(screen.queryByText("COUNT_PREVIEW_DISABLED")).toBeNull();
  expect(screen.queryByRole("form")).toBeNull();
  expect(
    requests.mock.calls.some(([url]) =>
      String(url).includes("/api/weather-ai/options"),
    ),
  ).toBe(false);
  upgraded = true;
  fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
  await screen.findByRole("form", { name: "AI thời tiết" });
});

it.each([
  [503, "COUNT_BUNDLE_MISSING", "Mô hình AI thời tiết chưa sẵn sàng"],
  [503, "COUNT_MODEL_HASH_MISMATCH", "Mô hình AI thời tiết chưa sẵn sàng"],
  [403, "COUNT_PREVIEW_FORBIDDEN", "Bạn chưa có quyền sử dụng AI thời tiết"],
  [502, "COUNT_WEATHER_UNAVAILABLE", "Không lấy được dữ liệu thời tiết"],
  [422, "COUNT_INPUT_INVALID", "Thông tin phân tích chưa hợp lệ"],
])("Weather AI translates status %s / %s, hides codes and allows retry", async (status, code, text) => {
  let unavailable = false;
  const requests = backend((url) =>
    url.pathname === "/api/weather-ai/count/preview"
      ? unavailable
        ? response({ detail: { code, message: code } }, status)
        : response(countResult())
      : undefined,
  );
  await countForm();
  expect(screen.getByRole("heading", { name: "Thông tin dự đoán", level: 2 })).toBeVisible();
  expect(screen.getByRole("button", { name: "Dự đoán" })).toBeVisible();
  submitCount();
  await screen.findByText("Nhóm kiểm thử A");
  expect(screen.getByRole("columnheader", { name: "Số lượt bệnh viện dự kiến trong 14 ngày" })).toBeVisible();
  unavailable = true;
  submitCount();
  expect(await screen.findByRole("alert")).toHaveTextContent(text);
  expect(screen.queryByText(code)).toBeNull();
  expect(screen.queryByText("Nhóm kiểm thử A")).toBeNull();
  expect(screen.queryByRole("region", { name: /Yếu tố ảnh hưởng/ })).toBeNull();
  expect(screen.getByLabelText("Vĩ độ")).toHaveValue(10.8);
  unavailable = false;
  submitCount();
  await screen.findByText("Nhóm kiểm thử A");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(requests.mock.calls.some(([url]) => String(url).includes("/api/weather-ai/options"))).toBe(false);
});
it("manual document search reads documents projection and attaches only after confirmation", async () => {
  const requests = backend((url, request) => {
    if (
      url.pathname ===
      "/api/medical-knowledge/reference-topics/9/documents/search"
    )
      return response({
        documents: [
          {
            ...document,
            source_id: 23,
            title: "Candidate source",
            version: null,
            added: false,
          },
        ],
        diagnostics: [
          { provider_id: "WHO", code: "SEARCH_COMPLETE", accepted: 1 },
        ],
      });
    if (
      url.pathname === "/api/medical-knowledge/reference-topics/9/documents" &&
      request.method === "POST"
    )
      return response({});
  });
  mount("medical-knowledge");
  fireEvent.click(await screen.findByRole("button", { name: "Tài liệu" }));
  fireEvent.click(await screen.findByRole("button", { name: "Tìm tài liệu" }));
  await screen.findByText("Candidate source");
  fireEvent.click(screen.getByRole("button", { name: "Thêm tài liệu" }));
  expect(
    requests.mock.calls.filter(([, req]) => req.method === "POST"),
  ).toHaveLength(1);
  confirm(screen.getByRole("dialog", { name: "Cập nhật tài liệu?" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Cập nhật tài liệu?" })).toBeNull());
  const sent = requests.mock.calls.find(
    ([url]) =>
      String(url) === "/api/medical-knowledge/reference-topics/9/documents",
  )![1];
  expect(JSON.parse(String(sent.body))).toEqual({ source_id: 23 });
});
it("topic creation uses all four canonical selector fields, including null", async () => {
  const requests = backend((url, request) =>
    url.pathname === "/api/medical-knowledge/reference-topics" &&
    request.method === "POST"
      ? response({ ...topic, id: 10 }, 201)
      : undefined,
  );
  mount("medical-knowledge");
  const create = await screen.findByRole("button", { name: "Thêm chủ đề" });
  await waitFor(() => expect(create).toBeEnabled());
  fireEvent.click(create);
  change("Tiêu đề chủ đề (không bắt buộc)", "Topic new");
  confirm(screen.getByRole("dialog"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(
    JSON.parse(
      String(
        requests.mock.calls.find(([, req]) => req.method === "POST")![1].body,
      ),
    ),
  ).toEqual({
    disease_group_id: "169",
    factor_type: "WEATHER",
    factor_key: "temperature",
    factor_value: null,
    title: "Topic new",
    note: "",
  });
});
it("document visibility preserves CAS and Parent gate status comes from Backend", async () => {
  const requests = backend((url, request) => {
    if (url.pathname === "/api/medical-knowledge/reference-topics/9")
      return response({
        ...(routeScenario(url.pathname) as object),
        parent_references: [],
      });
    if (
      url.pathname ===
        "/api/medical-knowledge/reference-topics/9/documents/22" &&
      request.method === "PATCH"
    )
      return response({});
  });
  mount("medical-knowledge");
  fireEvent.click(await screen.findByRole("button", { name: "Tài liệu" }));
  await screen.findByText("Chưa đủ điều kiện");
  fireEvent.click(screen.getByRole("button", { name: "Ẩn" }));
  confirm(screen.getByRole("dialog", { name: "Cập nhật tài liệu?" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Cập nhật tài liệu?" })).toBeNull());
  expect(
    JSON.parse(
      String(
        requests.mock.calls.find(([, req]) => req.method === "PATCH")![1].body,
      ),
    ),
  ).toEqual({ expected_version: 1, visible: false });
});
it("import preview belongs to the selected workbook and import remains confirmed", async () => {
  const requests = backend((url, request) =>
    url.pathname === "/api/import/parent-guide/preview"
      ? response({
          sheet: "HuongDan-PhuHuynh",
          total_rows: 1,
          valid_rows: 1,
          invalid_rows: 0,
          missing_columns: [],
          preview_token: "qa-preview-token",
          sample_rows: [{ TENNHOMICD: "QA group" }],
        })
      : url.pathname === "/api/import/parent-guide" && request.method === "POST"
        ? response({ message: "Imported" })
        : undefined,
  );
  mount("data-import");
  fireEvent.click(
    await screen.findByRole("button", { name: "Hướng dẫn phụ huynh" }),
  );
  const input = screen.getByLabelText("Chọn tệp Excel (.xlsx)");
  fireEvent.change(input, {
    target: { files: [new File(["qa"], "first.xlsx")] },
  });
  const preview = screen.getByRole("button", { name: "Xem trước" });
  await waitFor(() => expect(preview).toBeEnabled());
  fireEvent.click(preview);
  await screen.findByText("QA group");
  expect(screen.getByRole("button", { name: "Nhập dữ liệu" })).toBeEnabled();
  fireEvent.change(input, {
    target: { files: [new File(["qa2"], "second.xlsx")] },
  });
  expect(screen.getByRole("button", { name: "Nhập dữ liệu" })).toBeDisabled();
  expect(
    requests.mock.calls.filter(([, req]) => req.method === "POST"),
  ).toHaveLength(1);
});
