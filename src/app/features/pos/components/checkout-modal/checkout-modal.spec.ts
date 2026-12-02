import { ComponentFixture, TestBed } from '@angular/core/testing';
import { CheckoutModalComponent } from './checkout-modal';

describe('CheckoutModalComponent pago dividido', () => {
  let fixture: ComponentFixture<CheckoutModalComponent>;
  let component: CheckoutModalComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [CheckoutModalComponent] }).compileComponents();
    fixture = TestBed.createComponent(CheckoutModalComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('total', 120);
    fixture.componentRef.setInput('isOpen', true);
    fixture.detectChanges();
    component.activarPagoDividido(true);
  });

  it('divide una cuenta entre QR y efectivo y calcula el cambio de cada parte', () => {
    const [qr, efectivo] = component.pagosDivididos();
    component.cambiarMontoParte(qr.id, '70');
    component.cambiarMontoParte(efectivo.id, '50');
    component.cambiarRecibidoParte(efectivo.id, '100');

    expect(component.totalDividido()).toBe(120);
    expect(component.saldoDividido()).toBe(0);
    expect(component.cambioParte(component.pagosDivididos()[1])).toBe(50);
    expect(component.pagoDivididoValido()).toBe(true);
  });

  it('completa el saldo restante sin cálculos manuales', () => {
    const [primero, segundo] = component.pagosDivididos();
    component.cambiarMontoParte(primero.id, '47');
    component.completarRestante(segundo.id);

    expect(component.pagosDivididos()[1].montoAplicado).toBe(73);
    expect(component.saldoDividido()).toBe(0);
  });

  it('emite todas las partes en una sola confirmación', () => {
    const [qr, efectivo] = component.pagosDivididos();
    component.cambiarMontoParte(qr.id, '70');
    component.cambiarMontoParte(efectivo.id, '50');
    component.cambiarRecibidoParte(efectivo.id, '100');
    let salida: any;
    component.checkoutConfirmed.subscribe(valor => salida = valor);

    component.onConfirm();

    expect(salida.pagosDivididos).toEqual([
      { metodoPago: 'qr', montoAplicado: 70, montoRecibido: 70 },
      { metodoPago: 'efectivo', montoAplicado: 50, montoRecibido: 100 },
    ]);
  });

  it('mantiene activo el input mientras se escribe un monto', () => {
    fixture.detectChanges();
    const input = fixture.nativeElement.querySelector('.split-payment-row input') as HTMLInputElement;
    input.focus();
    input.value = '4';
    input.dispatchEvent(new Event('input'));

    fixture.detectChanges();

    const inputDespues = fixture.nativeElement.querySelector('.split-payment-row input') as HTMLInputElement;
    expect(inputDespues).toBe(input);
    expect(document.activeElement).toBe(input);
  });
  it('reparte igual sin perder centavos y conserva un efectivo manual mayor', () => {
    fixture.componentRef.setInput('total', 100); fixture.detectChanges();
    component.agregarParte(); component.repartirIgual();
    expect(component.pagosDivididos().map(p => p.montoAplicado)).toEqual([33.34, 33.33, 33.33]);
    const cash = component.pagosDivididos()[1]; component.cambiarRecibidoParte(cash.id, '100');
    component.repartirIgual(); expect(component.pagosDivididos()[1].montoRecibido).toBe(100);
    expect(component.cambioDividido()).toBe(66.67);
  });
  it('calcula por unidades, evita asignar una unidad dos veces y emite los mismos pagos', () => {
    fixture.componentRef.setInput('items', [{ id: 1, cantidad: 2, precio_unitario: 50, subtotal: 100, producto: { id: 1, nombre: 'Pescado' } }, { id: 2, cantidad: 1, precio_unitario: 20, subtotal: 20, producto: { id: 2, nombre: 'Jugo' } }]); fixture.detectChanges();
    component.activarPagoDividido(true); component.cambiarCalculoProductos(true);
    const [qr, cash] = component.pagosDivididos(); const [fish, juice] = component.productosReparto();
    component.asignarProducto(qr.id, fish, 1); component.asignarProducto(qr.id, juice, 1);
    component.asignarProducto(cash.id, fish, 99);
    expect(component.cantidadProducto(cash.id, fish.id)).toBe(1);
    expect(component.pagosDivididos().map(p => p.montoAplicado)).toEqual([70, 50]);
    expect(component.cantidadesSinAsignar()).toBe(0);
    component.cerrarProductosParte();
    let emitted: any; component.checkoutConfirmed.subscribe(p => emitted = p); component.onConfirm();
    expect(emitted.pagosDivididos).toEqual([{ metodoPago: 'qr', montoAplicado: 70, montoRecibido: 70 }, { metodoPago: 'efectivo', montoAplicado: 50, montoRecibido: 50 }]);
  });
  it('libera las unidades de una parte eliminada y las deja disponibles', () => {
    fixture.componentRef.setInput('items', [{ id: 1, cantidad: 3, precio_unitario: 40, subtotal: 120, producto: { id: 1, nombre: 'Pescado' } }]); fixture.detectChanges();
    component.activarPagoDividido(true); component.agregarParte(); component.cambiarCalculoProductos(true);
    const third = component.pagosDivididos()[2]; component.asignarProducto(third.id, component.productosReparto()[0], 2);
    component.quitarParte(third.id); expect(component.cantidadesSinAsignar()).toBe(3);
    expect(component.seleccionProductos()[third.id]).toBeUndefined();
  });
  it('impide confirmar si excede el saldo, falta efectivo o ya se está procesando', () => {
    const [qr, cash] = component.pagosDivididos();
    component.cambiarMontoParte(qr.id, '100'); component.cambiarMontoParte(cash.id, '40');
    const emit = vi.fn(); component.checkoutConfirmed.subscribe(emit); component.onConfirm(); expect(emit).not.toHaveBeenCalled();
    component.cambiarMontoParte(qr.id, '80'); component.cambiarRecibidoParte(cash.id, '10'); component.onConfirm(); expect(emit).not.toHaveBeenCalled();
    component.cambiarRecibidoParte(cash.id, '40'); fixture.componentRef.setInput('isProcessing', true); fixture.detectChanges(); component.onConfirm(); expect(emit).not.toHaveBeenCalled();
  });
  it('permite abonos parciales y mantiene el saldo sin alterar el total de la cuenta', () => {
    const [qr, cash] = component.pagosDivididos(); component.cambiarMontoParte(qr.id, '20'); component.cambiarMontoParte(cash.id, '30');
    expect(component.saldoDividido()).toBe(70); expect(component.pagoDivididoValido()).toBe(true); expect(component.total()).toBe(120);
  });
  it('reinicia las selecciones al reabrir y mantiene las devoluciones fuera del modo dividido', () => {
    fixture.componentRef.setInput('isOpen', false); fixture.detectChanges(); fixture.componentRef.setInput('isOpen', true); fixture.detectChanges();
    expect(component.modoPagoDividido()).toBe(false); expect(component.pagosDivididos()).toEqual([]);
    fixture.componentRef.setInput('isRefundMode', true); fixture.detectChanges(); component.activarPagoDividido(true); expect(component.modoPagoDividido()).toBe(false);
  });

  it('corrige el input al limitar una cantidad aunque el valor calculado no cambie', () => {
    fixture.componentRef.setInput('items', [{ id: 1, cantidad: 2, precio_unitario: 60, subtotal: 120, producto: { id: 1, nombre: 'Pescado' } }]); fixture.detectChanges();
    component.activarPagoDividido(true); component.cambiarCalculoProductos(true);
    const [first, second] = component.pagosDivididos(); const product = component.productosReparto()[0];
    component.asignarProducto(first.id, product, 1); component.asignarProducto(second.id, product, 1);
    const input = document.createElement('input'); input.value = '99';
    component.asignarProducto(second.id, product, input.value, input);
    expect(input.value).toBe('1'); expect(component.totalDividido()).toBe(120);
  });

  it('edita en un borrador y cancela sin cambiar importes ni selecciones guardadas', () => {
    fixture.componentRef.setInput('items', [{ id: 1, cantidad: 2, precio_unitario: 60, subtotal: 120, producto: { id: 1, nombre: 'Pescado' } }]); fixture.detectChanges();
    component.activarPagoDividido(true); component.cambiarCalculoProductos(true);
    const id = component.pagosDivididos()[0].id, product = component.productosReparto()[0];
    component.editarCantidadBorrador(product, 1);
    expect(component.resumenBorrador().cents).toBe(6000); expect(component.resumenBorrador().cantidad).toBe(1);
    expect(component.totalDividido()).toBe(0); expect(component.cantidadProducto(id, 1)).toBe(0);
    component.cerrarProductosParte();
    expect(component.totalDividido()).toBe(0); expect(component.cantidadProducto(id, 1)).toBe(0);
    expect(component.borradorProductos()).toEqual({});
  });
  it('aplica la selección y permite reabrir, editar y cancelar conservando lo aplicado', () => {
    fixture.componentRef.setInput('items', [{ id: 1, cantidad: 2, precio_unitario: 60, subtotal: 120, producto: { id: 1, nombre: 'Pescado' } }]); fixture.detectChanges();
    component.activarPagoDividido(true); component.cambiarCalculoProductos(true);
    const [first, second] = component.pagosDivididos(), product = component.productosReparto()[0];
    component.editarCantidadBorrador(product, 1); component.aplicarProductosParte();
    expect(component.pagosDivididos()[0].montoAplicado).toBe(60); expect(component.parteProductosAbierta()).toBeNull();
    component.abrirProductosParte(first.id); expect(component.cantidadBorrador(1)).toBe(1);
    component.quitarSeleccionBorrador(); component.cerrarProductosParte(); expect(component.cantidadProducto(first.id, 1)).toBe(1);
    component.abrirProductosParte(second.id); const input = document.createElement('input'); input.value = '99';
    component.editarCantidadBorrador(product, input.value, input); expect(input.value).toBe('1');
    component.aplicarProductosParte(); expect(component.totalDividido()).toBe(120);
  });
  it('el selector respeta centavos, bloquea cobros de fondo y los cambios mientras procesa', () => {
    fixture.componentRef.setInput('items', [{ id: 1, cantidad: 3, precio_unitario: 40, subtotal: 120, producto: { id: 1, nombre: 'Pescado' } }]);
    fixture.componentRef.setInput('remainingAmount', 10); fixture.detectChanges();
    component.activarPagoDividido(true); component.cambiarCalculoProductos(true); component.editarCantidadBorrador(component.productosReparto()[0], 1);
    expect(component.resumenBorrador().cents).toBe(334);
    const emit = vi.fn(); component.checkoutConfirmed.subscribe(emit); component.onConfirm(); expect(emit).not.toHaveBeenCalled();
    fixture.componentRef.setInput('isProcessing', true); fixture.detectChanges();
    component.seleccionarDisponiblesBorrador(); component.aplicarProductosParte();
    expect(component.cantidadBorrador(1)).toBe(1); expect(component.totalDividido()).toBe(0);
  });
  it('descarta el borrador si la orden se cierra desde afuera', () => {
    fixture.componentRef.setInput('items', [{ id: 1, cantidad: 2, precio_unitario: 60, subtotal: 120, producto: { id: 1, nombre: 'Pescado' } }]); fixture.detectChanges();
    component.activarPagoDividido(true); component.cambiarCalculoProductos(true); component.seleccionarDisponiblesBorrador();
    fixture.componentRef.setInput('isOpen', false); fixture.detectChanges();
    expect(component.parteProductosAbierta()).toBeNull(); expect(component.borradorProductos()).toEqual({});
  });

});
