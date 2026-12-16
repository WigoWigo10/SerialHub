export function toHex(buffer: Uint8Array): string {
  return Array.from(buffer)
    .map(byte => byte.toString(16).toUpperCase().padStart(2, '0'))
    .join(' ');
}

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB'];

/** Tamanho legível em base 1024 (1 KB = 1024 B), com no máximo uma casa decimal. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) { value /= 1024; unit += 1; }
  const rounded = unit === 0 ? String(Math.round(value)) : (Math.round(value * 10) / 10).toString();
  return `${rounded} ${BYTE_UNITS[unit]}`;
}
