import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { ToastrService } from 'ngx-toastr';
import { AuthService } from '@app/core/services/auth-service';
import { ThemeService } from '@app/core/services/theme-service';
import { ConfirmDialogService } from '@app/shared/services/confirm-dialog-service';
import { CategoriaService } from '@app/features/categorias/services/categoria-service';
import { ProductoService } from '@app/features/productos/services/producto-service';
import { ReverbService } from '@app/core/services/reverb-service';
import { PosService, Order } from '../../services/pos-service';
import { PosHome, posErrorMessage } from './pos-home';
import { Producto } from '@app/core/models/producto';
import { OfflineSalesService } from '../../services/offline-sales-service';
import { signal } from '@angular/core';
import { of, Subject } from 'rxjs';

function crearComponente() {
  TestBed.configureTestingModule({
      imports: [PosHome],
      providers: [
        { provide: PosService, useValue: {} },
        { provide: OfflineSalesService, useValue: {
          pendingCount: signal(0), syncing: signal(false), needsAttention: signal(0),
          synced: new Subject<number>(), start: () => Promise.resolve(), stop: () => undefined,
        } },
        { provide: CategoriaService, useValue: {} },
        { provide: ProductoService, useValue: {} },
        { provide: ToastrService, useValue: { error: () => undefined, info: () => undefined } },
        { provide: ActivatedRoute, useValue: { snapshot: { data: {} } } },
        { provide: Router, useValue: {} },
        { provide: ConfirmDialogService, useValue: {} },
        { provide: ReverbService, useValue: {} },
        { provide: AuthService, useValue: {} },
        { provide: ThemeService, useValue: {} },
      ],
  }).overrideComponent(PosHome, { set: { template: '', imports: [], styles: [], styleUrls: [] } });
  const component = TestBed.createComponent(PosHome).componentInstance;
  (component as any).liberarReservas = () => {};
  return component;
}

describe('Mensajes al guardar una venta', () => {
  it('muestra el primer error de validación enviado por el servidor', () => {
    expect(posErrorMessage({ error: { errors: { fecha_programada: ['La fecha y hora de la preorden ya pasó.'] } } }, 'Error general'))
      .toBe('La fecha y hora de la preorden ya pasó.');
  });
});

