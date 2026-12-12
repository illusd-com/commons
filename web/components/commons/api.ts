export class ApiError extends Error {
  constructor(
    message: string,
    public code: string,
    public status: number,
  ) {
    super(message);
  }
}

function csrfToken(): string {
  if (typeof document === 'undefined') return '';
  const match = document.cookie.match(/(?:^|;\s*)commons_csrf=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : '';
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  const csrf = csrfToken();
  if (csrf && !headers.has('x-csrf-token')) headers.set('x-csrf-token', csrf);
  const res = await fetch(path, { ...init, headers, cache: 'no-store' });
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const data = text ? (JSON.parse(text) as T & { error?: string; code?: string }) : ({} as T);
  if (!res.ok) {
    const err = data as { error?: string; code?: string };
    throw new ApiError(err.error || 'error', err.code || 'generic', res.status);
  }
  return data;
}

export function putBytes(url: string, bytes: Blob, mime: string) {
  return fetch(url, { method: 'PUT', body: bytes, headers: { 'content-type': mime } });
}
