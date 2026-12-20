export function display(v) {
  if (v === null || v === undefined) return '';
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

export function parseCell(input, original) {
  if (typeof original === 'string' || original === undefined) return input;
  if (input === '' && original === null) return null;
  try { return JSON.parse(input); } catch { return input; }
}

export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export async function apiJson(url, opts) {
  const r = await fetch(url, opts);
  const body = await r.json().catch(() => ({}));
  return { status: r.status, ok: r.ok, body };
}
