export function isServedFromRemoteHost() {
  return (
    typeof window !== 'undefined' &&
    /^https?:$/i.test(window.location.protocol) &&
    !/^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname)
  );
}

export function getServerBaseUrl() {
  if (isServedFromRemoteHost()) return '';
  const custom = typeof window !== 'undefined' ? localStorage.getItem('yahxi_server_url') : '';
  if (custom) return custom.replace(/\/+$/, '');
  if (import.meta.env.VITE_SERVER_URL) return String(import.meta.env.VITE_SERVER_URL).replace(/\/+$/, '');
  return '';
}

export function resolveMediaUrl(url) {
  if (!url) return '/assets/default-avatar.jpg';
  if (/^(https?:|blob:|data:)/i.test(url)) return url;
  if (url.startsWith('/assets/')) return url;
  const base = getServerBaseUrl();
  return base ? `${base}${url}` : url;
}

export function getToken() {
  return localStorage.getItem('yahxi_token') || '';
}

export function setToken(token) {
  if (token) localStorage.setItem('yahxi_token', token);
  else localStorage.removeItem('yahxi_token');
}

export async function apiFetch(path, options = {}) {
  const base = getServerBaseUrl();
  const headers = { ...(options.headers || {}) };
  const token = getToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const isFormData = options.body instanceof FormData;
  if (!isFormData && options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${base}${path}`, {
    ...options,
    headers,
    body: !isFormData && options.body && typeof options.body !== 'string'
      ? JSON.stringify(options.body)
      : options.body,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `İstek hatası (${res.status})`);
  }
  return data;
}
