import { CdkDrag, CdkDragDrop, CdkDragMove, CdkDropList, CdkDropListGroup } from '@angular/cdk/drag-drop';
import { CdkScrollable } from '@angular/cdk/scrolling';
import { CdkTrapFocus } from '@angular/cdk/a11y';
import { NgTemplateOutlet } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { debounceTime, filter, firstValueFrom, fromEvent, interval, merge, Subscription, timeout } from 'rxjs';
import { ConfiguracionService } from '../../../../core/services/configuracion-service';
import { ConnectionState, connectivityFailure } from '../../../../core/services/connection-state';
import { formatCurrency } from '../../../../core/config/currency.config';
import { ReverbService } from '../../../../core/services/reverb-service';
import { Icon } from '../../../../shared/components/icon/icon';
import { ConfirmDialogService } from '../../../../shared/services/confirm-dialog-service';
import { Modal } from '../../../../shared/components/modal/modal';
import { CheckoutModalComponent, PaymentMethodType, SplitPaymentInput } from '../../../pos/components/checkout-modal/checkout-modal';
import type { CartItem } from '../../../pos/services/pos-service';
import { DeliveryLocal, EstadoDeliveryLocal, ordenesAutomaticas, proyectarDelivery, siguienteOperacion } from '../../services/delivery-local';
import { CambioDelivery, CobroOfflineDelivery, DetalleCobroDelivery, OperacionDelivery, ProductosDelivery, PuntoRecorridoDelivery, ServicioService, ServicioSesion, TableroDelivery, TarjetaDelivery, UbicacionDelivery } from '../../services/servicio-service';

import { MAX_PUNTOS_RECORRIDO, separarOrigen, trazarRecorrido } from '../../services/delivery-route';
import { DeliveryRouteMap } from '../delivery-route-map/delivery-route-map';
import { porCobrarCentavos, resumenCobroRapido } from '../../services/delivery-quick-payment';
import { EntregaSostenida } from '../../pages/servicio-home/entrega-sostenida';
import { DeliveryDragControl } from './delivery-drag-control';

type ColumnaDelivery = UbicacionDelivery & { tarjetas: TarjetaDelivery[] };
type VistaMapaDelivery =
  | { tipo: 'general' }
  | { tipo: 'recorrido'; ubicacion: UbicacionDelivery; puntosIniciales: PuntoRecorridoDelivery[]; origen: PuntoRecorridoDelivery | null };

type PuntoArrastre = { x: number; y: number };

const DISTANCIA_SALTO_LATERAL = 44;
const DURACION_SALTO_LATERAL_MS = 210;
const PAUSA_ENTRE_UBICACIONES_MS = 260;
const DEMORA_AVISO_SYNC_MS = 900;

