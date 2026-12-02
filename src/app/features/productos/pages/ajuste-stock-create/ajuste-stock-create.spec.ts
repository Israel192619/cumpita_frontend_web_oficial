import { describe, it, expect, vi } from 'vitest';
import { FormBuilder } from '@angular/forms';
import { of } from 'rxjs';
import { AjusteStockCreate } from './ajuste-stock-create';

function setup() {
  const service = { listarProductos: () => of([
    { id: 1, nombre: 'PESCADO', maneja_stock: true, stock: 10, maneja_stock_preparado: true, stock_preparado: 4 },
    { id: 2, nombre: 'BEBIDA', maneja_stock: true, stock: 5 },
  ]), crearAjusteStock: vi.fn((_data: unknown) => of({})) };
  const component = new AjusteStockCreate(new FormBuilder(), service as any, { listarModificadores: () => of([]) } as any, { navigate: vi.fn() } as any, { success: vi.fn() } as any);
  component.ngOnInit();
  return { component, service };
}
describe('Ajuste conjunto de stock', () => {
  it('muestra el conteo cortado del pescado y envía ambos valores juntos', () => {
    const { component: c, service } = setup();
    c.control('destino').setValue('producto:1');
    expect(c.preparado()).toBe(true);
    expect(c.control('stock_preparado_final').value).toBe(4);
    c.control('tipo').setValue('CORRECCION'); c.control('cantidad').setValue(8); c.control('stock_preparado_final').setValue(3);
    c.guardar();
    expect(service.crearAjusteStock).toHaveBeenCalledWith(expect.objectContaining({ producto_id: 1, cantidad: 8, stock_preparado_final: 3, stock_preparado_esperado: 4 }));
  });
  it('oculta y no envía cortados para productos que no lo controlan', () => {
    const { component: c, service } = setup();
    c.control('destino').setValue('producto:1'); c.control('destino').setValue('producto:2');
    expect(c.preparado()).toBe(false); expect(c.control('stock_preparado_final').value).toBeNull();
    c.guardar();
    expect(service.crearAjusteStock.mock.calls[0][0]).not.toHaveProperty('stock_preparado_final');
  });
});
