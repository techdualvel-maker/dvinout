// The access token lives only in memory. The refresh token is an httpOnly cookie the browser sends to
// /api/auth/refresh, so a reload or an expired token silently gets a new access token.

let accessToken = null;
let refreshing = null;
const listeners = { unauthenticated: new Set(), passwordRequired: new Set() };

export class ApiError extends Error {
  constructor(message, status, code, errors) {
    super(message);
    this.status = status;
    this.code = code;
    this.errors = errors;
  }
}

export function setAccessToken(token) {
  accessToken = token;
}

export function on(event, fn) {
  listeners[event].add(fn);
  return () => listeners[event].delete(fn);
}

export function refreshSession() {
  if (!refreshing) {
    refreshing = fetch('/api/auth/refresh', { method: 'POST', credentials: 'same-origin' })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new ApiError(data.detail || 'Signed out', res.status, data.code);
        accessToken = data.access_token;
        return data;
      })
      .finally(() => {
        refreshing = null;
      });
  }
  return refreshing;
}

function buildUrl(path, params) {
  if (!params) return path;
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '' && value !== false) search.set(key, value);
  });
  const qs = search.toString();
  return qs ? `${path}?${qs}` : path;
}

export async function api(path, { method = 'GET', body, form, params, raw = false } = {}) {
  const url = buildUrl(path, params);
  const send = () =>
    fetch(url, {
      method,
      credentials: 'same-origin',
      headers: {
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: form ?? (body !== undefined ? JSON.stringify(body) : undefined),
    });

  let res = await send();
  if (res.status === 401 && !path.startsWith('/api/auth/login') && !path.startsWith('/api/auth/refresh')) {
    try {
      await refreshSession();
      res = await send();
    } catch {
      listeners.unauthenticated.forEach((fn) => fn());
      throw new ApiError('Your session has expired. Sign in again.', 401, 'UNAUTHENTICATED');
    }
  }
  if (raw && res.ok) return res;
  const data = res.status === 204 ? {} : await res.json().catch(() => ({}));
  if (!res.ok) {
    if (data.code === 'PASSWORD_CHANGE_REQUIRED') listeners.passwordRequired.forEach((fn) => fn());
    if (res.status === 401) listeners.unauthenticated.forEach((fn) => fn());
    throw new ApiError(data.detail || 'Something went wrong. Try again.', res.status, data.code, data.errors);
  }
  return data;
}

// Downloads (CSV exports, attachments) need the auth header, so they go through fetch, not a link.
export async function download(path, params, fallbackName = 'download') {
  const res = await api(path, { params, raw: true });
  const disposition = res.headers.get('content-disposition') || '';
  const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
  const name = match ? decodeURIComponent(match[1]) : fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
