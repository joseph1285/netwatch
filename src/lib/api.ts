import { useAppStore } from '../store/authStore';

export class ApiError extends Error {
  public readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = useAppStore.getState().token;
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const resp = await fetch(path, {
    ...options,
    headers,
  });

  if (resp.status === 401) {
    useAppStore.getState().clearAuth();
    throw new ApiError('Session expired. Please sign in again.', 401);
  }

  const contentType = (resp.headers.get('content-type') || '').toLowerCase();
  const text = await resp.text();
  const looksLikeHtml =
    contentType.includes('text/html') ||
    /^\s*<!doctype\s+html/i.test(text) ||
    /^\s*<html[\s>]/i.test(text);

  if (looksLikeHtml) {
    const isWarmup = /Starting Server\.\.\./i.test(text);
    throw new ApiError(
      isWarmup
        ? 'Server backend sedang restart atau masih memproses startup. Tunggu 3–5 detik lalu coba lagi.'
        : `Respons API tidak valid (server mengembalikan HTML, status ${resp.status}).`,
      resp.status >= 400 ? resp.status : 503
    );
  }

  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new ApiError(
      resp.ok ? 'Respons API bukan JSON yang valid.' : `Request failed (${resp.status})`,
      resp.status >= 400 ? resp.status : 502
    );
  }

  if (!resp.ok) {
    const rawErr =
      data && typeof data === 'object' && 'error' in data
        ? (data as { error?: unknown }).error
        : null;
    const errMsg = typeof rawErr === 'string' && rawErr ? rawErr : `Request failed (${resp.status})`;
    throw new ApiError(errMsg, resp.status);
  }

  return data as T;
}