describe('Reinicio del POS después de cobrar', () => {
  beforeEach(() => localStorage.clear());

  it('agrega inmediatamente el producto al confirmar su código SKU', () => {
    const component = crearComponente();
    const producto = {
      id: 21, categoria_id: 1, nombre: 'Coca-Cola 2L', sku: 'BEB-101',
      precio: 15, activo: true, maneja_stock: false,
    } as Producto;
    component.allProductos.set([producto]);
    (component as any).globalProductsLoaded = true;
    component.productSearchQuery.set('beb-101');
    let agregado: Producto | null = null;
    component.onProductAdded = productoAgregado => { agregado = productoAgregado; };

    component.onProductSearchSubmitted();

    expect(agregado).toBe(producto);
    expect(component.productSearchQuery()).toBe('');
  });

  it('descarta los pagos del pedido anterior antes de empezar otra venta', () => {
    const component = crearComponente();
    component.editingOrder.set({
      id: 1,
      total: 200,
      pagos: [{ monto_pagado: 200 }],
    } as Order);
    component.isEditingOrder.set(true);
    expect(component.paidAmount()).toBe(200);

    // El pago se completó; el siguiente cliente lleva productos por Bs 40.
    (component as any).liberarReservas = () => {};
    (component as any).finalizarVenta(false);
    component.carrito.set([{
      id: 2,
      cantidad: 1,
      precio_unitario: 40,
      subtotal: 40,
      producto: { id: 2, nombre: 'Nuevo producto' },
    }] as any);

    expect(component.editingOrder()).toBeNull();
    expect(component.paidAmount()).toBe(0);
    expect(component.total()).toBe(40);
  });

  it('restablece los productos a mesa al volver desde llevar o delivery', () => {
    const component = crearComponente();
    component.carrito.set([
      { id: 1, producto: { id: 1, nombre: 'Sopa' }, cantidad: 1, precio_unitario: 10, subtotal: 10, destino_entrega: 'mesa' },
      { id: 2, producto: { id: 2, nombre: 'Pollo' }, cantidad: 1, precio_unitario: 17, subtotal: 17, destino_entrega: 'mesa' },
    ] as any);

    component.onOrderTypeChanged('delivery');
    expect(component.carrito().every(item => item.destino_entrega === 'llevar')).toBe(true);

    component.onOrderTypeChanged('dine-in');
    expect(component.carrito().every(item => item.destino_entrega === 'mesa')).toBe(true);
  });

  it('vuelve todos los productos a mesa aunque Mesa ya estuviera activa', () => {
    const component = crearComponente();
    component.carrito.set([
      { id: 1, producto: { id: 1, nombre: 'Sopa' }, cantidad: 1, precio_unitario: 10, subtotal: 10, destino_entrega: 'llevar' },
    ] as any);

    component.onOrderTypeChanged('dine-in');

    expect(component.carrito()[0].destino_entrega).toBe('mesa');
  });

  it('aplica siempre el destino correspondiente al cambiar entre Mesa, Llevar y Delivery', () => {
    const component = crearComponente();
    component.carrito.set([
      { id: 1, producto: { id: 1, nombre: 'Pescado' }, cantidad: 1, precio_unitario: 60, subtotal: 60, destino_entrega: 'mesa' },
    ] as any);

    component.onOrderTypeChanged('to-go');
    expect(component.orderType()).toBe('to-go');
    expect(component.carrito()[0].destino_entrega).toBe('llevar');

    component.onOrderTypeChanged('delivery');
    expect(component.orderType()).toBe('delivery');
    expect(component.carrito()[0].destino_entrega).toBe('llevar');

    component.onOrderTypeChanged('dine-in');
    expect(component.orderType()).toBe('dine-in');
    expect(component.carrito()[0].destino_entrega).toBe('mesa');
  });

  it('divide una sola unidad para llevar cuando el producto tiene cantidad mayor a uno', () => {
    const component = crearComponente();
    component.carrito.set([{
      id: 11, producto: { id: 7, nombre: 'Pescado', activo: true }, cantidad: 3,
      precio_unitario: 60, subtotal: 180, destino_entrega: 'mesa',
    }] as any);

    component.onItemDestinationChanged({ itemId: 11, destino: 'llevar', cantidad: 1 });

    expect(component.carrito()).toHaveLength(2);
    expect(component.carrito().find(item => item.destino_entrega === 'mesa')?.cantidad).toBe(2);
    expect(component.carrito().find(item => item.destino_entrega === 'llevar')?.cantidad).toBe(1);
    expect(component.total()).toBe(180);
  });

  it('al dividir un detalle guardado conserva el original y crea una unidad nueva', () => {
    const component = crearComponente();
    component.carrito.set([{
      id: 12, orden_detalle_id: 90, producto: { id: 7, nombre: 'Pescado', activo: true }, cantidad: 3,
      precio_unitario: 60, subtotal: 180, destino_entrega: 'mesa',
    }] as any);

    component.onItemDestinationChanged({ itemId: 12, destino: 'llevar', cantidad: 1 });

    const mesa = component.carrito().find(item => item.destino_entrega === 'mesa');
    const llevar = component.carrito().find(item => item.destino_entrega === 'llevar');
    expect(mesa?.orden_detalle_id).toBe(90);
    expect(mesa?.cantidad).toBe(2);
    expect(llevar?.orden_detalle_id).toBeUndefined();
    expect(llevar?.cantidad).toBe(1);
  });

  it('recupera el pedido en proceso después de recargar la pantalla', () => {
    const original = crearComponente();
    original.carrito.set([{
      id: 44,
      cantidad: 2,
      precio_unitario: 45,
      subtotal: 90,
      producto: { id: 5, nombre: 'Pescado mediano', activo: true },
      nota: 'Sin limón',
      modificadores: [{ modificador_id: 1, opcion_id: 4, opcion_nombre: 'Ensalada', precio_extra: 0 }],
    }] as any);
    original.selectedCliente.set({ id: 7, nombre: 'Cliente prueba', telefono: '70000000' });
    original.orderType.set('delivery');
    original.orderComment.set('Entregar todo junto');
    (original as any).persistCurrentDraft();

    original.carrito.set([]);
    original.selectedCliente.set(null);
    original.orderType.set('dine-in');
    original.orderComment.set('');
    (original as any).restoreSavedDraft();

    expect(original.carrito()).toHaveLength(1);
    expect(original.carrito()[0].cantidad).toBe(2);
    expect(original.carrito()[0].nota).toBe('Sin limón');
    expect(original.selectedCliente()?.nombre).toBe('Cliente prueba');
    expect(original.orderType()).toBe('delivery');
    expect(original.orderComment()).toBe('Entregar todo junto');
  });

  it('elimina el borrador cuando la venta termina correctamente', () => {
    const component = crearComponente();
    component.carrito.set([{
      id: 45,
      cantidad: 1,
      precio_unitario: 60,
      subtotal: 60,
      producto: { id: 7, nombre: 'Pescado desespinado', activo: true },
    }] as any);
    component.selectedCliente.set({ id: 8, nombre: 'Cliente' });
    (component as any).persistCurrentDraft();

    expect(localStorage.length).toBe(1);
    (component as any).finalizarVenta(false);
    expect(localStorage.length).toBe(0);
  });

  it('al cancelar elimina también las copias creadas antes de identificar al cajero', () => {
    const component = crearComponente();
    localStorage.setItem('tonito-order-draft-v1:current:pos', '{}');
    localStorage.setItem('tonito-order-draft-v2:pos', '{}');

    component.onCartCleared();

    expect(localStorage.getItem('tonito-order-draft-v1:current:pos')).toBeNull();
    expect(localStorage.getItem('tonito-order-draft-v2:pos')).toBeNull();
  });

  it('abre el selector si se desactiva una presa predeterminada de un pollo doble', () => {
    const component = crearComponente();
    const producto: Producto = {
      id: 9, categoria_id: 1, nombre: 'Pollo doble presa', precio: 28,
      activo: true, maneja_stock: false, modificadores: [{
        id: 4, nombre: 'Presas de pollo', tipo: 'multiple', requerido: true,
        cantidad_requerida: 2, cantidad_es_maxima: false, activo: true, opciones: [
          { id: 13, nombre: 'Ala', precio_extra: 0, predeterminado: true, activo: true },
          { id: 14, nombre: 'Entre pierna', precio_extra: 0, predeterminado: true, activo: false },
          { id: 15, nombre: 'Pecho', precio_extra: 0, predeterminado: false, activo: true },
        ],
      }],
    };
    expect((component as any).getDefaultModifierStockProblem(producto, 1)).toContain('exactamente 2');
    component.carrito.set([{
      id: 1, producto, cantidad: 1, precio_unitario: 28, subtotal: 28,
      modificadores: [{ modificador_id: 4, opcion_id: 13, opcion_nombre: 'Ala', precio_extra: 0 }],
    }]);
    expect((component as any).stopIfModifierStockIsInsufficient()).toBe(true);
  });

  it('no vuelve a reservar presas que ya fueron descontadas al editar una orden', () => {
    const component = crearComponente();
    component.isEditingOrder.set(true);
    let accepted = false;
    let synchronized = false;
    (component as any).productoService = {
      sincronizarReservasStock: () => {
        synchronized = true;
        return of({});
      },
    };

    component.onModifierReservationRequested({
      reservation: {
        original: [{ modificador_id: 4, opcion_id: 13, opcion_nombre: 'Ala', precio_extra: 0 }],
        draft: [{ modificador_id: 4, opcion_id: 15, opcion_nombre: 'Pecho', precio_extra: 0 }],
        quantity: 1,
      },
      accept: () => { accepted = true; },
      reject: () => undefined,
    });

    expect(accepted).toBe(true);
    expect(synchronized).toBe(false);
  });

  it('mantiene la reserva entre cajas al elegir presas para una venta nueva', () => {
    const component = crearComponente();
    let accepted = false;
    let synchronized = false;
    (component as any).productoService = {
      sincronizarReservasStock: () => {
        synchronized = true;
        return of({});
      },
    };

    component.onModifierReservationRequested({
      reservation: {
        original: [{ modificador_id: 4, opcion_id: 13, opcion_nombre: 'Ala', precio_extra: 0 }],
        draft: [{ modificador_id: 4, opcion_id: 15, opcion_nombre: 'Pecho', precio_extra: 0 }],
        quantity: 1,
      },
      accept: () => { accepted = true; },
      reject: () => undefined,
    });

    expect(synchronized).toBe(true);
    expect(accepted).toBe(true);
  });
});
