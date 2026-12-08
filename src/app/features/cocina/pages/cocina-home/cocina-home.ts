import { ServiceTicketChanges } from '../../../servicio/components/service-ticket-changes/service-ticket-changes';
import { CommonModule, DOCUMENT } from '@angular/common';
import { Component, ElementRef, HostListener, Inject, OnDestroy, OnInit, computed, signal } from '@angular/core';
import { Subscription } from 'rxjs';
import { ReverbService } from '@app/core/services/reverb-service';
import { AuthService } from '@app/core/services/auth-service';
import { User } from '@app/core/models/user';
import { ToastrService } from 'ngx-toastr';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ActualizacionEstadoCocinaResponse, CocinaService, KdsCambioOrden, KdsDetalle, KdsEstacion, KdsOrden, StockPreparadoKds } from '../../services/cocina-service';
import { formatCurrency } from '@app/core/config/currency.config';
import { ThemeService } from '@app/core/services/theme-service';
import { Icon } from '@app/shared/components/icon/icon';
import { ConfirmDialogService } from '@app/shared/services/confirm-dialog-service';
import { modifierColorStyle } from '@app/core/utils/modifier-color';
import { SwPush } from '@angular/service-worker';
import { firstValueFrom } from 'rxjs';
import { esProductoSalidaInmediata } from '@app/core/utils/assistant-priority';
import { FichaVozParrilla, ParrillaVoz } from './parrilla-voz';

interface ActualizacionKds { id: number; nueva?: boolean; cambios: KdsCambioOrden[]; }

interface AlertaParrilla {
  ordenId: number;
  preorden?: boolean;
  horaProgramada?: string;
  numeroOrden: number;
  observaciones: string;
  productos: Array<{ nombre: string; cantidad: number; precio: number; nota: string; opciones: string[] }>;
}

interface KdsDetalleEstadoAgrupado {
  clave: string;
  etiqueta: string;
  cantidad: number;
  detalles: KdsDetalle[];
  bloqueado: boolean;
  listoParaAtender: boolean;
}

interface KdsDetalleAgrupado {
  clave: string;
  cantidad: number;
  producto: KdsDetalle['producto'];
  precioUnitario: number;
  nota?: string | null;
  combinacionNombre?: string | null;
  combinacionAjustes: Array<{ nombre: string; color_fondo?: string | null }>;
  combinacionResumen?: string | null;
  opciones: Array<{ nombre: string; modificador?: string | null; color_fondo?: string | null }>;
  estados: KdsDetalleEstadoAgrupado[];
  tieneListos: boolean;
  todosBloqueados: boolean;
}

export interface TareaAsistenteKds {
  orden: KdsOrden;
  detalles: KdsDetalle[];
  cantidad: number;
  productos: Array<{ nombre: string; cantidad: number }>;
  motivo: string;
  esperaMinutos: number;
  puntaje: number;
  tipo: 'dependencia' | 'espera_estacion' | 'preorden' | 'parcial' | 'espera';
}

export function compararLlegadaKds(a: KdsOrden, b: KdsOrden): number {
  const preordenActivada = (orden: KdsOrden) => orden.tipo_flujo === 'preorden'
    && orden.estado_preorden === 'activada';
  const esperandoLlegada = (orden: KdsOrden) => orden.tipo_flujo === 'preorden'
    && orden.estado_preorden === 'programada';

  // Las preórdenes activadas suben: Caja/Servicio confirmó la llegada o el
  // delivery entró automáticamente en su ventana de tres minutos.
  if (preordenActivada(a) !== preordenActivada(b)) return preordenActivada(a) ? -1 : 1;
  // Mesa y para llevar permanecen visibles al final mientras esperan cliente.
  if (esperandoLlegada(a) !== esperandoLlegada(b)) return esperandoLlegada(a) ? 1 : -1;
  const fecha = (orden: KdsOrden) => new Date(
    esperandoLlegada(orden)
      ? orden.fecha_programada || orden.created_at
      : orden.preorden_activada_en || orden.fecha_orden || orden.created_at,
  ).getTime();
  const fechaA = fecha(a);
  const fechaB = fecha(b);
  return (Number.isFinite(fechaA) ? fechaA : 0) - (Number.isFinite(fechaB) ? fechaB : 0) || a.id - b.id;
}

export function construirColaAsistenteKds(ordenes: KdsOrden[], ahora = Date.now()): TareaAsistenteKds[] {
  return ordenes
    .filter(orden => orden.estado !== 'cancelado' && !orden.preorden_temprana)
    .map(orden => {
      const principalesPendientes = orden.detalles.filter(detalle => detalle.estado_cocina !== 'servido'
        && !esProductoSalidaInmediata(detalle.producto.categoria?.nombre, detalle.producto.nombre));
      // Sopas y bebidas se atienden por separado. Las fichas bloqueadas siguen
      // en la cola de servicio, pero no se presentan como una acción ejecutable.
      const esperaEstacion = principalesPendientes.some(detalle => detalle.bloqueado);
      const detalles = principalesPendientes;
      if (!detalles.length) return null;
      const productos = new Map<string, number>();
      detalles.forEach(detalle => productos.set(detalle.producto.nombre, (productos.get(detalle.producto.nombre) ?? 0) + Number(detalle.cantidad || 1)));
      const fecha = new Date(orden.preorden_activada_en || orden.fecha_orden || orden.created_at).getTime();
      const esperaMinutos = Math.max(0, Math.floor((ahora - fecha) / 60000));
      const esPreorden = orden.tipo_flujo === 'preorden' && orden.estado_preorden === 'activada';
      const tieneTrabajoListo = detalles.some(detalle => detalle.listo_para_atender);
      const yaAvanzada = orden.detalles.some(detalle => detalle.estado_cocina === 'servido'
        && !esProductoSalidaInmediata(detalle.producto.categoria?.nombre, detalle.producto.nombre));
      const puntaje = esperaMinutos * 2
        + (esPreorden ? 110 : 0)
        + (tieneTrabajoListo ? 80 : 0)
        + (yaAvanzada ? 30 : 0);
      const tipo: TareaAsistenteKds['tipo'] = esperaEstacion ? 'espera_estacion'
        : tieneTrabajoListo ? 'dependencia'
        : esPreorden ? 'preorden'
          : yaAvanzada ? 'parcial' : 'espera';
      const motivo = tipo === 'espera_estacion'
        ? 'Es de las próximas fichas a servir, pero todavía espera otra estación.'
        : tipo === 'dependencia'
          ? 'Otra estación ya avanzó esta ficha; completarla evita que se enfríe.'
          : tipo === 'preorden'
            ? 'Preorden activada: debe salir a la hora comprometida.'
            : tipo === 'parcial'
              ? 'Esta ficha ya está parcialmente avanzada; conviene terminarla.'
              : `Es la ficha pendiente más antigua (${esperaMinutos} min).`;
      return {
        orden,
        detalles,
        cantidad: detalles.reduce((total, detalle) => total + Number(detalle.cantidad || 1), 0),
        productos: [...productos.entries()].map(([nombre, cantidad]) => ({ nombre, cantidad })),
        motivo,
        esperaMinutos,
        puntaje,
        tipo,
      };
    })
    .filter((tarea): tarea is TareaAsistenteKds => tarea !== null)
    .sort((a, b) => {
      return b.puntaje - a.puntaje
        || b.esperaMinutos - a.esperaMinutos
        || a.cantidad - b.cantidad
        || a.orden.numero_orden - b.orden.numero_orden;
    });
}

@Component({
  selector: 'app-cocina-home',
  imports: [RouterLink, CommonModule, Icon, ParrillaVoz, ServiceTicketChanges],
  templateUrl: './cocina-home.html',
  styleUrls: ['./cocina-home.css', './cocina-states.css', './cocina-theme.css', './cocina-assistant.css', './cocina-dark-palette.css', './cocina-served.css'],
})
export class CocinaHome implements OnInit, OnDestroy {
  readonly modifierColorStyle = modifierColorStyle;
  menuUsuarioAbierto = signal(false);
  avatarFallido = signal(false);

  @HostListener('document:click', ['$event'])
  cerrarMenuUsuarioFuera(event: MouseEvent): void {
    const menu = this.elementRef.nativeElement.querySelector('.kds-user-menu');
    if (this.menuUsuarioAbierto() && menu && !menu.contains(event.target as Node)) this.menuUsuarioAbierto.set(false);
  }

  @HostListener('document:keydown.escape')
  cerrarMenuUsuarioEscape(): void {
    if (this.resumenProduccionAbierto()) {
      this.cerrarResumenProduccion();
      return;
    }
    if (!this.menuUsuarioAbierto()) return;
    this.menuUsuarioAbierto.set(false);
    this.elementRef.nativeElement.querySelector<HTMLButtonElement>('.kds-user-trigger')?.focus();
  }

