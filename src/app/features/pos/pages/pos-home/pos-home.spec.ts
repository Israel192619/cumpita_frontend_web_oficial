import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { ToastrService } from 'ngx-toastr';
import { AuthService } from '@app/core/services/auth-service';
import { ThemeService } from '@app/core/services/theme-service';
import { ConfirmDialogService } from '@app/shared/services/confirm-dialog-service';
import { CategoriaService } from '@app/features/categorias/services/categoria-service';
import { ProductoService } from '@app/features/productos/services/producto-service';
import { ReverbService } from '@app/core/services/reverb-service';
import { PosService, Order, Mesa } from '../../services/pos-service';
import { PosHome, posErrorMessage } from './pos-home';
import { Producto } from '@app/core/models/producto';
import { OfflineSalesService } from '../../services/offline-sales-service';
import { signal } from '@angular/core';
import { of, Subject } from 'rxjs';

function crearComponente(cajeroId = 7) {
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
        { provide: ToastrService, useValue: { error: () => undefined, info: () => undefined, warning: vi.fn() } },
        { provide: ActivatedRoute, useValue: { snapshot: { data: {}, queryParamMap: convertToParamMap({}) } } },
        { provide: Router, useValue: {} },
        { provide: ConfirmDialogService, useValue: { confirm: vi.fn(() => of(false)) } },
        { provide: ReverbService, useValue: {} },
        { provide: AuthService, useValue: { usuarioActual: signal({ id: cajeroId }), logout: vi.fn(() => of(null)) } },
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

describe('Sincronización de inventario', () => {
  it('ignora una lectura anterior y bloquea el producto que se agotó en otra caja', () => {
    const component = crearComponente();
    const producto: Producto = {
      id: 5, categoria_id: 1, nombre: 'Pescado mediano', precio: 45,
      activo: true, maneja_stock: true, stock: 1,
    };
    const lecturaAnterior = new Subject<Producto[]>();
    TestBed.inject(ProductoService).listarProductos = vi.fn()
      .mockReturnValueOnce(lecturaAnterior)
      .mockReturnValueOnce(of([{ ...producto, stock: 0, stock_disponible: 0 }]));

    component.onStockAdjusted();
    component.onStockAdjusted();
    lecturaAnterior.next([producto]);

    expect(component.productos()[0].stock).toBe(0);
    expect(component.allProductos()[0].stock).toBe(0);
    component.onProductAdded(producto);
    expect((component as any).pendingProductAdds.size).toBe(0);
  });
});

describe('Navegación móvil de Caja', () => {
  it('actualiza el contador con las unidades reales del carrito', () => {
    const component = crearComponente();
    expect(component.mobileCartCount()).toBe(0);
    component.carrito.set([{ cantidad: 2 }, { cantidad: 1 }] as any);
    expect(component.mobileCartCount()).toBe(3);
    component.carrito.set([{ cantidad: 1 }] as any);
    expect(component.mobileCartCount()).toBe(1);
  });

  it('cierra Acciones al abrir Productos y no permite abrirlo durante el cobro', () => {
    const component = crearComponente();
    component.isMobileActionsOpen.set(true);
    component.isCheckoutModalOpen.set(true);
    component.openProductSelector();
    expect(component.isProductSelectorOpen()).toBe(false);
    expect(component.mobileNavBlocked()).toBe(true);
    component.isCheckoutModalOpen.set(false);
    component.openProductSelector();
    expect(component.isMobileActionsOpen()).toBe(false);
    expect(component.isProductSelectorOpen()).toBe(true);
    component.closeProductSelector();
    expect(component.mobileNavBlocked()).toBe(false);
  });

  it('mantiene el carrito al cerrar el menú de acciones', () => {
    const component = crearComponente();
    component.carrito.set([{ cantidad: 2 }] as any);
    component.isMobileActionsOpen.set(true);
    component.focusMobileCart();
    expect(component.isMobileActionsOpen()).toBe(false);
    expect(component.mobileCartCount()).toBe(2);
  });

  it('cierra el abanico al elegir una acción y no lo abre durante un cobro', () => {
    const component = crearComponente();
    const delivery = vi.spyOn(component, 'onDeliveriesRequested').mockImplementation(() => {});
    component.isCheckoutModalOpen.set(true);
    component.toggleMobileActions();
    expect(component.isMobileActionsOpen()).toBe(false);
    component.isCheckoutModalOpen.set(false);
    component.toggleMobileActions();
    component.runMobileAction('delivery');
    expect(delivery).toHaveBeenCalledOnce();
    expect(component.isMobileActionsOpen()).toBe(false);
  });

  it('no ejecuta arqueos, gastos o movimientos desde un menú cerrado o sin acceso', () => {
    const component = crearComponente();
    const caja = vi.spyOn(component, 'openMobileCaja').mockImplementation(() => {});
    const gasto = vi.spyOn(component, 'abrirModalGasto').mockImplementation(() => {});
    const movimiento = vi.spyOn(component, 'abrirModalMovimiento').mockImplementation(() => {});
    component.runMobileAction('caja');
    component.toggleMobileActions();
    component.runMobileAction('expense');
    component.runMobileAction('movement');
    expect(caja).not.toHaveBeenCalled();
    expect(gasto).not.toHaveBeenCalled();
    expect(movimiento).not.toHaveBeenCalled();
    expect(component.isMobileActionsOpen()).toBe(true);
  });

  it('abre la confirmación de salida al elegir la caja compartida en móvil', () => {
    const component = crearComponente();
    component.cajaActual.set({
      id: 17, user_id: 3, monto_apertura: 100, fecha_apertura: '2026-12-17T09:00:00-04:00',
      estado: 'abierta', es_compartida: true, puede_cerrar: false,
    });
    component.toggleMobileActions();

    component.runMobileAction('caja');

    expect(component.isMobileActionsOpen()).toBe(false);
    expect(component.isCajaModalOpen()).toBe(true);
    expect(component.cajaModalMode()).toBe('salir');
  });

  it('abre Yo solo para Caja y vuelve al carrito sin descartar productos', () => {
    const component = crearComponente();
    component.carrito.set([{ cantidad: 2 }] as any);
    component.openMobileProfile();
    expect(component.mobileProfileOpen()).toBe(false);
    component.isCajero.set(true);
    component.isMobileActionsOpen.set(true);
    component.openMobileProfile();
    expect(component.mobileProfileOpen()).toBe(true);
    expect(component.isMobileActionsOpen()).toBe(false);
    component.focusMobileCart();
    expect(component.mobileProfileOpen()).toBe(false);
    expect(component.mobileCartCount()).toBe(2);
  });

  it('pide confirmación en Yo y no cierra sesión al cancelar', () => {
    const component = crearComponente();
    component.isCajero.set(true);
    const confirm = vi.mocked(TestBed.inject(ConfirmDialogService).confirm);
    const auth = TestBed.inject(AuthService);
    component.onBackRequested(true);
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({
      confirmText: 'Cerrar sesión', message: expect.stringContaining('no cierra el turno'),
    }));
    expect(auth.logout).not.toHaveBeenCalled();
    confirm.mockReturnValueOnce(of(true));
    component.onBackRequested(true);
    expect(auth.logout).toHaveBeenCalledOnce();
  });

  it('protege ventas sin sincronizar aun si aparecen durante la confirmación', () => {
    const component = crearComponente();
    component.isCajero.set(true);
    const pending = vi.spyOn(component, 'offlinePendingCount').mockReturnValue(1);
    const sync = vi.spyOn(component, 'retryOfflineSales').mockImplementation(() => {});
    const confirm = vi.mocked(TestBed.inject(ConfirmDialogService).confirm);
    const auth = TestBed.inject(AuthService);
    component.onBackRequested(true);
    expect(sync).toHaveBeenCalledOnce();
    expect(confirm).not.toHaveBeenCalled();
    pending.mockReturnValue(0);
    const decision = new Subject<boolean>();
    confirm.mockReturnValueOnce(decision);
    component.onBackRequested(true);
    pending.mockReturnValue(1);
    decision.next(true);
    decision.complete();
    expect(sync).toHaveBeenCalledTimes(2);
    expect(auth.logout).not.toHaveBeenCalled();
  });
});

