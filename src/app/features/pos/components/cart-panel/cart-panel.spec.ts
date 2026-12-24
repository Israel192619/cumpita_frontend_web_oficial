import { TestBed } from '@angular/core/testing';
import { of, Subject } from 'rxjs';
import { ProductoService } from '@app/features/productos/services/producto-service';
import { ToastrService } from 'ngx-toastr';
import { ConfiguracionService } from '@app/core/services/configuracion-service';
import { ConfirmDialogService } from '@app/shared/services/confirm-dialog-service';
import { CartItem, PosService } from '../../services/pos-service';
import { CartPanelComponent } from './cart-panel';
import { getTodayDateString } from './date-time-utils';
import { ModificadorEstructurado, ModificadorOpcion } from '@app/core/models/producto';

function crearComponente(renderizar = false) {
  TestBed.configureTestingModule({
    imports: [CartPanelComponent],
    providers: [
      { provide: PosService, useValue: {} },
      { provide: ProductoService, useValue: {} },
      { provide: ConfirmDialogService, useValue: { confirm: vi.fn() } },
      { provide: ToastrService, useValue: { success: () => {}, warning: () => {}, info: () => {}, error: () => {} } },
      { provide: ConfiguracionService, useValue: { cargar: () => of({}), permiteFechaTrabajo: () => false } },
    ],
  });
  if (!renderizar) TestBed.overrideComponent(CartPanelComponent, { set: { template: '', imports: [], styles: [], styleUrls: [] } });
  return TestBed.createComponent(CartPanelComponent);
}

describe('Resumen de guarniciones en Caja', () => {
  it.each(['Pescado grande', 'Pollo de una presa'])('muestra Normal solo con la selección completa de %s', nombre => {
    const fixture = crearComponente(true);
    const opciones: ModificadorOpcion[] = ['Mote', 'Yuca', 'Ensalada', 'Papa hervida', 'Arroz'].map((opcion, index) => ({
      id: index + 1, nombre: opcion, activo: true, predeterminado: index < 4, precio_extra: 0,
    }));
    const grupo: ModificadorEstructurado = {
      id: 20, nombre: 'Guarniciones', tipo: 'multiple', requerido: false, activo: true, opciones,
    };
    const guarniciones = opciones.map(opcion => ({
      modificador_id: grupo.id, opcion_id: opcion.id, opcion_nombre: opcion.nombre, precio_extra: 0,
    }));
    const otro = { modificador_id: 30, opcion_id: 31, opcion_nombre: 'Pecho', precio_extra: 0 };
    const item: CartItem = {
      id: 1, cantidad: 1, precio_unitario: 45, subtotal: 45,
      producto: { id: 7, categoria_id: 1, nombre, precio: 45, activo: true, maneja_stock: false, modificadores: [grupo] },
    };
    const etiquetas = (modificadores: NonNullable<CartItem['modificadores']>) => {
      fixture.componentRef.setInput('items', [{ ...item, modificadores }]);
      fixture.detectChanges();
      const chips: HTMLElement[] = Array.from(fixture.nativeElement.querySelectorAll('.modifier-chip'));
      return chips.map(chip => chip.textContent?.trim());
    };

    expect(etiquetas([...guarniciones.slice(0, 4).reverse(), otro])).toEqual(['Normal', 'Pecho']);
    expect(etiquetas([...guarniciones.slice(1, 4), otro])).toEqual(['Yuca', 'Ensalada', 'Papa hervida', 'Pecho']);
    expect(etiquetas(guarniciones.slice(1, 5))).toEqual(['Yuca', 'Ensalada', 'Papa hervida', 'Arroz']);
    fixture.componentRef.setInput('operationMode', 'preorden');
    expect(etiquetas(guarniciones.slice(0, 4))).toEqual(['Mote', 'Yuca', 'Ensalada', 'Papa hervida']);
    fixture.destroy();
  });

  it('muestra Alternativo solo si coinciden todas las guarniciones de la combinación', () => {
    const fixture = crearComponente(true);
    const opciones: ModificadorOpcion[] = ['Mote', 'Yuca', 'Ensalada', 'Papa hervida'].map((nombre, index) => ({
      id: index + 1, nombre, activo: true, predeterminado: index !== 3, precio_extra: 0,
    }));
    const guarniciones = opciones.map(opcion => ({
      modificador_id: 20, opcion_id: opcion.id, opcion_nombre: opcion.nombre, precio_extra: 0,
    }));
    const termino = { modificador_id: 30, opcion_id: 31, opcion_nombre: 'Al carbón', precio_extra: 0 };
    const item: CartItem = {
      id: 1, cantidad: 1, precio_unitario: 45, subtotal: 45, combinacion_id: 4,
      producto: {
        id: 7, categoria_id: 1, nombre: 'Pescado', precio: 45, activo: true, maneja_stock: false,
        modificadores: [{ id: 20, nombre: 'Guarniciones', tipo: 'multiple', requerido: false, activo: true, opciones }],
        combinaciones: [{ id: 4, nombre: 'ALTERNATIVO', activo: true, predeterminada: false, orden: 2, opciones: opciones.slice(1) }],
      },
    };
    fixture.componentRef.setInput('items', [{ ...item, modificadores: [...guarniciones.slice(1).reverse(), termino] }]);
    fixture.detectChanges();
    const chips = () => Array.from(fixture.nativeElement.querySelectorAll('.modifier-chip'), (chip: HTMLElement) => chip.textContent?.trim());
    expect(chips()).toEqual(['Alternativo', 'Al carbón']);
    fixture.componentRef.setInput('items', [{ ...item, modificadores: [...guarniciones.slice(1, 3), termino] }]);
    fixture.detectChanges();
    expect(chips()).toEqual(['Yuca', 'Ensalada', 'Al carbón']);
    fixture.destroy();
  });

  it('usa la combinación predeterminada configurada cuando difiere de las opciones marcadas como predeterminadas', () => {
    const fixture = crearComponente();
    const mote = { id: 1, nombre: 'Mote', activo: true, predeterminado: true, precio_extra: 0 };
    const yuca = { id: 2, nombre: 'Yuca', activo: true, predeterminado: false, precio_extra: 2 };
    const item: CartItem = {
      id: 1, cantidad: 1, precio_unitario: 45, subtotal: 47,
      producto: {
        id: 7, categoria_id: 1, nombre: 'Pescado', precio: 45, activo: true, maneja_stock: false,
        modificadores: [{ id: 20, nombre: 'Guarniciones', tipo: 'multiple', requerido: false, activo: true, opciones: [mote, yuca] }],
        combinaciones: [{ id: 3, nombre: 'Normal', activo: true, predeterminada: true, orden: 1, opciones: [yuca] }],
      },
      modificadores: [{ modificador_id: 20, opcion_id: yuca.id, opcion_nombre: yuca.nombre, precio_extra: 2 }],
    };
    expect(fixture.componentInstance.cartModifierChips(item)).toEqual([
      { modificador_id: 20, opcion_id: yuca.id, opcion_nombre: 'Normal', precio_extra: 2 },
    ]);
    expect(item.modificadores?.[0].opcion_nombre).toBe('Yuca');
    fixture.destroy();
  });
});

