import { useEffect, useRef, useState } from "react";
import { useAnalyticsReadScope, useDatasetRevision } from "./AnalyticsReadScope";

export const ANALYTICS_TIMEOUT_MS = 45_000;

// Keep only the mounted request's result. Saved filters are handled separately by screenState.
export function useRead<T>(
  identity: unknown,
  fetcher: (signal: AbortSignal) => Promise<T>,
  enabled = true,
  endpoints?: string | readonly string[],
) {
  const scope = useAnalyticsReadScope();
  const datasetRevision = useDatasetRevision();
  const [refresh, setRefresh] = useState(0);
  const fingerprint = JSON.stringify([scope, endpoints, identity, enabled, refresh, datasetRevision]);
  const loader = useRef(fetcher);
  loader.current = fetcher;
  const [snapshot, setSnapshot] = useState<{
    fingerprint: string;
    loading: boolean;
    value?: T;
    error?: unknown;
  }>({ fingerprint: "", loading: false });

  useEffect(() => {
    let subscribed = true;
    const cancellation = new AbortController();
    const perform = loader.current; // Capture this filter's loader before the microtask.
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (!enabled) setSnapshot({ fingerprint, loading: false });
    else {
      setSnapshot({ fingerprint, loading: true });
      const pending = Promise.resolve().then(() => {
        if (cancellation.signal.aborted) throw new DOMException("Cancelled", "AbortError");
        return perform(cancellation.signal);
      });
      const work = scope && endpoints ? Promise.race([pending, new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          cancellation.abort();
          reject(new Error("Yêu cầu thống kê quá thời gian chờ. Vui lòng thử lại. / Analytics request timed out. Retry."));
        }, ANALYTICS_TIMEOUT_MS);
      })]) : pending;
      work.then(value => {
        if (subscribed) setSnapshot({ fingerprint, loading: false, value });
      }, error => {
        if (subscribed) setSnapshot({ fingerprint, loading: false, error });
      }).finally(() => { if (timer) clearTimeout(timer); });
    }
    return () => {
      subscribed = false;
      cancellation.abort();
      if (timer) clearTimeout(timer);
    };
  }, [fingerprint]);

  const current = snapshot.fingerprint === fingerprint;
  return {
    value: enabled && current ? snapshot.value : undefined,
    error: enabled && current ? snapshot.error : undefined,
    loading: enabled && (!current || snapshot.loading),
    reload: () => setRefresh((count) => count + 1),
  };
}
export function useTask(scope: unknown = null) {
  const key = JSON.stringify(scope),
    mounted = useRef(true),
    current = useRef({ key, revision: 0 }),
    running = useRef<number>();
  if (current.current.key !== key)
    current.current = { key, revision: current.current.revision + 1 };
  const [snapshot, setSnapshot] = useState<{
    key: string;
    busy: boolean;
    error?: unknown;
  }>({ key, busy: false });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function perform<T>(
    operation: () => Promise<T>,
  ): Promise<{ value: T } | undefined> {
    const owner = current.current.revision;
    if (running.current === owner) return;
    running.current = owner;
    setSnapshot({ key, busy: true });
    try {
      const value = await operation();
      return mounted.current && owner === current.current.revision
        ? { value }
        : undefined;
    } catch (error) {
      if (mounted.current && owner === current.current.revision)
        setSnapshot({ key, busy: false, error });
    } finally {
      if (running.current === owner) running.current = undefined;
      if (mounted.current && owner === current.current.revision)
        setSnapshot((previous) => ({ ...previous, busy: false }));
    }
  }
  return {
    perform,
    busy: snapshot.key === key && snapshot.busy,
    error: snapshot.key === key ? snapshot.error : undefined,
    clear: () => setSnapshot({ key, busy: false }),
  };
}