describe('Descuentos al editar una venta', () => {
  it('mantiene los importes vendidos y aplica las reglas vigentes a las líneas nuevas y a los cambios explícitos', () => {
    const component = crearComponente();
    const producto: Producto = { id: 21, categoria_id: 1, nombre: 'Pescado', precio: 60, activo: true, maneja_stock: false };
    const conDescuento = { id: 1, orden_detalle_id: 40, producto, cantidad: 1, precio_unitario: 60, subtotal: 60,
      descuento_tipo: 'monto' as const, descuento_valor: 5, descuento_unitario: 5 };
    const sinDescuento = { id: 2, orden_detalle_id: 41, producto, cantidad: 1, precio_unitario: 60, subtotal: 60 };
    const nueva = { ...sinDescuento, id: 3, orden_detalle_id: undefined };
    component.isEditingOrder.set(true);
    component.editingOrder.set({ cliente_id: 1 } as Order);
    component.originalCarrito.set([conDescuento, sinDescuento]);
    component.carrito.set([{ ...conDescuento, nota: 'SIN SAL' }, sinDescuento, nueva]);
    component.selectedCliente.set({ id: 1, nombre: 'CLIENTE' });
    expect(component.descuentosUnitarios()).toEqual({ 1: 5, 2: 0, 3: 0 });
    expect(component.total()).toBe(175);

    component.selectedCliente.set({ id: 1, nombre: 'CLIENTE', descuentos: [{ producto_id: 21, tipo: 'monto', valor: 10, activo: true }] });
    expect(component.descuentosUnitarios()).toEqual({ 1: 5, 2: 0, 3: 10 });
    component.onItemDiscountChanged({ itemId: 1, tipo: 'monto', valor: 8 });
    expect(component.descuentosUnitarios()).toEqual({ 1: 8, 2: 0, 3: 10 });
    expect(component.total()).toBe(162);
  });
});

