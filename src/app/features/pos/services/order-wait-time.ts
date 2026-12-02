export function formatOrderElapsed(createdAt: string | null | undefined, end: number): string | null {
  if (!createdAt || !Number.isFinite(end)) return null;
  const start = Date.parse(createdAt);
  if (!Number.isFinite(start)) return null;
  const minutes = Math.floor(Math.max(0, end - start) / 60000);
  if (minutes < 60) return `${minutes}min`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}min`;
}
