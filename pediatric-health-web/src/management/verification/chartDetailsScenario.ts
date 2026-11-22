import { fireEvent, waitFor, within } from "@testing-library/react";

/** Exercise the visible disclosure rather than querying its hidden table. */
export async function openChartData(title: string, scope: HTMLElement = document.body) {
  const controls = within(scope);
  // A restored disclosure may appear already expanded after its API load.
  const button = await waitFor(() => {
    const control = controls.queryByRole("button", { name: `Thu gọn số liệu · ${title}` })
      || controls.queryByRole("button", { name: `Xem số liệu · ${title}` });
    if (!control) throw new Error(`Waiting for data disclosure: ${title}`);
    return control;
  });
  if (button.getAttribute("aria-expanded") !== "true") fireEvent.click(button);
  return button;
}