describe('Reinicio del POS después de cobrar', () => {
  beforeEach(() => localStorage.clear());

  it('reutiliza solo las unidades originales de una orden que ya descontó el stock', () => {
    const component = crearComponente();
    const producto: Producto = {
      id: 21, categoria_id: 1, nombre: 'Pescado', precio: 60, activo: true, maneja_stock: true, stock_disponible: 0,
    };
    const item = { id: 1, orden_detalle_id: 40, producto, cantidad: 1, precio_unitario: 60, subtotal: 60 };
    component.originalCarrito.set([item]);
    component.carrito.set([{ ...item, nota: 'SIN SAL' }]);
    component.isEditingOrder.set(true);
    expect(component.productStockById()[21]).toBe(1);

    component.baseStockByProductId.set({ 21: 2 });
    expect(component.productStockById()[21]).toBe(3);
    component.editingCustomerRequest.set(true);
    expect(component.productStockById()[21]).toBe(2);
    component.editingCustomerRequest.set(false);
    component.isEditingOrder.set(false);
    expect(component.productStockById()[21]).toBe(2);
  });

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
    expect(component.carrito().every(item => item.destino_entrega === 'delivery')).toBe(true);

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
    expect(component.carrito()[0].destino_entrega).toBe('delivery');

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

  it('al cancelar elimina el borrador del cajero y su copia anterior', () => {
    const component = crearComponente();
    localStorage.setItem('tonito-order-draft-v1:7:pos', '{}');
    localStorage.setItem('tonito-order-draft-v2:pos:7', '{}');
    localStorage.setItem('tonito-order-draft-v2:pos:8', '{}');

    component.onCartCleared();

    expect(localStorage.getItem('tonito-order-draft-v1:7:pos')).toBeNull();
    expect(localStorage.getItem('tonito-order-draft-v2:pos:7')).toBeNull();
    expect(localStorage.getItem('tonito-order-draft-v2:pos:8')).toBe('{}');
  });

  it('sólo recupera borradores de la cuenta actual y los descarta al cerrar sesión con confirmación', () => {
    const component = crearComponente(8);
    const draft = JSON.stringify({
      version: 1, savedAt: Date.now(),
      cart: [{ id: 1, producto: { id: 3, nombre: 'Pescado' }, cantidad: 1, precio_unitario: 40, subtotal: 40 }],
      client: { id: 9, nombre: 'Cliente anterior' },
    });
    localStorage.setItem('tonito-order-draft-v2:pos', draft);
    localStorage.setItem('tonito-order-draft-v1:current:pos', draft);
    localStorage.setItem('tonito-order-draft-v2:pos:7', draft);
    (component as any).restoreSavedDraft();
    expect(component.carrito()).toEqual([]);
    expect(component.selectedCliente()).toBeNull();

    localStorage.setItem('tonito-order-draft-v1:8:pos', draft);
    (component as any).restoreSavedDraft();
    expect(component.carrito()).toHaveLength(1);
    (component as any).persistCurrentDraft();
    expect(localStorage.getItem('tonito-order-draft-v1:8:pos')).toBeNull();
    expect(localStorage.getItem('tonito-order-draft-v2:pos:8')).not.toBeNull();

    component.isCajero.set(true);
    const confirm = vi.mocked(TestBed.inject(ConfirmDialogService).confirm);
    component.onBackRequested(true);
    expect(localStorage.getItem('tonito-order-draft-v2:pos:8')).not.toBeNull();
    confirm.mockReturnValueOnce(of(true));
    component.onBackRequested(true);
    expect(localStorage.getItem('tonito-order-draft-v2:pos:8')).toBeNull();
    expect(localStorage.getItem('tonito-order-draft-v2:pos:7')).toBe(draft);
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

describe('Sincronización del selector con destinos de producción', () => {
  for (const [destino, tipo] of [['mesa', 'dine-in'], ['llevar', 'to-go'], ['delivery', 'delivery']] as const) {
    it('selecciona ' + tipo + ' al cambiar el último producto sin exigir mesa', () => {
      const component = crearComponente();
      component.orderType.set('dine-in');
      component.selectedMesa.set(null);
      component.carrito.set([
        { id: 1, orden_detalle_id: 101, producto: { id: 7 }, cantidad: 1, precio_unitario: 60, subtotal: 60, destino_entrega: destino },
        { id: 2, orden_detalle_id: 102, producto: { id: 8 }, cantidad: 1, precio_unitario: 50, subtotal: 50, destino_entrega: 'mesa' },
      ] as any);
      component.onItemDestinationChanged({ itemId: 2, destino, cantidad: 1 });
      expect(component.orderType()).toBe(tipo);
      expect(component.selectedMesa()).toBeNull();
      expect(component.carrito().map(item => item.orden_detalle_id)).toEqual([101, 102]);
    });
  }
});

describe('Mesa rápida en Órdenes de hoy', () => {
  it('distingue llevar, delivery y mesa con o sin número', () => {
    const c = crearComponente();
    expect(c.etiquetaDestinoOrden({ tipo_orden: 'to-go' } as Order)).toBe('Para llevar');
    expect(c.etiquetaDestinoOrden({ tipo_orden: 'delivery' } as Order)).toBe('Delivery');
    expect(c.etiquetaDestinoOrden({ tipo_orden: 'dine-in' } as Order)).toBe('Mesa sin asignar');
    expect(c.etiquetaDestinoOrden({ tipo_orden: 'dine-in', mesa: { numero: '7' } } as Order)).toBe('Mesa 7');
  });
  it('abre el plano y actualiza únicamente la mesa del pedido elegido', () => {
    const c = crearComponente();
    const order = { id: 21, tipo_orden: 'dine-in', estado: 'pendiente', mesa_id: null, total: 30 } as Order;
    const mesa = { id: 7, numero: '7', capacidad: 4, estado: 'libre' } as Mesa;
    let payload: unknown;
    Object.assign(TestBed.inject(PosService), { obtenerMesas: () => of([mesa]), asignarMesaRapida: (...args: unknown[]) => { payload = args; return of({ orden_id: 21, mesa_id: 7, mesa }); } });
    Object.assign(TestBed.inject(ToastrService), { success: () => undefined });
    c.orders.set([order, { id: 22, total: 80 } as Order]);
    c.abrirMesaRapida(order);
    expect(c.ordenMesaRapida()?.id).toBe(21); expect(c.mesasRapidas()).toEqual([mesa]);
    c.guardarMesaRapida(mesa);
    expect(payload).toEqual([21, 7, null]);
    expect(c.orders()[0].mesa?.numero).toBe('7'); expect(c.orders()[0].total).toBe(30); expect(c.orders()[1].total).toBe(80);
    expect(c.selectedMesa()).toBeNull();
  });
});

describe('Destino rápido en preórdenes del POS', () => {
  it('actualiza el destino del listado y conserva la programación', () => {
    const c = crearComponente();
    const orden = { id: 81, tipo_orden: 'dine-in', estado: 'pendiente', tipo_flujo: 'preorden', estado_preorden: 'programada', fecha_programada: '2026-11-03T12:00:00-04:00', total: 56, mesa_id: 7, mesa: { id: 7, numero: '7' } } as Order;
    let sent: unknown;
    Object.assign(TestBed.inject(PosService), { cambiarDestinoRapido: (...args: unknown[]) => { sent = args; return of({ orden: { id: 81, tipo_orden: 'delivery', mesa_id: null }, mesa: null }); } });
    Object.assign(TestBed.inject(ToastrService), { success: () => undefined });
    c.preorders.set([orden]); c.orders.set([orden]);
    c.abrirDestinoRapido(orden); c.tipoDestinoRapido.set('delivery'); c.guardarDestinoRapidoPos();
    expect(sent).toEqual([81, 'delivery', 'dine-in']);
    expect(c.preorders()[0].tipo_orden).toBe('delivery'); expect(c.preorders()[0].mesa).toBeUndefined();
    expect(c.preorders()[0].fecha_programada).toBe(orden.fecha_programada); expect(c.preorders()[0].estado_preorden).toBe('programada');
    expect(c.ordenDestinoRapido()).toBeNull();
  });
  it('envía al calculador del cobro los descuentos efectivos sin modificar el carrito', () => {
    const component = crearComponente();
    component.carrito.set([{ id: 1, cantidad: 2, precio_unitario: 50, subtotal: 106, producto: { id: 1, nombre: 'Pescado', activo: true }, modificadores: [{ modificador_id: 1, opcion_id: 1, opcion_nombre: 'Extra', precio_extra: 3 }] }] as any);
    component.selectedCliente.set({ id: 1, nombre: 'CLIENTE', descuentos: [{ producto_id: 1, tipo: 'porcentaje', valor: 10, activo: true }] });
    expect(component.checkoutItems()[0].descuento_unitario).toBe(5);
    expect(component.total()).toBe(96);
    expect(component.carrito()[0].descuento_unitario).toBeUndefined();
  });

});
