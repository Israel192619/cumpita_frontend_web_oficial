import { CdkDrag, CdkDragDrop, CdkDragHandle, CdkDropList, CdkDropListGroup } from '@angular/cdk/drag-drop';
import { CdkScrollable } from '@angular/cdk/scrolling';
import { CdkTrapFocus } from '@angular/cdk/a11y';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { debounceTime, filter, interval, merge, Subscription } from 'rxjs';
import { formatCurrency } from '../../../../core/config/currency.config';
import { ReverbService } from '../../../../core/services/reverb-service';
import { Icon } from '../../../../shared/components/icon/icon';
import { Modal } from '../../../../shared/components/modal/modal';
import { CheckoutModalComponent, PaymentMethodType, SplitPaymentInput } from '../../../pos/components/checkout-modal/checkout-modal';
import type { CartItem } from '../../../pos/services/pos-service';
import { DetalleCobroDelivery, ProductosDelivery, ServicioService, ServicioSesion, TableroDelivery, TarjetaDelivery, UbicacionDelivery } from '../../services/servicio-service';

type ColumnaDelivery = UbicacionDelivery & { tarjetas: TarjetaDelivery[] };

@Component({
  selector: 'app-delivery-board',
  imports: [CdkDrag, CdkDragHandle, CdkDropList, CdkDropListGroup, CdkScrollable, CdkTrapFocus, Icon, Modal, CheckoutModalComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './delivery-board.html',
  styleUrl: './delivery-board.css',
})
export class DeliveryBoard {
  readonly sesion = input.required<ServicioSesion>();
  readonly fecha = input.required<string>();
  readonly cerrar = output<void>();
  readonly cobrado = output<void>();

  private readonly servicio = inject(ServicioService);
  private readonly destroyRef = inject(DestroyRef);
  private lectura?: Subscription;
  private lecturaProductos?: Subscription;
  private readonly productosFicha = signal<number | null>(null);

  readonly tablero = signal<TableroDelivery | null>(null);
  readonly tarjetaProductos = computed(() => this.tablero()?.pedidos.find(pedido => pedido.id === this.productosFicha()));
  readonly resumenProductos = signal<ProductosDelivery | null>(null);
  readonly errorProductos = signal('');
  readonly tarjetaAbierta = signal<number | null>(null);
  readonly columnas = computed<ColumnaDelivery[]>(() => {
    const tablero = this.tablero();
    const grupos = new Map<number | null, TarjetaDelivery[]>();
    for (const pedido of tablero?.pedidos ?? []) {
      if (!grupos.has(pedido.ubicacion_id)) grupos.set(pedido.ubicacion_id, []);
      grupos.get(pedido.ubicacion_id)!.push(pedido);
    }
    return [{ id: null, nombre: 'Sin ubicación' }, ...tablero?.ubicaciones ?? []]
      .map(ubicacion => ({ ...ubicacion, tarjetas: grupos.get(ubicacion.id) ?? [] }));
  });
  readonly mostrandoFormulario = signal(false);
  readonly nuevoNombre = signal('');
  readonly ocupado = signal(false);
  readonly error = signal('');
  readonly confirmacion = signal('');
  readonly falloCarga = signal(false);
  readonly procesandoPago = signal(false);
  readonly errorPago = signal('');
  readonly cobro = signal<{ tarjeta: TarjetaDelivery; detalle: DetalleCobroDelivery; items: CartItem[] } | null>(null);
  readonly moneda = formatCurrency;
  readonly etiquetasPago = { pagado: 'Pagado', pendiente: 'Sin pagar', parcial: 'Parcial' } as const;

  constructor() {
    effect(() => {
      this.fecha();
      this.sesion().session_id;
      untracked(() => {
        this.cerrarProductos();
        this.tarjetaAbierta.set(null);
        this.tablero.set(null);
        this.cargar();
      });
    });
    const reverb = inject(ReverbService);
    merge(
      reverb.escucharCanal('canal-ordenes', '.OrdenCreada'),
      reverb.escucharCanal('canal-ordenes', '.ServicioFichaActualizada'),
      reverb.escucharCanal('canal-configuracion', '.ConfiguracionActualizada'),
      interval(25_000),
    ).pipe(
      debounceTime(300),
      filter(() => document.visibilityState === 'visible' && !this.ocupado() && !this.procesandoPago()),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(() => this.cargar());
  }

  cargar(): void {
    this.lectura?.unsubscribe();
    this.lectura = this.servicio.tableroDelivery(this.fecha(), this.sesion().token)
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: tablero => {
          this.tablero.set(tablero);
          if (this.productosFicha() !== null && !this.tarjetaProductos()) this.cerrarProductos();
          this.falloCarga.set(false);
        },
        error: (error: HttpErrorResponse) => {
          if (error.status === 401 || error.status === 403) {
            this.cerrarProductos();
            this.tablero.set(null);
          }
          this.falloCarga.set(true);
        },
      });
  }

  crearUbicacion(evento: Event): void {
    evento.preventDefault();
    const nombre = this.nuevoNombre().trim();
    if (!nombre || this.ocupado()) return;
    this.iniciarCambio();
    this.servicio.crearUbicacionDelivery(nombre, this.sesion().token)
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: () => {
          this.nuevoNombre.set('');
          this.mostrandoFormulario.set(false);
          this.terminarCambio('Ubicación creada.');
        },
        error: error => this.fallarCambio(error, 'No se pudo crear la ubicación.'),
      });
  }

  soltar(evento: CdkDragDrop<ColumnaDelivery, ColumnaDelivery, TarjetaDelivery>): void {
    if (evento.previousContainer !== evento.container && evento.isPointerOverContainer) {
      this.moverTarjeta(evento.item.data, evento.container.data.id);
    }
  }

  moverTarjeta(tarjeta: TarjetaDelivery, ubicacion: number | null): void {
    if (tarjeta.ubicacion_id !== ubicacion) {
      this.actualizarTarjeta(tarjeta, { ubicacion_id: ubicacion }, 'Ubicación guardada.');
    }
  }

  marcarPlatos(tarjeta: TarjetaDelivery, devueltos: boolean): void {
    this.actualizarTarjeta(tarjeta, { platos_devueltos: devueltos }, devueltos ? 'Platos marcados como devueltos.' : 'Devolución desmarcada.');
  }

  abrirProductos(id: number): void {
    this.lecturaProductos?.unsubscribe();
    this.productosFicha.set(id);
    this.resumenProductos.set(null);
    this.errorProductos.set('');
    this.error.set('');
    this.servicio.productosDelivery(id, this.sesion().token)
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: resumen => this.resumenProductos.set(resumen),
        error: (error: HttpErrorResponse) =>
          this.errorProductos.set(error.error?.message || 'No se pudieron cargar los productos.'),
      });
  }

  cerrarProductos(): void {
    this.lecturaProductos?.unsubscribe();
    this.productosFicha.set(null);
  }

  private actualizarTarjeta(tarjeta: TarjetaDelivery, cambio: Partial<Pick<TarjetaDelivery, 'ubicacion_id' | 'platos_devueltos'>>, mensaje: string): void {
    if (this.ocupado()) return;
    this.iniciarCambio();
    this.cambiarTarjeta(tarjeta.id, cambio);
    this.servicio.actualizarTarjetaDelivery(tarjeta.id, cambio, this.sesion().token)
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: () => this.terminarCambio(mensaje),
        error: error => {
          this.cambiarTarjeta(tarjeta.id, tarjeta);
          this.fallarCambio(error, 'No se pudo guardar el cambio.');
          this.cargar();
        },
      });
  }

  abrirCobro(tarjeta: TarjetaDelivery): void {
    if (this.ocupado() || this.procesandoPago()) return;
    this.iniciarCambio();
    this.servicio.detalleCobroDelivery(tarjeta.id, this.sesion().token)
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: detalle => {
          this.ocupado.set(false);
          if (detalle.saldo <= 0) {
            this.terminarCambio('El pedido ya está pagado.');
            return;
          }
          const items: CartItem[] = detalle.productos.map(fila => ({
            id: fila.id,
            producto: { id: fila.id, nombre: fila.producto, categoria_id: 0, precio: fila.precio, activo: true, maneja_stock: false },
            cantidad: fila.cantidad,
            precio_unitario: fila.precio,
            descuento_unitario: fila.descuento,
            subtotal: fila.cantidad * (fila.precio - fila.descuento),
          }));
          this.errorPago.set('');
          this.cobro.set({ tarjeta, detalle, items });
        },
        error: error => this.fallarCambio(error, 'No se pudo abrir el cobro.'),
      });
  }

  confirmarCobro(datos: { metodoPago: PaymentMethodType; montoRecibido?: number; pagosDivididos?: SplitPaymentInput[] }): void {
    const cobro = this.cobro();
    if (!cobro || this.procesandoPago()) return;
    const monto = Math.round(Number(datos.montoRecibido) * 100) / 100;
    if (!datos.pagosDivididos && (!Number.isFinite(monto) || monto <= 0)) {
      this.errorPago.set('Ingresa el monto que recibiste.');
      return;
    }
    this.procesandoPago.set(true);
    this.errorPago.set('');
    this.lectura?.unsubscribe();
    const token = this.sesion().token;
    const solicitud = datos.pagosDivididos
      ? this.servicio.cobrarDeliveryDividido(cobro.tarjeta.id, cobro.detalle.saldo, datos.pagosDivididos.map(pago => ({
        metodo_pago: pago.metodoPago, monto_aplicado: pago.montoAplicado, monto_recibido: pago.montoRecibido,
      })), token)
      : this.servicio.cobrarDelivery(cobro.tarjeta.id, cobro.detalle.saldo, { metodo_pago: datos.metodoPago, monto_recibido: monto }, token);
    solicitud.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: respuesta => {
        const saldo = respuesta.saldo_pendiente;
        const cambio = respuesta.cambio_devuelto ?? respuesta.pagos?.reduce((total, pago) => total + Number(pago.cambio_devuelto), 0) ?? 0;
        this.cambiarTarjeta(cobro.tarjeta.id, { saldo, pago: saldo > 0 ? 'parcial' : 'pagado' });
        this.procesandoPago.set(false);
        this.cobro.set(null);
        this.cobrado.emit();
        this.terminarCambio(cambio > 0 ? 'Pago registrado. Devuelve ' + this.moneda(cambio) + ' de cambio.' : 'Pago registrado.');
      },
      error: (error: HttpErrorResponse) => {
        this.procesandoPago.set(false);
        const texto = error.error?.message || error.error?.error || 'No se pudo confirmar el pago. Verifica el saldo antes de volver a cobrar.';
        if (error.status === 409 || error.status === 403 || error.status === 401 || error.status === 0 || error.status >= 500) {
          this.cobro.set(null);
          this.error.set(texto);
          this.cargar();
        } else {
          this.errorPago.set(texto);
        }
      },
    });
  }

  private cambiarTarjeta(id: number, cambio: Partial<TarjetaDelivery>): void {
    this.tablero.update(tablero => tablero && ({
      ...tablero, pedidos: tablero.pedidos.map(pedido => pedido.id === id ? { ...pedido, ...cambio } : pedido),
    }));
  }

  private iniciarCambio(): void {
    this.lectura?.unsubscribe();
    this.ocupado.set(true);
    this.error.set('');
    this.confirmacion.set('');
  }

  private terminarCambio(mensaje: string): void {
    this.ocupado.set(false);
    this.confirmacion.set(mensaje);
    this.cargar();
  }

  private fallarCambio(error: HttpErrorResponse, mensaje: string): void {
    this.ocupado.set(false);
    this.error.set(error.error?.message || mensaje);
  }
}
