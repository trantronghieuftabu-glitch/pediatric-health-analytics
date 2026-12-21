type WorkspaceChange =
  | { kind: "import" }
  | { kind: "forecast" }
  | { kind: "access" | "notifications"; userId: number };

const eventName = "graduation-workspace-change";
let channel: BroadcastChannel | undefined;
let subscriptions = 0;

function dispatch(change: WorkspaceChange) {
  window.dispatchEvent(new CustomEvent(eventName, { detail: change }));
}

export function publishWorkspaceChange(change: WorkspaceChange, includeThisTab = true) {
  if (includeThisTab) dispatch(change);
  if (channel) channel.postMessage(change);
  else if (typeof BroadcastChannel === "function") {
    const sender = new BroadcastChannel(eventName);
    sender.postMessage(change);
    sender.close();
  }
}

export function subscribeWorkspaceChange(listener: (change: WorkspaceChange) => void) {
  function handle(event: Event) {
    if (event instanceof CustomEvent) listener(event.detail as WorkspaceChange);
  }
  window.addEventListener(eventName, handle);
  if (++subscriptions === 1 && typeof BroadcastChannel === "function") {
    channel = new BroadcastChannel(eventName);
    channel.onmessage = event => {
      const change = event.data;
      if (change?.kind === "import" || change?.kind === "forecast" ||
          ((change?.kind === "access" || change?.kind === "notifications") &&
           Number.isSafeInteger(change.userId) && change.userId > 0)) dispatch(change);
    };
  }
  return () => {
    window.removeEventListener(eventName, handle);
    if (--subscriptions === 0) {
      channel?.close();
      channel = undefined;
    }
  };
}
