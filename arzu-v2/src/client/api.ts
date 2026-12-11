export class ApiError extends Error {
  constructor(public status: number, message: string, public body: Record<string, unknown> | null) {
    super(message);
  }
  /** No answer from the server at all: offline, DNS, dropped connection. */
  get network() { return this.status === 0; }
}

async function request<T>(method: string, path: string, data?: unknown): Promise<T> {
  let response: Response;
  try {
    const file = data instanceof Blob;
    response = await fetch('/api' + path, {
      method,
      credentials: 'same-origin',
      headers: data === undefined ? undefined : { 'content-type': file ? data.type || 'application/octet-stream' : 'application/json' },
      body: data === undefined ? undefined : file ? data : JSON.stringify(data),
    });
  } catch {
    throw new ApiError(0, 'Нет связи с сервером.', null);
  }
  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok) {
    if (response.status === 401 && path !== '/auth/login') window.dispatchEvent(new Event('arzu:unauthorized'));
    const message = typeof body?.error === 'string' ? body.error : `Ошибка сервера (${response.status}).`;
    throw new ApiError(response.status, message, body);
  }
  return body as T;
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, data: unknown = {}) => request<T>('POST', path, data),
  put: <T>(path: string, data: unknown) => request<T>('PUT', path, data),
  del: <T>(path: string) => request<T>('DELETE', path),
  /** A file (photo) as the raw body. */
  upload: <T>(path: string, file: Blob) => request<T>('PUT', path, file),
};

export const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Что-то пошло не так.');
