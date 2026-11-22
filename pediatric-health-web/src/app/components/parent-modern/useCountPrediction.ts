import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { ApiError } from '@/lib/api';
import { parseParentCountResponse, predictPublicParentCountV2, type ParentCountRequest, type ParentCountResponse } from '@/lib/parentCountApi';

/** Graduation's generation/abort/context contract, independent of Eureka views. */
export function useCountPrediction(contextKey: string, onBusyChange: (busy: boolean) => void) {
  const [response, setResponse] = useState<ParentCountResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const generation = useRef(0);
  const active = useRef<AbortController | null>(null);
  const clear = useCallback(() => {
    generation.current++; active.current?.abort(); active.current = null;
    setResponse(null); setError(null); onBusyChange(false);
  }, [onBusyChange]);
  useLayoutEffect(() => { clear(); return () => { generation.current++; active.current?.abort(); }; }, [contextKey, clear]);
  const predict = useCallback(async (input: ParentCountRequest) => {
    const request = { ...input }, current = ++generation.current;
    active.current?.abort(); const controller = new AbortController(); active.current = controller;
    setResponse(null); setError(null); onBusyChange(true);
    try {
      const value = await predictPublicParentCountV2(request, controller.signal);
      if (current !== generation.current || controller.signal.aborted) return;
      setResponse(parseParentCountResponse(value, request));
    } catch (reason) {
      if (current === generation.current && !controller.signal.aborted) {
        setError(reason instanceof ApiError && reason.status === 404 ? 'Dự báo Count V2 chưa được bật trong môi trường này.'
          : reason instanceof ApiError && reason.status === 422 ? 'Thông tin hoặc dữ liệu thời tiết chưa hợp lệ. Vui lòng kiểm tra và thử lại.'
          : reason instanceof ApiError && reason.status === 502 ? 'Chưa lấy được dữ liệu thời tiết. Vui lòng thử lại.'
          : 'Chưa thể tải dự báo. Vui lòng thử lại.');
      }
    } finally { if (current === generation.current && !controller.signal.aborted) onBusyChange(false); }
  }, [onBusyChange]);
  return { response, error, clear, predict, generation: generation.current };
}
