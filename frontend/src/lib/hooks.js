import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from './api';

// GET with the usual defaults. `params` become the query string and part of the cache key.
export function useApi(path, params, options = {}) {
  return useQuery({
    queryKey: [path, params ?? {}],
    queryFn: () => api(path, { params }),
    placeholderData: keepPreviousData,
    enabled: path !== null,
    ...options,
  });
}

// A write that refreshes the given query prefixes afterwards (e.g. ['/api/leads']).
export function useAction(fn, { invalidate = [], onSuccess, onError } = {}) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async (data, variables) => {
      await Promise.all(
        invalidate.map((prefix) =>
          queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(prefix) }),
        ),
      );
      onSuccess?.(data, variables);
    },
    onError,
  });
}

// The current time, ticking. Pass the server's timestamp from a response so live timers follow the
// server clock rather than the browser's (which may be wrong).
export function useNow(intervalMs = 1000, serverTime = null) {
  const [offset, setOffset] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const skew = serverTime ? Date.parse(serverTime) - Date.now() : 0;
    const tick = () => {
      setOffset(skew);
      setNow(Date.now());
    };
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, intervalMs);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [intervalMs, serverTime]);
  return now + offset;
}

export function useDebounced(value, delay = 300) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(id);
  }, [value, delay]);
  return debounced;
}