  @HostListener('document:keydown', ['$event'])
  completarConBarraEspaciadora(event: Event): void {
    const teclado = event as KeyboardEvent;
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(teclado.key)) {
      this.navegarEntreFichas(teclado);
      return;
    }
    if (teclado.code !== 'Space' && teclado.key !== ' ') return;
    if (teclado.repeat || this.espacioPresionado || teclado.altKey || teclado.ctrlKey || teclado.metaKey || teclado.shiftKey) return;
    const elemento = teclado.target as HTMLElement | null;
    const etiqueta = elemento?.tagName?.toLowerCase();
    if (elemento?.isContentEditable || ['input', 'textarea', 'select'].includes(etiqueta ?? '')) return;
    if (this.document.querySelector('[aria-modal="true"]')) return;
    const objetivo = this.objetivoTeclado();
    if (!objetivo || this.isLoading() || this.verServidos() || this.operacionMasivaActualizando()) return;
    if (this.estacionActual()?.codigo === 'COCINA' && !this.esFichaSeleccionadaConClick(objetivo)) return;
    teclado.preventDefault();
    this.espacioPresionado = true;
    this.iniciarConfirmacionRapida(objetivo);
  }

  @HostListener('document:keyup', ['$event'])
  soltarBarraEspaciadora(event: Event): void {
    const teclado = event as KeyboardEvent;
    if (teclado.code !== 'Space' && teclado.key !== ' ') return;
    if (this.espacioPresionado || this.objetivoConfirmacionRapidaId() !== null) teclado.preventDefault();
    this.espacioPresionado = false;
    this.cancelarConfirmacionRapida();
  }

  ordenes = signal<KdsOrden[]>([]);
  ordenesSaliendo = signal<KdsOrden[]>([]);
  private tableroDuranteSalida = signal<KdsOrden[]>([]);
  idsOrdenesSaliendo = computed(() => new Set(this.ordenesSaliendo().map(orden => this.claveOrden(orden))));
  fichasLlamadas = signal<Set<string>>(new Set());
  preordenesProgramadas = signal<KdsOrden[]>([]);
  categoriaSeleccionada = signal<string>('todos');
  fechaSeleccionada = signal<string>(this.fechaDeHoy());
  busqueda = signal<string>('');
  isLoading = signal<boolean>(true);
  detallesActualizando = signal<Set<number>>(new Set());
  operacionMasivaActualizando = signal<string | null>(null);
  usuario = signal<User | null>(null);
  private subscriptions: Subscription[] = [];
  private sesionHeartbeat?: ReturnType<typeof setInterval>;
  private actualizacionPreordenTimer?: ReturnType<typeof setInterval>;
  private sincronizacionTableroTimer?: ReturnType<typeof setInterval>;
  private cargaPedidosEnCurso = false;
  private detallesProtegidosEnConsulta?: Set<number>;
  private eventosPendientes = new Map<number, ActualizacionKds>();
  private sincronizacionCompletaPendiente = false;
  private eventosTimer?: ReturnType<typeof setTimeout>;
  private destruido = false;
  private recargaPedidosPendiente?: () => void;
  readonly identificarOrden = (_: number, orden: KdsOrden): string => orden.ficha_clave ?? String(orden.id);
  private readonly temporizadoresSalida = new Set<ReturnType<typeof setTimeout>>();
  private readonly duracionConfirmacionRapidaMs = 600;
  private temporizadorConfirmacionRapida?: ReturnType<typeof setInterval>;
  private espacioPresionado = false;
  private objetivoSeleccionadoConClick = false;
  private estacionSesionId: number | null = null;
  private readonly claveAlertasPreorden = 'tonito-kds-preordenes-alertadas';
  private readonly claveCancelacionesAceptadas = 'tonito-kds-cancelaciones-aceptadas-v1';
  private cancelacionesAceptadas = new Map<string, number>();
  private preordenesAlertadas = new Set<string>();
  private ordenesAlertadas = new Set<number>();
  private actualizacionesLocales = new Map<number, { cantidad: number; fecha: number }>();
  private temporizadoresCambios = new Map<number, ReturnType<typeof setTimeout>>();
  private temporizadoresLlamadas = new Map<string, ReturnType<typeof setTimeout>>();
  private colaAlertasParrilla: AlertaParrilla[] = [];
  private readonly claveParrillaOcultaDesde = 'tonito-kds-parrilla-oculta-desde';
  private readonly manejarVisibilidad = (): void => {
    if (this.document.visibilityState === 'hidden') {
      try { localStorage.setItem(this.claveParrillaOcultaDesde, String(Date.now())); } catch { /* continúa en memoria */ }
      return;
    }
    const desde = this.consumirParrillaOcultaDesde();
    if (this.estacionActual()?.codigo === 'PARRILLA' && desde) {
      this.cargarPedidos(false, false, undefined, undefined, [], undefined, [], desde);
    }
  };
  private contextoAlertas?: AudioContext;
  private alertasSonorasHabilitadas = false;
  private readonly habilitarAlertasSonoras = (): void => {
    if (this.contextoAlertas) return;
    try {
      const contexto = new AudioContext();
      void contexto.resume().then(() => {
        this.contextoAlertas = contexto;
        this.alertasSonorasHabilitadas = contexto.state === 'running';
      }).catch(() => void contexto.close());
    } catch {
      // El aviso visual funciona aunque el equipo no admita sonido.
    }
  };
  estacionId = signal<number | null>(null);
  estacionActual = signal<KdsEstacion | null>(null);
  readonly vozParrillaHabilitada = signal(false);
  readonly tableroVozActualizado = signal(false);
  private ultimaCargaVoz = 0;
  readonly tableroVozDisponible = computed(() => this.tableroVozActualizado()
    && !this.isLoading() && this.fechaSeleccionada() === this.fechaDeHoy());
  readonly fichasVoz = computed<FichaVozParrilla[]>(() => {
    if (!this.vozParrillaHabilitada() || !this.tableroVozDisponible()) return [];
    return [...this.ordenes()].sort(compararLlegadaKds).flatMap(orden => {
      if (!orden.version || !['pendiente', 'preparando', 'listo'].includes(orden.estado)
        || orden.preorden_temprana || this.esPreordenProgramada(orden)) return [];
      const detalles = orden.detalles.filter(detalle => detalle.incluye_producto === true && !detalle.bloqueado
        && ['pendiente', 'en_preparacion'].includes(detalle.estado_cocina));
      if (!detalles.length) return [];
      const productos = new Map<string, number>();
      for (const detalle of detalles) {
        productos.set(detalle.producto.nombre, (productos.get(detalle.producto.nombre) ?? 0) + detalle.cantidad);
      }
      const destino = orden.destino_entrega ?? (orden.tipo_orden === 'delivery' ? 'delivery' : orden.tipo_orden === 'to-go' ? 'llevar' : 'mesa');
      const ubicacion = destino === 'mesa' ? (orden.mesa?.numero ? 'mesa ' + orden.mesa.numero : 'sin mesa asignada')
        : destino === 'llevar' ? 'para llevar' : 'delivery';
      return [{
        clave: this.claveOrden(orden), ordenId: orden.id, version: orden.version,
        numero: orden.numero_orden || orden.id, sufijo: orden.sufijo_ficha ?? null,
        destino, ubicacion, productos: [...productos].map(([nombre, cantidad]) => `${cantidad} de ${nombre}`).join(', '),
        detalleIds: detalles.map(detalle => detalle.id).sort((a, b) => a - b),
      }];
    });
  });

  readonly marcarFichaPorVoz = async (confirmada: FichaVozParrilla): Promise<void> => {
    const estacion = this.estacionActual();
    const actual = this.fichasVoz().find(ficha => ficha.clave === confirmada.clave);
    if (estacion?.codigo !== 'PARRILLA' || this.fechaSeleccionada() !== this.fechaDeHoy()
      || Date.now() - this.ultimaCargaVoz > 20000 || !actual || actual.version !== confirmada.version
      || actual.detalleIds.join(',') !== confirmada.detalleIds.join(',')
      || this.operacionMasivaActualizando() || actual.detalleIds.some(id => this.estaDetalleActualizando(id))) {
      throw new Error('La ficha cambió. Consulta de nuevo cuál sigue.');
    }
    this.marcarDetallesActualizando(actual.detalleIds, true);
    try {
      const respuesta = await firstValueFrom(this.cocinaService.actualizarEstadoDetalles(
        actual.detalleIds, estacion.id, 'servido', { orden_id: actual.ordenId, version: actual.version },
      ));
      const estado = respuesta.ordenes.find(orden => orden.orden_id === actual.ordenId)?.orden_estado;
      this.establecerEstadosDetallesLocales(actual.ordenId, actual.detalleIds, 'servido', estado);
    } finally {
      this.marcarDetallesActualizando(actual.detalleIds, false);
      if (!this.destruido) this.cargarPedidos(false, true);
    }
  };
  sinInteraccion = signal(this.leerSinInteraccion());
  soloLecturaCocina = computed(() => this.estacionActual()?.codigo === 'COCINA' && this.sinInteraccion());

  private leerSinInteraccion(): boolean {
    try { return localStorage.getItem('kds-cocina-sin-interaccion') === 'true'; }
    catch { return false; }
  }

  toggleSinInteraccion(): void {
    this.sinInteraccion.update(valor => !valor);
    try { localStorage.setItem('kds-cocina-sin-interaccion', String(this.sinInteraccion())); }
    catch { /* La preferencia sigue vigente durante esta sesión. */ }
  }
  estacionesDisponibles = signal<KdsEstacion[]>([]);
  estacionSolicitada = signal<string | null>(null);
  mobileFiltersOpen = signal(false);
  isFullscreen = signal(false);
  controlesOcultos = signal(true);
  resumenProduccionAbierto = signal(false);
  stockPreparado = signal<StockPreparadoKds[]>([]);
  faltantesPreparar = computed(() => this.stockPreparado().filter(item => item.faltan_preparar > 0));
  registrandoCorteId = signal<number | null>(null);
  alertaParrillaActual = signal<AlertaParrilla | null>(null);
  notificacionesParrillaActivas = signal(false);
  notificacionesParrillaProcesando = signal(false);
  permisoNotificaciones = signal<NotificationPermission>(
    typeof Notification === 'undefined' ? 'denied' : Notification.permission
  );
  private suscripcionPushActual: PushSubscription | null = null;
  private endpointPushRegistrado: string | null = null;
  verServidos = signal(false);
  fichasServidasPlegadas = signal<Set<string>>(new Set());

  esFichaServidaParrilla(orden: KdsOrden): boolean {
    return this.estacionActual()?.codigo === 'PARRILLA'
      && !['entregado', 'cancelado'].includes(orden.estado)
      && !this.esPreordenProgramada(orden)
      && orden.detalles.length > 0
      && orden.detalles.every(detalle => this.esDetalleCompletado(detalle));
  }

  toggleFichaServida(orden: KdsOrden): void {
    const clave = this.claveOrden(orden);
    this.fichasServidasPlegadas.update(actuales => {
      const siguientes = new Set(actuales);
      if (siguientes.has(clave)) siguientes.delete(clave); else siguientes.add(clave);
      return siguientes;
    });
  }

  detallesCompletadosAbiertos = signal<Record<number, boolean>>({});
  objetivoSeleccionadoId = signal<string | null>(null);
  objetivoConfirmacionRapidaId = signal<string | null>(null);
  progresoConfirmacionRapida = signal(0);
  colaAsistente = computed(() => construirColaAsistenteKds(this.ordenes()));
  prioridadesAsistente = computed(() => new Map(
    this.colaAsistente().slice(0, 3).map((tarea, indice) => [tarea.orden.id, { prioridad: indice + 1, tarea }]),
  ));
  objetivoTeclado = computed(() => {
    if (this.verServidos()) return null;
    const seleccionada = this.ordenesTablero().find(orden => this.claveOrden(orden) === this.objetivoSeleccionadoId()
      && this.detallesMarcablesConTeclado(orden).length > 0);
    if (seleccionada) return seleccionada;
    const visibles = new Set(this.ordenesTablero().map(orden => orden.id));
    return this.colaAsistente()
      .map(tarea => tarea.orden)
      .find(orden => visibles.has(orden.id) && this.detallesMarcablesConTeclado(orden).length > 0)
      ?? this.ordenesTablero().find(orden => this.detallesMarcablesConTeclado(orden).length > 0)
      ?? null;
  });

  claveOrden(orden: KdsOrden): string { return orden.ficha_clave ?? String(orden.id); }
  numeroVisualFicha(orden: KdsOrden): string {
    return `#${orden.numero_orden || orden.id}${orden.sufijo_ficha ? '-' + orden.sufijo_ficha : ''}`;
  }

  prioridadAsistente(ordenId: number): number {
    return this.prioridadesAsistente().get(ordenId)?.prioridad ?? 0;
  }

  tareaAsistenteParaOrden(ordenId: number): TareaAsistenteKds | null {
    return this.prioridadesAsistente().get(ordenId)?.tarea ?? null;
  }

  etiquetaAsistenteKds(ordenId: number): string {
    const tarea = this.tareaAsistenteParaOrden(ordenId);
    if (tarea?.tipo === 'espera_estacion') return 'PRÓXIMA A SERVIR';
    if (tarea?.tipo === 'dependencia') return 'COMPLETAR AHORA';
    return this.estacionActual()?.codigo === 'PARRILLA' ? 'COCINAR AHORA' : 'PREPARAR AHORA';
  }

  esGrupoSalidaInmediata(grupo: KdsDetalleAgrupado): boolean {
    return esProductoSalidaInmediata(grupo.producto.categoria?.nombre, grupo.producto.nombre)
      && grupo.estados.some(estado => estado.detalles.some(detalle => detalle.estado_cocina !== 'servido' && !detalle.bloqueado));
  }

  puedeCambiarEstacion = computed(() => this.estacionesDisponibles().length > 1);
  esAdministrador = computed(() => {
    const rol = this.usuario()?.role?.nombre?.trim().toLowerCase() ?? '';
    return rol === 'admin' || rol === 'administrador';
  });

  produccionParrilla = computed(() => {
    const productos = new Map<string, { etiqueta: string; cantidad: number; terminos: Map<string, number> }>();
    for (const orden of this.ordenes()) {
      for (const detalle of orden.detalles) {
        if (this.esDetalleCompletado(detalle)) continue;
        if (!detalle.producto) continue;
        const precio = Number(detalle.precio_unitario ?? 0);
        const clave = `${detalle.producto.id}|${precio.toFixed(2)}`;
        const actual = productos.get(clave) ?? {
          etiqueta: `${detalle.producto.nombre}${precio > 0 ? ` ${formatCurrency(precio)}` : ''}`,
          cantidad: 0,
          terminos: new Map<string, number>(),
        };
        actual.cantidad += detalle.cantidad;
        for (const opcion of detalle.opciones ?? []) {
          const modificador = this.normalizar(opcion.modificador_opcion?.modificador?.nombre ?? '');
          if (modificador.includes('termino') || modificador.includes('coccion') || modificador.includes('punto')) {
            const termino = opcion.modificador_opcion?.nombre ?? 'Sin término';
            actual.terminos.set(termino, (actual.terminos.get(termino) ?? 0) + detalle.cantidad);
          }
        }
        productos.set(clave, actual);
      }
    }
    return [...productos.values()].map(item => ({
      etiqueta: item.etiqueta,
      cantidad: item.cantidad,
      terminos: [...item.terminos.entries()].map(([nombre, cantidad]) => ({ nombre, cantidad })),
    }));
  });

  produccionCocina = computed(() => {
    const totales = new Map<string, { nombre: string; cantidad: number }>();
    const sumar = (clave: string, nombre: string, cantidad: number) => {
      const actual = totales.get(clave);
      totales.set(clave, { nombre, cantidad: (actual?.cantidad ?? 0) + cantidad });
    };
    for (const orden of this.ordenes()) {
      for (const detalle of orden.detalles) {
        if (this.esDetalleCompletado(detalle)) continue;
        if (!detalle.producto) continue;
        if (detalle.incluye_producto) sumar(`p-${detalle.producto.id}`, detalle.producto.nombre, detalle.cantidad);
        for (const opcion of detalle.opciones ?? []) {
          const seleccion = opcion.modificador_opcion;
          if (seleccion) sumar(`o-${seleccion.id}`, seleccion.nombre, detalle.cantidad);
        }
      }
    }
    return [...totales.values()].sort((a, b) => b.cantidad - a.cantidad || a.nombre.localeCompare(b.nombre));
  });

  tieneProduccionPendiente = computed(() => this.estacionActual()?.codigo === 'PARRILLA'
    ? this.produccionParrilla().length > 0
    : this.produccionCocina().length > 0);

  abrirResumenProduccion(): void {
    if (this.tieneProduccionPendiente()) this.resumenProduccionAbierto.set(true);
  }

  cerrarResumenProduccion(): void {
    this.resumenProduccionAbierto.set(false);
  }

  categorias = computed(() => {
    const categorias = new Set<string>();
    this.ordenes().forEach((orden) => orden.detalles.forEach((detalle) => {
      categorias.add(detalle.producto.categoria?.nombre || 'Sin categoría');
    }));
    return [...categorias].sort((a, b) => a.localeCompare(b));
  });

  ordenesVisibles = computed(() => {
    const categoria = this.categoriaSeleccionada();
    const texto = this.busqueda().trim().toLowerCase();

    return this.ordenes()
      .filter((orden) => {
        const coincideDetalleActivo = orden.detalles.some((detalle) => {
          const categoriaDetalle = detalle.producto.categoria?.nombre || 'Sin categoría';
          const coincideCategoria = categoria === 'todos' || categoriaDetalle === categoria;
          const contenido = `${orden.cliente?.nombre || ''} ${this.numeroVisualFicha(orden)} ${detalle.producto.nombre}`.toLowerCase();
          return !this.esDetalleCompletado(detalle) && coincideCategoria && (!texto || contenido.includes(texto));
        });
        return coincideDetalleActivo || this.tieneCambiosRecientes(orden) || orden.estado === 'cancelado';
      })
      .sort(compararLlegadaKds);
  });

  ordenesCompletadas = computed(() => {
    const categoria = this.categoriaSeleccionada();
    const texto = this.busqueda().trim().toLowerCase();

    return this.ordenes().filter((orden) => {
      const detallesEnCategoria = orden.detalles.filter((detalle) =>
        categoria === 'todos' || (detalle.producto.categoria?.nombre || 'Sin categoría') === categoria
      );
      const contenido = `${orden.cliente?.nombre || ''} ${this.numeroVisualFicha(orden)} ${orden.detalles.map((detalle) => detalle.producto.nombre).join(' ')}`.toLowerCase();
      return detallesEnCategoria.length > 0
        && orden.detalles.every((detalle) => this.esDetalleCompletado(detalle))
        && (!texto || contenido.includes(texto));
    });
  });

  preordenesProgramadasVisibles = computed(() => {
    const categoria = this.categoriaSeleccionada();
    const texto = this.busqueda().trim().toLowerCase();
    return this.preordenesProgramadas().filter(orden => orden.detalles.some(detalle => {
      const categoriaDetalle = detalle.producto.categoria?.nombre || 'Sin categoría';
      const contenido = `${orden.cliente?.nombre || ''} ${this.numeroVisualFicha(orden)} ${detalle.producto.nombre}`.toLowerCase();
      return (categoria === 'todos' || categoriaDetalle === categoria) && (!texto || contenido.includes(texto));
    }));
  });

  ordenesTablero = computed(() => {
    const base = this.verServidos()
      ? this.ordenesCompletadas()
      : [...this.ordenesCompletadas().filter(orden => this.esFichaServidaParrilla(orden)).sort(compararLlegadaKds),
          ...this.ordenesVisibles().filter(orden => !this.esFichaServidaParrilla(orden)),
          ...this.preordenesProgramadasVisibles()];
    if (this.verServidos()) return base;
    if (!this.ordenesSaliendo().length) return base;
    return conservarPosicionesSalida(base, this.tableroDuranteSalida(), this.ordenesSaliendo());
  });

  ordenEnServicio = computed(() => {
    return this.ordenes().find((orden) =>
      orden.detalles.some((detalle) => ['en_preparacion', 'listo_para_recoger'].includes(detalle.estado_cocina))
    ) ?? null;
  });

  constructor(
    private elementRef: ElementRef<HTMLElement>,
    private cocinaService: CocinaService,
    private reverb: ReverbService,
    private authService: AuthService,
    private toastr: ToastrService,
    private router: Router,
    private route: ActivatedRoute,
    readonly themeService: ThemeService,
    private confirmDialog: ConfirmDialogService,
    private swPush: SwPush,
    @Inject(DOCUMENT) private readonly document: Document,
  ) {}

  private readonly reconnectBoard = () => { this.cargarPedidos(false); };

  ngOnInit(): void {
    window.addEventListener('tonito:reconnected', this.reconnectBoard);
    this.themeService.initialize();
    this.cargarAlertasPreordenMostradas();
    this.cargarCancelacionesAceptadas();
    this.syncFullscreenState();
    this.document.addEventListener('fullscreenchange', this.syncFullscreenState);
    this.document.addEventListener('visibilitychange', this.manejarVisibilidad);
    // Chrome solo permite iniciar audio después de un toque o tecla del usuario.
    this.document.addEventListener('pointerdown', this.habilitarAlertasSonoras, { once: true });
    this.document.addEventListener('keydown', this.habilitarAlertasSonoras, { once: true });
    if (this.swPush.isEnabled) {
      this.subscriptions.push(this.swPush.subscription.subscribe(subscription => {
        this.suscripcionPushActual = subscription;
        this.notificacionesParrillaActivas.set(!!subscription);
        if (subscription) void this.registrarSuscripcionPush(subscription).catch(() => undefined);
      }));
    }
    // Solo consulta IDs de preórdenes cada minuto; el tablero completo se
    // recarga únicamente si alguna cruzó la ventana de preparación.
    this.actualizacionPreordenTimer = setInterval(() => this.revisarPreordenesProximas(), 60000);
    // Respaldo del canal en tiempo real: si Reverb se corta, el tablero se
    // reconcilia solo y el operador nunca necesita recargar el navegador.
    this.sincronizacionTableroTimer = setInterval(() => this.cargarPedidos(false), 5000);
    this.authService.me().subscribe({
      next: (user: User) => {
        this.usuario.set(user);
        this.estacionId.set(user.estacion_id ?? null);
        this.estacionSolicitada.set(this.route.snapshot.paramMap.get('estacion'));
        const alertaId = this.consumirAlertaDesdeNotificacion();
        this.cargarPedidos(true, false, alertaId, undefined, [], undefined, [], this.consumirParrillaOcultaDesde());
        this.escucharEventosReverb();
      },
      error: () => {
        this.estacionId.set(null);
        const alertaId = this.consumirAlertaDesdeNotificacion();
        this.cargarPedidos(true, false, alertaId, undefined, [], undefined, [], this.consumirParrillaOcultaDesde());
        this.escucharEventosReverb();
      }
    });
    
  }

  toggleMobileFilters(): void {
    this.mobileFiltersOpen.update(open => !open);
  }

  toggleControles(): void {
    this.menuUsuarioAbierto.set(false);
    this.controlesOcultos.update(ocultos => !ocultos);
  }

  ngOnDestroy(): void {
    window.removeEventListener('tonito:reconnected', this.reconnectBoard);
    this.destruido = true;
    if (this.eventosTimer) clearTimeout(this.eventosTimer);
    this.document.removeEventListener('fullscreenchange', this.syncFullscreenState);
    this.document.removeEventListener('visibilitychange', this.manejarVisibilidad);
    this.document.removeEventListener('pointerdown', this.habilitarAlertasSonoras);
    this.document.removeEventListener('keydown', this.habilitarAlertasSonoras);
    this.subscriptions.forEach((subscription) => subscription.unsubscribe());
    if (this.sesionHeartbeat) clearInterval(this.sesionHeartbeat);
    if (this.actualizacionPreordenTimer) clearInterval(this.actualizacionPreordenTimer);
    if (this.sincronizacionTableroTimer) clearInterval(this.sincronizacionTableroTimer);
    this.cancelarConfirmacionRapida();
    this.temporizadoresSalida.forEach(temporizador => clearTimeout(temporizador));
    this.temporizadoresCambios.forEach(temporizador => clearTimeout(temporizador));
    this.temporizadoresCambios.clear();
    this.temporizadoresLlamadas.forEach(temporizador => clearTimeout(temporizador));
    this.temporizadoresLlamadas.clear();
    void this.contextoAlertas?.close();
  }

  async toggleFullscreen(): Promise<void> {
    try {
      if (this.document.fullscreenElement) await this.document.exitFullscreen();
      else if (this.document.documentElement.requestFullscreen) await this.document.documentElement.requestFullscreen();
    } catch {
      // Algunos navegadores móviles pueden impedir este modo según su política.
    }
  }

  async salirDeCocina(): Promise<void> {
    this.menuUsuarioAbierto.set(false);
    if (this.document.fullscreenElement) {
      try { await this.document.exitFullscreen(); } catch { /* Se continúa con la salida. */ }
    }

    if (this.esAdministrador()) {
      await this.router.navigate(['/app/pedidos']);
      return;
    }

    this.authService.logout().subscribe({ error: () => undefined });
  }

  private escucharEventosReverb(): void {
    this.subscriptions.push(
      this.reverb.escucharCanal('canal-ordenes', '.OrdenCreada').subscribe((data: { tipo?: string; orden_id?: number }) => {
        if (data.orden_id) {
          this.programarActualizacion({ id: data.orden_id, nueva: true, cambios: [] });
          this.registrarActividadKds();
        }
      }),
      this.reverb.escucharCanal('canal-ordenes', '.OrdenCocinaActualizada').subscribe((data: { tipo?: string; orden_id?: number; origen?: string | null; cambios?: KdsCambioOrden[] }) => {
        if (data.orden_id) {
          const actualizacionLocal = this.actualizacionesLocales.get(data.orden_id);
          if (data.origen === 'kds' && actualizacionLocal && Date.now() - actualizacionLocal.fecha < 10000) {
            if (actualizacionLocal.cantidad <= 1) this.actualizacionesLocales.delete(data.orden_id);
            else this.actualizacionesLocales.set(data.orden_id, { ...actualizacionLocal, cantidad: actualizacionLocal.cantidad - 1 });
            return;
          }
          if (data.origen !== 'kds') this.actualizacionesLocales.delete(data.orden_id);
          this.programarActualizacion({ id: data.orden_id, cambios: data.cambios || [] });
        }
      }),
      this.reverb.escucharCanal('canal-ordenes', '.PreordenActualizada').subscribe(() => {
        this.programarActualizacion();
        this.registrarActividadKds();
      }),
      this.reverb.escucharCanal('canal-ordenes', '.KdsColaActualizada').subscribe(() => this.programarActualizacion()),
      this.reverb.escucharCanal('canal-ordenes', '.StockPreparadoActualizado').subscribe((data: Partial<StockPreparadoKds>) => {
        if (!data.producto_id) return;
        this.stockPreparado.update(items => items.map(item => item.producto_id !== data.producto_id ? item : {
          ...item,
          stock_total: Number(data.stock_total ?? item.stock_total),
          stock_preparado: Number(data.stock_preparado ?? item.stock_preparado),
          faltan_preparar: Number(data.faltan_preparar ?? item.faltan_preparar),
        }));
      }),
      this.reverb.escucharCanal('canal-ordenes', '.AtencionCocinaSolicitada').subscribe((data: { orden_id?: number; destino_entrega?: 'mesa' | 'llevar' | 'delivery'; solicitado_por?: string }) => {
        if (data.orden_id && data.destino_entrega) this.resaltarFichaSolicitada(data.orden_id, data.destino_entrega, data.solicitado_por);
      }),
      this.reverb.escucharCanal('canal-inventario', '.ProductoActualizado').subscribe(() => this.programarActualizacion()),
    );
  }

  private programarActualizacion(evento?: ActualizacionKds): void {
    if (this.destruido) return;
    if (evento) {
      const anterior = this.eventosPendientes.get(evento.id);
      this.eventosPendientes.set(evento.id, {
        ...evento, nueva: evento.nueva || anterior?.nueva,
        cambios: [...(anterior?.cambios || []), ...evento.cambios],
      });
    } else this.sincronizacionCompletaPendiente = true;
    this.programarLote();
  }

  private programarLote(): void {
    if (this.destruido || this.eventosTimer) return;
    this.eventosTimer = setTimeout(() => {
      this.eventosTimer = undefined;
      if (this.cargaPedidosEnCurso) { this.programarLote(); return; }
      const eventos = [...this.eventosPendientes.values()];
      const completa = this.sincronizacionCompletaPendiente || !this.estacionActual() || eventos.length > 100;
      this.eventosPendientes.clear();
      this.sincronizacionCompletaPendiente = false;
      this.cargarPedidos(false, true, undefined, undefined, [],
        completa ? undefined : eventos.map(evento => evento.id), eventos);
    }, 80);
  }

  cargarPedidos(
    mostrarCarga = true,
    detectarDesbloqueos = false,
    alertarNuevaOrdenId?: number,
    ordenConCambiosId?: number,
    cambiosNuevos: KdsCambioOrden[] = [],
    ids?: number[],
    eventos: ActualizacionKds[] = [],
    alertarParrillaDesde?: number,
  ): void {
    if (this.cargaPedidosEnCurso) {
      // El sondeo periódico no invalida ni acumula consultas lentas.
      if (mostrarCarga || detectarDesbloqueos || alertarNuevaOrdenId || ordenConCambiosId || alertarParrillaDesde) {
        this.recargaPedidosPendiente = () => this.cargarPedidos(mostrarCarga, detectarDesbloqueos, alertarNuevaOrdenId, ordenConCambiosId, cambiosNuevos, ids, eventos, alertarParrillaDesde);
      }
      return;
    }
    this.cargaPedidosEnCurso = true;
    const detallesProtegidos = new Set(this.detallesActualizando());
    this.detallesProtegidosEnConsulta = detallesProtegidos;
    if (mostrarCarga) this.isLoading.set(true);
    const bloqueadosAntes = new Set(this.ordenes().flatMap(orden =>
      orden.detalles.filter(detalle => detalle.bloqueado).map(detalle => detalle.id)
    ));
    const fechaConsulta = this.fechaSeleccionada();
    const estacionConsulta = this.estacionSolicitada();
    if (alertarNuevaOrdenId) eventos.push({ id: alertarNuevaOrdenId, nueva: true, cambios: [] });
    if (ordenConCambiosId) eventos.push({ id: ordenConCambiosId, cambios: cambiosNuevos });
    const peticion = this.cocinaService.obtenerPedidos(fechaConsulta, estacionConsulta, ids).subscribe({
      next: (res) => {
        if (this.destruido) return;
        if (fechaConsulta !== this.fechaSeleccionada() || estacionConsulta !== this.estacionSolicitada()) {
          this.finalizarCargaPedidos();
          return;
        }
        const tableroAntes = this.ordenesTablero();
        const visiblesAntes = mostrarCarga || this.verServidos() ? [] : this.ordenesVisibles();
        const cambiosVisibles = new Map(this.ordenes()
          .filter(orden => this.tieneCambiosRecientes(orden))
          .map(orden => [orden.id, orden.cambios_recientes || []]));
        for (const evento of eventos) {
          if (evento.cambios.length) cambiosVisibles.set(evento.id, [
            ...(cambiosVisibles.get(evento.id) || []), ...evento.cambios,
          ]);
        }
        // Si un servidor anterior no devuelve orden_ids, tratar la respuesta como completa.
        const parciales = res.orden_ids ?? undefined;
        // La respuesta puede haberse leído antes de marcar el producto en esta pantalla.
        let recibidas = res.ordenes ?? [];
        if (detallesProtegidos.size) {
          const estadosLocales = new Map(this.ordenes().flatMap(orden => orden.detalles)
            .filter(detalle => detallesProtegidos.has(detalle.id))
            .map(detalle => [detalle.id, detalle.estado_cocina]));
          recibidas = recibidas.map(orden => ({
            ...orden,
            detalles: orden.detalles.map(detalle => estadosLocales.has(detalle.id)
              ? { ...detalle, estado_cocina: estadosLocales.get(detalle.id)! } : detalle),
          }));
        }
        const ordenes = fusionarPedidosKds(this.ordenes(), recibidas, parciales)
          .map(orden => ({
            ...orden,
            asignacion: res.asignaciones ? res.asignaciones[orden.id] ?? null : orden.asignacion,
            cambios_recientes: cambiosVisibles.get(orden.id) || orden.cambios_recientes || [],
          }))
          .filter(orden => !this.cancelacionFueAceptada(orden, res.estacion.id));
        this.estacionActual.set(res.estacion);
        this.vozParrillaHabilitada.set(res.estacion.codigo === 'PARRILLA' && res.voz_parrilla_habilitada === true);
        this.ultimaCargaVoz = Date.now();
        this.tableroVozActualizado.set(fechaConsulta === this.fechaDeHoy());
        this.estacionId.set(res.estacion.id);
        this.estacionesDisponibles.set(res.estaciones_disponibles || []);
        this.stockPreparado.set(res.stock_preparado || []);
        this.ordenes.set(ordenes);
        if (res.estacion.codigo === 'PARRILLA' && this.suscripcionPushActual) {
          void this.registrarSuscripcionPush(this.suscripcionPushActual).catch(() => undefined);
        }
        if (visiblesAntes.length) {
          const idsVisiblesAhora = new Set(this.ordenesVisibles().map(orden => this.claveOrden(orden)));
          visiblesAntes.filter(orden => !idsVisiblesAhora.has(this.claveOrden(orden))).forEach(orden => this.animarSalidaOrden(orden, tableroAntes));
        }
        eventos.filter(evento => evento.cambios.length).forEach(evento => this.programarOcultarCambios(evento.id));
        this.preordenesProgramadas.set(fusionarPedidosKds(this.preordenesProgramadas(), res.preordenes_programadas || [], parciales, true));
        this.avisarPreordenesTempranas(ordenes);
        if (res.estacion.codigo === 'PARRILLA' && alertarParrillaDesde) {
          ordenes.filter(orden => {
            const creada = new Date(orden.created_at).getTime();
            return Number.isFinite(creada) && creada >= alertarParrillaDesde - 2000;
          }).forEach(orden => this.avisarNuevaOrden(ordenes, orden.id, res.estacion));
        }
        eventos.filter(evento => evento.nueva).forEach(evento => this.avisarNuevaOrden(ordenes, evento.id, res.estacion));
        this.iniciarSesionKds(res.estacion.id);
        if (detectarDesbloqueos && res.estacion.codigo === 'COCINA') {
          const desbloqueados = ordenes.flatMap(orden => orden.detalles)
            .filter(detalle => detalle.listo_para_atender && bloqueadosAntes.has(detalle.id));
          desbloqueados.forEach(detalle => {
            const guarniciones = (detalle.opciones ?? []).map(opcion => opcion.modificador_opcion?.nombre).filter(Boolean).join(' · ');
            this.toastr.info(
              `${detalle.producto.nombre}${guarniciones ? ' · ' + guarniciones : ''}`,
              'Guarnición lista para atender',
              { timeOut: 5000, progressBar: true }
            );
          });
        }
        this.isLoading.set(false);
        this.finalizarCargaPedidos();
      },
      error: () => { this.tableroVozActualizado.set(false); this.isLoading.set(false); this.finalizarCargaPedidos(); },
    });
    this.subscriptions.push(peticion);
    this.subscriptions = this.subscriptions.filter(subscription => !subscription.closed);
  }

  private finalizarCargaPedidos(): void {
    this.cargaPedidosEnCurso = false;
    this.detallesProtegidosEnConsulta = undefined;
    const recargar = this.recargaPedidosPendiente;
    this.recargaPedidosPendiente = undefined;
    recargar?.();
  }

  seleccionarEstacion(estacion: KdsEstacion): void {
    this.limpiarAlertasParrilla();
    this.estacionSolicitada.set(estacion.codigo.toLowerCase());
    this.categoriaSeleccionada.set('todos');
    this.router.navigate(['/cocina', estacion.codigo.toLowerCase()]);
    this.cargarPedidos();
  }

  private iniciarSesionKds(estacionId: number): void {
    if (this.estacionSesionId === estacionId) return;
    this.estacionSesionId = estacionId;
    if (this.sesionHeartbeat) clearInterval(this.sesionHeartbeat);
    this.sesionHeartbeat = setInterval(() => this.registrarActividadKds(), 60000);
    this.registrarActividadKds();
  }

  private registrarActividadKds(): void {
    const estacionId = this.estacionSesionId;
    if (!estacionId) return;
    this.cocinaService.registrarSesion(estacionId).subscribe({ error: () => undefined });
  }

  private revisarPreordenesProximas(): void {
    if (!this.estacionActual()) return;

    this.cocinaService.obtenerPreordenesProximas(this.fechaSeleccionada(), this.estacionSolicitada()).subscribe({
      next: ({ ids }) => {
        const actuales = this.ordenes().filter(orden => orden.preorden_temprana).map(orden => orden.id).sort((a, b) => a - b);
        const proximas = [...ids].sort((a, b) => a - b);
        if (actuales.length !== proximas.length || actuales.some((id, indice) => id !== proximas[indice])) {
          this.cargarPedidos(false);
        }
      },
      error: () => undefined,
    });
  }

  onFechaChange(event: Event): void {
    this.fechaSeleccionada.set((event.target as HTMLInputElement).value);
    this.cargarPedidos();
  }

  onCategoriaChange(event: Event): void {
    this.categoriaSeleccionada.set((event.target as HTMLSelectElement).value);
  }

  onBusquedaChange(event: Event): void {
    this.busqueda.set((event.target as HTMLInputElement).value);
  }

  resumenPreorden(orden: KdsOrden): string {
    const productos = new Map<string, { cantidad: number; nombre: string; precio: number }>();
    orden.detalles.forEach(detalle => {
      if (!detalle.producto) return;
      const precio = Number(detalle.precio_unitario ?? 0);
      const clave = `${detalle.producto.id}|${precio}`;
      const actual = productos.get(clave) ?? { cantidad: 0, nombre: detalle.producto.nombre, precio };
      actual.cantidad += detalle.cantidad;
      productos.set(clave, actual);
    });
    return [...productos.values()]
      .map(item => `${item.cantidad} × ${item.nombre}${item.precio > 0 ? ` · ${formatCurrency(item.precio)}` : ''}`)
      .join(' · ');
  }

  private avisarPreordenesTempranas(ordenes: KdsOrden[]): void {
    // Una orden mixta puede llegar como varias fichas (A/B/C). Se agrupan antes
    // de avisar para mostrar una sola confirmacion con todos sus pescados.
    const agrupadas = new Map<string, KdsOrden>();
    ordenes.filter(orden => orden.preorden_temprana).forEach(orden => {
      const clave = this.claveAlertaPreorden(orden);
      const existente = agrupadas.get(clave);
      agrupadas.set(clave, existente
        ? { ...existente, detalles: [...existente.detalles, ...orden.detalles] }
        : { ...orden, detalles: [...orden.detalles] });
    });
    const nuevas = [...agrupadas.entries()]
      .filter(([clave]) => !this.preordenesAlertadas.has(clave));
    if (!nuevas.length) return;

    const esParrilla = this.estacionActual()?.codigo === 'PARRILLA';
    let huboAvisoGeneral = false;
    nuevas.forEach(([clave, orden]) => {
      const hora = orden.fecha_programada ? new Date(orden.fecha_programada).toLocaleTimeString('es-BO', { hour: '2-digit', minute: '2-digit' }) : '';
      if (esParrilla && this.encolarAlertaParrilla(orden, true, hora)) {
        this.preordenesAlertadas.add(clave);
        return;
      }
      this.preordenesAlertadas.add(clave);
      huboAvisoGeneral = true;
      this.toastr.warning(
        `#${orden.numero_orden || orden.id} · ${orden.cliente?.nombre || 'Cliente pendiente'}${hora ? ` · ${hora}` : ''}`,
        orden.preorden_cliente_no_llego ? 'CLIENTE AÚN NO LLEGÓ' : 'Preorden próxima · esperando cliente',
        { timeOut: 8000, progressBar: true, enableHtml: false }
      );
    });
    this.guardarAlertasPreordenMostradas();
    if (huboAvisoGeneral && !esParrilla) this.reproducirAlertaPreorden();
  }

  private avisarNuevaOrden(ordenes: KdsOrden[], ordenId: number, estacion: KdsEstacion): void {
    if (this.ordenesAlertadas.has(ordenId)) return;
    const fichas = ordenes.filter(item => item.id === ordenId && !item.preorden_temprana);
    if (!fichas.length) return;
    const orden: KdsOrden = {
      ...fichas[0],
      detalles: fichas.flatMap(ficha => ficha.detalles),
    };

    const clavePreorden = orden.tipo_flujo === 'preorden' ? this.claveAlertaPreorden(orden) : null;
    this.ordenesAlertadas.add(ordenId);
    if (clavePreorden && this.preordenesAlertadas.has(clavePreorden)) {
      // La preorden ya tiene aviso visual. En Parrilla el tono se reserva para su activación.
      if (estacion.codigo === 'PARRILLA') this.reproducirLlegadaParrilla();
      return;
    }

    if (clavePreorden) {
      this.preordenesAlertadas.add(clavePreorden);
      this.guardarAlertasPreordenMostradas();
    }
    if (estacion.codigo === 'PARRILLA' && this.encolarAlertaParrilla(orden)) {
      this.reproducirLlegadaParrilla();
      return;
    }
    const cantidad = orden.detalles.reduce((total, detalle) => total + detalle.cantidad, 0);
    this.toastr.info(
      `#${orden.numero_orden || orden.id} · ${orden.cliente?.nombre || 'Cliente pendiente'} · ${cantidad} producto${cantidad === 1 ? '' : 's'}`,
      `Nuevo pedido para ${estacion.nombre}`,
      { timeOut: 7000, progressBar: true, enableHtml: false }
    );
    this.reproducirTono([523, 659, 784]);
  }

  async activarNotificacionesParrilla(): Promise<void> {
    if (this.notificacionesParrillaProcesando() || this.notificacionesParrillaActivas()) return;
    if (!this.swPush.isEnabled || typeof Notification === 'undefined') {
      this.toastr.warning('Instala Toñito como aplicación desde Chrome para activar los avisos.', 'Notificaciones no disponibles');
      return;
    }
    if (Notification.permission === 'denied') {
      this.permisoNotificaciones.set('denied');
      this.toastr.warning('Activa las notificaciones de Toñito desde los ajustes de Android o Chrome.', 'Permiso bloqueado');
      return;
    }

    this.notificacionesParrillaProcesando.set(true);
    try {
      const { public_key } = await firstValueFrom(this.cocinaService.obtenerClaveNotificaciones());
      const subscription = await this.swPush.requestSubscription({ serverPublicKey: public_key });
      this.suscripcionPushActual = subscription;
      this.endpointPushRegistrado = null;
      await this.registrarSuscripcionPush(subscription);
      this.permisoNotificaciones.set(Notification.permission);
      this.notificacionesParrillaActivas.set(true);
      this.toastr.success('Los pedidos de pescado llegarán aunque la pantalla esté apagada.', 'Avisos activados');
    } catch (error) {
      this.permisoNotificaciones.set(Notification.permission);
      if (this.permisoNotificaciones() !== 'denied') {
        this.toastr.error('No se pudieron activar los avisos. Verifica internet e inténtalo nuevamente.', 'Notificaciones');
      }
    } finally {
      this.notificacionesParrillaProcesando.set(false);
    }
  }

  textoNotificacionesParrilla(): string {
    if (this.notificacionesParrillaProcesando()) return 'Activando…';
    if (this.notificacionesParrillaActivas()) return 'Avisos activos';
    if (this.permisoNotificaciones() === 'denied') return 'Avisos bloqueados';
    return 'Activar avisos';
  }

  private async registrarSuscripcionPush(subscription: PushSubscription): Promise<void> {
    if (this.estacionActual()?.codigo !== 'PARRILLA' || this.endpointPushRegistrado === subscription.endpoint) return;
    await firstValueFrom(this.cocinaService.registrarNotificaciones(subscription.toJSON()));
    this.endpointPushRegistrado = subscription.endpoint;
    this.notificacionesParrillaActivas.set(true);
  }

  private encolarAlertaParrilla(orden: KdsOrden, preorden = false, horaProgramada = ''): boolean {
    const productos = new Map<string, AlertaParrilla['productos'][number]>();
    for (const detalle of orden.detalles) {
      if (!detalle.producto || detalle.incluye_producto === false) continue;
      const categoria = this.normalizar(detalle.producto.categoria?.nombre ?? '');
      const nombre = this.normalizar(detalle.producto.nombre);
      if (!categoria.includes('pescad') && !nombre.includes('pescad')) continue;
      const precio = Number(detalle.precio_unitario ?? 0);
      const nota = detalle.nota?.trim() ?? '';
      // El KDS ya proyecta únicamente los modificadores destinados a esta estación.
      const opciones = (detalle.opciones ?? []).map(opcion => opcion.modificador_opcion?.nombre?.trim()).filter((nombre): nombre is string => !!nombre);
      const clave = JSON.stringify([detalle.producto.id, precio.toFixed(2), nota, [...opciones].sort()]);
      const actual = productos.get(clave) ?? { nombre: detalle.producto.nombre, cantidad: 0, precio, nota, opciones };
      actual.cantidad += detalle.cantidad;
      productos.set(clave, actual);
    }
    if (!productos.size) return false;

    this.colaAlertasParrilla.push({ ordenId: orden.id, numeroOrden: orden.numero_orden || orden.id, observaciones: orden.observaciones?.trim() ?? '', preorden, horaProgramada, productos: [...productos.values()] });
    this.mostrarSiguienteAlertaParrilla();
    return true;
  }

  aceptarAlertaParrilla(): void {
    this.finalizarAlertaParrilla();
  }

  private mostrarSiguienteAlertaParrilla(): void {
    if (this.alertaParrillaActual() || !this.colaAlertasParrilla.length) return;
    this.alertaParrillaActual.set(this.colaAlertasParrilla.shift()!);
  }

  private finalizarAlertaParrilla(): void {
    this.alertaParrillaActual.set(null);
    this.mostrarSiguienteAlertaParrilla();
  }

  private limpiarAlertasParrilla(): void {
    this.colaAlertasParrilla = [];
    this.alertaParrillaActual.set(null);
  }

  private consumirParrillaOcultaDesde(): number | undefined {
    try {
      const valor = Number(localStorage.getItem(this.claveParrillaOcultaDesde));
      localStorage.removeItem(this.claveParrillaOcultaDesde);
      return Number.isFinite(valor) && valor > 0 ? valor : undefined;
    } catch {
      return undefined;
    }
  }

  private consumirAlertaDesdeNotificacion(): number | undefined {
    const id = Number(this.route.snapshot.queryParamMap.get('alerta'));
    if (!Number.isInteger(id) || id <= 0) return undefined;
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { alerta: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
    return id;
  }

  private claveAlertaPreorden(orden: KdsOrden): string {
    return `${this.estacionActual()?.codigo ?? 'KDS'}:${orden.id}:${orden.fecha_programada ?? ''}`;
  }

  private resaltarFichaSolicitada(ordenId: number, destino: 'mesa' | 'llevar' | 'delivery', solicitadoPor?: string): void {
    const clave = `${ordenId}-${destino}`;
    const anterior = this.temporizadoresLlamadas.get(clave);
    if (anterior) clearTimeout(anterior);
    this.fichasLlamadas.update(actuales => {
      const siguientes = new Set(actuales);
      siguientes.delete(clave);
      return siguientes;
    });
    this.verServidos.set(false);
    this.categoriaSeleccionada.set('todos');
    this.busqueda.set('');

    requestAnimationFrame(() => {
      this.fichasLlamadas.update(actuales => new Set(actuales).add(clave));
      setTimeout(() => {
        const selector = `.kds-ticket[data-order-id="${ordenId}"][data-destino="${destino}"]`;
        const tarjeta = this.elementRef.nativeElement.querySelector<HTMLElement>(selector);
        tarjeta?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 60);
    });
    this.toastr.info(`${solicitadoPor || 'Servicio'} solicita ubicar la ficha #${ordenId}.`);
    this.temporizadoresLlamadas.set(clave, setTimeout(() => {
      this.fichasLlamadas.update(actuales => {
        const siguientes = new Set(actuales);
        siguientes.delete(clave);
        return siguientes;
      });
      this.temporizadoresLlamadas.delete(clave);
    }, 1900));
  }

  confirmarCorte(item: StockPreparadoKds): void {
    if (item.faltan_preparar < 1 || this.registrandoCorteId()) return;
    const plural = item.faltan_preparar !== 1;
    this.confirmDialog.confirm({
      title: `¿Confirmas que ${plural ? 'ya están cortados' : 'ya está cortado'}?`,
      message: `Vas a marcar como ${plural ? 'cortados' : 'cortado'}: ${item.faltan_preparar} ${item.producto}. ${plural ? 'Estos pescados desaparecerán' : 'Este pescado desaparecerá'} de la lista de pendientes.`,
      confirmText: plural ? 'Sí, ya están cortados' : 'Sí, ya está cortado',
      cancelText: 'Cancelar',
      confirmColor: 'success',
    }).subscribe(confirmado => {
      if (!confirmado) return;
      const estacionId = this.estacionActual()?.id;
      if (!estacionId) return;
      this.registrandoCorteId.set(item.producto_id);
      this.cocinaService.registrarStockPreparado(item.producto_id, item.faltan_preparar, estacionId).subscribe({
        next: respuesta => {
          this.stockPreparado.update(items => items.map(actual => actual.producto_id !== item.producto_id ? actual : {
            ...actual,
            stock_preparado: respuesta.stock_preparado,
            faltan_preparar: respuesta.faltan_preparar,
          }));
          this.registrandoCorteId.set(null);
          this.toastr.success(plural ? 'Pescados marcados como cortados.' : 'Pescado marcado como cortado.');
        },
        error: error => {
          this.registrandoCorteId.set(null);
          this.toastr.warning(error?.error?.message || 'No se pudo registrar el corte.');
        },
      });
    });
  }

  private cargarAlertasPreordenMostradas(): void {
    try {
      const locales = JSON.parse(localStorage.getItem(this.claveAlertasPreorden) ?? '[]');
      const sesionAnterior = JSON.parse(sessionStorage.getItem(this.claveAlertasPreorden) ?? '[]');
      const guardadas = [
        ...(Array.isArray(locales) ? locales : []),
        ...(Array.isArray(sesionAnterior) ? sesionAnterior : []),
      ];
      this.preordenesAlertadas = new Set(guardadas
        .filter((clave): clave is string => typeof clave === 'string')
        // Compatibilidad con la version anterior, que guardaba dos claves para
        // la misma orden: "proxima" y "tarde".
        .map(clave => clave.replace(/:(?:tarde|proxima)$/, '')));
      this.guardarAlertasPreordenMostradas();
    } catch {
      this.preordenesAlertadas.clear();
    }
  }

  private guardarAlertasPreordenMostradas(): void {
    try {
      const guardadas = [...this.preordenesAlertadas].slice(-500);
      this.preordenesAlertadas = new Set(guardadas);
      localStorage.setItem(this.claveAlertasPreorden, JSON.stringify(guardadas));
    } catch {
      // Si el navegador impide guardar localmente, la protección sigue vigente
      // mientras permanezca abierta esta pantalla.
    }
  }

  private reproducirAlertaPreorden(): void {
    this.reproducirTono([784, 1046]);
  }

  private reproducirLlegadaParrilla(): void {
    this.reproducirTono([784, 1046, 1318, 1046], .32);
    if ('vibrate' in navigator) navigator.vibrate([300, 120, 300, 120, 650]);
  }

  private reproducirTono(frecuencias: number[], intensidad = .13): void {
    if (!this.alertasSonorasHabilitadas || this.contextoAlertas?.state !== 'running') return;

    try {
      const contexto = this.contextoAlertas;
      if (!contexto) return;
      const inicio = contexto.currentTime;
      frecuencias.forEach((frecuencia, indice) => {
        const retraso = indice * .18;
        const tono = contexto.createOscillator();
        const volumen = contexto.createGain();
        tono.type = 'sine';
        tono.frequency.value = frecuencia;
        volumen.gain.setValueAtTime(.0001, inicio + retraso);
        volumen.gain.exponentialRampToValueAtTime(intensidad, inicio + retraso + .02);
        volumen.gain.exponentialRampToValueAtTime(.0001, inicio + retraso + .16);
        tono.connect(volumen).connect(contexto.destination);
        tono.start(inicio + retraso);
        tono.stop(inicio + retraso + .15);
      });
    } catch {
      // El aviso visual se mantiene si el equipo no puede reproducir el tono.
    }
  }

  requiereAtencionDeCocina(orden: KdsOrden): boolean {
    return this.estacionActual()?.codigo === 'COCINA'
      && !this.verServidos()
      && orden.estado !== 'cancelado'
      && !this.esPreordenProgramada(orden)
      && orden.detalles.some(detalle => detalle.listo_para_atender === true
        && !detalle.bloqueado && !this.esDetalleCompletado(detalle));
  }

  gruposPorCategoria(orden: KdsOrden): Array<{ categoria: string; grupos: KdsDetalleAgrupado[] }> {
    const grupos = new Map<string, KdsDetalle[]>();
    orden.detalles.filter((detalle) => !!detalle.producto && (this.verServidos()
      ? this.esDetalleCompletado(detalle)
      : !this.esDetalleCompletado(detalle)
    )).forEach((detalle) => {
      const categoria = detalle.producto.categoria?.nombre || 'Sin categoría';
      grupos.set(categoria, [...(grupos.get(categoria) || []), detalle]);
    });
    return [...grupos.entries()].map(([categoria, detalles]) => ({
      categoria,
      grupos: this.agruparDetalles(detalles),
    }));
  }

  detallesCompletados(orden: KdsOrden): KdsDetalle[] {
    return orden.detalles.filter((detalle) => this.esDetalleCompletado(detalle));
  }

  gruposCompletados(orden: KdsOrden): KdsDetalleAgrupado[] {
    return this.agruparDetalles(this.detallesCompletados(orden));
  }

  detallesDelGrupo(grupo: KdsDetalleAgrupado): KdsDetalle[] {
    return grupo.estados.flatMap((estado) => estado.detalles);
  }

  toggleVerServidos(): void {
    this.verServidos.update((activo) => !activo);
  }

  toggleDetallesCompletados(ordenId: number): void {
    this.detallesCompletadosAbiertos.update((estado) => ({
      ...estado,
      [ordenId]: !estado[ordenId],
    }));
  }

  detallesCompletadosAbiertosPara(ordenId: number): boolean {
    return this.detallesCompletadosAbiertos()[ordenId] === true;
  }

  private agruparDetalles(detalles: KdsDetalle[]): KdsDetalleAgrupado[] {
    const grupos = new Map<string, KdsDetalleAgrupado>();
    const mostrarNombreCombinacion = this.estacionActual()?.codigo === 'COCINA';

    for (const detalle of detalles) {
      const opciones = (detalle.opciones ?? [])
        .map(opcion => opcion.modificador_opcion)
        .filter((opcion): opcion is NonNullable<typeof opcion> => !!opcion)
        .sort((a, b) => a.id - b.id);
      const combinacionAjustes = detalle.combinacion_ajustes ?? [];
      const clave = [
        detalle.producto.id,
        Number(detalle.precio_unitario ?? 0).toFixed(2),
        detalle.nota?.trim() ?? '',
        mostrarNombreCombinacion ? (detalle.combinacion_nombre ?? '') : '',
        detalle.combinacion_resumen ?? '',
        combinacionAjustes.map(ajuste => ajuste.nombre).sort().join(','),
        detalle.estacion_id ?? '',
        detalle.incluye_producto ? 'producto' : 'opcion',
        opciones.map(opcion => opcion.id).join(','),
      ].join('|');
      const estado = this.estadoAgrupado(detalle);
      const actual = grupos.get(clave) ?? {
        clave,
        cantidad: 0,
        producto: detalle.producto,
        precioUnitario: Number(detalle.precio_unitario ?? 0),
        nota: detalle.nota,
        combinacionNombre: mostrarNombreCombinacion ? detalle.combinacion_nombre : null,
        combinacionAjustes,
        combinacionResumen: detalle.combinacion_resumen,
        opciones: opciones.map(opcion => ({
          nombre: opcion.nombre,
          modificador: opcion.modificador?.nombre,
          color_fondo: opcion.modificador?.color_fondo,
        })),
        estados: [],
        tieneListos: false,
        todosBloqueados: true,
      };
      const estadoActual = actual.estados.find(item => item.clave === estado.clave);

      if (estadoActual) {
        estadoActual.cantidad += detalle.cantidad;
        estadoActual.detalles.push(detalle);
      } else {
        actual.estados.push({ ...estado, cantidad: detalle.cantidad, detalles: [detalle] });
      }

      actual.cantidad += detalle.cantidad;
      actual.tieneListos ||= detalle.listo_para_atender === true;
      actual.todosBloqueados &&= detalle.bloqueado === true;
      grupos.set(clave, actual);
    }

    return [...grupos.values()];
  }

  formatearPrecio(precio: number | string): string {
    return formatCurrency(Number(precio) || 0);
  }

  opcionesAdicionalesCombinacion(grupo: KdsDetalleAgrupado): Array<{ nombre: string; color_fondo?: string | null }> {
    // Si la combinación mantiene su nombre, los cambios ya se muestran mediante
    // combinacionAjustes. Solo hace falta recuperar opciones no-guarnición cuando
    // un resumen final de guarniciones reemplaza esa presentación.
    if (!grupo.combinacionResumen) return [];
    const agrupadas = new Map<string, { nombre: string; cantidad: number; color_fondo?: string | null }>();
    for (const opcion of grupo.opciones) {
      const modificador = this.normalizar(opcion.modificador ?? '');
      if (modificador === 'guarnicion' || modificador === 'guarniciones') continue;
      const clave = `${opcion.nombre.trim().toLocaleLowerCase()}|${opcion.color_fondo ?? ''}`;
      const actual = agrupadas.get(clave);
      agrupadas.set(clave, {
        nombre: opcion.nombre,
        cantidad: (actual?.cantidad ?? 0) + 1,
        color_fondo: opcion.color_fondo,
      });
    }
    return [...agrupadas.values()].map(opcion => ({
      nombre: opcion.cantidad > 1 ? `${opcion.nombre} ×${opcion.cantidad}` : opcion.nombre,
      color_fondo: opcion.color_fondo,
    }));
  }

  private estadoAgrupado(detalle: KdsDetalle): Omit<KdsDetalleEstadoAgrupado, 'cantidad' | 'detalles'> {
    if (detalle.bloqueado) {
      return { clave: 'bloqueado', etiqueta: 'Bloqueado · esperando Parrilla', bloqueado: true, listoParaAtender: false };
    }
    if (detalle.listo_para_atender) {
      return { clave: 'listo-para-atender', etiqueta: 'Listo para atender', bloqueado: false, listoParaAtender: true };
    }

    const etiquetas: Record<KdsDetalle['estado_cocina'], string> = {
      pendiente: 'Pendiente',
      en_preparacion: 'En preparación',
      listo_para_recoger: 'Listo para recoger',
      recogido: 'Recogido',
      servido: 'Servido',
    };
    return {
      clave: detalle.estado_cocina,
      etiqueta: etiquetas[detalle.estado_cocina],
      bloqueado: false,
      listoParaAtender: false,
    };
  }

  marcarServido(detalle: KdsDetalle, servido: boolean, permitirModoTeclado = false): void {
    if (this.soloLecturaCocina() && !permitirModoTeclado) return;
    const puedeCompletarBloqueadoEnCocina = permitirModoTeclado && this.estacionActual()?.codigo === 'COCINA';
    const puedeRevertirBloqueadoEnCocina = !servido
      && detalle.estado_cocina === 'servido'
      && this.estacionActual()?.codigo === 'COCINA';
    if ((detalle.bloqueado && !puedeCompletarBloqueadoEnCocina && !puedeRevertirBloqueadoEnCocina)
      || this.estaDetalleActualizando(detalle.id)) return;
    const estacionId = this.estacionActual()?.id;
    if (!estacionId) return;
    const orden = this.ordenes().find(item => item.detalles.some(actual => actual.id === detalle.id));
    if (!orden) return;

    const estadoAnterior = detalle.estado_cocina;
    const estadoNuevo = servido ? 'servido' : 'pendiente';
    const actualizacionesOrden = this.actualizacionesLocales.get(orden.id)?.cantidad ?? 0;
    this.actualizacionesLocales.set(orden.id, { cantidad: actualizacionesOrden + 1, fecha: Date.now() });
    this.prepararSalidaOrden(orden, [detalle.id], servido);
    this.establecerEstadoDetalleLocal(orden.id, detalle.id, estadoNuevo);
    this.marcarDetallesActualizando([detalle.id], true);
    this.cocinaService.actualizarEstadoDetalle(detalle.id, estacionId, estadoNuevo).subscribe({
      next: (respuesta) => {
        this.marcarDetallesActualizando([detalle.id], false);
        this.establecerEstadoDetalleLocal(orden.id, detalle.id, estadoNuevo, respuesta.orden_estado);
      },
      error: (error) => {
        const actualizacionLocal = this.actualizacionesLocales.get(orden.id);
        if (actualizacionLocal?.cantidad === 1) this.actualizacionesLocales.delete(orden.id);
        else if (actualizacionLocal) this.actualizacionesLocales.set(orden.id, { ...actualizacionLocal, cantidad: actualizacionLocal.cantidad - 1 });
        this.establecerEstadoDetalleLocal(orden.id, detalle.id, estadoAnterior);
        this.marcarDetallesActualizando([detalle.id], false);
        this.toastr.warning(
          error?.error?.message || 'No se pudo cambiar el estado del producto.'
        );
      },
    });
  }

  estaDetalleActualizando(detalleId: number): boolean {
    return this.detallesActualizando().has(detalleId);
  }

  detallesDeCategoria(grupo: { grupos: KdsDetalleAgrupado[] }): KdsDetalle[] {
    return grupo.grupos.flatMap(producto => this.detallesDelGrupo(producto)).filter(detalle => !detalle.bloqueado);
  }

  detallesMarcablesProducto(grupo: KdsDetalleAgrupado): KdsDetalle[] {
    return this.detallesDelGrupo(grupo).filter(detalle => !detalle.bloqueado);
  }

  puedeMarcarCategoria(grupo: { grupos: KdsDetalleAgrupado[] }): boolean {
    return grupo.grupos.length > 1 && this.detallesDeCategoria(grupo).length > 1;
  }

  todosServidos(detalles: KdsDetalle[]): boolean {
    return detalles.length > 0 && detalles.every(detalle => detalle.estado_cocina === 'servido');
  }

  marcarCategoriaCompleta(orden: KdsOrden, grupo: { categoria: string; grupos: KdsDetalleAgrupado[] }, servido: boolean): void {
    this.marcarServidosMasivo(orden, this.detallesDeCategoria(grupo), servido, `categoria:${orden.id}:${grupo.categoria}`);
  }

  confirmarCategoriaCompleta(orden: KdsOrden, grupo: { categoria: string; grupos: KdsDetalleAgrupado[] }, control: HTMLInputElement): void {
    const servido = control.checked;
    control.checked = !servido;
    const accion = servido ? 'marcar como servidos' : 'volver a pendientes';
    this.confirmDialog.confirm({
      title: `Confirmar toda la categoría ${grupo.categoria}`,
      message: `¿Deseas ${accion} todos los productos de ${grupo.categoria} de la ficha #${orden.numero_orden}?`,
      confirmText: servido ? `Sí, completar ${grupo.categoria}` : `Sí, volver a pendientes`,
      cancelText: 'Cancelar',
      confirmColor: servido ? 'success' : 'warning',
    }).subscribe(confirmado => {
      if (confirmado) this.marcarCategoriaCompleta(orden, grupo, servido);
    });
  }

  marcarProductoCompleto(orden: KdsOrden, grupo: KdsDetalleAgrupado, servido: boolean): void {
    this.marcarServidosMasivo(orden, this.detallesMarcablesProducto(grupo), servido, `producto:${orden.id}:${grupo.clave}`);
  }

  completarFichaConTeclado(orden: KdsOrden): void {
    const detalles = this.detallesMarcablesConTeclado(orden)
      .filter(detalle => !this.estaDetalleActualizando(detalle.id));
    if (!detalles.length) return;
    if (detalles.length === 1) {
      this.marcarServido(detalles[0], true, true);
      return;
    }
    this.marcarServidosMasivo(orden, detalles, true, `teclado:${this.claveOrden(orden)}`, true);
  }

  iniciarConfirmacionRapida(orden = this.objetivoTeclado()): void {
    if (!orden || this.objetivoConfirmacionRapidaId() !== null || this.isLoading() || this.verServidos() || this.operacionMasivaActualizando()) return;
    if (!this.detallesMarcablesConTeclado(orden).length) return;
    this.objetivoConfirmacionRapidaId.set(this.claveOrden(orden));
    this.progresoConfirmacionRapida.set(0);
    const inicio = Date.now();
    if (this.estacionActual()?.codigo === 'PARRILLA' && 'vibrate' in navigator) navigator.vibrate(15);
    this.temporizadorConfirmacionRapida = setInterval(() => {
      const progreso = Math.min(100, ((Date.now() - inicio) / this.duracionConfirmacionRapidaMs) * 100);
      this.progresoConfirmacionRapida.set(progreso);
      if (progreso < 100) return;
      const objetivoId = this.objetivoConfirmacionRapidaId();
      this.limpiarConfirmacionRapida();
      const objetivoActual = this.ordenes().find(item => this.claveOrden(item) === objetivoId) ?? orden;
      if (this.objetivoSeleccionadoId() === objetivoId) this.objetivoSeleccionadoId.set(null);
      if (this.estacionActual()?.codigo === 'PARRILLA' && 'vibrate' in navigator) navigator.vibrate(55);
      this.completarFichaConTeclado(objetivoActual);
    }, 30);
  }

  cancelarConfirmacionRapida(): void {
    if (this.objetivoConfirmacionRapidaId() === null) return;
    this.limpiarConfirmacionRapida();
  }

  seleccionarObjetivoDesdeTarjeta(orden: KdsOrden, event: Event): void {
    const elemento = event.target as Element | null;
    if (elemento?.closest('button, input, label, a, select, textarea, [contenteditable="true"]')) return;
    if (!this.puedeSeleccionarObjetivo(orden)) return;
    this.cancelarConfirmacionRapida();
    const clave = this.claveOrden(orden);
    this.objetivoSeleccionadoId.update(actual => actual === clave ? null : clave);
    this.objetivoSeleccionadoConClick = this.objetivoSeleccionadoId() !== null;
  }

  esFichaSeleccionadaConClick(orden: KdsOrden): boolean {
    return this.objetivoSeleccionadoConClick && this.objetivoSeleccionadoId() === this.claveOrden(orden);
  }

  navegarEntreFichas(teclado: KeyboardEvent): void {
    if (teclado.altKey || teclado.ctrlKey || teclado.metaKey || teclado.shiftKey) return;
    const elementoActivo = teclado.target as HTMLElement | null;
    const etiqueta = elementoActivo?.tagName?.toLowerCase();
    if (elementoActivo?.isContentEditable || ['input', 'textarea', 'select'].includes(etiqueta ?? '')) return;
    if (this.document.querySelector('[aria-modal="true"]') || this.isLoading() || this.verServidos()) return;

    const ordenes = this.ordenesTablero().filter(orden => this.puedeSeleccionarObjetivo(orden));
    if (!ordenes.length) return;
    const tarjetas = Array.from(
      this.elementRef.nativeElement.querySelectorAll<HTMLElement>('.kds-ticket[data-order-key]'),
    );
    const tarjetaPorClave = new Map(tarjetas.map(tarjeta => [tarjeta.dataset['orderKey'], tarjeta]));
    const disponibles = ordenes
      .map(orden => ({ orden, tarjeta: tarjetaPorClave.get(this.claveOrden(orden)) }))
      .filter((item): item is { orden: KdsOrden; tarjeta: HTMLElement } => !!item.tarjeta);
    if (!disponibles.length) return;

    teclado.preventDefault();
    this.cancelarConfirmacionRapida();
    const claveActual = this.objetivoSeleccionadoId() ?? (this.objetivoTeclado() ? this.claveOrden(this.objetivoTeclado()!) : null);
    const actual = disponibles.find(item => this.claveOrden(item.orden) === claveActual);
    if (!actual) {
      this.seleccionarObjetivoNavegacion(disponibles[0]);
      return;
    }

    const rectActual = actual.tarjeta.getBoundingClientRect();
    const centroX = rectActual.left + rectActual.width / 2;
    const centroY = rectActual.top + rectActual.height / 2;
    const direccion = teclado.key;
    const siguiente = disponibles
      .filter(item => item !== actual)
      .map(item => {
        const rect = item.tarjeta.getBoundingClientRect();
        const dx = rect.left + rect.width / 2 - centroX;
        const dy = rect.top + rect.height / 2 - centroY;
        const valido = direccion === 'ArrowRight' ? dx > 8
          : direccion === 'ArrowLeft' ? dx < -8
            : direccion === 'ArrowDown' ? dy > 8
              : dy < -8;
        const principal = direccion === 'ArrowLeft' || direccion === 'ArrowRight' ? Math.abs(dx) : Math.abs(dy);
        const perpendicular = direccion === 'ArrowLeft' || direccion === 'ArrowRight' ? Math.abs(dy) : Math.abs(dx);
        return { ...item, valido, distancia: principal + perpendicular * 2.5 };
      })
      .filter(item => item.valido)
      .sort((a, b) => a.distancia - b.distancia)[0];

    if (siguiente) this.seleccionarObjetivoNavegacion(siguiente);
  }

  puedeSeleccionarObjetivo(orden: KdsOrden): boolean {
    return !this.verServidos() && this.detallesMarcablesConTeclado(orden).length > 0;
  }

  private limpiarConfirmacionRapida(): void {
    if (this.temporizadorConfirmacionRapida) clearInterval(this.temporizadorConfirmacionRapida);
    this.temporizadorConfirmacionRapida = undefined;
    this.objetivoConfirmacionRapidaId.set(null);
    this.progresoConfirmacionRapida.set(0);
  }

  private seleccionarObjetivoNavegacion(item: { orden: KdsOrden; tarjeta: HTMLElement }): void {
    this.objetivoSeleccionadoConClick = false;
    this.objetivoSeleccionadoId.set(this.claveOrden(item.orden));
    item.tarjeta.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
  }

  private detallesMarcablesConTeclado(orden: KdsOrden): KdsDetalle[] {
    if (orden.estado === 'cancelado' || this.esPreordenProgramada(orden)) return [];
    const incluirBloqueados = this.estacionActual()?.codigo === 'COCINA';
    const pendientes = orden.detalles.filter(detalle => detalle.estado_cocina !== 'servido'
      && (incluirBloqueados || !detalle.bloqueado));
    const salidasInmediatas = pendientes.filter(detalle => esProductoSalidaInmediata(
      detalle.producto?.categoria?.nombre,
      detalle.producto?.nombre,
    ));
    return salidasInmediatas.length ? salidasInmediatas : pendientes;
  }

  private marcarServidosMasivo(orden: KdsOrden, detalles: KdsDetalle[], servido: boolean, clave: string, permitirModoTeclado = false): void {
    if (this.soloLecturaCocina() && !permitirModoTeclado) return;
    const estacionId = this.estacionActual()?.id;
    const disponibles = detalles.filter(detalle => !this.estaDetalleActualizando(detalle.id));
    if (!estacionId || disponibles.length < 2 || this.operacionMasivaActualizando()) return;

    const ids = disponibles.map(detalle => detalle.id);
    const estadosAnteriores = new Map(disponibles.map(detalle => [detalle.id, detalle.estado_cocina]));
    const estadoNuevo: KdsDetalle['estado_cocina'] = servido ? 'servido' : 'pendiente';
    const actualizacionesOrden = this.actualizacionesLocales.get(orden.id)?.cantidad ?? 0;
    this.actualizacionesLocales.set(orden.id, { cantidad: actualizacionesOrden + 1, fecha: Date.now() });
    this.operacionMasivaActualizando.set(clave);
    this.marcarDetallesActualizando(ids, true);
    this.prepararSalidaOrden(orden, ids, servido);
    this.establecerEstadosDetallesLocales(orden.id, ids, estadoNuevo);

    this.cocinaService.actualizarEstadoDetalles(ids, estacionId, servido ? 'servido' : 'pendiente').subscribe({
      next: respuesta => {
        const estadoOrden = respuesta.ordenes.find(item => item.orden_id === orden.id)?.orden_estado;
        this.establecerEstadosDetallesLocales(orden.id, ids, estadoNuevo, estadoOrden);
        this.marcarDetallesActualizando(ids, false);
        this.operacionMasivaActualizando.set(null);
      },
      error: error => {
        const actualizacionLocal = this.actualizacionesLocales.get(orden.id);
        if (actualizacionLocal?.cantidad === 1) this.actualizacionesLocales.delete(orden.id);
        else if (actualizacionLocal) this.actualizacionesLocales.set(orden.id, { ...actualizacionLocal, cantidad: actualizacionLocal.cantidad - 1 });
        this.ordenes.update(ordenes => ordenes.map(item => item.id !== orden.id ? item : {
          ...item,
          detalles: item.detalles.map(detalle => estadosAnteriores.has(detalle.id)
            ? { ...detalle, estado_cocina: estadosAnteriores.get(detalle.id)! }
            : detalle),
        }));
        this.marcarDetallesActualizando(ids, false);
        this.operacionMasivaActualizando.set(null);
        this.toastr.warning(error?.error?.message || 'No se pudieron actualizar todas las unidades.');
      },
    });
  }

  private marcarDetallesActualizando(ids: number[], activo: boolean): void {
    if (activo) ids.forEach(id => this.detallesProtegidosEnConsulta?.add(id));
    this.detallesActualizando.update(actuales => {
      const siguientes = new Set(actuales);
      ids.forEach(id => activo ? siguientes.add(id) : siguientes.delete(id));
      return siguientes;
    });
  }

  private prepararSalidaOrden(orden: KdsOrden, detalleIds: number[], servido: boolean): void {
    if (!servido || this.verServidos()) return;
    const ids = new Set(detalleIds);
    const quedaraCompleta = orden.detalles.every(detalle => this.esDetalleCompletado(detalle) || ids.has(detalle.id));
    if (quedaraCompleta) this.animarSalidaOrden(orden);
  }

  private animarSalidaOrden(orden: KdsOrden, tablero = this.ordenesTablero()): void {
    const clave = this.claveOrden(orden);
    if (this.idsOrdenesSaliendo().has(clave)) return;
    if (!this.ordenesSaliendo().length) this.tableroDuranteSalida.set(tablero);
    this.ordenesSaliendo.update(actuales => [...actuales, orden]);
    if (this.estacionActual()?.codigo !== 'PARRILLA') this.reproducirTono([660, 880, 1175], .32);
    const temporizador = setTimeout(() => {
      this.ordenesSaliendo.update(actuales => actuales.filter(item => this.claveOrden(item) !== clave));
      if (!this.ordenesSaliendo().length) this.tableroDuranteSalida.set([]);
      this.temporizadoresSalida.delete(temporizador);
    }, 440);
    this.temporizadoresSalida.add(temporizador);
  }

  private establecerEstadoDetalleLocal(
    ordenId: number,
    detalleId: number,
    estado: KdsDetalle['estado_cocina'],
    estadoOrden?: string,
  ): void {
    this.ordenes.update(ordenes => ordenes.map(orden => orden.id !== ordenId ? orden : {
      ...orden,
      estado: estadoOrden ?? orden.estado,
      detalles: orden.detalles.map(detalle => detalle.id === detalleId
        ? { ...detalle, estado_cocina: estado }
        : detalle),
    }));
  }

  private establecerEstadosDetallesLocales(
    ordenId: number,
    detalleIds: number[],
    estado: KdsDetalle['estado_cocina'],
    estadoOrden?: string,
  ): void {
    const ids = new Set(detalleIds);
    this.ordenes.update(ordenes => ordenes.map(orden => orden.id !== ordenId ? orden : {
      ...orden,
      estado: estadoOrden ?? orden.estado,
      detalles: orden.detalles.map(detalle => ids.has(detalle.id) ? { ...detalle, estado_cocina: estado } : detalle),
    }));
  }

  private esDetalleCompletado(detalle: KdsDetalle): boolean {
    return detalle.estado_cocina === 'servido';
  }

  /**
   * Integra una orden recibida por Reverb sin volver a consultar el tablero.
   * Si todos sus productos ya fueron servidos, se elimina del KDS.
   */
  private insertarOActualizarOrden(orden: KdsOrden, cambios: KdsCambioOrden[] = []): void {
    const ordenFiltrada = this.filtrarOrdenPorEstacion(orden);
    this.ordenes.update((ordenes) => {
      const anterior = ordenes.find((item) => item.id === ordenFiltrada.id);
      const sinOrdenActual = ordenes.filter((item) => item.id !== ordenFiltrada.id);

      if (!this.debeMostrarseEnKds(ordenFiltrada)) {
        console.log('Orden eliminada del KDS:', ordenFiltrada.id);
        return sinOrdenActual;
      }

      const ordenConCambios: KdsOrden = {
        ...ordenFiltrada,
        cambios_recientes: cambios.length > 0 ? cambios : anterior?.cambios_recientes || [],
      };

      return [...sinOrdenActual, ordenConCambios].sort(compararLlegadaKds);
    });
  }

  /** Actualiza solo el detalle confirmado por la API, sin recargar la lista completa. */
  private actualizarDetalleLocal(respuesta: ActualizacionEstadoCocinaResponse): void {
    this.ordenes.update((ordenes) => {
      return ordenes
        .map((orden) => {
          if (orden.id !== respuesta.orden_id) {
            return orden;
          }

          return {
            ...orden,
            estado: respuesta.orden_estado,
            detalles: orden.detalles.map((detalle) => {
              return detalle.id === respuesta.detalle.id ? respuesta.detalle : detalle;
            }),
          };
        })
        .filter((orden) => this.tieneDetallesParaKds(orden));
    });
  }

  private tieneDetallesPendientes(orden: KdsOrden): boolean {
    return orden.detalles.some((detalle) => detalle.estado_cocina === 'pendiente');
  }

  private tieneDetallesParaKds(orden: KdsOrden): boolean {
    return orden.detalles.some((detalle) =>
      ['pendiente', 'en_preparacion', 'listo_para_recoger', 'servido'].includes(detalle.estado_cocina)
    );
  }

  private debeMostrarseEnKds(orden: KdsOrden): boolean {
    if (!this.esDeFechaSeleccionada(orden)) {
      console.log('Orden ignorada por fecha:', orden.id, orden.created_at);
      return false;
    }

    const cuentaDetalles = orden.detalles.length > 0;
    const pendientes = this.tieneDetallesParaKds(orden);
    const tieneEstacionAsignada = this.estacionId() !== null;

    if (tieneEstacionAsignada) {
      return cuentaDetalles && (pendientes || orden.estado === 'cancelado');
    }

    return orden.estado === 'cancelado' || (['pendiente', 'preparando', 'listo'].includes(orden.estado) && pendientes);
  }

  aceptarCambios(ordenId: number): void {
    const temporizador = this.temporizadoresCambios.get(ordenId);
    if (temporizador) clearTimeout(temporizador);
    this.temporizadoresCambios.delete(ordenId);
    this.ordenes.update((ordenes) => ordenes.map((orden) => {
      return orden.id === ordenId ? { ...orden, cambios_recientes: [] } : orden;
    }));
  }

  private programarOcultarCambios(ordenId: number): void {
    const anterior = this.temporizadoresCambios.get(ordenId);
    if (anterior) clearTimeout(anterior);
    this.temporizadoresCambios.set(ordenId, setTimeout(() => {
      this.temporizadoresCambios.delete(ordenId);
      this.ordenes.update(ordenes => ordenes.map(orden => orden.id === ordenId
        ? { ...orden, cambios_recientes: [] }
        : orden));
    }, 7000));
  }

  aceptarCancelacion(ordenId: number): void {
    const estacionId = this.estacionActual()?.id ?? this.estacionId();
    if (estacionId) {
      this.cancelacionesAceptadas.set(`${estacionId}:${ordenId}`, Date.now());
      this.guardarCancelacionesAceptadas();
    }
    this.ordenes.update((ordenes) => ordenes.filter((orden) => orden.id !== ordenId));
  }

  private cancelacionFueAceptada(orden: KdsOrden, estacionId: number): boolean {
    return orden.estado === 'cancelado' && this.cancelacionesAceptadas.has(`${estacionId}:${orden.id}`);
  }

  private cargarCancelacionesAceptadas(): void {
    try {
      const guardadas = JSON.parse(localStorage.getItem(this.claveCancelacionesAceptadas) || '{}') as Record<string, number>;
      const limite = Date.now() - 30 * 24 * 60 * 60 * 1000;
      this.cancelacionesAceptadas = new Map(Object.entries(guardadas)
        .filter(([, fecha]) => Number(fecha) >= limite)
        .map(([clave, fecha]) => [clave, Number(fecha)]));
      this.guardarCancelacionesAceptadas();
    } catch {
      this.cancelacionesAceptadas = new Map();
    }
  }

  private guardarCancelacionesAceptadas(): void {
    try {
      localStorage.setItem(this.claveCancelacionesAceptadas, JSON.stringify(Object.fromEntries(this.cancelacionesAceptadas)));
    } catch {
      // La aceptación se conserva en memoria aunque el navegador bloquee el almacenamiento.
    }
  }

  tieneCambiosRecientes(orden: KdsOrden): boolean {
    return (orden.cambios_recientes?.length || 0) > 0;
  }

  nombreProductoCambio(cambio: KdsCambioOrden): string {
    return cambio.producto?.nombre
      || cambio.datos_nuevo?.producto_nombre
      || cambio.datos_anterior?.producto_nombre
      || 'Producto';
  }

  etiquetaCambio(cambio: KdsCambioOrden): string {
    const anterior = cambio.cantidad_anterior ?? cambio.datos_anterior?.cantidad ?? 0;
    const nueva = cambio.cantidad_nueva ?? cambio.datos_nuevo?.cantidad ?? 0;
    const producto = this.nombreProductoCambio(cambio);

    if (cambio.tipo_cambio === 'detalle_agregado') return `Producto agregado: ${producto} × ${nueva}`;
    if (cambio.tipo_cambio === 'detalle_eliminado') return `Producto eliminado: ${producto} × ${anterior}`;
    if (cambio.tipo_cambio === 'orden_cancelada') return 'La orden fue cancelada';
    if (cambio.tipo_cambio === 'estado_cambiado') return 'El estado de la orden fue actualizado';
    if (cambio.tipo_cambio === 'detalle_modificado') {
      const anteriores = cambio.datos_anterior?.modificadores || [];
      const nuevos = cambio.datos_nuevo?.modificadores || [];
      if (anteriores.join('|') !== nuevos.join('|')) {
        return `${producto}: modificadores cambiados${nuevos.length ? ' · ' + nuevos.join(', ') : ' · sin modificadores'}`;
      }
      if ((cambio.datos_anterior?.nota || '') !== (cambio.datos_nuevo?.nota || '')) return `${producto}: nota modificada`;
      return `${producto}: modificado`;
    }
    if (nueva > anterior) return `${producto}: cantidad aumentó de ${anterior} a ${nueva}`;
    if (nueva < anterior) return `${producto}: cantidad disminuyó de ${anterior} a ${nueva}`;
    return `${producto}: detalle actualizado`;
  }

  claseCambio(cambio: KdsCambioOrden): string {
    if (cambio.tipo_cambio === 'detalle_agregado') return 'change--added';
    if (cambio.tipo_cambio === 'detalle_eliminado' || cambio.tipo_cambio === 'orden_cancelada') return 'change--removed';
    if (cambio.tipo_cambio === 'detalle_modificado') return 'change--modified';
    const anterior = cambio.cantidad_anterior ?? cambio.datos_anterior?.cantidad ?? 0;
    const nueva = cambio.cantidad_nueva ?? cambio.datos_nuevo?.cantidad ?? 0;
    return nueva > anterior ? 'change--increased' : 'change--reduced';
  }

  private filtrarOrdenPorEstacion(orden: KdsOrden): KdsOrden {
    const estacionId = this.estacionId();
    if (estacionId === null) {
      return orden;
    }

    // Comparar tipos y valores en una muestra para depuración
    const muestra = (orden.detalles || []).slice(0, 3).map(d => ({
      detalle_id: d.id,
      detalle_estacion_id: d.estacion_id,
      tipo_detalle_estacion_id: typeof d.estacion_id,
      estacionId_value: estacionId,
      tipo_estacionId: typeof estacionId,
      strict_equal: d.estacion_id === estacionId,
      loose_equal: d.estacion_id == estacionId,
    }));
    console.log('filtrarOrdenPorEstacion debug', { orden_id: orden.id, muestra });

    return {
      ...orden,
      detalles: orden.detalles.filter((detalle) => detalle.estacion_id === estacionId),
    };
  }

  private esDeFechaSeleccionada(orden: KdsOrden): boolean {
    const fechaOperativa = orden.tipo_flujo === 'preorden' && orden.estado_preorden === 'activada'
      ? (orden.fecha_orden || orden.created_at)
      : orden.created_at;
    if (!fechaOperativa) return false;

    // Una preorden pertenece al día en que fue activada, no al día en que
    // se creó inicialmente como programada.
    const fechaOrdenLocal = new Date(fechaOperativa);
    
    // 2. Formatear en estructura YYYY-MM-DD usando los métodos locales
    const anio = fechaOrdenLocal.getFullYear();
    const mes = String(fechaOrdenLocal.getMonth() + 1).padStart(2, '0');
    const dia = String(fechaOrdenLocal.getDate()).padStart(2, '0');
    
    const fechaOrdenFormateada = `${anio}-${mes}-${dia}`;

    // 3. Comparar ambos strings en base a la hora local
    return fechaOrdenFormateada === this.fechaSeleccionada();
  }

  tiempoTranscurrido(orden: KdsOrden): string {
    const fecha = new Date(orden.fecha_orden || orden.created_at);
    const minutos = Math.max(0, Math.floor((Date.now() - fecha.getTime()) / 60000));
    if (minutos < 1) return 'Ahora';
    if (minutos < 60) return `${minutos} min`;

    const horas = Math.floor(minutos / 60);
    const minutosRestantes = minutos % 60;
    return minutosRestantes ? `${horas}h ${minutosRestantes}m` : `${horas}h`;
  }

  esUrgente(orden: KdsOrden): boolean {
    const fecha = new Date(orden.fecha_orden || orden.created_at);
    return Date.now() - fecha.getTime() >= 15 * 60 * 1000;
  }

  etiquetaTipoOrden(orden: KdsOrden): string {
    return orden.tipo_orden === 'dine-in' ? `Mesa ${orden.mesa?.numero || '—'}` : orden.tipo_orden === 'delivery' ? 'Delivery' : 'Para llevar';
  }

  esPreordenProgramada(orden: KdsOrden): boolean {
    return orden.tipo_flujo === 'preorden' && orden.estado_preorden === 'programada';
  }

  etiquetaBloqueo(orden: KdsOrden): string {
    if (this.esPreordenProgramada(orden)) return orden.preorden_cliente_no_llego ? 'CLIENTE NO LLEGÓ' : 'Esperando cliente';
    return 'Espera Parrilla';
  }

  avisoPreorden(orden: KdsOrden): string | null {
    if (this.esPreordenProgramada(orden)) {
      return orden.preorden_cliente_no_llego ? 'CLIENTE NO LLEGÓ' : 'ESPERANDO CLIENTE';
    }
    if (orden.tipo_flujo === 'preorden' && orden.tipo_orden === 'delivery' && orden.fecha_programada) {
      const programada = new Date(orden.fecha_programada);
      if (Date.now() >= programada.getTime()) return 'YA HAY QUE LLEVAR';
      return `LLEVAR A LAS ${programada.toLocaleTimeString('es-BO', { hour: '2-digit', minute: '2-digit' })}`;
    }
    return null;
  }

  private normalizar(valor: string): string {
    return valor.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }

  private readonly syncFullscreenState = (): void => {
    this.isFullscreen.set(!!this.document.fullscreenElement);
  };

  private fechaDeHoy(): string {
    const hoy = new Date();
    return `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`;
  }

}

export function conservarPosicionesSalida(base: KdsOrden[], congelado: KdsOrden[], saliendo: KdsOrden[]): KdsOrden[] {
  const clave = (orden: KdsOrden) => orden.ficha_clave ?? String(orden.id);
  const ids = new Set(congelado.map(clave));
  return [
    ...congelado.map(orden => saliendo.find(item => clave(item) === clave(orden))
      ?? base.find(item => clave(item) === clave(orden)) ?? orden),
    ...base.filter(orden => !ids.has(clave(orden))),
  ];
}

// Una ficha ausente en la respuesta parcial ya no pertenece a este tablero.
export function fusionarPedidosKds(actuales: KdsOrden[], recibidas: KdsOrden[], ids?: number[], programadas = false): KdsOrden[] {
  if (!ids) return recibidas;
  const reemplazadas = new Set(ids);
  return [...actuales.filter(orden => !reemplazadas.has(orden.id)), ...recibidas].sort((a, b) => {
    if (programadas) return (a.fecha_programada || '').localeCompare(b.fecha_programada || '') || a.id - b.id;
    return compararLlegadaKds(a, b);
  });
}
