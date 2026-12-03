import { describe, it, expect, vi } from 'vitest';
import { HttpErrorResponse } from '@angular/common/http';
import { FormBuilder } from '@angular/forms';
import { of, throwError } from 'rxjs';
import { AjusteStockCreate } from './ajuste-stock-create';

function setup() {
  const service = { listarProductos: () => of([
    { id: 1, nombre: 'PESCADO', maneja_stock: true, stock: 10, maneja_stock_preparado: true, stock_preparado: 4 },
    { id: 2, nombre: 'BEBIDA', maneja_stock: true, stock: 5 },
  ]), crearAjusteStock: vi.fn((_data: unknown) => of({})) };
  const router = { navigate: vi.fn() };
  const modificadores = { listarModificadores: () => of([
    { nombre: 'Sabores', activo: true, opciones: [{ id: 3, nombre: 'Naranja', activo: true, maneja_stock: true, stock: 0 }] },
  ]) };
  const component = new AjusteStockCreate(new FormBuilder(), service as any, modificadores as any, router as any, { success: vi.fn() } as any);
  component.ngOnInit();
  return { component, service, router };
}

function stockCambiado(stock: number, cortados: number | null = null) {
  return throwError(() => new HttpErrorResponse({
    status: 409,
    error: { stock_actual: stock, stock_preparado_actual: cortados },
  }));
}

describe('Ajuste conjunto de stock', () => {
  it('muestra el conteo cortado del pescado y envía ambos valores juntos', () => {
    const { component: c, service } = setup();
    c.control('destino').setValue('producto:1');
    expect(c.preparado()).toBe(true);
    expect(c.control('stock_preparado_final').value).toBe(4);
    c.control('tipo').setValue('CORRECCION'); c.control('cantidad').setValue(8); c.control('stock_preparado_final').setValue(3);
    c.guardar();
    expect(service.crearAjusteStock).toHaveBeenCalledWith(expect.objectContaining({ producto_id: 1, cantidad: 8, stock_esperado: 10, stock_preparado_final: 3, stock_preparado_esperado: 4 }));
  });
  it('oculta y no envía cortados para productos que no lo controlan', () => {
    const { component: c, service } = setup();
    c.control('destino').setValue('producto:1'); c.control('destino').setValue('producto:2');
    expect(c.preparado()).toBe(false); expect(c.control('stock_preparado_final').value).toBeNull();
    c.guardar();
    expect(service.crearAjusteStock.mock.calls[0][0]).not.toHaveProperty('stock_preparado_final');
    expect(service.crearAjusteStock.mock.calls[0][0]).not.toHaveProperty('stock_esperado');
  });

  it('actualiza total y cortados sin alterar las cantidades escritas ni reintentar automáticamente', () => {
    const { component, service, router } = setup();
    service.crearAjusteStock.mockReturnValueOnce(stockCambiado(9, 3));
    component.form.patchValue({ destino: 'producto:1', tipo: 'CORRECCION', cantidad: 8, stock_preparado_final: 2, motivo: 'Conteo de la tarde' });

    component.guardar();

    expect(component.conflictoStock()).toEqual({ stockAnterior: 10, stockActual: 9, cortadosAnteriores: 4, cortadosActuales: 3 });
    expect(component.nombreSeleccionado()).toBe('PESCADO — Stock: 9 · Cortados: 3');
    expect(component.form.value).toMatchObject({ cantidad: 8, stock_preparado_final: 2, motivo: 'Conteo de la tarde' });
    expect(component.loading()).toBe(false);
    expect(service.crearAjusteStock).toHaveBeenCalledTimes(1);
    expect(router.navigate).not.toHaveBeenCalled();

    component.form.patchValue({ cantidad: 7, stock_preparado_final: 1 });
    component.guardar();

    expect(service.crearAjusteStock).toHaveBeenLastCalledWith(expect.objectContaining({
      cantidad: 7, stock_esperado: 9, stock_preparado_final: 1, stock_preparado_esperado: 3,
    }));
    expect(router.navigate).toHaveBeenCalledWith(['/app/ajustes-stock']);
  });

  it('actualiza una opción desde cero, conserva el conteo y comprueba el stock en cada intento', () => {
    const { component, service, router } = setup();
    service.crearAjusteStock.mockReturnValueOnce(stockCambiado(1)).mockReturnValueOnce(stockCambiado(2));
    component.form.patchValue({ destino: 'opcion:3', tipo: 'CORRECCION', cantidad: 0 });

    component.guardar();
    expect(service.crearAjusteStock).toHaveBeenLastCalledWith(expect.objectContaining({ modificador_opcion_id: 3, stock_esperado: 0, cantidad: 0 }));
    expect(component.nombreSeleccionado()).toBe('Sabores / Naranja — Stock: 1');
    expect(component.control('cantidad').value).toBe(0);

    component.guardar();
    expect(service.crearAjusteStock).toHaveBeenLastCalledWith(expect.objectContaining({ modificador_opcion_id: 3, stock_esperado: 1, cantidad: 0 }));
    expect(component.conflictoStock()).toMatchObject({ stockAnterior: 1, stockActual: 2 });
    expect(router.navigate).not.toHaveBeenCalled();
  });
});
