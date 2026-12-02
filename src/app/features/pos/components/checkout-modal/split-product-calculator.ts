import { resolveApiAssetUrl } from '@app/core/utils/asset-url';
import { CartItem } from '../../services/pos-service';

export interface SplitProduct { id: number; nombre: string; imagenUrl: string; detalle: string; cantidad: number; cents: number; base: number; extra: number; }
export interface SplitProductPart { id: number; cents: number; cantidad: number; }
export type ProductSelections = Record<number, Record<number, number>>;
const cents = (n: number) => Math.round((n + Number.EPSILON) * 100);

export function checkoutLineTotal(item: CartItem): number {
  const price = Number(item.precio_unitario) || 0;
  const extras = (item.modificadores ?? []).reduce((s, m) => s + (Number(m.precio_extra) || 0), 0);
  const discount = item.descuento_unitario ?? (item.descuento_tipo === 'porcentaje'
    ? Math.round(price * Math.min(100, Math.max(0, Number(item.descuento_valor) || 0))) / 100
    : item.descuento_tipo === 'monto' ? Math.max(0, Number(item.descuento_valor) || 0) : 0);
  return cents(Math.max(0, price + extras - Math.min(price, discount)) * item.cantidad) / 100;
}

/** Reparte centavos, descuentos y abonos sin alterar el total ni crear unidades de inventario. */
export function buildSplitProducts(items: CartItem[], target: number): SplitProduct[] {
  if (!Number.isFinite(target) || target <= 0 || items.some(i => !Number.isSafeInteger(i.cantidad) || i.cantidad <= 0)) return [];
  const weights = items.map(i => cents(checkoutLineTotal(i)));
  if (weights.some(w => !Number.isSafeInteger(w) || w < 0) || !Number.isSafeInteger(cents(target))) return [];
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) return [];
  const targetCents = cents(target);
  const raw = weights.map(w => w / sum * targetCents);
  const allocated = raw.map(Math.floor);
  let remaining = targetCents - allocated.reduce((a, b) => a + b, 0);
  const order = raw.map((n, index) => ({ index, remainder: n - allocated[index] })).sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const row of order) { if (remaining-- <= 0) break; allocated[row.index]++; }
  return items.map((item, index) => ({
    id: item.id, nombre: item.producto.nombre,
    imagenUrl: resolveApiAssetUrl(item.producto.imagen_url) || '/images/no-image.png',
    detalle: [item.combinacion_nombre, ...(item.modificadores ?? []).map(m => m.opcion_nombre), item.nota].filter(Boolean).join(' · '),
    cantidad: item.cantidad, cents: allocated[index], base: Math.floor(allocated[index] / item.cantidad), extra: allocated[index] % item.cantidad,
  }));
}

export function allocateSplitProducts(products: SplitProduct[], partIds: number[], selections: ProductSelections): SplitProductPart[] {
  const assigned = new Map<number, number>();
  return partIds.map(id => {
    let total = 0, cantidad = 0;
    for (const p of products) {
      const start = assigned.get(p.id) ?? 0;
      const requested = Number(selections[id]?.[p.id] ?? 0);
      const qty = Math.min(p.cantidad - start, Math.max(0, Number.isFinite(requested) ? Math.floor(requested) : 0));
      // Los centavos sobrantes se asignan a las primeras unidades, sin crear un arreglo por unidad.
      total += qty * p.base + Math.min(start + qty, p.extra) - Math.min(start, p.extra);
      cantidad += qty;
      assigned.set(p.id, start + qty);
    }
    return { id, cents: total, cantidad };
  });
}