describe('Scroll del modal de modificadores', () => {
  it.each([
    { producto: 'Pescado', grupo: 'Guarniciones', opcion: 'Yuca', predeterminado: true, manejaStock: false },
    { producto: 'Pollo', grupo: 'Presas', opcion: 'Pecho', predeterminado: false, manejaStock: true },
  ])('conserva la opción enfocada tras seleccionar y refrescar $grupo', ({ producto, grupo, opcion, predeterminado, manejaStock }) => {
    const fixture = crearComponente(true);
    const component = fixture.componentInstance;
    const option: ModificadorOpcion = {
      id: 21, nombre: opcion, activo: true, precio_extra: 0, predeterminado, maneja_stock: manejaStock,
      stock_disponible: manejaStock ? 5 : undefined,
    };
    const group: ModificadorEstructurado = {
      id: 51, nombre: grupo, tipo: 'multiple', requerido: false, activo: true, opciones: [option],
    };
    const item: CartItem = {
      id: 1, cantidad: 1, precio_unitario: 45, subtotal: 45,
      producto: { id: 7, categoria_id: 1, nombre: producto, precio: 45, activo: true,
        maneja_stock: false, modificadores: [group] },
    };
    fixture.componentRef.setInput('items', [item]);
    fixture.detectChanges();
    const editButton: HTMLButtonElement = fixture.nativeElement.querySelector('.modifier-edit-btn');
    editButton.click();
    fixture.detectChanges();
    const groupElement: HTMLElement = fixture.nativeElement.querySelector('.modifier-group');
    const button = groupElement.querySelector<HTMLButtonElement>('.modifier-option-btn')!;
    component.modifierReservationRequested.subscribe(request => request.accept());
    button.focus();
    button.click();
    fixture.detectChanges();
    expect(button.classList.contains('active')).toBe(true);

    // El catálogo puede devolver nuevos objetos para los mismos IDs
    // mientras el modal sigue abierto (incluidos los cambios de stock).
    const actualizada = { ...option, nombre: opcion + ' actualizado', stock_disponible: manejaStock ? 4 : undefined };
    component.refreshModifierModalProduct({ ...item.producto, modificadores: [{ ...group, opciones: [actualizada] }] });
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.modifier-group')).toBe(groupElement);
    expect(groupElement.querySelector('.modifier-option-btn')).toBe(button);
    expect(button.ownerDocument.activeElement).toBe(button);
    expect(button.textContent).toContain(actualizada.nombre);
    expect(button.classList.contains('active')).toBe(true);
    fixture.destroy();
  });
});

describe('Stock de productos al editar una orden', () => {
  it('permite conservar la unidad ya vendida y cuenta las líneas de todos los destinos al aumentar', () => {
    const fixture = crearComponente();
    const component = fixture.componentInstance;
    const item: CartItem = {
      id: 1, orden_detalle_id: 40, cantidad: 1, precio_unitario: 60, subtotal: 60, destino_entrega: 'mesa',
      producto: { id: 7, categoria_id: 1, nombre: 'Pescado desespinado', precio: 60, activo: true, maneja_stock: true, stock_disponible: 0 },
    };
    fixture.componentRef.setInput('items', [item]);
    fixture.componentRef.setInput('stockByProductId', { 7: 1 });
    expect(component.getStockShortage(item)).toBeNull();
    expect(component.canIncreaseQuantity(item)).toBe(false);

    fixture.componentRef.setInput('stockByProductId', { 7: 2 });
    expect(component.canIncreaseQuantity(item)).toBe(true);
    fixture.componentRef.setInput('items', [item, { ...item, id: 2, orden_detalle_id: undefined, destino_entrega: 'llevar' }]);
    expect(component.getStockShortage(item)).toBeNull();
    expect(component.canIncreaseQuantity(item)).toBe(false);

    fixture.componentRef.setInput('stockByProductId', { 7: 1 });
    expect(component.getStockShortage(item)).toContain('necesita 2, hay 1');
  });
});

