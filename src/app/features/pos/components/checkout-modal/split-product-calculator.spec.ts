import { allocateSplitProducts, buildSplitProducts, checkoutLineTotal } from './split-product-calculator';
import { CartItem } from '../../services/pos-service';
const item = (id: number, cantidad: number, price: number, extra = {}) => ({ id, cantidad, precio_unitario: price, subtotal: cantidad * price, producto: { id, nombre: 'Producto ' + id }, ...extra }) as CartItem;

describe('Calculador de reparto por producto', () => {
  it('incluye recargos y el descuento efectivo al calcular la línea', () => {
    expect(checkoutLineTotal(item(1, 2, 50, { descuento_unitario: 5, modificadores: [{ precio_extra: 3 }] }))).toBe(96);
    expect(checkoutLineTotal(item(1, 2, 50, { descuento_tipo: 'porcentaje', descuento_valor: 10 }))).toBe(90);
  });
  it('reparte exactamente las unidades entre partes sin duplicar productos', () => {
    const products = buildSplitProducts([item(1, 2, 50), item(2, 1, 20)], 120);
    expect(allocateSplitProducts(products, [1, 2], { 1: { 1: 1, 2: 1 }, 2: { 1: 1 } })).toEqual([
      { id: 1, cents: 7000, cantidad: 2 }, { id: 2, cents: 5000, cantidad: 1 },
    ]);
    expect(allocateSplitProducts(products, [1, 2], { 1: { 1: 10 }, 2: { 1: 10, 2: 1 } })).toEqual([
      { id: 1, cents: 10000, cantidad: 2 }, { id: 2, cents: 2000, cantidad: 1 },
    ]);
  });
  it('distribuye descuentos globales y abonos proporcionalmente sin perder centavos', () => {
    const products = buildSplitProducts([item(1, 3, 10)], 10);
    expect(allocateSplitProducts(products, [1, 2, 3], { 1: { 1: 1 }, 2: { 1: 1 }, 3: { 1: 1 } }).map(p => p.cents)).toEqual([334, 333, 333]);
    const discounted = buildSplitProducts([item(1, 2, 50, { descuento_unitario: 10 }), item(2, 1, 20)], 50);
    expect(discounted.map(p => p.cents)).toEqual([4000, 1000]);
    expect(allocateSplitProducts(discounted, [1, 2], { 1: { 1: 1 }, 2: { 1: 1, 2: 1 } }).map(p => p.cents)).toEqual([2000, 3000]);
  });
  it('distribuye los centavos sobrantes de manera estable entre diferentes productos', () => {
    const products = buildSplitProducts([item(1, 1, 1), item(2, 1, 1), item(3, 1, 1)], 1);
    expect(products.map(p => p.cents)).toEqual([34, 33, 33]);
  });
  it('no altera las líneas ni crea arreglos por cada unidad', () => {
    const original = [item(1, 10000, 5)]; const before = JSON.stringify(original);
    const p = buildSplitProducts(original, 50000); expect(p).toHaveLength(1);
    expect(allocateSplitProducts(p, [1, 2], { 1: { 1: 9999 }, 2: { 1: 1 } }).map(p => p.cents)).toEqual([4999500, 500]);
    expect(JSON.stringify(original)).toBe(before);
  });
  it('ignora cantidades inválidas y no ofrece cálculo cuando no hay importe repartible', () => {
    expect(buildSplitProducts([item(1, 1.5, 10)], 15)).toEqual([]);
    expect(buildSplitProducts([item(1, 1, 0)], 10)).toEqual([]);
    expect(buildSplitProducts([item(1, 1, 10)], 0)).toEqual([]);
    expect(buildSplitProducts([item(1, 1, 10)], Infinity)).toEqual([]);
  });
});