@Component({
  selector: 'app-delivery-board',
  imports: [CdkDrag, DeliveryDragControl, CdkDropList, CdkDropListGroup, CdkScrollable, CdkTrapFocus, Icon, Modal, CheckoutModalComponent, DeliveryRouteMap, EntregaSostenida, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './delivery-board.html',
  styleUrl: './delivery-board.css',
})
export class DeliveryBoard {
  readonly sesion = input.required<ServicioSesion>();
  readonly fecha = input.required<string>();
  readonly fechaHoy = input.required<string>();
  readonly cerrar = output<void>();
  readonly cobrado = output<void>();

  private readonly elemento = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly inyector = inject(Injector);
  private arrastrando = false;
  private referenciaArrastre: PuntoArrastre | null = null;
  private puntoArrastre: PuntoArrastre | null = null;
  private cuadroDesplazamiento: number | null = null;
  private proximoSaltoDesde = 0;
  private izquierdaUbicacion: number | null = null;
  readonly saltoUbicacion = signal<{ indice: number; antesDe: number | null; dentro: boolean } | null>(null);
  // Tras el salto, la línea del tablero indica el destino y la posición de la ficha.
  readonly permitirOrdenNativo = () => this.saltoUbicacion() === null;
  private readonly servicio = inject(ServicioService);
  private readonly dialogo = inject(ConfirmDialogService);
  private grupoArrastrado = new Set<number>();
  private readonly destroyRef = inject(DestroyRef);
  private readonly local = inject(DeliveryLocal);
  private readonly conexion = inject(ConnectionState);
  private cicloActivo = false;
  private releer = false;
  private destruido = false;
  readonly sinConexion = signal(!navigator.onLine);
  private readonly pendientes = signal(0);
  readonly sincronizando = signal(false);
  readonly bloqueadosSync = signal<OperacionDelivery[]>([]);
  readonly sinRed = this.conexion.offline;
  readonly pendientesPorEnviar = computed(() => this.pendientes() - this.bloqueadosSync().length);
  private readonly hayPendientesPorEnviar = computed(() => this.pendientesPorEnviar() > 0);
  private readonly demoraSync = signal(false);
  readonly mostrarEstadoSync = computed(() => this.sinRed() || this.sinConexion()
    || (this.hayPendientesPorEnviar() && this.demoraSync()));
  readonly comentarioAbierto = signal<number | null>(null);
  readonly borrador = signal('');
  private lecturaProductos?: Subscription;
  private readonly productosFicha = signal<number | null>(null);

  readonly tablero = signal<TableroDelivery | null>(null);
  readonly tarjetaProductos = computed(() => this.tablero()?.pedidos.find(pedido => pedido.id === this.productosFicha()));
  readonly resumenProductos = signal<ProductosDelivery | null>(null);
  readonly errorProductos = signal('');
  readonly tarjetaAbierta = signal<number | null>(null);
  readonly columnas = computed<ColumnaDelivery[]>(() => {
    const tablero = this.tablero();
    const grupos = new Map<UbicacionDelivery['id'], TarjetaDelivery[]>();
    for (const pedido of tablero?.pedidos ?? []) {
      if (!grupos.has(pedido.ubicacion_id)) grupos.set(pedido.ubicacion_id, []);
      grupos.get(pedido.ubicacion_id)!.push(pedido);
    }
    return [{ id: null, nombre: 'Sin ubicación' }, ...tablero?.ubicaciones ?? []]
      .map(ubicacion => ({ ...ubicacion, tarjetas: grupos.get(ubicacion.id) ?? [] }));
  });
  readonly seleccionando = signal(false);
  readonly seleccionadas = signal<ReadonlySet<number>>(new Set());
  readonly fichasSeleccionadas = computed(() => this.columnas().flatMap(columna =>
    columna.tarjetas.filter(tarjeta => this.seleccionadas().has(tarjeta.id))));
  readonly mostrandoFormulario = signal(false);
  readonly mostrandoArchivadas = signal(false);
  readonly cobroRapido = signal(false);
  readonly resumenCobroRapido = resumenCobroRapido;
  porCobrar(tarjeta: TarjetaDelivery): number {
    return porCobrarCentavos(tarjeta, this.cobrosPorOrden().get(tarjeta.id)) / 100;
  }
  readonly anotacionEditada = signal<number | null>(null);
  readonly montoAnotado = signal('');
  private readonly anotacionesPendientes = signal<ReadonlySet<number>>(new Set());
  readonly tarjetaAnotacion = computed(() => this.tablero()?.pedidos.find(item => item.id === this.anotacionEditada()));
  readonly pagoAnotado = computed(() => {
    const tarjeta = this.cobro()?.tarjeta;
    const nota = tarjeta?.anotacion_cobro;
    return nota && tarjeta ? {
      monto: nota.monto_centavos / 100,
      comentarios: tarjeta.comentarios?.map(comentario => comentario.texto) ?? [],
    } : null;
  });
  readonly anotacionValida = computed(() => {
    const nota = this.tarjetaAnotacion()?.anotacion_cobro;
    const monto = this.leerCentavos(this.montoAnotado());
    return !!nota && monto !== null && monto <= nota.saldo_centavos;
  });
  private readonly configuracion = inject(ConfiguracionService);
  readonly restaurante = computed(() => {
    const guardado = this.tablero()?.origen_restaurante;
    const punto = guardado === undefined ? this.configuracion.ubicacionRestaurante() : guardado;
    return punto && Math.abs(punto.latitud) <= 85.051128 && Math.abs(punto.longitud) <= 180 ? punto : null;
  });
  readonly mapa = signal<VistaMapaDelivery | null>(null);
  readonly borradorRecorrido = signal<PuntoRecorridoDelivery[]>([]);
  readonly recorridosVisibles = computed(() =>
    this.tablero()?.ubicaciones.filter(item => (item.recorrido?.puntos.length ?? 0) >= 2) ?? []);
  readonly puntosRecorrido = computed(() => {
    const vista = this.mapa();
    const paradas = this.borradorRecorrido();
    return vista?.tipo === 'recorrido' && paradas.length ? trazarRecorrido(paradas, vista.origen) : [];
  });
  readonly errorRecorrido = computed(() => {
    const cantidad = this.puntosRecorrido().length;
    if (cantidad === 1) return 'Marca al menos dos puntos para guardar.';
    if (cantidad > MAX_PUNTOS_RECORRIDO) return 'Quita el último punto para guardar el recorrido con la salida.';
    return '';
  });
  readonly recorridoEditado = computed(() => {
    const vista = this.mapa();
    return vista?.tipo === 'recorrido' && JSON.stringify(vista.puntosIniciales) !== JSON.stringify(this.borradorRecorrido());
  });
  readonly ultimaVezActiva = computed(() => this.tablero()?.ultima_vez_activa !== false);
  readonly confirmandoUltimaVez = signal(false);
  readonly nuevoNombre = signal('');
  readonly editandoUbicacion = signal<NonNullable<UbicacionDelivery['id']> | null>(null);
  readonly nombreEditado = signal('');
  readonly ocupado = signal(false);
  readonly error = signal('');
  readonly confirmacion = signal('');
  readonly falloCarga = signal(false);
  readonly procesandoPago = signal(false);
  readonly errorPago = signal('');
  readonly cobro = signal<{ tarjeta: TarjetaDelivery; detalle: DetalleCobroDelivery; items: CartItem[] } | null>(null);
  readonly cobrosPendientes = computed(() => this.tablero()?.cobros_pendientes ?? []);
  readonly cobrosPorOrden = computed(() => new Map(this.cobrosPendientes().map(cobro => [cobro.orden_id, cobro])));
  readonly estadosCobro = {
    pendiente_sync: 'Guardado en el celular',
    por_revisar: 'Por revisar con caja',
    registrado: 'Registrado',
  } as const;
  readonly cobroOffline = signal<TarjetaDelivery | null>(null);
  readonly metodoOffline = signal<CobroOfflineDelivery['metodo_pago']>('efectivo');
  readonly montoOffline = signal('');
  readonly referenciaOffline = signal('');
  readonly montoOfflineValido = computed(() => {
    const tarjeta = this.cobroOffline();
    const monto = Number(this.montoOffline());
    return !!tarjeta && /^\d+(\.\d{1,2})?$/.test(this.montoOffline())
      && monto > 0 && monto <= 99_999_999.99
      && (this.metodoOffline() === 'efectivo' || monto <= tarjeta.saldo);
  });
  readonly cambioOffline = computed(() => this.metodoOffline() === 'efectivo'
    ? Math.max(0, Math.round((Number(this.montoOffline()) - (this.cobroOffline()?.saldo ?? 0)) * 100) / 100) : 0);
  readonly moneda = formatCurrency;
  readonly etiquetasPago = { pagado: 'Pagado', pendiente: 'Sin pagar', parcial: 'Parcial' } as const;

  constructor() {
    this.conexion.deliveryOfflineActivo.set(true);
    this.destroyRef.onDestroy(() => {
      this.destruido = true;
      this.detenerTransicion();
      this.conexion.deliveryOfflineActivo.set(false);
    });
    effect(() => {
      this.fecha();
      this.sesion().session_id;
      untracked(() => {
        this.cerrarProductos();
        this.mapa.set(null);
        this.anotacionEditada.set(null);
        this.cobroRapido.set(false);
        this.tarjetaAbierta.set(null);
        this.editandoUbicacion.set(null);
        this.cancelarSeleccion();
        this.comentarioAbierto.set(null);
        this.tablero.set(null);
        this.cargar();
      });
    });
    effect(onCleanup => {
      if (!this.hayPendientesPorEnviar()) {
        this.demoraSync.set(false);
        return;
      }
      const aviso = setTimeout(() => this.demoraSync.set(true), DEMORA_AVISO_SYNC_MS);
      onCleanup(() => clearTimeout(aviso));
    });
    const reverb = inject(ReverbService);
    merge(
      reverb.escucharCanal('canal-ordenes', '.OrdenCreada'),
      reverb.escucharCanal('canal-ordenes', '.ServicioFichaActualizada'),
      reverb.escucharCanal('canal-configuracion', '.ConfiguracionActualizada'),
      interval(25_000),
      fromEvent(window, 'online'),
      fromEvent(window, 'offline'),
      fromEvent(window, 'tonito:reconnected'),
      fromEvent(document, 'visibilitychange'),
    ).pipe(
      debounceTime(300),
      filter(() => document.visibilityState === 'visible' && !this.ocupado() && !this.procesandoPago()),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(() => this.cargar());
  }

  cargar(): void {
    void this.actualizarTablero();
  }

  private async actualizarTablero(): Promise<void> {
    if (this.cicloActivo) { this.releer = true; return; }
    this.cicloActivo = true;
    const sesion = this.sesion();
    const fecha = this.fecha();
    const cuenta = sesion.user.id;
    let estado: EstadoDeliveryLocal | undefined;
    try {
      estado = await this.local.leer(cuenta);
      this.presentar(estado, fecha);
      if (!navigator.onLine) {
        this.sinConexion.set(true);
        await this.acomodarAutomaticas(estado, fecha, sesion);
        return;
      }

      this.sincronizando.set(!!siguienteOperacion(estado));
      estado = await this.local.sincronizar(sesion, estado,
        () => !this.destruido && this.sesion().session_id === sesion.session_id,
        actual => this.presentar(actual, fecha));
      if (this.destruido || this.fecha() !== fecha || this.sesion().session_id !== sesion.session_id) return;
      const inicio = Date.now();
      const tablero = await firstValueFrom(this.servicio.tableroDelivery(fecha, sesion.token).pipe(timeout(12_000)));
      estado = await this.local.guardar(cuenta, datos => {
        if ((datos.tableros[fecha]?.actualizado ?? 0) <= inicio) datos.tableros[fecha] = { datos: tablero, actualizado: inicio };
        for (const antigua of Object.keys(datos.tableros).sort().reverse().slice(14)) delete datos.tableros[antigua];
      });
      this.sinConexion.set(false);
      this.falloCarga.set(false);
      this.presentar(estado, fecha);
      await this.acomodarAutomaticas(estado, fecha, sesion);
    } catch (error) {
      if (this.destruido) return;
      if (error instanceof HttpErrorResponse && [401, 403].includes(error.status)) {
        this.cerrarProductos();
        this.mapa.set(null);
        this.tablero.set(null);
        this.error.set('Vuelve a ingresar para sincronizar tus cambios guardados.');
      } else if (connectivityFailure(error) || (error instanceof Error && error.name === 'TimeoutError')) {
        this.sinConexion.set(true);
        if (estado) {
          await this.acomodarAutomaticas(estado, fecha, sesion).catch(() => {
            if (!this.destruido) this.error.set('El celular no pudo guardar las ubicaciones automáticas.');
          });
        }
      } else {
        this.error.set('No se pudo actualizar el tablero de delivery. Los cambios pendientes se conservan.');
      }
      this.falloCarga.set(!this.tablero());
    } finally {
      this.sincronizando.set(false);
      this.cicloActivo = false;
      if (this.releer && !this.destruido) { this.releer = false; this.cargar(); }
    }
  }

  private async acomodarAutomaticas(estado: EstadoDeliveryLocal, fecha: string, sesion: ServicioSesion): Promise<void> {
    if (this.destruido || this.fecha() !== fecha || fecha !== this.fechaHoy() || this.arrastrando
      || this.sesion().session_id !== sesion.session_id || !ordenesAutomaticas(estado, fecha).length) return;

    let guardada = false;
    const actual = await this.local.guardar(sesion.user.id, datos => {
      const ordenes = ordenesAutomaticas(datos, fecha);
      if (!ordenes.length) return;
      datos.pendientes.push({ tipo: 'ultima_vez', id: crypto.randomUUID(), fecha, ordenes });
      guardada = true;
    });
    if (this.destruido || this.sesion().session_id !== sesion.session_id) return;
    this.presentar(actual, fecha);
    if (guardada && !this.sinConexion()) this.releer = true;
  }

  private presentar(estado: EstadoDeliveryLocal, fecha: string): void {
    if (this.destruido || this.fecha() !== fecha) return;
    if (!this.arrastrando) {
      const siguiente = proyectarDelivery(estado, fecha);
      const editando = this.editandoUbicacion();
      if (typeof editando === 'string' && siguiente && !siguiente.ubicaciones.some(item => item.id === editando)) {
        const nombre = this.tablero()?.ubicaciones.find(item => item.id === editando)?.nombre;
        const id = siguiente.ubicaciones.find(item => item.nombre === nombre)?.id ?? null;
        this.editandoUbicacion.set(id);
        if (id !== null) this.enfocarNombre();
      }
      const vista = this.mapa();
      if (vista?.tipo === 'recorrido' && typeof vista.ubicacion.id === 'string' && siguiente
        && !siguiente.ubicaciones.some(item => item.id === vista.ubicacion.id)) {
        const ubicacion = siguiente.ubicaciones.find(item => item.nombre === vista.ubicacion.nombre);
        if (ubicacion) this.mapa.set({ ...vista, ubicacion });
      }
      this.tablero.set(siguiente);
    }
    this.cobroRapido.set(estado.cobroRapido ?? false);
    this.anotacionesPendientes.set(new Set(estado.pendientes.flatMap(op => op.tipo === 'anotacion_cobro' ? [op.orden_id] : [])));
    this.pendientes.set(estado.pendientes.length);
    this.bloqueadosSync.set(estado.pendientes.filter(op => op.bloqueado));
    if (this.productosFicha() !== null && !this.tarjetaProductos()) this.cerrarProductos();
  }

  async reintentarSync(): Promise<void> {
    try {
      await this.local.guardar(this.sesion().user.id, estado => {
        for (const item of estado.pendientes) if (!item.requiereConfirmacion) delete item.bloqueado;
      });
      this.cargar();
    } catch {
      this.error.set('No se pudieron leer los cambios guardados. Intenta nuevamente.');
    }
  }

  async crearUbicacion(evento: Event): Promise<void> {
    evento.preventDefault();
    const nombre = this.nuevoNombre().trim();
    if (!nombre || this.ocupado()) return;
    if (this.columnas().some(item => item.id !== null && item.nombre === nombre)) {
      this.error.set('Ya existe una ubicación con ese nombre.');
      return;
    }
    if (await this.encolar({ tipo: 'ubicacion', nombre, fecha: this.fecha() })) {
      this.nuevoNombre.set('');
      this.mostrandoFormulario.set(false);
      this.posicionarColumna(columna => columna.nombre === nombre);
    }
  }

  editarUbicacion(ubicacion: UbicacionDelivery): void {
    if (ubicacion.id === null || this.ocupado()) return;
    this.nombreEditado.set(ubicacion.nombre);
    this.editandoUbicacion.set(ubicacion.id);
    this.enfocarNombre();
  }

  private enfocarNombre(): void {
    afterNextRender(() => {
      const input = this.elemento.nativeElement.querySelector<HTMLInputElement>('.column-name-input');
      input?.focus();
      input?.select();
    }, { injector: this.inyector });
  }

  async renombrarUbicacion(evento: Event, ubicacion: UbicacionDelivery): Promise<void> {
    evento.preventDefault();
    const nombre = this.nombreEditado().trim();
    if (!nombre || this.ocupado() || ubicacion.id === null) return;
    if (this.columnas().some(item => item.id !== null && item.id !== ubicacion.id && item.nombre === nombre)) {
      this.error.set('Ya existe una ubicación con ese nombre.');
      return;
    }
    if (nombre === ubicacion.nombre || await this.encolar({ tipo: 'renombrar', ubicacion_id: ubicacion.id, nombre, fecha: this.fecha() })) {
      this.editandoUbicacion.set(null);
    }
  }

  async eliminarUbicacion(columna: ColumnaDelivery): Promise<void> {
    if (columna.id === null || this.ocupado() || this.procesandoPago()) return;
    const pendiente = this.bloqueadosSync().find(item => item.tipo === 'eliminar_ubicacion'
      && item.ubicacion_id === columna.id && item.requiereConfirmacion);
    const fecha = this.fecha();
    const requiereConfirmacion = columna.tarjetas.length > 0 || !!pendiente;
    if (requiereConfirmacion) {
      const aceptado = await firstValueFrom(this.dialogo.confirm({
        title: 'Archivar ' + columna.nombre,
        message: 'Las fichas de este día volverán a Sin ubicación. ¿Deseas archivar la ubicación?',
        confirmText: 'Archivar ubicación',
        confirmColor: 'danger',
      }).pipe(takeUntilDestroyed(this.destroyRef)), { defaultValue: false });
      if (!aceptado) {
        if (pendiente && !this.destruido) {
          try {
            const estado = await this.local.guardar(this.sesion().user.id, datos => {
              datos.pendientes = datos.pendientes.filter(item => item.id !== pendiente.id);
            });
            this.presentar(estado, this.fecha());
          } catch {
            this.error.set('El celular no pudo cancelar la eliminación pendiente.');
          }
        }
        return;
      }
    }
    if (fecha !== this.fecha()) return;
    if (await this.encolar({ tipo: 'eliminar_ubicacion', ubicacion_id: columna.id, confirmado: requiereConfirmacion, fecha })
        && requiereConfirmacion) {
      this.posicionarColumna(item => item.id === null);
    }
  }

  restaurarUbicacion(ubicacion: UbicacionDelivery): void {
    if (typeof ubicacion.id !== 'number' || this.procesandoPago()) return;
    void this.encolar({ tipo: 'restaurar_ubicacion', ubicacion_id: ubicacion.id, fecha: this.fecha() });
  }

  editarRecorrido(ubicacion: UbicacionDelivery): void {
    if (ubicacion.id === null || this.ocupado() || this.procesandoPago()) return;
    const { origen, paradas } = separarOrigen(ubicacion.recorrido?.puntos ?? [], this.restaurante());
    this.borradorRecorrido.set(paradas);
    this.mapa.set({ tipo: 'recorrido', ubicacion, puntosIniciales: paradas, origen });
  }

  async cerrarMapa(): Promise<void> {
    const vista = this.mapa();
    if (!vista || this.ocupado()) return;
    if (this.recorridoEditado()) {
      const descartar = await firstValueFrom(this.dialogo.confirm({
        title: '¿Cerrar sin guardar?',
        message: 'Los cambios de este recorrido todavía no se guardaron.',
        confirmText: 'Descartar cambios',
        cancelText: 'Seguir editando',
      }).pipe(takeUntilDestroyed(this.destroyRef)), { defaultValue: false });
      if (!descartar) return;
    }
    if (this.mapa() === vista) this.mapa.set(null);
  }

  async guardarRecorrido(): Promise<void> {
    const vista = this.mapa();
    const puntos = this.puntosRecorrido();
    const ubicacion = vista?.tipo === 'recorrido' ? vista.ubicacion : null;
    if (!ubicacion || ubicacion.id === null || !this.recorridoEditado() || this.errorRecorrido() || this.procesandoPago()) return;
    const fecha = this.fecha();
    if (await this.encolar({ tipo: 'recorrido_ubicacion', fecha, ubicacion_id: ubicacion.id, puntos })
      && this.fecha() === fecha && this.mapa()?.tipo === 'recorrido') {
      this.mapa.set(null);
      this.confirmacion.set(puntos.length ? 'Recorrido guardado.' : 'Recorrido quitado.');
    }
  }

  async cambiarUltimaVez(): Promise<void> {
    const fecha = this.fecha();
    if (fecha !== this.fechaHoy() || this.ocupado() || this.procesandoPago() || this.confirmandoUltimaVez()) return;
    const activa = !this.ultimaVezActiva();
    const sesion = this.sesion().session_id;
    if (!activa) {
      this.confirmandoUltimaVez.set(true);
      try {
        const aceptado = await firstValueFrom(this.dialogo.confirm({
          title: '¿Desactivar Última vez?',
          message: 'Este cambio se aplica a todo el tablero. Las fichas acomodadas automáticamente hoy volverán a Sin ubicación. '
            + 'Las que se movieron a mano mantienen su lugar.',
          confirmText: 'Desactivar',
          cancelText: 'Cancelar',
        }).pipe(takeUntilDestroyed(this.destroyRef)), { defaultValue: false });
        if (!aceptado) return;
      } finally {
        this.confirmandoUltimaVez.set(false);
      }
    }
    if (this.destruido || this.fecha() !== fecha || this.sesion().session_id !== sesion) return;
    if (await this.encolar({ tipo: 'preferencia_ultima_vez', fecha, activa }) && !activa) {
      this.posicionarColumna(columna => columna.id === null);
    }
  }

  revisarEliminacion(cambio: OperacionDelivery): void {
    if (cambio.tipo !== 'eliminar_ubicacion') return;
    const columna = this.columnas().find(item => item.id === cambio.ubicacion_id);
    if (columna) void this.eliminarUbicacion(columna);
  }

  cancelarSeleccion(): void {
    this.seleccionando.set(false);
    this.seleccionadas.set(new Set());
  }

  alternarSeleccion(tarjetas: readonly TarjetaDelivery[], marcadas: boolean): void {
    this.seleccionadas.update(actual => {
      const siguientes = new Set(actual);
      for (const tarjeta of tarjetas) {
        if (marcadas) siguientes.add(tarjeta.id);
        else siguientes.delete(tarjeta.id);
      }
      return siguientes;
    });
  }

  pulsarTarjeta(tarjeta: TarjetaDelivery): void {
    if (this.seleccionando()) {
      this.alternarSeleccion([tarjeta], !this.seleccionadas().has(tarjeta.id));
    } else {
      this.comentarioAbierto.set(null);
      this.tarjetaAbierta.update(id => id === tarjeta.id ? null : tarjeta.id);
    }
  }

  iniciarArrastre(tarjeta: TarjetaDelivery): void {
    this.grupoArrastrado = new Set(this.seleccionando() && this.seleccionadas().has(tarjeta.id)
      ? this.fichasSeleccionadas().map(item => item.id) : []);
    this.arrastrando = true;
    this.referenciaArrastre = null;
    this.puntoArrastre = null;
    this.proximoSaltoDesde = 0;
    this.izquierdaUbicacion = null;
    this.saltoUbicacion.set(null);
  }

  desplazarDuranteArrastre(evento: CdkDragMove<TarjetaDelivery>, tablero: HTMLElement): void {
    if (evento.event.type !== 'touchmove' || tablero.scrollWidth <= tablero.clientWidth + 1) return;
    const punto = evento.pointerPosition;
    this.puntoArrastre = punto;
    const referencia = this.referenciaArrastre ??= {
      x: punto.x - evento.distance.x,
      y: punto.y - evento.distance.y,
    };
    const dx = punto.x - referencia.x;
    const dy = punto.y - referencia.y;
    const salto = this.saltoUbicacion();
    const orden = evento.source.data.id;
    if (Math.abs(dy) >= DISTANCIA_SALTO_LATERAL && Math.abs(dy) > Math.abs(dx)) {
      this.referenciaArrastre = punto;
    } else if (this.cuadroDesplazamiento === null && performance.now() >= this.proximoSaltoDesde
        && Math.abs(dx) >= DISTANCIA_SALTO_LATERAL && Math.abs(dx) > Math.abs(dy) * 1.25) {
      const actual = salto?.indice ?? this.columnas().findIndex(columna => columna.id === evento.source.data.ubicacion_id);
      const vecino = actual + Math.sign(dx);
      this.referenciaArrastre = punto;
      if (actual >= 0 && vecino >= 0 && vecino < this.columnas().length) {
        this.transicionarAUbicacion(tablero, vecino, orden);
        return;
      }
    }

    if (salto && this.cuadroDesplazamiento === null) {
      this.marcarPosicionDeEntrega(tablero, salto.indice, orden, punto);
    }
  }

  private transicionarAUbicacion(tablero: HTMLElement, indice: number, orden: number): void {
    const columna = tablero.children.item(indice);
    if (!columna) return;
    this.saltoUbicacion.set({ indice, antesDe: null, dentro: false });

    const inicio = tablero.scrollLeft;
    const desplazamiento = columna.getBoundingClientRect().left - tablero.getBoundingClientRect().left;
    const destino = Math.round(Math.max(0, Math.min(inicio + desplazamiento, tablero.scrollWidth - tablero.clientWidth)));
    this.izquierdaUbicacion = destino;
    const finalizar = () => {
      this.cuadroDesplazamiento = null;
      this.proximoSaltoDesde = performance.now() + PAUSA_ENTRE_UBICACIONES_MS;
      if (this.puntoArrastre) this.marcarPosicionDeEntrega(tablero, indice, orden, this.puntoArrastre);
    };
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || Math.abs(destino - inicio) < 1) {
      tablero.scrollLeft = destino;
      finalizar();
      return;
    }

    const comienza = performance.now();
    const animar = (ahora: number) => {
      const avance = Math.min(1, Math.max(0, ahora - comienza) / DURACION_SALTO_LATERAL_MS);
      const suavizado = avance * avance * (3 - 2 * avance);
      tablero.scrollLeft = inicio + (destino - inicio) * suavizado;
      if (avance < 1) this.cuadroDesplazamiento = requestAnimationFrame(animar);
      else finalizar();
    };
    this.cuadroDesplazamiento = requestAnimationFrame(animar);
  }

  mantenerUbicacionEnArrastre(tablero: HTMLElement): void {
    // El desplazamiento automático de CDK en el borde no debe saltarse la pausa de la ubicación.
    if (this.arrastrando && this.cuadroDesplazamiento === null && this.izquierdaUbicacion !== null
        && Math.abs(tablero.scrollLeft - this.izquierdaUbicacion) >= 1) {
      tablero.scrollLeft = this.izquierdaUbicacion;
    }
  }

  private marcarPosicionDeEntrega(tablero: HTMLElement, indice: number, orden: number, punto: PuntoArrastre): void {
    const columna = tablero.children.item(indice);
    if (!columna) return;
    const dentro = this.puntoSobreColumna(tablero, columna, punto);
    const antesDe = dentro ? this.buscarOrdenSiguiente(columna, orden, punto.y) : null;
    const salto = this.saltoUbicacion();
    if (salto?.indice !== indice || salto.antesDe !== antesDe || salto.dentro !== dentro) {
      this.saltoUbicacion.set({ indice, antesDe, dentro });
    }
  }

  private buscarOrdenSiguiente(columna: Element, orden: number, y: number): number | null {
    for (const item of Array.from(columna.children)) {
      if (!(item instanceof HTMLElement) || !item.dataset['orden']) continue;
      const id = Number(item.dataset['orden']);
      if (id === orden || this.grupoArrastrado.has(id)) continue;
      const rect = item.getBoundingClientRect();
      if (y < rect.top + rect.height / 2) return Number(item.dataset['orden']);
    }
    return null;
  }

  private detenerTransicion(): void {
    if (this.cuadroDesplazamiento !== null) cancelAnimationFrame(this.cuadroDesplazamiento);
    this.cuadroDesplazamiento = null;
  }

  private puntoSobreColumna(tablero: HTMLElement, columna: Element, punto: PuntoArrastre): boolean {
    const area = tablero.getBoundingClientRect();
    const borde = columna.getBoundingClientRect();
    return punto.x >= Math.max(area.left, borde.left) && punto.x <= Math.min(area.right, borde.right)
      && punto.y >= Math.max(area.top, borde.top) && punto.y <= Math.min(area.bottom, borde.bottom);
  }

  terminarArrastre(): void {
    this.arrastrando = false;
    // CDK emite el drop en este mismo turno, antes de releer cambios remotos.
    queueMicrotask(() => { if (!this.destruido) this.cargar(); });
  }

  soltar(evento: CdkDragDrop<ColumnaDelivery, ColumnaDelivery, TarjetaDelivery>, tablero: HTMLElement): void {
    const salto = this.saltoUbicacion();
    const enTransicion = this.cuadroDesplazamiento !== null;
    this.detenerTransicion();
    this.saltoUbicacion.set(null);
    if (evento.event.type === 'touchcancel') return;
    const tarjeta = evento.item.data;
    if (salto) {
      if (enTransicion) this.desplazarAColumna(tablero, salto.indice, 'instant');
      const elemento = tablero.children.item(salto.indice);
      const destino = this.columnas()[salto.indice];
      if (elemento && destino && this.puntoSobreColumna(tablero, elemento, evento.dropPoint)) {
        const antesDe = enTransicion ? this.buscarOrdenSiguiente(elemento, tarjeta.id, evento.dropPoint.y) : salto.antesDe;
        void this.ordenarTarjeta(tarjeta, destino.id, antesDe, [...this.grupoArrastrado]);
      }
      return;
    }
    if (!evento.isPointerOverContainer) return;
    const destino = evento.container.data;
    const mismaColumna = evento.previousContainer === evento.container;
    if (mismaColumna && evento.previousIndex === evento.currentIndex) return;
    const siguientes = destino.tarjetas.filter(item => item.id !== tarjeta.id);
    const antesDe = siguientes.slice(evento.currentIndex).find(item => !this.grupoArrastrado.has(item.id))?.id ?? null;
    void this.ordenarTarjeta(tarjeta, destino.id, antesDe, [...this.grupoArrastrado]);
  }

  moverTarjeta(tarjeta: TarjetaDelivery, ubicacion: string): void {
    const destino = this.columnas().find(columna => String(columna.id ?? '') === ubicacion);
    if (destino && tarjeta.ubicacion_id !== destino.id) void this.ordenarTarjeta(tarjeta, destino.id, null);
  }

  private async ordenarTarjeta(tarjeta: TarjetaDelivery, destino: UbicacionDelivery['id'], antesDe: number | null,
    grupo: number[] = []): Promise<void> {
    const orden = { ubicacion_id: destino, antes_de: antesDe, fecha: this.fecha() };
    const cambio: CambioDelivery = grupo.length > 1
      ? { tipo: 'ordenar_grupo', ordenes: grupo, ...orden }
      : { tipo: 'ordenar', orden_id: tarjeta.id, ...orden };
    if (!await this.encolar(cambio)) return;
    if (grupo.length) this.cancelarSeleccion();
    if (tarjeta.ubicacion_id !== destino) {
      this.posicionarColumna(columna => columna.tarjetas.some(item => item.id === tarjeta.id));
    }
  }

  private posicionarColumna(coincide: (columna: ColumnaDelivery) => boolean): void {
    afterNextRender(() => {
      const indice = this.columnas().findIndex(coincide);
      const contenedor = this.elemento.nativeElement.querySelector<HTMLElement>('.board-scroll');
      if (contenedor) {
        const reducido = matchMedia('(prefers-reduced-motion: reduce)').matches;
        this.desplazarAColumna(contenedor, indice, reducido ? 'instant' : 'smooth');
      }
    }, { injector: this.inyector });
  }

  private desplazarAColumna(tablero: HTMLElement, indice: number, behavior: ScrollBehavior): void {
    const columna = tablero.children.item(indice);
    if (!columna) return;
    const desplazamiento = columna.getBoundingClientRect().left - tablero.getBoundingClientRect().left;
    tablero.scrollBy({ left: desplazamiento, behavior });
  }

  marcarPlatos(tarjeta: TarjetaDelivery): void {
    if (this.procesandoPago()) return;
    void this.encolar({ tipo: 'platos', orden_id: tarjeta.id, platos_devueltos: !tarjeta.platos_devueltos });
  }

  abrirProductos(id: number): void {
    this.lecturaProductos?.unsubscribe();
    this.productosFicha.set(id);
    this.resumenProductos.set(this.tarjetaProductos()?.resumen_productos ?? null);
    this.errorProductos.set('');
    this.error.set('');
    if (this.sinConexion()) {
      if (!this.resumenProductos()) this.errorProductos.set('Este pedido todavía no tiene productos guardados en el celular.');
      return;
    }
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

  async alternarComentario(id: number): Promise<void> {
    if (this.comentarioAbierto() === id) { this.comentarioAbierto.set(null); return; }
    this.tarjetaAbierta.set(id);
    this.comentarioAbierto.set(id);
    this.borrador.set('');
    try {
      const estado = await this.local.leer(this.sesion().user.id);
      if (this.comentarioAbierto() === id && !this.borrador()) this.borrador.set(estado.borradores[id] ?? '');
    } catch { this.error.set('No se pudo recuperar el borrador en este celular.'); }
  }

  escribirComentario(id: number, texto: string): void {
    this.borrador.set(texto);
    void this.local.guardar(this.sesion().user.id, estado => { estado.borradores[id] = texto; })
      .catch(() => this.error.set('El borrador quedó en pantalla. El celular no pudo guardarlo.'));
  }

  async guardarComentario(evento: Event, orden: number): Promise<void> {
    evento.preventDefault();
    const texto = this.borrador().trim();
    if (texto && await this.encolar({ tipo: 'comentario', orden_id: orden, texto })
        && this.comentarioAbierto() === orden && this.borrador().trim() === texto) this.borrador.set('');
  }

  private async encolar(cambio: CambioDelivery): Promise<boolean> {
    if (this.ocupado()) return false;
    this.iniciarCambio();
    const fecha = this.fecha();
    try {
      const op: OperacionDelivery = { ...cambio, id: crypto.randomUUID() };
      const vista = this.mapa();
      const estado = await this.local.guardar(this.sesion().user.id, datos => {
        if (op.tipo === 'renombrar' || op.tipo === 'eliminar_ubicacion') {
          datos.pendientes = datos.pendientes.filter(item => {
            const sustituida = item.tipo === op.tipo || (op.tipo === 'eliminar_ubicacion' && item.tipo === 'renombrar');
            return !(sustituida && 'ubicacion_id' in item && item.ubicacion_id === op.ubicacion_id && item.bloqueado);
          });
        }
        if (op.tipo === 'cobro_offline' && (
          datos.pendientes.some(item => item.tipo === 'cobro_offline' && item.orden_id === op.orden_id)
          || datos.tableros[fecha]?.datos.cobros_pendientes?.some(item => item.orden_id === op.orden_id)
        )) throw new Error('Ya hay un cobro pendiente para este pedido.');
        if (op.tipo === 'recorrido_ubicacion') {
          if (typeof op.ubicacion_id === 'string'
            && !datos.pendientes.some(item => item.tipo === 'ubicacion' && item.id === op.ubicacion_id)) {
            const ubicacion = vista?.tipo === 'recorrido'
              ? proyectarDelivery(datos, fecha)?.ubicaciones.find(item => item.nombre === vista.ubicacion.nombre)
              : undefined;
            if (typeof ubicacion?.id !== 'number') throw new Error('No se pudo encontrar la ubicación del recorrido.');
            op.ubicacion_id = ubicacion.id;
          }
          datos.pendientes = datos.pendientes.filter(item => !(item.tipo === 'recorrido_ubicacion' && item.bloqueado
            && item.ubicacion_id === op.ubicacion_id && item.fecha === op.fecha));
        }
        if (op.tipo === 'anotacion_cobro' && datos.pendientes.some(item =>
          item.tipo === 'anotacion_cobro' && item.bloqueado && item.orden_id === op.orden_id)) {
          datos.pendientes = datos.pendientes.filter(item => !(item.tipo === 'anotacion_cobro' && item.orden_id === op.orden_id));
        }
        datos.pendientes.push(op);
        if (op.tipo === 'preferencia_ultima_vez' && op.activa) {
          const ordenes = ordenesAutomaticas(datos, fecha);
          if (ordenes.length) datos.pendientes.push({ tipo: 'ultima_vez', id: crypto.randomUUID(), fecha, ordenes });
        }
        if (op.tipo === 'comentario' && datos.borradores[op.orden_id]?.trim() === op.texto) delete datos.borradores[op.orden_id];
      });
      this.presentar(estado, fecha);
      this.cargar();
      return true;
    } catch (error) {
      this.error.set(error instanceof Error && error.message === 'Ya hay un cobro pendiente para este pedido.'
        ? error.message : 'El celular no pudo guardar el cambio. Intenta nuevamente.');
      return false;
    } finally {
      this.ocupado.set(false);
    }
  }

  async cambiarCobroRapido(): Promise<void> {
    if (this.ocupado() || this.procesandoPago()) return;
    const sesion = this.sesion();
    const fecha = this.fecha();
    const activo = !this.cobroRapido();
    this.iniciarCambio();
    try {
      const estado = await this.local.guardar(sesion.user.id, datos => { datos.cobroRapido = activo; });
      if (sesion.session_id === this.sesion().session_id) this.presentar(estado, fecha);
    } catch {
      this.error.set('El celular no pudo guardar el modo de cobro rápido.');
    } finally {
      this.ocupado.set(false);
    }
  }

  marcarCobroRapido(tarjeta: TarjetaDelivery): void {
    const anterior = tarjeta.anotacion_cobro;
    if (!this.cobroRapido() || this.procesandoPago() || (!anterior && tarjeta.saldo <= 0)
      || this.cobrosPorOrden().has(tarjeta.id)) return;
    const saldo = anterior?.saldo_centavos ?? Math.round(tarjeta.saldo * 100);
    void this.encolar({
      tipo: 'anotacion_cobro', orden_id: tarjeta.id, revision_base: anterior?.revision ?? null,
      recibido: !anterior, monto_centavos: anterior ? 0 : saldo, saldo_centavos: saldo,
    });
  }

  editarAnotacion(tarjeta: TarjetaDelivery): void {
    const nota = tarjeta.anotacion_cobro;
    if (!nota || this.ocupado() || this.procesandoPago()) return;
    this.montoAnotado.set(String(nota.monto_centavos / 100));
    this.anotacionEditada.set(tarjeta.id);
  }

  async guardarMontoAnotado(): Promise<void> {
    const tarjeta = this.tarjetaAnotacion();
    const nota = tarjeta?.anotacion_cobro;
    const monto = this.leerCentavos(this.montoAnotado());
    if (!tarjeta || !nota || monto === null || monto > nota.saldo_centavos || this.procesandoPago()) return;
    if (await this.encolar({
      tipo: 'anotacion_cobro', orden_id: tarjeta.id, revision_base: nota.revision,
      recibido: true, monto_centavos: monto, saldo_centavos: nota.saldo_centavos,
    })) this.anotacionEditada.set(null);
  }

  private leerCentavos(texto: string): number | null {
    const limpio = texto.trim().replace(',', '.');
    if (!/^\d{1,8}(\.\d{1,2})?$/.test(limpio) || Number(limpio) <= 0) return null;
    return Math.round(Number(limpio) * 100);
  }

  abrirCobro(tarjeta: TarjetaDelivery): void {
    if (this.ocupado() || this.procesandoPago() || this.cobrosPorOrden().has(tarjeta.id)) return;
    if (tarjeta.anotacion_cobro && (this.sinConexion() || !navigator.onLine || this.anotacionesPendientes().has(tarjeta.id))) {
      this.error.set('El cobro anotado sigue guardado. Conéctate y espera a que se sincronice para registrarlo en Caja.');
      this.cargar();
      return;
    }
    if (this.sinConexion() || !navigator.onLine) {
      this.prepararCobroOffline(tarjeta);
      return;
    }
    this.iniciarCambio();
    this.servicio.detalleCobroDelivery(tarjeta.id, this.sesion().token)
      .pipe(timeout(12_000), takeUntilDestroyed(this.destroyRef)).subscribe({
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
        error: error => {
          if (connectivityFailure(error) || (error instanceof Error && error.name === 'TimeoutError')) {
            this.ocupado.set(false);
            this.sinConexion.set(true);
            if (tarjeta.anotacion_cobro) {
              this.error.set('La anotación sigue guardada. Conéctate para registrar el cobro en Caja.');
            } else this.prepararCobroOffline(tarjeta);
          } else {
            this.fallarCambio(error, 'No se pudo abrir el cobro.');
          }
        },
      });
  }

  confirmarCobro(datos: { metodoPago: PaymentMethodType; montoRecibido?: number; pagosDivididos?: SplitPaymentInput[] }): void {
    const cobro = this.cobro();
    if (!cobro || this.procesandoPago()) return;
    if (this.sinConexion() || !navigator.onLine) {
      if (cobro.tarjeta.anotacion_cobro) {
        this.errorPago.set('La anotación sigue guardada. Conéctate para registrar el cobro en Caja.');
      } else if (datos.pagosDivididos) {
        this.errorPago.set('El pago dividido requiere conexión. Puedes cerrar y anotar un cobro individual.');
      } else {
        this.cobro.set(null);
        this.prepararCobroOffline({ ...cobro.tarjeta, saldo: cobro.detalle.saldo }, datos.metodoPago, datos.montoRecibido);
      }
      return;
    }
    const monto = Math.round(Number(datos.montoRecibido) * 100) / 100;
    if (!datos.pagosDivididos && (!Number.isFinite(monto) || monto <= 0)) {
      this.errorPago.set('Ingresa el monto que recibiste.');
      return;
    }
    this.procesandoPago.set(true);
    this.errorPago.set('');
    const sesion = this.sesion();
    const token = sesion.token;
    const revision = cobro.tarjeta.anotacion_cobro?.revision;
    const cajaEsperada = cobro.detalle.caja_efectivo?.id;
    const solicitud = datos.pagosDivididos
      ? this.servicio.cobrarDeliveryDividido(cobro.tarjeta.id, cobro.detalle.saldo, datos.pagosDivididos.map(pago => ({
        metodo_pago: pago.metodoPago, monto_aplicado: pago.montoAplicado, monto_recibido: pago.montoRecibido,
      })), token, revision, cajaEsperada)
      : this.servicio.cobrarDelivery(cobro.tarjeta.id, cobro.detalle.saldo, { metodo_pago: datos.metodoPago, monto_recibido: monto }, token, revision, cajaEsperada);
    solicitud.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: respuesta => {
        const saldo = respuesta.saldo_pendiente;
        const cambio = respuesta.cambio_devuelto ?? respuesta.pagos?.reduce((total, pago) => total + Number(pago.cambio_devuelto), 0) ?? 0;
        const cambios: Partial<TarjetaDelivery> = { saldo, pago: saldo > 0 ? 'parcial' : 'pagado' };
        if (revision) {
          cambios.anotacion_cobro = null;
          void this.local.guardar(sesion.user.id, estado => {
            for (const entrada of Object.values(estado.tableros)) {
              entrada.datos.pedidos = entrada.datos.pedidos.map(tarjeta =>
                tarjeta.id === cobro.tarjeta.id && tarjeta.anotacion_cobro?.revision === revision
                  ? { ...tarjeta, ...cambios } : tarjeta);
            }
          }).catch(() => this.cargar());
        }
        this.cambiarTarjeta(cobro.tarjeta.id, cambios);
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

  private prepararCobroOffline(tarjeta: TarjetaDelivery, metodo: CobroOfflineDelivery['metodo_pago'] = 'efectivo',
    monto = tarjeta.saldo): void {
    this.error.set('');
    this.metodoOffline.set(metodo);
    this.montoOffline.set(String(monto));
    this.referenciaOffline.set('');
    this.cobroOffline.set(tarjeta);
  }

  async anotarCobroOffline(): Promise<void> {
    const tarjeta = this.cobroOffline();
    if (!tarjeta || !this.montoOfflineValido() || this.ocupado()) return;
    const metodo = this.metodoOffline();
    if (await this.encolar({
      tipo: 'cobro_offline', orden_id: tarjeta.id, numero_orden: tarjeta.numero_orden, metodo_pago: metodo,
      saldo_esperado: tarjeta.saldo, monto_recibido: Number(this.montoOffline()),
      referencia: metodo === 'qr' ? this.referenciaOffline().trim() : undefined,
    })) {
      this.cobroOffline.set(null);
    }
  }

  private cambiarTarjeta(id: number, cambio: Partial<TarjetaDelivery>): void {
    this.tablero.update(tablero => tablero && ({
      ...tablero, pedidos: tablero.pedidos.map(pedido => pedido.id === id ? { ...pedido, ...cambio } : pedido),
    }));
  }

  private iniciarCambio(): void {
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
