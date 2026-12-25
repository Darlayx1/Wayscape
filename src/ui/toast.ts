export type ToastTone = 'info' | 'warn' | 'danger';

export function showToast(message: string, tone: ToastTone = 'info', durationMs = 2600): void {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const el = document.createElement('div');
  el.className = `toast ${tone === 'warn' ? 'toast-warn' : tone === 'danger' ? 'toast-danger' : ''}`;
  el.innerHTML = `<span class="toast-dot"></span><span>${escapeHtml(message)}</span>`;
  container.appendChild(el);

  while (container.children.length > 3) {
    container.firstElementChild?.remove();
  }

  setTimeout(() => {
    el.classList.add('toast-leaving');
    setTimeout(() => el.remove(), 240);
  }, durationMs);
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