describe('Editor de modificadores del carrito agrupado', () => {
  it('recorre Mesa, Para llevar y Delivery por producto', () => {
    const fixture = crearComponente();
    const component = fixture.componentInstance;
    const item: CartItem = {
      id: 1,
      cantidad: 1,
      precio_unitario: 45,
      subtotal: 45,
      destino_entrega: 'llevar',
      producto: { id: 7, categoria_id: 1, nombre: 'Pescado', precio: 45, activo: true, maneja_stock: false },
    };
    component.orderType.set('dine-in');
    const cambios: Array<{ itemId: number; destino: 'mesa' | 'llevar' | 'delivery'; cantidad: number }> = [];
    component.itemDestinationChanged.subscribe(event => cambios.push(event));

    expect(component.itemDestinationStateLabel(item)).toContain('LLEVAR');
    component.toggleItemDestination(item);
    component.toggleItemDestination({ ...item, destino_entrega: 'delivery' });
    component.toggleItemDestination({ ...item, destino_entrega: 'mesa' });

    expect(cambios.map(cambio => cambio.destino)).toEqual(['delivery', 'mesa', 'llevar']);
    expect(component.itemDestinationStateLabel({ ...item, destino_entrega: 'delivery' })).toContain('DELIVERY');
    expect(component.itemDestinationActionTitle({ ...item, destino_entrega: 'mesa' })).toContain('Para llevar');
    fixture.destroy();
  });

  it('muestra etiquetas claras y mantiene el traslado de una unidad en líneas agrupadas', () => {
    const fixture = crearComponente(true);
    const component = fixture.componentInstance;
    const item: CartItem = {
      id: 1, cantidad: 3, precio_unitario: 45, subtotal: 135,
      producto: { id: 7, categoria_id: 1, nombre: 'Pescado', precio: 45, activo: true, maneja_stock: false },
    };
    const cambio = vi.fn();
    component.itemDestinationChanged.subscribe(cambio);
    fixture.componentRef.setInput('operationMode', 'pos');
    fixture.componentRef.setInput('items', [item]);
    fixture.detectChanges();
    const boton: HTMLButtonElement = fixture.nativeElement.querySelector('.item-destination-btn');
    expect(boton.getAttribute('data-destino')).toBe('mesa');
    expect(boton.querySelector('.item-destination-compact b')?.textContent).toBe('Mesa');
    expect(boton.getAttribute('aria-label')).toContain('Mover una unidad');
    expect(boton.querySelector('.item-destination-cycle span')?.textContent).toBe('1');
    boton.click();
    expect(cambio).toHaveBeenCalledExactlyOnceWith({ itemId: 1, destino: 'llevar', cantidad: 1 });
    fixture.componentRef.setInput('items', [{ ...item, destino_entrega: 'delivery' }]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.item-destination-compact b')?.textContent).toBe('Delivery');
  });

  it('al copiar guarniciones usa la combinación del producto destino', () => {
    const fixture = crearComponente();
    const component = fixture.componentInstance;
    const grupo: ModificadorEstructurado = {
      id: 1, nombre: 'Guarniciones', tipo: 'multiple', requerido: false, activo: true,
      opciones: [
        { id: 3, nombre: 'Yuca', precio_extra: 0, activo: true, predeterminado: true },
        { id: 4, nombre: 'Ensalada', precio_extra: 0, activo: true, predeterminado: true },
        { id: 5, nombre: 'Mote', precio_extra: 0, activo: true, predeterminado: true },
      ],
    };
    const modificadores = grupo.opciones!.map(opcion => ({
      modificador_id: grupo.id, opcion_id: opcion.id, opcion_nombre: opcion.nombre, precio_extra: 0,
    }));
    const source: CartItem = {
      id: 10, cantidad: 1, precio_unitario: 60, subtotal: 60, modificadores,
      combinacion_id: 3, combinacion_nombre: 'NORMAL',
      producto: { id: 7, categoria_id: 1, nombre: 'Pescado desespinado', precio: 60, activo: true, maneja_stock: false,
        modificadores: [grupo], combinaciones: [{ id: 3, nombre: 'NORMAL', activo: true, predeterminada: true, orden: 0, opciones: grupo.opciones! }] },
    };
    const target: CartItem = {
      id: 20, cantidad: 1, precio_unitario: 50, subtotal: 50, modificadores: [],
      combinacion_id: 5, combinacion_nombre: 'NORMAL',
      producto: { id: 6, categoria_id: 1, nombre: 'Pescado grande', precio: 50, activo: true, maneja_stock: false,
        modificadores: [grupo], combinaciones: [{ id: 5, nombre: 'NORMAL', activo: true, predeterminada: true, orden: 0,
          opciones: [...grupo.opciones!, { id: 2, nombre: 'Papa hervida' }] }] },
    };
    let emittedCombinationId: number | undefined;
    component.itemModifiersChanged.subscribe(event => emittedCombinationId = event.combinacion_id);
    component.modifierReservationRequested.subscribe(request => request.accept());
    fixture.componentRef.setInput('items', [source, target]);
    fixture.detectChanges();

    (component as any).copyModifiers(source, target);

    expect(emittedCombinationId).toBe(5);
    fixture.destroy();
  });

  it('conserva la combinación en empate y cambia automáticamente a la más cercana', () => {
    const fixture = crearComponente();
    const component = fixture.componentInstance;
    const grupo: ModificadorEstructurado = {
      id: 4, nombre: 'Guarniciones', tipo: 'multiple', requerido: false, activo: true,
      opciones: [
        { id: 11, nombre: 'Papa hervida', precio_extra: 0, activo: true, predeterminado: true },
        { id: 12, nombre: 'Ensalada', precio_extra: 0, activo: true, predeterminado: true },
        { id: 13, nombre: 'Papas fritas', precio_extra: 0, activo: true, predeterminado: false },
        { id: 14, nombre: 'Arroz batido', precio_extra: 0, activo: true, predeterminado: false },
      ],
    };
    const terminos: ModificadorEstructurado = {
      id: 5, nombre: 'Términos de cocción', tipo: 'unico', requerido: false, activo: true,
      opciones: [{ id: 21, nombre: 'Bien cocido', precio_extra: 0, activo: true, predeterminado: true }],
    };
    const opcion1 = { id: 7, nombre: 'Opción 1', activo: true, predeterminada: true, orden: 0,
      opciones: [{ id: 11, nombre: 'Papa hervida' }, { id: 12, nombre: 'Ensalada' }] };
    const opcion2 = { id: 8, nombre: 'Opción 2', activo: true, predeterminada: false, orden: 1,
      opciones: [{ id: 12, nombre: 'Ensalada' }, { id: 13, nombre: 'Papas fritas' }, { id: 14, nombre: 'Arroz batido' }] };
    const item: CartItem = {
      id: 1, cantidad: 1, precio_unitario: 50, subtotal: 50,
      producto: { id: 9, categoria_id: 1, nombre: 'Pescado', precio: 50, activo: true, maneja_stock: false,
        modificadores: [grupo, terminos], combinaciones: [opcion1, opcion2] },
      modificadores: [{ modificador_id: 5, opcion_id: 21, opcion_nombre: 'Bien cocido', precio_extra: 0 }],
    };
    fixture.componentRef.setInput('items', [item]);
    fixture.detectChanges();
    component.openModifierModal(item);

    component.selectModifierCombination(opcion1);

    expect(component.draftModifiers().map(mod => mod.opcion_id)).toEqual([21, 11, 12]);
    expect(component.isCombinationSelected(opcion1)).toBe(true);
    component.toggleModifierOption(grupo, grupo.opciones![0]);
    expect(component.draftModifiers().map(mod => mod.opcion_id)).toEqual([21, 12]);
    expect(component.isCombinationSelected(opcion1)).toBe(true);
    component.toggleModifierOption(grupo, grupo.opciones![2]);
    expect(component.isCombinationSelected(opcion2)).toBe(true);
    component.toggleModifierOption(grupo, grupo.opciones![3]);
    expect(component.draftModifiers().map(mod => mod.opcion_id)).toEqual([21, 12, 13, 14]);
    expect(component.isCombinationSelected(opcion2)).toBe(true);
    fixture.destroy();
  });

  it('cobra directamente cuando el cliente ya está seleccionado', () => {
    const fixture = crearComponente();
    const component = fixture.componentInstance;
    component.selectedCliente.set({ id: 8, nombre: 'Raquel' });
    let checkoutRequests = 0;
    component.checkoutRequested.subscribe(() => checkoutRequests++);

    component.onPrimaryAction();

    expect(checkoutRequests).toBe(1);
    expect(component.showMobileDetails()).toBe(false);
    fixture.destroy();
  });

  it('bloquea una preorden nueva cuando la hora elegida ya pasó', () => {
    const fixture = crearComponente();
    const component = fixture.componentInstance;
    component.selectedCliente.set({ id: 8, nombre: 'Raquel' });
    component.reservationDate.set('2020-01-01');
    component.reservationTime.set('00:00');
    let checkoutRequests = 0;
    component.checkoutRequested.subscribe(() => checkoutRequests++);

    component.onPrimaryAction();

    expect(component.hasPastReservation()).toBe(true);
    expect(checkoutRequests).toBe(0);
    fixture.destroy();
  });

  it('edita al tocar la tarjeta y sólo quita la programación si se confirma la X', () => {
    const fixture = crearComponente(true);
    fixture.componentRef.setInput('reservationDateInput', '2099-08-15T14:20:00');
    fixture.detectChanges();
    const component = fixture.componentInstance;
    const root = fixture.nativeElement as HTMLElement;
    const confirm = vi.mocked(TestBed.inject(ConfirmDialogService).confirm);
    confirm.mockReturnValueOnce(of(false)).mockReturnValueOnce(of(true));

    root.querySelector<HTMLButtonElement>('.preorder-open')!.click();
    expect(component.reservationEditorOpen()).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    component.reservationEditorOpen.set(false);
    fixture.detectChanges();

    const cancel = root.querySelector<HTMLButtonElement>('.preorder-cancel')!;
    cancel.click();
    expect(component.reservationEditorOpen()).toBe(false);
    expect(component.reservationValue()).toBe('2099-08-15T14:20:00');
    cancel.click();
    expect(component.reservationValue()).toBeNull();
  });

  it('guarda la orden existente al editar desde Servicio aunque tenga saldo pendiente', () => {
    const fixture = crearComponente();
    const component = fixture.componentInstance;
    fixture.componentRef.setInput('operationMode', 'preorden');
    fixture.componentRef.setInput('isEditing', true);
    fixture.componentRef.setInput('total', 17);
    fixture.componentRef.setInput('paidAmount', 0);
    fixture.detectChanges();
    let ediciones = 0;
    let cobros = 0;
    component.editRequested.subscribe(() => ediciones++);
    component.checkoutRequested.subscribe(() => cobros++);

    component.onPrimaryAction();

    expect(component.getPrimaryActionLabel()).toBe('Guardar cambios');
    expect(ediciones).toBe(1);
    expect(cobros).toBe(0);
    fixture.destroy();
  });

  it('crea el cliente escrito al cobrar y reutiliza la misma solicitud si también se presiona más', () => {
    const fixture = crearComponente();
    const component = fixture.componentInstance;
    const pending = new Subject<any>();
    let creations = 0;
    TestBed.inject(PosService).crearCliente = () => { creations++; return pending; };
    component.searchQuery.set('Cliente nuevo');
    component.onCreateCliente();
    let checkoutRequests = 0;
    component.checkoutRequested.subscribe(() => checkoutRequests++);

    component.onPrimaryAction();
    expect(creations).toBe(1);
    expect(checkoutRequests).toBe(0);
    pending.next({ id: 12, nombre: 'Cliente nuevo' });
    pending.complete();

    expect(component.selectedCliente()?.id).toBe(12);
    expect(checkoutRequests).toBe(1);
    expect(component.showMobileDetails()).toBe(false);
    fixture.destroy();
  });

  it('despliega los datos solamente cuando no hay cliente ni nombre escrito', () => {
    const fixture = crearComponente();
    const component = fixture.componentInstance;
    let payLaterRequests = 0;
    component.payLaterRequested.subscribe(() => payLaterRequests++);

    component.onPayLater();

    expect(component.showMobileDetails()).toBe(true);
    expect(payLaterRequests).toBe(1);
    fixture.destroy();
  });

  it('recorre clientes con flechas y selecciona con enter', () => {
    const fixture = crearComponente();
    const component = fixture.componentInstance;
    component.clientesResults.set([
      { id: 1, nombre: 'Damaris' },
      { id: 2, nombre: 'Daniela' },
    ]);
    component.selectedSearchResultIndex.set(0);

    component.onClienteSearchKeydown(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    expect(component.selectedSearchResultIndex()).toBe(1);
    component.onClienteSearchKeydown(new KeyboardEvent('keydown', { key: 'Enter' }));

    expect(component.selectedCliente()?.id).toBe(2);
    fixture.destroy();
  });

  it('muestra pedidos por nombre antes que los clientes, incluso mientras carga', () => {
    const fixture = crearComponente(true);
    const component = fixture.componentInstance;
    const clientes = new Subject<{ id: number; nombre: string }[]>();
    TestBed.inject(PosService).buscarClientes = () => clientes;
    const orden = { id: 42, cliente_nombre: 'María López', fecha_orden: getTodayDateString(),
      creado_por_id: 7, creado_por_nombre: 'Sam', subtotal: 18, total: 18, items: [] };
    fixture.componentRef.setInput('cashierUserId', 6);
    fixture.componentRef.setInput('orders', [orden, { ...orden, id: 43, creado_por_id: 6 }]);
    fixture.detectChanges();
    component.onSearchCliente('maria lopez');
    fixture.detectChanges();
    const resultados = () => Array.from(fixture.nativeElement.querySelectorAll('[role=option]')) as HTMLElement[];
    expect(resultados()[0].textContent).toContain('Creado por Sam');
    expect(resultados()[0].classList.contains('result-order--other-author')).toBe(true);
    expect(resultados()[1].classList.contains('result-order--other-author')).toBe(false);
    expect(resultados()[1].textContent).toContain('Creado por mí');
    expect(resultados()[1].querySelector('.result-order-author--other')).toBeNull();
    clientes.next([{ id: 8, nombre: 'María López' }]);
    clientes.complete();
    fixture.detectChanges();
    expect(resultados().map(el => el.getAttribute('data-search-result-index'))).toEqual(['0', '1', '2']);
    const editar = vi.spyOn(component, 'selectExistingOrder').mockImplementation(() => {});
    component.onClienteSearchKeydown(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(editar).toHaveBeenCalledWith(orden);
    component.selectedSearchResultIndex.set(2);
    component.onClienteSearchKeydown(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(component.selectedCliente()?.id).toBe(8);
    fixture.destroy();
  });

  it('descarta sugerencias anteriores y vuelve a mostrar el buscador tras un error', () => {
    const fixture = crearComponente();
    const component = fixture.componentInstance;
    const primero = new Subject<{ id: number; nombre: string }[]>();
    const segundo = new Subject<{ id: number; nombre: string }[]>();
    TestBed.inject(PosService).buscarClientes = termino => termino === 'ANA' ? primero : segundo;
    component.onSearchCliente('Ana');
    component.onSearchCliente('Luz');
    primero.next([{ id: 1, nombre: 'Ana' }]);
    primero.complete();
    expect(component.clientesResults()).toEqual([]);
    expect(component.isLoadingClientes()).toBe(true);
    segundo.error(new Error('sin conexión'));
    expect(component.isLoadingClientes()).toBe(false);
    fixture.destroy();
  });

  it('aplica la selección actual a todas las unidades restantes en un toque', () => {
    const fixture = crearComponente();
    const component = fixture.componentInstance;
    const grupo: ModificadorEstructurado = {
      id: 4, nombre: 'Guarnición', tipo: 'unico', requerido: true, activo: true,
      opciones: [{ id: 13, nombre: 'Papas', precio_extra: 0, activo: true, predeterminado: true }],
    };
    const item: CartItem = {
      id: 1, cantidad: 3, precio_unitario: 28, subtotal: 84,
      producto: { id: 9, categoria_id: 1, nombre: 'Pollo', precio: 28, activo: true, maneja_stock: false, modificadores: [grupo] },
      modificadores: [{ modificador_id: 4, opcion_id: 13, opcion_nombre: 'Papas', precio_extra: 0 }],
    };
    const aplicaciones: Array<{ itemId: number; quantity: number }> = [];
    component.modifierBatchApplied.subscribe(({ itemId, quantity }) => aplicaciones.push({ itemId, quantity }));
    fixture.componentRef.setInput('items', [item]);
    fixture.detectChanges();
    component.openModifierModal(item);

    component.applyModifierSelectionToAllRemaining();

    expect(aplicaciones).toEqual([{ itemId: 1, quantity: 3 }]);
    expect(component.modifierModalOpen()).toBe(false);
    expect(component.modifierModalItem()).toBeNull();
    fixture.destroy();
  });

  it('muestra como tarjeta solo las opciones configuradas con imagen', () => {
    const fixture = crearComponente();
    const component = fixture.componentInstance;
    expect(component.shouldShowOptionImage({
      id: 1, nombre: 'Ala', precio_extra: 0, activo: true, predeterminado: false,
      imagen_url: '/storage/modificadores/opciones/ala.jpg', mostrar_imagen: true,
    })).toBe(true);
    expect(component.shouldShowOptionImage({
      id: 2, nombre: 'Pecho', precio_extra: 0, activo: true, predeterminado: false,
      imagen_url: '/storage/modificadores/opciones/pecho.jpg', mostrar_imagen: false,
    })).toBe(false);
    fixture.destroy();
  });

  it('reabastece una opción sin duplicar solicitudes ni cerrar la selección', () => {
    const fixture = crearComponente();
    const component = fixture.componentInstance;
    const pending = new Subject<any>();
    const requests: any[] = [];
    TestBed.inject(ProductoService).crearAjusteStock = data => { requests.push(data); return pending; };
    TestBed.inject(ToastrService).success = () => undefined as any;
    let refreshed = false;
    component.stockAdjusted.subscribe(() => refreshed = true);
    component.modifierModalOpen.set(true);
    const selected = [{ modificador_id: 4, opcion_id: 13, opcion_nombre: 'Ala', precio_extra: 0 }];
    component.draftModifiers.set(selected);
    component.openOptionRestock({ id: 13, nombre: 'Ala', precio_extra: 0, predeterminado: true, activo: true, maneja_stock: true, stock_disponible: 0 });
    component.restockQuantity.set('7');
    component.confirmOptionRestock();
    component.confirmOptionRestock();
    component.closeOptionRestock();
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ modificador_opcion_id: 13, tipo: 'ENTRADA', cantidad: 7 });
    expect(component.restockOption()).not.toBeNull();
    pending.next({});
    pending.complete();
    expect(refreshed).toBe(true);
    expect(component.restockOption()).toBeNull();
    expect(component.modifierModalOpen()).toBe(true);
    expect(component.draftModifiers()).toEqual(selected);
    fixture.destroy();
  });

  it('rechaza cantidades inválidas y conserva el modal si falla el guardado', () => {
    const fixture = crearComponente();
    const component = fixture.componentInstance;
    const pending = new Subject<any>();
    let requests = 0;
    TestBed.inject(ProductoService).crearAjusteStock = () => { requests++; return pending; };
    component.openOptionRestock({ id: 13, nombre: 'Ala', precio_extra: 0, predeterminado: true, activo: true, maneja_stock: true, stock_disponible: 0 });
    for (const value of ['', '0', '-2', '1.5', 'abc']) {
      component.restockQuantity.set(value);
      component.confirmOptionRestock();
      expect(component.restockError()).toContain('entera');
    }
    expect(requests).toBe(0);
    component.restockQuantity.set('5');
    component.confirmOptionRestock();
    pending.error({ error: { message: 'Sin permiso' } });
    expect(component.restockSaving()).toBe(false);
    expect(component.restockOption()?.id).toBe(13);
    expect(component.restockError()).toBe('Sin permiso');
    fixture.destroy();
  });

  it('retira una presa desactivada y exige completar las dos antes de guardar', () => {
    const fixture = crearComponente();
    const component = fixture.componentInstance;
    const grupo: ModificadorEstructurado = {
      id: 4, nombre: 'Presas de pollo', tipo: 'multiple', requerido: true,
      cantidad_requerida: 2, activo: true, opciones: [
        { id: 13, nombre: 'Ala', precio_extra: 0, activo: true, predeterminado: true },
        { id: 14, nombre: 'Entre pierna', precio_extra: 0, activo: false, predeterminado: true },
        { id: 15, nombre: 'Pecho', precio_extra: 0, activo: true, predeterminado: false },
      ],
    };
    const item: CartItem = {
      id: 1, cantidad: 1, precio_unitario: 28, subtotal: 28,
      producto: { id: 9, categoria_id: 1, nombre: 'Pollo doble presa', precio: 28, activo: true, maneja_stock: false, modificadores: [grupo] },
      modificadores: [
        { modificador_id: 4, opcion_id: 13, opcion_nombre: 'Ala', precio_extra: 0 },
        { modificador_id: 4, opcion_id: 14, opcion_nombre: 'Entre pierna', precio_extra: 0 },
      ],
    };
    fixture.componentRef.setInput('items', [item]);
    fixture.detectChanges();
    component.openModifierModal(item);
    expect(component.draftModifiers().map(mod => mod.opcion_id)).toEqual([13]);
    expect(component.modifierSelectionError()).toContain('desactivada');
    component.saveModifierSelection();
    expect(component.modifierSelectionError()).toContain('exactamente 2');
    component.toggleModifierOption(grupo, grupo.opciones![2]);
    expect(component.draftModifiers().map(mod => mod.opcion_id)).toEqual([13, 15]);
    fixture.destroy();
  });

  it('reemplaza con un toque la presa de un grupo de una', () => {
    const fixture = crearComponente();
    const component = fixture.componentInstance;
    const opciones: ModificadorOpcion[] = ['Pecho', 'Ala'].map((nombre, index) => ({
      id: index + 11, nombre, precio_extra: 0, activo: true,
      predeterminado: index === 0, maneja_stock: true, stock_disponible: 9,
    }));
    const grupo: ModificadorEstructurado = {
      id: 12, nombre: 'Presas de pollo', tipo: 'multiple', requerido: true,
      cantidad_requerida: 1, activo: true, opciones,
    };
    component.modifierModalItem.set({
      id: 1, cantidad: 1, precio_unitario: 28, subtotal: 28,
      producto: { id: 1, categoria_id: 1, nombre: 'Pollo una presa', precio: 28, activo: true, maneja_stock: false, modificadores: [grupo] },
    });
    component.draftModifiers.set([{ modificador_id: 12, opcion_id: 11, opcion_nombre: 'Pecho', precio_extra: 0 }]);

    component.toggleModifierOption(grupo, opciones[1]);
    expect(component.draftModifiers().map(mod => mod.opcion_id)).toEqual([12]);
    component.toggleModifierOption(grupo, opciones[1]);
    expect(component.draftModifiers().map(mod => mod.opcion_id)).toEqual([12]);
    fixture.destroy();
  });

  it('reemplaza por FIFO la primera de dos presas y respeta el stock', () => {
    const fixture = crearComponente();
    const component = fixture.componentInstance;
    const opciones: ModificadorOpcion[] = ['Pecho', 'Entre pierna', 'Ala', 'Pierna', 'Agotada'].map((nombre, index) => ({
      id: index + 21, nombre, precio_extra: 0, activo: true,
      predeterminado: index === 0, maneja_stock: true, stock_disponible: index === 4 ? 0 : 9,
    }));
    const grupo: ModificadorEstructurado = {
      id: 22, nombre: 'Presas de pollo', tipo: 'multiple', requerido: true,
      cantidad_requerida: 2, activo: true, opciones,
    };
    component.modifierModalItem.set({
      id: 2, cantidad: 1, precio_unitario: 28, subtotal: 28,
      producto: { id: 2, categoria_id: 1, nombre: 'Pollo doble presa', precio: 28, activo: true, maneja_stock: false, modificadores: [grupo] },
    });
    component.draftModifiers.set([{ modificador_id: 22, opcion_id: 21, opcion_nombre: 'Pecho', precio_extra: 0 }]);

    component.toggleModifierOption(grupo, opciones[1]);
    expect(component.draftModifiers().map(mod => mod.opcion_id)).toEqual([21, 22]);
    component.toggleModifierOption(grupo, opciones[2]);
    expect(component.draftModifiers().map(mod => mod.opcion_id)).toEqual([22, 23]);
    component.toggleModifierOption(grupo, opciones[3]);
    expect(component.draftModifiers().map(mod => mod.opcion_id)).toEqual([23, 24]);
    component.toggleModifierOption(grupo, opciones[0]);
    expect(component.draftModifiers().map(mod => mod.opcion_id)).toEqual([24, 21]);
    component.toggleModifierOption(grupo, opciones[0]);
    expect(component.draftModifiers().map(mod => mod.opcion_id)).toEqual([21, 21]);
    expect(component.getModifierOptionQuantity(grupo, opciones[0])).toBe(2);
    component.toggleModifierOption(grupo, opciones[0]);
    expect(component.draftModifiers().map(mod => mod.opcion_id)).toEqual([21, 21]);
    component.toggleModifierOption(grupo, opciones[4]);
    expect(component.draftModifiers().map(mod => mod.opcion_id)).toEqual([21, 21]);
    expect(component.modifierSelectionError()).toContain('no tiene stock');
    component.draftModifiers.set([
      { modificador_id: 22, opcion_id: 23, opcion_nombre: 'Ala', precio_extra: 0 },
      { modificador_id: 22, opcion_id: 24, opcion_nombre: 'Pierna', precio_extra: 0 },
    ]);
    opciones[0].stock_disponible = 1;
    component.toggleModifierOption(grupo, opciones[0]);
    component.toggleModifierOption(grupo, opciones[0]);
    expect(component.draftModifiers().map(mod => mod.opcion_id)).toEqual([24, 21]);
    expect(component.modifierSelectionError()).toContain('hasta 1 unidades');
    fixture.destroy();
  });

  it('exige quitar manualmente una opción cuando el grupo admite tres', () => {
    const fixture = crearComponente();
    const component = fixture.componentInstance;
    const opciones: ModificadorOpcion[] = [1, 2, 3, 4].map(id => ({
      id, nombre: `Opción ${id}`, precio_extra: 0, activo: true, predeterminado: id <= 3,
    }));
    const grupo: ModificadorEstructurado = {
      id: 33, nombre: 'Grupo de tres', tipo: 'multiple', requerido: true,
      cantidad_requerida: 3, activo: true, opciones,
    };
    component.modifierModalItem.set({
      id: 3, cantidad: 1, precio_unitario: 10, subtotal: 10,
      producto: { id: 3, categoria_id: 1, nombre: 'Producto', precio: 10, activo: true, maneja_stock: false, modificadores: [grupo] },
    });
    component.draftModifiers.set(opciones.slice(0, 3).map(opcion => ({
      modificador_id: 33, opcion_id: opcion.id, opcion_nombre: opcion.nombre, precio_extra: 0,
    })));

    component.toggleModifierOption(grupo, opciones[3]);
    expect(component.draftModifiers().map(mod => mod.opcion_id)).toEqual([1, 2, 3]);
    component.toggleModifierOption(grupo, opciones[0]);
    component.toggleModifierOption(grupo, opciones[3]);
    expect(component.draftModifiers().map(mod => mod.opcion_id)).toEqual([2, 3, 4]);
    fixture.destroy();
  });

  it('permite de cero al límite de guarniciones en pollo y pescado', () => {
    const fixture = crearComponente();
    const component = fixture.componentInstance;
    const opciones: ModificadorOpcion[] = [1, 2, 3, 4, 5].map(id => ({
      id, nombre: `Guarnición ${id}`, precio_extra: 0, activo: true, predeterminado: false,
    }));
    for (const [productoNombre, limite] of [['Pollo', 3], ['Pescado', 4]] as const) {
      const grupo: ModificadorEstructurado = {
        id: 30, nombre: 'Guarniciones', tipo: 'multiple', requerido: true,
        cantidad_requerida: limite, cantidad_es_maxima: true, activo: true, opciones,
      };
      const item: CartItem = {
        id: 1, cantidad: 1, precio_unitario: 10, subtotal: 10,
        producto: { id: 1, categoria_id: 1, nombre: productoNombre, precio: 10, activo: true, maneja_stock: false, modificadores: [grupo] },
      };

      for (let count = 0; count <= limite + 1; count++) {
        component.modifierModalItem.set(item);
        component.draftModifiers.set(opciones.slice(0, count).map(opcion => ({
          modificador_id: grupo.id, opcion_id: opcion.id,
          opcion_nombre: opcion.nombre, precio_extra: 0,
        })));
        component.saveModifierSelection();
        if (count <= limite) expect(component.modifierModalItem()).toBeNull();
        else expect(component.modifierSelectionError()).toContain(`hasta ${limite}`);
      }
    }
    fixture.destroy();
  });

  it('abre sin ciclos y solo refresca el editor cuando cambia el producto', () => {
    const fixture = crearComponente();
    const item: CartItem = { id: 1, cantidad: 1, precio_unitario: 10, subtotal: 10,
      producto: { id: 1, categoria_id: 1, nombre: 'Refresco', precio: 10, activo: true, maneja_stock: false } };
    fixture.componentRef.setInput('items', [item]);
    fixture.detectChanges();
    fixture.componentInstance.openModifierModal(item);
    fixture.detectChanges();
    const abierto = fixture.componentInstance.modifierModalItem();
    expect(fixture.componentInstance.modifierModalOpen()).toBe(true);
    fixture.componentRef.setInput('items', [{ ...item, producto: { ...item.producto } }]);
    fixture.detectChanges();
    expect(fixture.componentInstance.modifierModalItem()).toBe(abierto);
    fixture.componentRef.setInput('items', [{ ...item, producto: { ...item.producto, activo: false } }]);
    fixture.detectChanges();
    expect(fixture.componentInstance.modifierModalItem()?.producto.activo).toBe(false);
    fixture.componentInstance.closeModifierModal();
    fixture.detectChanges();
    expect(fixture.componentInstance.modifierModalOpen()).toBe(false);
    fixture.destroy();
  });

  it('permite quitar una opción concreta y elegir su reemplazo cuando el grupo exige cuatro', () => {
    const fixture = crearComponente();
    const component = fixture.componentInstance;
    const opciones: ModificadorOpcion[] = [
      { id: 1, nombre: 'Yuca', precio_extra: 0, activo: true, predeterminado: true },
      { id: 2, nombre: 'Ensalada', precio_extra: 0, activo: true, predeterminado: true },
      { id: 3, nombre: 'Mote', precio_extra: 0, activo: true, predeterminado: true },
      { id: 4, nombre: 'Papas fritas', precio_extra: 0, activo: true, predeterminado: false },
      { id: 5, nombre: 'Arroz batido', precio_extra: 0, activo: true, predeterminado: false },
    ];
    const grupo: ModificadorEstructurado = {
      id: 10,
      nombre: 'Extras',
      tipo: 'multiple',
      requerido: true,
      cantidad_requerida: 4,
      activo: true,
      opciones,
    };
    component.modifierModalItem.set({
      id: 1,
      cantidad: 1,
      precio_unitario: 10,
      subtotal: 10,
      producto: { id: 1, categoria_id: 1, nombre: 'Pescado', precio: 10, activo: true, maneja_stock: false },
    });
    component.draftModifiers.set(opciones.slice(0, 4).map(opcion => ({
      modificador_id: grupo.id,
      opcion_id: opcion.id,
      opcion_nombre: opcion.nombre,
      precio_extra: opcion.precio_extra,
    })));

    component.toggleModifierOption(grupo, opciones[1]);
    expect(component.draftModifiers().map(mod => mod.opcion_id)).toEqual([1, 3, 4]);
    expect(component.getModifierGroupQuantity(grupo)).toBe(3);

    component.toggleModifierOption(grupo, opciones[4]);
    expect(component.draftModifiers().map(mod => mod.opcion_id)).toEqual([1, 3, 4, 5]);
    expect(component.modifierSelectionError()).toBeNull();
    fixture.destroy();
  });

  it('no reemplaza opciones automáticamente cuando el límite ya está completo', () => {
    const fixture = crearComponente();
    const component = fixture.componentInstance;
    const seleccionadas: ModificadorOpcion[] = [1, 2, 3, 4].map(id => ({
      id,
      nombre: `Opción ${id}`,
      precio_extra: 0,
      activo: true,
      predeterminado: id < 4,
    }));
    const nueva: ModificadorOpcion = { id: 5, nombre: 'Opción 5', precio_extra: 0, activo: true, predeterminado: false };
    const grupo: ModificadorEstructurado = {
      id: 20,
      nombre: 'Extras',
      tipo: 'multiple',
      requerido: true,
      cantidad_requerida: 4,
      activo: true,
      opciones: [...seleccionadas, nueva],
    };
    component.modifierModalItem.set({
      id: 2,
      cantidad: 1,
      precio_unitario: 10,
      subtotal: 10,
      producto: { id: 2, categoria_id: 1, nombre: 'Pescado', precio: 10, activo: true, maneja_stock: false },
    });
    component.draftModifiers.set(seleccionadas.map(opcion => ({
      modificador_id: grupo.id,
      opcion_id: opcion.id,
      opcion_nombre: opcion.nombre,
      precio_extra: opcion.precio_extra,
    })));

    component.toggleModifierOption(grupo, nueva);

    expect(component.draftModifiers().map(mod => mod.opcion_id)).toEqual([1, 2, 3, 4]);
    expect(component.modifierSelectionError()).toContain('Quita una opción para seleccionar otra');
    fixture.destroy();
  });

  it('acepta descuento cero y limita el monto al precio del producto', () => {
    const fixture = crearComponente();
    const component = fixture.componentInstance;
    const item: CartItem = {
      id: 40, cantidad: 1, precio_unitario: 9, subtotal: 9,
      producto: { id: 33, categoria_id: 1, nombre: 'Coca pop', precio: 9, activo: true, maneja_stock: false },
    };
    const emitted: number[] = [];
    component.itemDiscountChanged.subscribe(event => emitted.push(event.valor));
    const input = document.createElement('input');
    input.value = '25';

    component.changeItemDiscount(item, 'porcentaje', '0');
    component.changeItemDiscount(item, 'monto', '25', input);

    expect(emitted).toEqual([0, 9]);
    expect(input.value).toBe('9');
    fixture.destroy();
  });
});

describe('Texto en mayúsculas del carrito', () => {
  it('convierte texto pegado, acentos y ñ manteniendo el cursor', () => {
    const fixture = crearComponente();
    const input = document.createElement('input');
    input.value = 'raúl muñoz'; input.setSelectionRange(3, 3);
    expect(fixture.componentInstance.uppercaseCartInput({ target: input } as unknown as Event)).toBe('RAÚL MUÑOZ');
    expect(input.value).toBe('RAÚL MUÑOZ');
    expect(input.selectionStart).toBe(3);
    fixture.destroy();
  });

  it('guarda las notas y busca clientes en mayúsculas', () => {
    const fixture = crearComponente();
    const component = fixture.componentInstance;
    let query = '';
    (component as any).posService.buscarClientes = (value: string) => { query = value; return of([]); };
    component.onSearchCliente('raúl');
    expect(query).toBe('RAÚL');
    expect(component.searchQuery()).toBe('RAÚL');
    component.setItemNote(1, 'sin ají');
    expect(component.getItemNote(1)).toBe('SIN AJÍ');
    fixture.destroy();
  });

  it('convierte comentario general y permite borrarlo', () => {
    const fixture = crearComponente();
    const field = document.createElement('textarea');
    field.value = 'entregar en puerta';
    expect(fixture.componentInstance.uppercaseCartInput({ target: field } as unknown as Event)).toBe('ENTREGAR EN PUERTA');
    field.value = '';
    expect(fixture.componentInstance.uppercaseCartInput({ target: field } as unknown as Event)).toBe('');
    fixture.destroy();
  });
});

describe('Cambios generales del pedido en edición', () => {
  it.each([
    { operationMode: 'pos', paid: 0, otherAction: 'Cobrar' },
    { operationMode: 'pos', paid: 50, otherAction: 'Devolver' },
    { operationMode: 'pos', paid: 25, otherAction: null },
    { operationMode: 'preorden', paid: 0, otherAction: null },
  ])('deja Guardar cambios visible en $operationMode con $paid pagado', ({ operationMode, paid, otherAction }) => {
    const fixture = crearComponente(true);
    const component = fixture.componentInstance;
    fixture.componentRef.setInput('operationMode', operationMode);
    fixture.componentRef.setInput('isEditing', true);
    fixture.componentRef.setInput('total', 25);
    fixture.componentRef.setInput('paidAmount', paid);
    fixture.componentRef.setInput('remainingAmount', Math.max(0, 25 - paid));
    fixture.componentRef.setInput('items', [{
      id: 8, cantidad: 1, precio_unitario: 25, subtotal: 25,
      producto: { id: 2, categoria_id: 1, nombre: 'Pollo', precio: 25, activo: true, maneja_stock: false },
    }]);
    fixture.detectChanges();
    fixture.componentRef.setInput('hasChanges', true);
    fixture.detectChanges();

    const row = fixture.nativeElement.querySelector('.cart-primary-actions') as HTMLElement;
    const buttons = Array.from(row.querySelectorAll('button'));
    const save = buttons.filter(button => button.textContent?.trim() === 'Guardar cambios');
    expect(save).toHaveLength(1);
    expect(save[0].disabled).toBe(false);
    if (otherAction) expect(buttons.some(button => button.textContent?.trim().startsWith(otherAction))).toBe(true);
    expect(component.secondaryCartActions().map(action => action.label)).toEqual(['Ver historial', 'Deshacer cambios']);

    const edit = vi.fn();
    const checkout = vi.fn();
    const refund = vi.fn();
    component.editRequested.subscribe(edit);
    component.checkoutRequested.subscribe(checkout);
    component.refundRequested.subscribe(refund);
    save[0].click();
    expect(edit).toHaveBeenCalledOnce();
    expect(checkout).not.toHaveBeenCalled();
    expect(refund).not.toHaveBeenCalled();
    fixture.destroy();
  });

  it('permite guardar un comentario detectado por la pantalla principal sin cambiar el total', () => {
    const fixture = crearComponente();
    const component = fixture.componentInstance;
    fixture.componentRef.setInput('isEditing', true);
    fixture.componentRef.setInput('hasChanges', true);
    (component as any).initialSnapshot.set({ total: 72 });
    expect(component.hasEdits()).toBe(true);
    expect(component.shouldShowPrimaryAction()).toBe(true);
    fixture.destroy();
  });
});
