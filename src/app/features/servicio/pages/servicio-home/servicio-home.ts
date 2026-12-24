import { PestanaServicioMovil, ServiceMobileNav, VistaServicioMovil, vistaServicioMovil } from '../../components/service-mobile-nav/service-mobile-nav';
import { ServiceOrderDraftBanner } from '../../components/service-order-draft/service-order-draft-banner';
import { ServiceOrderDraft } from '../../services/service-order-draft';
import { EntregaSostenida } from './entrega-sostenida';
import { DeliveryBoard } from '../../components/delivery-board/delivery-board';
import { DeliveryLocal } from '../../services/delivery-local';
import { ServiceTicketChanges } from '../../components/service-ticket-changes/service-ticket-changes';
import { ServiceStationQueue } from '../../components/service-station-queue/service-station-queue';
import type { ServicioColaEstacion, ServicioPreparacion } from '../../services/servicio-service';
import { ServiceFortressFrame } from '../../components/service-fortress-frame/service-fortress-frame';
import { nivelVisualLogro } from '../../components/service-achievements/service-achievement-appearance';
import { ServiceAchievements } from '../../components/service-achievements/service-achievements';
import type { ServicioLogrosResumen } from '../../services/servicio-service';
import { ServiceProductImage } from '../../components/service-product-image/service-product-image';
import { connectivityFailure } from '../../../../core/services/connection-state';
import { MesasModalComponent } from '../../../pos/components/mesas-modal/mesas-modal';
import { Mesa } from '../../../pos/services/pos-service';
import { CommonModule } from '@angular/common';
import { afterRenderEffect, Component, computed, effect, inject, untracked, ElementRef, HostListener, OnDestroy, OnInit, signal, viewChild } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Subject, Subscription, debounceTime, distinctUntilChanged, firstValueFrom } from 'rxjs';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ToastrService } from 'ngx-toastr';
import { AuthService } from '../../../../core/services/auth-service';
import { ReverbService } from '../../../../core/services/reverb-service';
import { ServicioAyuda, AutorizadorCancelacion, OrdenServicioDetalle, OrdenServicioResumen, ServicioDetalle, ServicioFicha, ServicioService, ServicioSesion, ServicioTablero, SolicitudPreorden } from '../../services/servicio-service';
import { Button } from '../../../../shared/components/button/button';
import { InputForm } from '../../../../shared/components/input-form/input-form';
import { Modal } from '../../../../shared/components/modal/modal';
import { Producto, ModificadorEstructurado, ModificadorOpcion } from '../../../../core/models/producto';
import { ThemeService } from '../../../../core/services/theme-service';
import { Icon } from '../../../../shared/components/icon/icon';
import { formatCurrency } from '../../../../core/config/currency.config';
import { ConfirmDialogService } from '../../../../shared/services/confirm-dialog-service';
import { LocationMap, MapLocation } from '../../../../shared/components/location-map/location-map';
import { ConfiguracionService } from '../../../../core/services/configuracion-service';
import { modifierColorStyle } from '../../../../core/utils/modifier-color';
import { SwPush } from '@angular/service-worker';
import { esProductoSalidaInmediata } from '../../../../core/utils/assistant-priority';

export function preordenLlegadaVencida(ficha: ServicioFicha, ahora: number): boolean {
  const hora = new Date(ficha.fecha_programada || '').getTime();
  return ficha.tipo_orden !== 'delivery' && ficha.estado_preorden === 'programada' && ficha.estado !== 'cancelado' && Number.isFinite(hora) && hora <= ahora;
}

interface Mesero { id: number; name: string; }
interface GrupoDetalleServicio {
  imagenUrl?: string | null;
  clave: string;
  categoria: string;
  categoriaId?: number | null;
  inicioCategoria?: boolean;
  cantidad: number;
  producto: string;
  precioUnitario: number;
  opciones: string[];
  opcionesEstilo: { nombre: string; color_fondo?: string | null }[];
  nota?: string | null;
  listo: boolean;
  detalles: ServicioFicha['detalles'];
}

export type AccionAsistenteServicio = 'entregar' | 'cubiertos' | 'tomar' | 'esperar';

export interface TareaAsistenteServicio {
  ficha: ServicioFicha;
  accion: AccionAsistenteServicio;
  titulo: string;
  motivo: string;
  prioridad: number;
  puntaje: number;
}

export interface OfertaAsistenteMesero {
  ficha: ServicioFicha;
  tipo: 'asignacion' | 'apoyo' | 'apoyo_reservado' | 'salida_inmediata' | 'salida_reservada';
  detalle?: ServicioDetalle;
}

function destinoVisualFicha(ficha: ServicioFicha): 'mesa' | 'llevar' | 'delivery' | null {
  if (ficha.destino_entrega) return ficha.destino_entrega;
  if (ficha.tipo_orden === 'dine-in') return 'mesa';
  if (ficha.tipo_orden === 'to-go') return 'llevar';
  if (ficha.tipo_orden === 'delivery') return 'delivery';
  return null;
}

function esFichaDeMesa(ficha: ServicioFicha): boolean {
  return destinoVisualFicha(ficha) === 'mesa';
}

function faltanCubiertos(ficha: ServicioFicha): boolean {
  return esFichaDeMesa(ficha) && !ficha.cubiertos_entregados;
}

function textoProductoServicio(detalle: ServicioDetalle): string {
  return `${detalle.categoria || ''} ${detalle.categoria_directa || ''} ${detalle.producto || ''}`
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function esSopaServicio(detalle: ServicioDetalle): boolean {
  return /\bsopas?\b/.test(textoProductoServicio(detalle));
}

/** Estimate tableware per ordered serving, never per side or chicken piece. */
export function estimarUtensiliosServicio(ficha: ServicioFicha): { cubiertos: number; cucharas: number; vasos: number } {
  let cubiertos = 0;
  let cucharas = 0;
  if (esFichaDeMesa(ficha) && ficha.estado !== 'cancelado') {
    for (const detalle of ficha.detalles) {
      if (detalle.destino_entrega && detalle.destino_entrega !== 'mesa') continue;
      const cantidad = Number(detalle.cantidad);
      if (!Number.isFinite(cantidad) || cantidad <= 0) continue;
      const porciones = Math.ceil(cantidad);
      if (esSopaServicio(detalle)) {
        cucharas += porciones;
        continue;
      }

      const categoria = `${detalle.categoria ?? ''} ${detalle.categoria_directa ?? ''}`
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      // Platillos is the parent category supplied by ServicioController.
      // Extras and drinks are not additional diners, even if ordered separately.
      if (/\b(extras?|guarnicion(es)?|acompanamientos?|bebidas?)\b/.test(categoria)
        || esProductoSalidaInmediata(categoria, '')) continue;
      if (/\b(platillos?|platos?|pescados?|pollos?|fideos?)\b/.test(categoria)
        || ((!categoria.trim() || categoria.trim() === 'sin categoria')
          && /\b(pescados?|pollos?|pacu|fideos?)\b/.test(textoProductoServicio(detalle)))) {
        cubiertos += porciones;
      }
    }
  }
  return { cubiertos, cucharas, vasos: cubiertos + cucharas };
}

export function construirColaAsistenteServicio(
  misFichas: ServicioFicha[],
  disponibles: ServicioFicha[],
): TareaAsistenteServicio[] {
  const vigentes = (fichas: ServicioFicha[]) => fichas.filter(ficha => ficha.estado !== 'cancelado'
    && ficha.estado !== 'entregado'
    && !ficha.bloqueada
    && !(ficha.tipo_flujo === 'preorden' && ficha.estado_preorden !== 'activada'));
  const extras = (ficha: ServicioFicha) => {
    const espera = Math.max(0, Number(ficha.tiempo_espera_minutos || 0));
    const preorden = ficha.tipo_flujo === 'preorden' && ficha.estado_preorden === 'activada' ? 110 : 0;
    const avanzada = ficha.detalles.some(detalle => !!detalle.servido
      && !esProductoSalidaInmediata(detalle.categoria, detalle.producto)) ? 30 : 0;
    return { espera, puntos: espera * 2 + preorden + avanzada };
  };
  const propias = vigentes(misFichas).flatMap<TareaAsistenteServicio>(ficha => {
    const { puntos } = extras(ficha);
    if (ficha.todo_listo && !faltanCubiertos(ficha) && !ficha.detalles.some(detalle => !!detalle.llevando_por_id)) {
      const motivo = esFichaDeMesa(ficha) ? 'Todos los productos y cubiertos están listos.' : 'Todos los productos están listos.';
      return [{ ficha, accion: 'entregar', titulo: 'LLEVAR PEDIDO COMPLETO', motivo, prioridad: 1, puntaje: puntos + 100 }];
    }
    if (ficha.todo_listo && faltanCubiertos(ficha)) {
      return [{ ficha, accion: 'cubiertos', titulo: 'Llevar cubiertos', motivo: 'La comida está lista; faltan los cubiertos para entregar.', prioridad: 2, puntaje: puntos + 100 }];
    }
    return [{
      ficha,
      accion: 'esperar',
      titulo: 'PRÓXIMA A SERVIR',
      motivo: 'Es una de las próximas fichas del mesero, pero el pedido principal todavía no está completo.',
      prioridad: 6,
      puntaje: puntos,
    }];
  });
  const comunes = vigentes(disponibles).map<TareaAsistenteServicio>(ficha => {
    const { puntos } = extras(ficha);
    return {
      ficha,
      accion: 'tomar',
      titulo: ficha.todo_listo ? 'TOMAR · PEDIDO COMPLETO' : 'Tomar ficha',
      motivo: ficha.todo_listo
        ? 'La ficha está lista y todavía no tiene mesero.'
        : 'Es una ficha disponible que necesita responsable.',
      prioridad: ficha.todo_listo ? 4 : 5,
      puntaje: puntos + (ficha.todo_listo ? 100 : 0),
    };
  });
  return [...propias, ...comunes].sort((a, b) => {
    return b.puntaje - a.puntaje
      || Number(b.ficha.tiempo_espera_minutos || 0) - Number(a.ficha.tiempo_espera_minutos || 0)
      || a.prioridad - b.prioridad
      || a.ficha.numero_orden - b.ficha.numero_orden;
  });
}

export function seleccionarOfertaAsistenteMesero(
  misFichas: ServicioFicha[],
  disponibles: ServicioFicha[],
  todasFichas: ServicioFicha[],
  meseroId: number,
  ofertasPasadas: Record<string, number>,
  ahora = Date.now(),
): OfertaAsistenteMesero | null {
  const vigente = (ficha: ServicioFicha) => ficha.estado !== 'cancelado' && ficha.estado !== 'entregado'
    && !ficha.bloqueada && !(ficha.tipo_flujo === 'preorden' && ficha.estado_preorden !== 'activada');
  const omitida = (ficha: ServicioFicha) => (ofertasPasadas[`${meseroId}:ficha:${ficha.id}`]
    ?? ofertasPasadas[`${meseroId}:${ficha.id}`] ?? 0) > ahora;
  const detalleOmitido = (detalle: ServicioDetalle) => (ofertasPasadas[`${meseroId}:inmediata:${detalle.id}`] ?? 0) > ahora;
  const fichasGlobales = todasFichas.filter(vigente);
  for (const ficha of fichasGlobales) {
    const detalle = ficha.tipo_orden === 'dine-in' ? ficha.detalles.find(item => !item.servido && item.llevando_por_id === meseroId
      && esProductoSalidaInmediata(item.categoria, item.producto))
      : undefined;
    if (detalle) return { ficha, detalle, tipo: 'salida_reservada' };
  }
  const apoyoReservado = disponibles.find(ficha => ficha.apoyo_por_id === meseroId);
  if (apoyoReservado) return { ficha: apoyoReservado, tipo: 'apoyo_reservado' };
  if ((ofertasPasadas[`${meseroId}:pausa`] ?? 0) > ahora) return null;
  for (const ficha of fichasGlobales) {
    const detalle = ficha.tipo_orden === 'dine-in' ? ficha.detalles.find(item => !item.servido && !item.llevando_por_id && !detalleOmitido(item)
      && esProductoSalidaInmediata(item.categoria, item.producto))
      : undefined;
    if (detalle) return { ficha, detalle, tipo: 'salida_inmediata' };
  }
  if (misFichas.length >= 2) {
    const tieneTrabajoPropioUrgente = misFichas.some(ficha => ficha.todo_listo || (ficha.tipo_orden === 'dine-in' && ficha.detalles.some(detalle =>
      !detalle.servido && !detalle.llevando_por_id && esProductoSalidaInmediata(detalle.categoria, detalle.producto))));
    if (tieneTrabajoPropioUrgente) return null;
    const apoyo = disponibles.find(ficha => ficha.todo_listo && !ficha.apoyo_por_id && !omitida(ficha));
    return apoyo ? { ficha: apoyo, tipo: 'apoyo' } : null;
  }
  const tarea = construirColaAsistenteServicio(misFichas, disponibles).find(item => item.accion === 'tomar'
    && !item.ficha.apoyo_por_id && !omitida(item.ficha));
  return tarea ? { ficha: tarea.ficha, tipo: 'asignacion' } : null;
}

@Component({
  selector: 'app-servicio-home',
  imports: [ServiceMobileNav, ServiceOrderDraftBanner, EntregaSostenida, DeliveryBoard, ServiceTicketChanges, ServiceStationQueue,ServiceFortressFrame, ServiceAchievements, ServiceProductImage,RouterLink, CommonModule, ReactiveFormsModule, Button, InputForm, Modal, Icon, LocationMap, MesasModalComponent],
  templateUrl: './servicio-home.html',
  styleUrls: ['./servicio-home.css', './servicio-theme.css', './servicio-assistant.css', './servicio-tickets-redesign.css', './servicio-minimal.css', './servicio-header-modern.css', './servicio-ticket-modern.css', './servicio-preordenes.css', './servicio-dark-palette.css', './servicio-actions-modern.css', './servicio-text-size.css', './servicio-product-images.css', './servicio-fortress.css', './servicio-station-queue.css', './servicio-performance.css', './servicio-ayudar.css', './servicio-preparacion.css', './servicio-panel-ficha.css', './servicio-mobile-nav.css', './servicio-modo-rapido.css']
})
export class ServicioHome implements OnInit, OnDestroy {
  private readonly deliveryLocal = inject(DeliveryLocal);
  private readonly borradores = inject(ServiceOrderDraft);
  private abrirDeliveryAlCargar = false;
  readonly tableroDeliveryHabilitado = signal(false);
  readonly viendoTableroDelivery = signal(false);
  readonly menuMasServicioAbierto = signal(false);
  readonly viendoPerfilMovil = signal(false);
  private readonly tableroDeliveryMovil = viewChild<DeliveryBoard>('tableroDeliveryMovil');
  protected readonly seccionServicioPorEnfocar = signal<'delivery' | 'fichas' | 'perfil' | null>(null);
  readonly navegacionServicioMovilBloqueada = computed(() => {
    const delivery = this.tableroDeliveryMovil();
    return this.confirmarCierre() || this.procesando() === 'cerrar'
      || !!(delivery?.cobro() || delivery?.procesandoPago() || delivery?.cobroOffline());
  });
  readonly vistaMovilActiva = computed<VistaServicioMovil>(() => {
    if (this.viendoPerfilMovil()) return 'perfil';
    if (this.viendoTableroDelivery() && this.tableroDeliveryHabilitado() && this.sesionSeleccionada()) return 'delivery';
    if (this.viendoAyuda()) return 'ayuda';
    if (this.viendoTodas()) return 'todas';
    if (this.viendoEntregadas()) return 'entregadas';
    return 'mis-fichas';
  });
  readonly modifierColorStyle = modifierColorStyle;
  menuUsuarioAbierto = signal(false);
  avatarFallido = signal<string | null>(null);
  usuarioCabecera = computed(() => this.auth.usuarioActual());

  @HostListener('document:click', ['$event'])
  cerrarMenuUsuarioFuera(event: MouseEvent): void {
    const menu = this.elementRef.nativeElement.querySelector('.service-user-menu');
    if (this.menuUsuarioAbierto() && menu && !menu.contains(event.target as Node)) {
      this.menuUsuarioAbierto.set(false);
    }
  }

  @HostListener('document:keydown.escape')
  cerrarMenuUsuarioEscape(): void {
    if (!this.menuUsuarioAbierto()) return;
    this.menuUsuarioAbierto.set(false);
    this.elementRef.nativeElement.querySelector<HTMLButtonElement>('.service-user-trigger')?.focus();
  }

  pantallaCompleta = signal(!!document.fullscreenElement);

  @HostListener('document:fullscreenchange')
  actualizarPantallaCompleta(): void {
    this.pantallaCompleta.set(!!document.fullscreenElement);
  }

  async alternarPantallaCompleta(): Promise<void> {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
      this.actualizarPantallaCompleta();
    } catch {
      this.toastr.warning('No se pudo cambiar a pantalla completa en este navegador.');
    }
  }
  sesiones = signal<ServicioSesion[]>([]);
  sesionSeleccionada = signal<ServicioSesion | null>(null);
  disponibles = signal<ServicioFicha[]>([]);
  colasEstaciones = signal<ServicioColaEstacion[]>([]);
  fichaColaSeleccionada = signal<string | null>(null);
  estacionColaSeleccionada = signal<number | null>(null);
  readonly posicionesCola = computed(() => {
    const map = new Map<string, { estacion: ServicioColaEstacion; posicion: number | null; bloqueada: boolean }[]>();
    for(const estacion of this.colasEstaciones()) for(const fila of [...estacion.pendientes,...estacion.terminadas]) {
      const filas=map.get(fila.ficha_clave) ?? [];
      filas.push({estacion,posicion:fila.posicion,bloqueada:fila.espera_otra_estacion});map.set(fila.ficha_clave,filas);
    }
    return map;
  });
  cerrarColaEstacion(): void {
    this.estacionColaSeleccionada.set(null);
    this.fichaColaSeleccionada.set(null);
  }
  abrirColaEstacion(id: number, ficha?: ServicioFicha): void {
    if(ficha) this.fichaColaSeleccionada.set(this.claveFicha(ficha));
    if(this.estacionColaSeleccionada()===null) this.cargar(false);
    this.estacionColaSeleccionada.set(id);
  }
  private retirarFichaDeColas(ordenId: number, destino?: string | null): void {
    const conservar = (fila: {orden_id:number;destino_entrega:string}) => fila.orden_id!==ordenId || (!!destino && fila.destino_entrega!==destino);
    this.colasEstaciones.update(colas=>colas.map(cola=>({...cola,
      pendientes:cola.pendientes.filter(conservar).map((fila,i)=>({...fila,posicion:i+1})),
      terminadas:cola.terminadas.filter(conservar)
    })));
  }
  posicionesFicha(ficha: ServicioFicha) { return this.posicionesCola().get(this.claveFicha(ficha)) ?? []; }
  misFichas = signal<ServicioFicha[]>([]);
  salidaInmediataFichaId = signal<number | null>(null);
  colaAsistenteServicio = computed(() => this.sesionSeleccionada()
    ? construirColaAsistenteServicio(this.misFichas(), this.disponibles())
    : []);
  prioridadesAsistenteServicio = computed(() => new Map(
    this.colaAsistenteServicio().slice(0, 3).map((tarea, indice) => [tarea.ficha.id, { prioridad: indice + 1, tarea }]),
  ));
  private readonly maxFichasPorMesero = 2;
  private readonly pausaOfertaMs = 120000;
  private readonly pausaEntreOfertasMs = 60000;
  readonly confirmacionesAsistenteActivas = false;
  ofertasPasadas = signal<Record<string, number>>(this.leerOfertasPasadas());
  relojOfertas = signal(Date.now());
  alcanzoLimiteFichas = computed(() => this.misFichas().length >= this.maxFichasPorMesero);
  ofertaAsistenteMesero = computed<OfertaAsistenteMesero | null>(() => {
    const sesion = this.sesionSeleccionada();
    const interfazOcupada = this.mostrarIngreso() || this.preordenesAbiertas() || this.solicitudesAbiertas()
      || this.buscarOrdenAbierto() || this.buscadorColaboracionAbierto() || this.selectorProductoAbierto() || this.confirmarCierre()
      || !!this.fichaALiberar() || !!this.fichaUbicacion() || !!this.fichaAcciones() || this.seleccionMesaAbierta()
      || !!this.fichaACancelar()
      || this.salidaInmediataFichaId() !== null || this.accionesRapidasAbiertas() || this.estacionColaSeleccionada() !== null;
    if (!this.confirmacionesAsistenteActivas || !this.esMesero() || !sesion
      || this.fechaTablero() !== this.fechaHoy || this.loading() || this.viendoTableroDelivery() || interfazOcupada) return null;
    return seleccionarOfertaAsistenteMesero(
      this.misFichas(), this.disponibles(), this.todasFichas(), sesion.user.id, this.ofertasPasadas(), this.relojOfertas(),
    );
  });

  prioridadAsistenteServicio(fichaId: number): number {
    return this.prioridadesAsistenteServicio().get(fichaId)?.prioridad ?? 0;
  }

  tareaAsistenteParaFicha(fichaId: number): TareaAsistenteServicio | null {
    return this.prioridadesAsistenteServicio().get(fichaId)?.tarea ?? null;
  }

  esGrupoSalidaInmediataServicio(grupo: GrupoDetalleServicio, ficha?: ServicioFicha): boolean {
    // The group displays the direct subcategory (e.g. Hervidos), but the
    // parent category (Bebidas) determines whether it is immediate service.
    return (!ficha || ficha.tipo_orden === 'dine-in') && grupo.detalles.some(detalle =>
      !detalle.servido && !detalle.llevando_por_id
      && esProductoSalidaInmediata(`${detalle.categoria ?? ''} ${detalle.categoria_directa ?? grupo.categoria}`, detalle.producto || grupo.producto));
  }

  tieneSalidaInmediataServicio(ficha: ServicioFicha): boolean {
    return this.detallesSalidaInmediataServicio(ficha).length > 0;
  }

  detallesSalidaInmediataServicio(ficha: ServicioFicha): ServicioDetalle[] {
    if (ficha.tipo_orden !== 'dine-in') return [];
    return ficha.detalles.filter(detalle => !detalle.servido
      && esProductoSalidaInmediata(detalle.categoria, detalle.producto));
  }

  etiquetaSalidaInmediataServicio(ficha: ServicioFicha): string {
    const detalles = this.detallesSalidaInmediataServicio(ficha);
    const tieneSopa = detalles.some(detalle => this.esSopa(detalle));
    const tieneBebida = detalles.some(detalle => !this.esSopa(detalle));
    const productos = tieneSopa && tieneBebida ? 'SOPA Y BEBIDA' : tieneSopa ? 'SOPA' : 'BEBIDA';
    return `${productos} · SERVIR PRIMERO`;
  }

  abrirSalidaInmediata(ficha: ServicioFicha): void {
    if (this.fechaTablero() !== this.fechaHoy) {
      this.toastr.info('La entrega rápida solo está disponible en las fichas de hoy.');
      return;
    }
    if (!this.requerirSesion() || !this.tieneSalidaInmediataServicio(ficha)) return;
    this.salidaInmediataFichaId.set(ficha.id);
  }

  cerrarSalidaInmediata(): void {
    this.salidaInmediataFichaId.set(null);
  }

  fichaSalidaInmediataActual(): ServicioFicha | null {
    const id = this.salidaInmediataFichaId();
    if (id === null) return null;
    return this.todasFichas().find(ficha => ficha.id === id)
      ?? this.disponibles().find(ficha => ficha.id === id)
      ?? this.misFichas().find(ficha => ficha.id === id)
      ?? null;
  }

  accionSalidaInmediata(detalle: ServicioDetalle): 'llevar' | 'entregar' | null {
    if (detalle.servido) return null;
    if (!detalle.llevando_por_id) return 'llevar';
    return detalle.llevando_por_id === this.sesionSeleccionada()?.user.id ? 'entregar' : null;
  }

  textoAccionSalidaInmediata(detalle: ServicioDetalle): string {
    return this.accionSalidaInmediata(detalle) === 'entregar' ? 'ENTREGADO' : 'VOY A LLEVAR';
  }

  private esSopa(detalle: ServicioDetalle): boolean {
    return esSopaServicio(detalle);
  }

  readonly estimarUtensiliosServicio = estimarUtensiliosServicio;
  misEntregadas = signal<ServicioFicha[]>([]);
  viendoEntregadas = signal(false);
  viendoTodas = signal(false);
  viendoAyuda = signal(false);
  todasFichas = signal<ServicioFicha[]>([]);
  readonly fichasParaAyudar = computed(() => {
    const usuarioId = this.sesionSeleccionada()?.user.id;
    if (!usuarioId) return [];
    return this.todasFichas().filter(ficha => !!ficha.mesero_id && ficha.mesero_id !== usuarioId && ficha.estado !== 'entregado' && ficha.estado !== 'cancelado' && !ficha.bloqueada);
  });

  readonly filtroAyuda = signal('');
  readonly fichasAyudaFiltradas = computed(() => {
    const normalizar = (valor: string) => valor.normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase()
      .replace(/#\s*/g, '').replace(/\s*[-–]\s*/g, '-').trim();
    const consulta = normalizar(this.filtroAyuda());
    const fichas = this.fichasParaAyudar();
    if (!consulta) return fichas;

    return fichas.filter(ficha => {
      const campos = [this.numeroVisualFicha(ficha), this.etiquetaUbicacion(ficha), ficha.cliente, ficha.mesero];
      return campos.some(campo => normalizar(campo ?? '').includes(consulta));
    });
  });

  readonly modoRapidoServicio = signal(this.leerModoRapidoServicio());
  readonly fichasRapidasAbiertas = signal<ReadonlySet<string>>(new Set());
  readonly misFichasVisibles = computed(() => {
    const fichas = this.misFichas();
    if (!this.modoRapidoServicio()) return fichas;
    const primeraAtencion = (ficha: ServicioFicha) => Number(this.esFichaDeMesa(ficha)
      && !ficha.cubiertos_entregados && !ficha.detalles.some(detalle => detalle.servido));
    return [...fichas].sort((a, b) => primeraAtencion(b) - primeraAtencion(a)
      || b.tiempo_espera_minutos - a.tiempo_espera_minutos);
  });

  cambiarModoRapidoServicio(): void {
    this.modoRapidoServicio.update(activo => !activo);
    this.fichasRapidasAbiertas.set(new Set());
    try { localStorage.setItem('tonito_servicio_modo_rapido', this.modoRapidoServicio() ? '1' : '0'); }
    catch { /* Conserva la selección en memoria. */ }
  }

  private leerModoRapidoServicio(): boolean {
    try { return localStorage.getItem('tonito_servicio_modo_rapido') === '1'; }
    catch { return false; }
  }

  alternarFichaRapida(ficha: ServicioFicha): void {
    const clave = this.claveFicha(ficha);
    this.fichasRapidasAbiertas.update(abiertas => {
      const siguientes = new Set(abiertas);
      if (siguientes.has(clave)) siguientes.delete(clave);
      else siguientes.add(clave);
      return siguientes;
    });
  }

  categoriasRapidas(categorias: GrupoDetalleServicio[][]): GrupoDetalleServicio[][] {
    const primeraPrioridad = (grupos: GrupoDetalleServicio[]) => {
      if (grupos.some(grupo => this.esSopa(grupo.detalles[0]) && this.esGrupoSalidaInmediataServicio(grupo))) return 0;
      if (grupos.some(grupo => this.esGrupoSalidaInmediataServicio(grupo))) return 1;
      return grupos.some(grupo => grupo.listo && !grupo.detalles[0].llevando_por_id) ? 2 : 3;
    };

    return categorias
      .map(grupos => grupos.filter(grupo => !grupo.detalles[0].servido))
      .map(grupos => ({ grupos, prioridad: primeraPrioridad(grupos) }))
      .filter(({ grupos, prioridad }) => grupos.length && prioridad < 3)
      .sort((a, b) => a.prioridad - b.prioridad)
      .map(({ grupos }) => grupos);
  }

  bebidasMarcadasRapidas(ficha: ServicioFicha): { detalles: ServicioDetalle[]; cantidad: number } {
    const detalles = ficha.detalles.filter(detalle => detalle.servido && !this.esSopa(detalle)
      && esProductoSalidaInmediata(`${detalle.categoria ?? ''} ${detalle.categoria_directa ?? ''}`, detalle.producto));
    const cantidad = detalles.reduce((total, detalle) => total + Number(detalle.cantidad || 1), 0);
    return { detalles, cantidad };
  }

  seleccionarPestanaServicio(vista: PestanaServicioMovil): void {
    if (vista === 'pos') {
      this.tomarPedidoLlamada();
      return;
    }
    if (!this.navegarServicioMovil(vista)) return;
    // Una elección explícita tiene prioridad sobre la vista pendiente de la carga inicial.
    this.abrirDeliveryAlCargar = false;
    this.guardarVistaServicio(vista);
  }

  navegarServicioMovil(vista: VistaServicioMovil): boolean {
    if (this.navegacionServicioMovilBloqueada()) return false;
    if ((vista === 'ayuda' || vista === 'delivery' || vista === 'perfil') && !this.sesionSeleccionada()) return false;
    if (vista === 'delivery' && !this.tableroDeliveryHabilitado()) return false;

    if (this.menuMasServicioAbierto()) {
      this.elementRef.nativeElement.querySelector<HTMLButtonElement>('[data-menu-servicio="mas"] > button')?.focus({ preventScroll: true });
    }
    this.menuMasServicioAbierto.set(false);
    this.viendoPerfilMovil.set(vista === 'perfil');

    if (vista === 'delivery') {
      // Conserva el estado de las fichas al entrar y deja el cobro al tablero existente.
      this.viendoTableroDelivery.set(true);
      this.seccionServicioPorEnfocar.set('delivery');
      return true;
    }

    this.viendoTableroDelivery.set(false);
    if (vista === 'perfil') {
      this.seccionServicioPorEnfocar.set('perfil');
      return true;
    }

    if (vista === 'ayuda') {
      this.abrirAyuda();
    } else if (vista === 'entregadas') {
      this.abrirEntregadas();
    } else if (vista === 'todas') {
      this.abrirTodas();
    } else {
      this.viendoAyuda.set(false);
      this.viendoTodas.set(false);
      this.viendoEntregadas.set(false);
    }
    this.seccionServicioPorEnfocar.set('fichas');
    return true;
  }

  cerrarTableroDeliveryMovil(): void {
    this.seccionServicioPorEnfocar.set(null);
    this.viendoTableroDelivery.set(false);
    this.guardarVistaServicio(this.vistaMovilActiva());
  }

  private guardarVistaServicio(vista: VistaServicioMovil): void {
    if (!this.esMesero()) return;
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { vista: vista === 'mis-fichas' ? null : vista },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  abrirAyuda(): void {
    this.viendoTodas.set(false);
    this.viendoEntregadas.set(false);
    this.viendoAyuda.set(true);
    this.cargar(false);
  }

  puedeMarcarAyuda(ficha: ServicioFicha, detalle: ServicioDetalle): boolean {
    const usuarioId = this.sesionSeleccionada()?.user.id;
    if (!usuarioId || ficha.mesero_id === usuarioId || ficha.estado === 'entregado' || ficha.estado === 'cancelado') return false;
    if (detalle.servido) return detalle.entregado_por_id === usuarioId;
    if (detalle.llevando_por_id && detalle.llevando_por_id !== usuarioId) return false;
    return true;
  }

  filtroTodas = signal('');
  filtroTipoTodas = signal<'todos' | 'delivery'>('todos');
  filtroEstadoDelivery = signal<'todos' | 'pendientes' | 'entregados'>('todos');
  filtroEntregador = signal<'todos' | 'mios'>('todos');
  todasFiltradas = computed(() => {
    const consulta = this.filtroTodas().trim().toLocaleLowerCase();
    const usuarioId = this.sesionSeleccionada()?.user?.id;
    return this.todasFichas().filter(ficha => {
      if (this.filtroTipoTodas() === 'delivery' && ficha.tipo_orden !== 'delivery') return false;
      if (this.filtroEstadoDelivery() === 'pendientes' && ficha.estado === 'entregado') return false;
      if (this.filtroEstadoDelivery() === 'entregados' && ficha.estado !== 'entregado') return false;
      if (this.filtroEntregador() === 'mios' && (!usuarioId || !(ficha.entregado_por_ids ?? []).includes(usuarioId))) return false;
      if (!consulta) return true;
      const texto = [ficha.numero_orden, ficha.mesa, ficha.cliente, ficha.mesero, ...(ficha.entregado_por_nombres ?? [])]
        .join(' ').toLocaleLowerCase();
      return texto.includes(consulta);
    });
  });
  private readonly paginaHistorial = signal(1);
  readonly historialVisible = computed(() => {
    const fichas = this.viendoTodas() ? this.todasFiltradas() : this.misEntregadas();
    const porPagina = 12;
    const paginas = Math.max(1, Math.ceil(fichas.length / porPagina));
    const pagina = Math.min(this.paginaHistorial(), paginas);
    const inicio = (pagina - 1) * porPagina;
    const fin = Math.min(inicio + porPagina, fichas.length);
    return { pagina, paginas, desde: inicio + 1, hasta: fin, total: fichas.length, fichas: fichas.slice(inicio, fin) };
  });
  preordenesProgramadas = signal<ServicioFicha[]>([]);
  preordenesAbiertas = signal(false);
  readonly preordenesAsignadas = signal<ServicioFicha[]>([]);
  readonly misPreordenesPendientes = computed(() => {
    const id = this.sesionSeleccionada()?.user.id;
    return this.preordenesAsignadas().filter(f => f.mesero_id === id && f.estado_preorden === 'programada' && this.fechaLocal(new Date(f.fecha_programada || '')) === this.fechaHoy)
      .sort((a,b) => new Date(a.fecha_programada || '').getTime() - new Date(b.fecha_programada || '').getTime());
  });
  readonly preordenesDesplegadas = signal<Set<number>>(new Set());
  readonly preordenConfirmar = signal<ServicioFicha | null>(null);
  readonly avisoLlegada = signal<ServicioFicha[]>([]);
  private readonly avisosLlegadaVistos = this.leerAvisosLlegada();
  private readonly revisarLlegadasAlVolver = () => {
    this.revisarAvisosLlegada();
    this.sincronizarTableroRespaldo();
  };
  private readonly recuperarWebsocket = () => this.sincronizarTableroRespaldo();

  private sincronizarTableroRespaldo(): void {
    if (this.destruido || this.cerrandoSesion || document.visibilityState !== 'visible'
      || !navigator.onLine || !this.sesionSeleccionada() || this.procesando()
      || this.confirmacionesPendientes().size || (this.cargaSub && !this.cargaSub.closed)) return;
    this.cargar(false);
  }
  private readonly cambiosLlegadas = effect(() => {
    this.relojOfertas(); this.preordenesAsignadas(); this.sesionSeleccionada(); this.fechaTablero();
    untracked(() => this.revisarAvisosLlegada());
  });
  solicitudes = signal<SolicitudPreorden[]>([]);
  solicitudesVencidas = signal<SolicitudPreorden[]>([]);
  solicitudesAbiertas = signal(false);
  motivoRechazo = signal('');
  consultaPreorden = signal('');
  meseros = signal<Mesero[]>([]);
  meseroSeleccionado = signal<Mesero | null>(null);
  mostrarIngreso = signal(false);
  loading = signal(true);
  procesando = signal<string | null>(null);
  fichasSaliendo = signal<Set<number | string>>(new Set());
  confirmacionesPendientes = signal<Set<number>>(new Set());
  entregasPendientes = new Set<number | string>();
  errorIngreso = signal<string | null>(null);
  confirmarCierre = signal(false);
  permiteSesionesPin = signal(false);
  esAccesoPrincipal = signal(false);
  esAdministrador = signal(false);
  esDespacho = signal(false);
  esMesero = signal(false);
  fichaALiberar = signal<ServicioFicha | null>(null);
  fichaAcciones = signal<ServicioFicha | null>(null);
  fichaUbicacion = signal<ServicioFicha | null>(null);
  editandoUbicacion = signal(false);
  eliminandoFotoUbicacion = signal(false);
  ubicacionForm = new FormGroup({
    direccion: new FormControl(''),
    referencia_ubicacion: new FormControl(''),
    latitud: new FormControl<number | null>(null),
    longitud: new FormControl<number | null>(null),
    foto_local: new FormControl<File | null>(null),
  });
  buscarOrdenAbierto = signal(false);
  consultaOrden = signal('');
  resultadosOrden = signal<OrdenServicioResumen[]>([]);
  ordenSeleccionada = signal<OrdenServicioDetalle | null>(null);
  fichaACancelar = signal<ServicioFicha | null>(null);
  motivoCancelacionOrden = signal('');
  autorizadoresCancelacion = signal<AutorizadorCancelacion[]>([]);
  autorizadorCancelacionId = signal<number | null>(null);
  pinAutorizacionCancelacion = signal('');
  cargandoAutorizadoresCancelacion = signal(false);
  buscadorColaboracionAbierto = signal(false);
  consultaColaboracion = signal('');
  fichaColaboracionActivaId = signal<number | null>(null);
  fichasColaboracion = computed(() => {
    const consulta = this.consultaColaboracion().trim().toLocaleLowerCase();
    return this.todasFichas()
      .filter(ficha => ficha.estado !== 'cancelado')
      .filter(ficha => {
        const texto = [ficha.numero_orden, ficha.cliente, ficha.mesa, ficha.mesero, this.estadoColaboracion(ficha)]
          .filter(Boolean).join(' ').toLocaleLowerCase();
        return !consulta || texto.includes(consulta);
      })
      .sort((a, b) => {
        const cerradaA = a.estado === 'entregado' ? 1 : 0;
        const cerradaB = b.estado === 'entregado' ? 1 : 0;
        return cerradaA - cerradaB || b.id - a.id;
      });
  });
  fichaColaboracionActiva = computed(() => {
    const id = this.fichaColaboracionActivaId();
    return id === null ? null : this.todasFichas().find(ficha => ficha.id === id) ?? null;
  });
  productos = signal<Producto[]>([]);
  selectorProductoAbierto = signal(false);
  productoSeleccionado = signal<Producto | null>(null);
  busquedaProducto = signal('');
  cantidadAdicional = signal(1);
  opcionesSeleccionadas = signal<number[]>([]);
  notaAdicional = signal('');
  readonly reservaSesion = globalThis.crypto?.randomUUID?.() ?? 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const n = Math.floor(Math.random() * 16); return (c === 'x' ? n : (n & 3) | 8).toString(16);
  });
  reservando = signal(false);
  private reservaPendiente?: { items: { producto_id: number; cantidad: number }[]; opciones: { modificador_opcion_id: number; cantidad: number }[]; token?: string };
  private ultimaDemanda = '';
  private reservaTimer?: ReturnType<typeof setInterval>;
  private ofertaTimer?: ReturnType<typeof setInterval>;
  private actividadTimer?: ReturnType<typeof setInterval>;
  private conciliacionTimer?: ReturnType<typeof setInterval>;
  private recargaTableroTimer?: ReturnType<typeof setTimeout>;
  private static readonly gruposPorDetalles = new WeakMap<ServicioFicha['detalles'], GrupoDetalleServicio[]>();
  readonly modoLigero = signal(this.leerModoLigero());
  private catalogoSecuencia = 0;
  private destruido = false;
  readonly fechaHoy = this.fechaLocal(new Date());
  fechaTablero = signal(this.fechaHoy);
  meserosDisponibles = computed(() => {
    const idsConSesion = new Set(this.sesiones().map(sesion => sesion.user.id));
    return this.meseros().filter(mesero => !idsConSesion.has(mesero.id));
  });
  productosFiltrados = computed(() => {
    const q = this.busquedaProducto().trim().toLowerCase();
    return this.productos().filter(producto => !q || `${producto.nombre} ${producto.descripcion ?? ''}`.toLowerCase().includes(q));
  });
  preordenesFiltradas = computed(() => {
    const q = this.consultaPreorden().trim().toLocaleLowerCase();
    if (!q) return this.preordenesProgramadas();
    return this.preordenesProgramadas().filter(ficha =>
      `#${ficha.numero_orden} ${ficha.numero_orden} ${ficha.cliente ?? ''} ${ficha.mesa ?? ''} ${this.etiquetaTipo(ficha)}`
        .toLocaleLowerCase().includes(q)
    );
  });
  preordenesEsperandoCliente = computed(() => this.preordenesProgramadas()
    .filter(ficha => ficha.tipo_orden !== 'delivery' && this.esPreordenProxima(ficha)));
  hayPreordenSinLlegar = computed(() => this.preordenesEsperandoCliente()
    .some(ficha => this.estaVencidaPreorden(ficha)));
  pin = new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.pattern(/^\d{4,6}$/)] });
  private subs: Subscription[] = [];
  private cargaSub?: Subscription;
  private sesionPrincipal?: ServicioSesion;
  private cerrandoSesion = false;
  private salidaSoloDispositivo = false;
  private sesiones401Notificadas = new Set<string>();
  private actualizacionesLocales = new Map<number, { cantidad: number; fecha: number }>();
  private readonly consultaOrdenCambios = new Subject<string>();
  private consultaOrdenSub?: Subscription;
  private busquedaOrdenSecuencia = 0;
  private temporizadorBusquedaProducto?: ReturnType<typeof setTimeout>;
  private readonly temporizadoresSalida = new Set<ReturnType<typeof setTimeout>>();
  private readonly tableroPorSesion = new Map<string, Pick<ServicioTablero, 'mis_fichas' | 'mis_entregadas'>>();
  private contextoAvisos?: AudioContext;
  notificacionesServicioActivas = signal(false);
  notificacionesServicioProcesando = signal(false);
  meseroDisponible = signal(true);
  ocupadoHasta = signal<number | null>(null);
  cambiandoDisponibilidad = signal(false);
  notificacionesAbiertas = signal(false);
  ayudasPendientes = signal<ServicioAyuda[]>([]);
  logros = signal<ServicioLogrosResumen | null>(null);
  readonly nivelLogros = computed(() => {
    const logros=this.logros();
    if(!this.configuracion.modoLogrosHabilitado() || !logros || logros.usuario_id!==this.sesionSeleccionada()?.user.id || logros.fecha!==this.fechaTablero())return 0;
    if (logros.fecha < (logros.habilitado_desde ?? '2026-11-18')) return 0;
    return nivelVisualLogro(logros.metas.filter(meta=>(logros.puntos ?? logros.fichas_cerradas)>=meta.cantidad).at(-1));
  });
  tamanoTexto = signal<'normal' | 'large' | 'largest'>(this.leerTamanoTexto());
  accionesRapidasAbiertas = signal(false);
  accionesRapidasY = signal(this.leerPosicionAccionesRapidas());
  private inicioArrastreAccionesRapidasY: number | null = null;
  private origenArrastreAccionesRapidasY = 0;
  private accionesRapidasFueronArrastradas = false;
  private ignorarSiguienteClickAccionesRapidas = false;
  private avisoFinOcupadoMostrado = false;
  minutosOcupadoRestantes = computed(() => {
    const hasta = this.ocupadoHasta();
    if (!hasta || this.meseroDisponible()) return 0;
    return Math.max(0, Math.ceil((hasta - this.relojOfertas()) / 60000));
  });
  permisoNotificaciones = signal<NotificationPermission>(typeof Notification === 'undefined' ? 'denied' : Notification.permission);
  private pushSubscriptionListener?: Subscription;
  private fichaDesdeNotificacion: number | string | null = null;
  private suscripcionPushActual: PushSubscription | null = null;
  private endpointPushRegistrado: string | null = null;
  private avisosSonorosHabilitados = false;
  private readonly habilitarAvisosSonoros = (): void => {
    if (this.contextoAvisos) return;
    try {
      const contexto = new AudioContext();
      void contexto.resume().then(() => {
        this.contextoAvisos = contexto;
        this.avisosSonorosHabilitados = contexto.state === 'running';
        if (this.avisoLlegada().length) this.reproducirAvisoSolicitud();
      }).catch(() => void contexto.close());
    } catch { /* El toaster continúa visible si el dispositivo no admite audio. */ }
  };

  constructor(
    private elementRef: ElementRef<HTMLElement>,
    private servicio: ServicioService,
    private auth: AuthService,
    private reverb: ReverbService,
    private toastr: ToastrService,
    private router: Router,
    private route: ActivatedRoute,
    readonly themeService: ThemeService,
    private confirmDialog: ConfirmDialogService,
    readonly configuracion: ConfiguracionService,
    private swPush: SwPush,
  ) {
    effect(() => {
      const producto = this.selectorProductoAbierto() ? this.productoSeleccionado() : null;
      const cantidad = this.cantidadAdicional();
      const ids = this.opcionesSeleccionadas();
      const token = this.sesionSeleccionada()?.token;
      const opciones = [...new Set(ids)].map(id => ({ modificador_opcion_id: id, cantidad: ids.filter(x => x === id).length * cantidad }));
      const demanda = { items: producto ? [{ producto_id: producto.id, cantidad }] : [], opciones: producto ? opciones : [], token };
      const clave = JSON.stringify(demanda);
      if (clave === this.ultimaDemanda) return;
      this.ultimaDemanda = clave;
      untracked(() => this.encolarReserva(demanda));
    });
    afterRenderEffect({
      write: () => {
        const seccion = this.seccionServicioPorEnfocar();
        if (!seccion) return;
        if (seccion === 'delivery') {
          const delivery = this.tableroDeliveryMovil();
          if (!delivery || !(delivery.tablero() || delivery.falloCarga() || delivery.sinConexion())) return;
        }

        const selector = {
          delivery: '#servicio-tablero-delivery',
          fichas: '#servicio-mis-fichas',
          perfil: '#servicio-perfil-movil',
        }[seccion];
        const encabezado = seccion !== 'perfil' && matchMedia('(max-width: 767px)').matches
          ? this.elementRef.nativeElement.querySelector<HTMLElement>('#servicio-encabezado-mesero')
          : null;
        const destino = encabezado ?? this.elementRef.nativeElement.querySelector<HTMLElement>(selector);
        if (!destino) return;
        this.seccionServicioPorEnfocar.set(null);
        destino.scrollIntoView({ block: 'start' });
        if (seccion === 'perfil') destino.focus({ preventScroll: true });
      },
    });
    afterRenderEffect({
      earlyRead: () => this.guiaEntregaFueraDeVista(),
      write: guia => guia()?.scrollIntoView({
        block: 'center',
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      }),
    });
  }

  private encolarReserva(demanda: NonNullable<ServicioHome['reservaPendiente']>): void {
    if (this.salidaSoloDispositivo) return;
    this.reservaPendiente = demanda;
    if (this.reservando()) return;
    this.enviarReserva();
  }

  private enviarReserva(): void {
    const demanda = this.reservaPendiente;
    if (!demanda) return;
    this.reservaPendiente = undefined;
    this.reservando.set(true);
    const terminar = () => {
      this.reservando.set(false);
      if (this.reservaPendiente) this.enviarReserva();
    };
    this.servicio.sincronizarReservas(this.reservaSesion, demanda.items, demanda.opciones, demanda.token).subscribe({
      next: terminar,
      error: error => {
        if (!this.destruido && this.selectorProductoAbierto()) {
          this.toastr.warning(error?.error?.message || 'No se pudo reservar el stock. Vuelve a seleccionar el producto.');
          this.productoSeleccionado.set(null);
          this.actualizarCatalogoSelector();
        }
        terminar();
      },
    });
  }

  private readonly reconnectBoard = () => { this.cargar(false); this.cargarSolicitudes(); this.sincronizarDeliveryEnSegundoPlano(); };

  private sincronizarDeliveryEnSegundoPlano(): void {
    const sesion = this.sesionSeleccionada();
    if (!sesion || this.viendoTableroDelivery() || !navigator.onLine) return;
    void this.deliveryLocal.leer(sesion.user.id).then(estado =>
      this.deliveryLocal.sincronizar(sesion, estado, () =>
        !this.destruido && this.sesionSeleccionada()?.session_id === sesion.session_id && !this.viendoTableroDelivery())
    ).catch(() => undefined); // Se conserva la cola local para el siguiente intento.
  }

  ngOnInit(): void {
    window.addEventListener('tonito:reconnected', this.reconnectBoard);
    window.addEventListener('tonito:websocket-connected', this.recuperarWebsocket);
    this.conciliacionTimer = setInterval(() => this.sincronizarTableroRespaldo(), 15000);
    const parametros = this.route.snapshot.queryParamMap;
    const fichaNotificada = Number(parametros.get('ficha'));
    const fichaEditada = parametros.get('fichaEditada');
    const fecha = parametros.get('fecha');
    if (fecha && /^\d{4}-\d{2}-\d{2}$/.test(fecha)) this.fechaTablero.set(fecha);
    this.fichaDesdeNotificacion = fichaEditada || (Number.isFinite(fichaNotificada) && fichaNotificada > 0 ? fichaNotificada : null);
    this.ofertaTimer = setInterval(() => {
      const ahora = Date.now();
      this.relojOfertas.set(ahora);
      this.revisarFinOcupado(ahora);
      if (this.disponibles().some(ficha => ficha.apoyo_hasta && new Date(ficha.apoyo_hasta).getTime() <= ahora)) this.cargar(false);
    }, 5000);
    this.reservaTimer = setInterval(() => {
      if (this.selectorProductoAbierto() && this.productoSeleccionado() && this.procesando() !== 'agregar-adicional') {
        this.encolarReserva(JSON.parse(this.ultimaDemanda));
        this.actualizarCatalogoSelector();
      }
    }, 60000);
    this.actividadTimer = setInterval(() => this.registrarActividadServicio(), 30000);
    this.themeService.initialize();
    this.configuracion.cargar().subscribe({ error: () => undefined });
    document.addEventListener('visibilitychange', this.revisarLlegadasAlVolver);
    document.addEventListener('pointerdown', this.habilitarAvisosSonoros, { once: true });
    document.addEventListener('keydown', this.habilitarAvisosSonoros, { once: true });
    if (this.swPush.isEnabled) {
      this.pushSubscriptionListener = this.swPush.subscription.subscribe(subscription => {
        this.suscripcionPushActual = subscription;
        this.notificacionesServicioActivas.set(!!subscription);
        if (subscription && this.esMesero()) void this.registrarSuscripcionServicio(subscription).catch(() => undefined);
      });
    }
    this.consultaOrdenSub = this.consultaOrdenCambios.pipe(debounceTime(180), distinctUntilChanged()).subscribe(() => this.buscarOrdenes());
    this.auth.meServicio().subscribe({
      next: usuario => {
        const rol = (usuario.role?.nombre ?? '').trim().toLocaleLowerCase();
        this.esAdministrador.set(['admin', 'administrador', 'gerente'].includes(rol));
        this.esDespacho.set(rol === 'despacho');
        this.esMesero.set(rol === 'mesero');
        if (rol === 'mesero' && this.suscripcionPushActual) {
          void this.registrarSuscripcionServicio(this.suscripcionPushActual).catch(() => undefined);
        }
        if (rol === 'mesero') {
          const principal: ServicioSesion = {
            session_id: `principal-${usuario.id}`,
            expires_at: Number.MAX_SAFE_INTEGER,
            user: { id: usuario.id, name: usuario.name },
            principal: true
          };
          this.borradores.migrate(usuario.id);
          this.sesionPrincipal = principal;
          this.esAccesoPrincipal.set(true);
          this.sesiones.set([principal]);
          this.sesionSeleccionada.set(principal);
        } else {
          const sesiones = this.servicio.sesionesGuardadas();
          this.permiteSesionesPin.set(rol === 'despacho');
          this.sesiones.set(rol === 'despacho' ? sesiones : []);
          this.sesionSeleccionada.set(rol === 'despacho' ? sesiones[0] ?? null : null);
        }
        this.activarTiempoReal();
        const destino = vistaServicioMovil(parametros.get('vista'));
        this.abrirDeliveryAlCargar = rol === 'mesero' && destino === 'delivery';
        if (rol === 'mesero' && destino !== 'mis-fichas' && destino !== 'delivery') this.navegarServicioMovil(destino);
        if (!['ayuda', 'todas'].includes(destino) || rol !== 'mesero') this.cargar();
        this.cargarSolicitudes();
        this.sincronizarDeliveryEnSegundoPlano();
        if (this.esMesero() && this.route.snapshot.queryParamMap.get('solicitudes') === 'true') {
          this.solicitudesAbiertas.set(true);
          this.router.navigate([], {
            relativeTo: this.route,
            queryParams: { solicitudes: null },
            queryParamsHandling: 'merge',
            replaceUrl: true,
          });
        }
      },
      error: () => this.router.navigate(['/login'])
    });
  }

  ngOnDestroy(): void {
    window.removeEventListener('tonito:reconnected', this.reconnectBoard);
    window.removeEventListener('tonito:websocket-connected', this.recuperarWebsocket);
    if (this.conciliacionTimer) clearInterval(this.conciliacionTimer);
    this.destruido = true;
    if (this.reservaTimer) clearInterval(this.reservaTimer);
    if (this.ofertaTimer) clearInterval(this.ofertaTimer);
    if (this.actividadTimer) clearInterval(this.actividadTimer);
    this.encolarReserva({ items: [], opciones: [], token: this.sesionSeleccionada()?.token });
    if (this.temporizadorBusquedaProducto) clearTimeout(this.temporizadorBusquedaProducto);
    this.temporizadoresSalida.forEach(temporizador => clearTimeout(temporizador));
    this.consultaOrdenSub?.unsubscribe();
    this.pushSubscriptionListener?.unsubscribe();
    this.detenerActividadAutomatica();
    document.removeEventListener('visibilitychange', this.revisarLlegadasAlVolver);
    document.removeEventListener('pointerdown', this.habilitarAvisosSonoros);
    document.removeEventListener('keydown', this.habilitarAvisosSonoros);
    void this.contextoAvisos?.close();
  }

  volverAOrdenes(): void {
    this.router.navigate(['/app/pedidos']);
  }

  async activarNotificacionesServicio(): Promise<void> {
    if (this.notificacionesServicioProcesando()) return;
    if (this.notificacionesServicioActivas()) {
      await this.desactivarNotificacionesServicio();
      return;
    }
    if (!this.swPush.isEnabled || typeof Notification === 'undefined') {
      this.toastr.warning('Instala Toñito como aplicación desde Chrome para activar los avisos.', 'Notificaciones no disponibles');
      return;
    }
    if (Notification.permission === 'denied') {
      this.permisoNotificaciones.set('denied');
      this.toastr.warning('Activa las notificaciones de Toñito desde los ajustes de Android o Chrome.', 'Permiso bloqueado');
      return;
    }

    this.notificacionesServicioProcesando.set(true);
    try {
      const { public_key } = await firstValueFrom(this.servicio.obtenerClaveNotificaciones());
      const subscription = await this.swPush.requestSubscription({ serverPublicKey: public_key });
      this.suscripcionPushActual = subscription;
      this.endpointPushRegistrado = null;
      await this.registrarSuscripcionServicio(subscription);
      this.permisoNotificaciones.set(Notification.permission);
      this.notificacionesServicioActivas.set(true);
      this.toastr.success('Recibirás avisos cuando haya una ficha nueva para tomar.', 'Avisos activados');
    } catch {
      this.permisoNotificaciones.set(Notification.permission);
      if (this.permisoNotificaciones() !== 'denied') this.toastr.error('No se pudieron activar los avisos. Inténtalo nuevamente.');
    } finally {
      this.notificacionesServicioProcesando.set(false);
    }
  }

  textoNotificacionesServicio(): string {
    if (this.notificacionesServicioProcesando()) return this.notificacionesServicioActivas() ? 'Desactivando…' : 'Activando…';
    if (this.notificacionesServicioActivas()) return 'Avisos activos';
    if (this.permisoNotificaciones() === 'denied') return 'Avisos bloqueados';
    return 'Activar avisos';
  }

  private async desactivarNotificacionesServicio(): Promise<void> {
    const subscription = this.suscripcionPushActual;
    if (!subscription) {
      this.endpointPushRegistrado = null;
      this.notificacionesServicioActivas.set(false);
      this.toastr.info('Este teléfono ya no recibirá avisos.', 'Avisos desactivados');
      return;
    }

    this.notificacionesServicioProcesando.set(true);
    try {
      await firstValueFrom(this.servicio.eliminarNotificaciones(subscription.endpoint));
      await this.swPush.unsubscribe();
      this.suscripcionPushActual = null;
      this.endpointPushRegistrado = null;
      this.notificacionesServicioActivas.set(false);
      this.toastr.info('Este teléfono ya no recibirá avisos de fichas nuevas.', 'Avisos desactivados');
    } catch {
      this.toastr.error('No se pudieron desactivar los avisos. Inténtalo nuevamente.');
    } finally {
      this.notificacionesServicioProcesando.set(false);
    }
  }

  private async registrarSuscripcionServicio(subscription: PushSubscription): Promise<void> {
    if (!this.esMesero() || this.endpointPushRegistrado === subscription.endpoint) return;
    await firstValueFrom(this.servicio.registrarNotificaciones(subscription.toJSON()));
    this.endpointPushRegistrado = subscription.endpoint;
    this.notificacionesServicioActivas.set(true);
  }

  fichaMesa = signal<ServicioFicha | null>(null);
  mesasDisponibles = signal<Mesa[]>([]);
  seleccionMesaAbierta = signal(false);
  cargandoMesas = signal(false);
  asignandoMesaId = signal<number | null>(null);

  abrirMesas(ficha: ServicioFicha): void {
    const sesion = this.requerirSesion();
    if (!sesion || ficha.tipo_orden !== 'dine-in') return;

    this.fichaMesa.set(ficha);
    this.seleccionMesaAbierta.set(true);
    if (this.cargandoMesas()) return;

    this.cargandoMesas.set(true);
    this.servicio.listarMesas(sesion.token).subscribe({
      next: respuesta => {
        this.mesasDisponibles.set(respuesta.mesas);
        this.cargandoMesas.set(false);
      },
      error: error => {
        this.cargandoMesas.set(false);
        this.toastr.error(error?.error?.message || 'No se pudieron cargar las mesas.');
      },
    });
  }

  asignarMesa(mesa: Mesa): void {
    const ficha = this.fichaMesa();
    const sesion = this.requerirSesion();
    if (!ficha || !sesion || this.asignandoMesaId() !== null) return;
    this.asignandoMesaId.set(ficha.id);
    this.servicio.actualizarMesa(ficha.id, mesa.id, sesion.token).subscribe({
      next: respuesta => {
        for (const lista of [this.misFichas, this.todasFichas, this.disponibles, this.preordenesProgramadas]) {
          lista.update(fichas => fichas.map(item => item.id === ficha.id ? { ...item, mesa: respuesta.mesa } : item));
        }
        this.asignandoMesaId.set(null);
        this.fichaMesa.set(null);
        this.toastr.success(`Mesa ${respuesta.mesa} asignada a la ficha #${ficha.numero_orden}.`);
        this.cargar(false);
      },
      error: error => {
        this.asignandoMesaId.set(null);
        this.toastr.error(error?.error?.message || 'No se pudo cambiar la mesa.');
      },
    });
  }

  crearPreorden(): void {
    this.accionesRapidasAbiertas.set(false);
    this.router.navigate(['/preordenes/nueva']);
  }

  tomarPedidoLlamada(): void {
    if (this.navegacionServicioMovilBloqueada()) return;
    this.accionesRapidasAbiertas.set(false);
    this.menuMasServicioAbierto.set(false);
    this.router.navigate(['/preordenes/nueva'], {
      queryParams: { origen: 'llamada' },
      state: { deliveryHabilitado: this.tableroDeliveryHabilitado() },
    });
  }

  salirSoloDeEsteDispositivo(): void {
    if (this.procesando()) return;
    this.finalizarSalidaDelDispositivo();
    this.auth.salirSoloDeEsteDispositivo();
  }

  private finalizarSalidaDelDispositivo(): void {
    this.salidaSoloDispositivo = true;
    this.cerrandoSesion = true;
    this.detenerActividadAutomatica();
    this.menuUsuarioAbierto.set(false);
    this.confirmarCierre.set(false);
    this.sesiones.set([]);
    this.sesionSeleccionada.set(null);
    this.limpiarTablero();
  }

  cerrarSesionAplicacion(): void {
    this.menuMasServicioAbierto.set(false);
    this.menuUsuarioAbierto.set(false);
    if (this.esMesero()) {
      this.cerrarMiSesion();
      return;
    }
    this.auth.logout().subscribe({ error: () => undefined });
  }

  abrirBuscadorOrden(): void {
    if (!this.sesionSeleccionada()) { this.toastr.warning('Selecciona una sesión de Mesero.'); return; }
    this.accionesRapidasAbiertas.set(false);
    this.buscarOrdenAbierto.set(true);
    this.resultadosOrden.set([]);
    this.ordenSeleccionada.set(null);
    this.consultaOrden.set('');
  }

  abrirBuscadorColaboracion(): void {
    if (!this.sesionSeleccionada()) { this.toastr.warning('Selecciona una sesión de Mesero.'); return; }
    this.accionesRapidasAbiertas.set(false);
    this.consultaColaboracion.set('');
    this.fichaColaboracionActivaId.set(null);
    this.buscadorColaboracionAbierto.set(true);
  }

  cerrarBuscadorColaboracion(): void {
    this.buscadorColaboracionAbierto.set(false);
    this.consultaColaboracion.set('');
    this.fichaColaboracionActivaId.set(null);
  }

  confirmarAyudaFicha(ficha: ServicioFicha): void {
    // La lista propia es la fuente de verdad local. Al liberar una ficha puede
    // quedar unos instantes una copia antigua con el mesero anterior en "Todas".
    if (this.misFichas().some(item => this.claveFicha(item) === this.claveFicha(ficha))) {
      this.cerrarBuscadorColaboracion();
      this.viendoTodas.set(false);
      this.viendoEntregadas.set(false);
      this.fichaDesdeNotificacion = this.claveFicha(ficha);
      window.setTimeout(() => this.enfocarFichaDesdeNotificacion(), 0);
      return;
    }
    if (ficha.estado === 'entregado') {
      this.fichaColaboracionActivaId.set(ficha.id);
      return;
    }
    const responsable = this.responsableFicha(ficha).toLocaleLowerCase();
    this.confirmDialog.confirm({
      title: `Ayudar con la ficha #${ficha.numero_orden}`,
      message: `Está asignada a ${responsable}. ¿Quieres abrirla para colaborar y marcar los productos que entregues?`,
      confirmText: 'Sí, ayudar',
      cancelText: 'Cancelar',
    }).subscribe(confirmado => {
      if (confirmado) this.fichaColaboracionActivaId.set(ficha.id);
    });
  }

  estadoColaboracion(ficha: ServicioFicha): string {
    if (ficha.estado === 'entregado') return 'Entregado';
    const servidos = ficha.detalles.filter(detalle => detalle.servido
      && !esProductoSalidaInmediata(detalle.categoria, detalle.producto)).length;
    if (servidos > 0) return 'Parcial';
    if (ficha.todo_listo) return 'Listo';
    return 'En preparación';
  }

  esFichaPropia(ficha: ServicioFicha): boolean {
    const usuarioId = this.sesionSeleccionada()?.user.id;
    return usuarioId != null && Number(ficha.mesero_id) === Number(usuarioId);
  }

  responsableFicha(ficha: ServicioFicha): string {
    return this.esFichaPropia(ficha) ? 'Tú' : ficha.mesero || 'Sin asignar';
  }

  puedeColaborarDetalle(ficha: ServicioFicha, detalle: ServicioDetalle): boolean {
    if (ficha.estado === 'entregado' || detalle.servido || detalle.llevando_por_id) return false;
    return detalle.listo || esProductoSalidaInmediata(detalle.categoria, detalle.producto);
  }

  tieneAccionColaboracion(ficha: ServicioFicha): boolean {
    const usuarioId = this.sesionSeleccionada()?.user.id;
    return ficha.detalles.some(detalle => this.puedeColaborarDetalle(ficha, detalle)
      || (!detalle.servido && usuarioId != null && Number(detalle.llevando_por_id) === Number(usuarioId)));
  }

  abrirOrdenDesdeFicha(ficha: ServicioFicha): void {
    this.buscarOrdenAbierto.set(false);
    this.resultadosOrden.set([]);
    this.seleccionarOrden({
      id: ficha.id,
      numero_orden: ficha.numero_orden,
      mesa: ficha.mesa,
      cliente: ficha.cliente,
      tipo_orden: ficha.tipo_orden,
      estado: '',
      puede_agregar: true,
    }, true);
  }

  cerrarBuscadorOrden(): void {
    this.buscarOrdenAbierto.set(false);
    this.selectorProductoAbierto.set(false);
    this.productoSeleccionado.set(null);
  }

  abrirPreordenes(): void {
    this.consultaPreorden.set('');
    this.preordenesAbiertas.set(true);
  }

  abrirSolicitudes(): void { this.solicitudesAbiertas.set(true); this.cargarSolicitudes(); }

  cargarSolicitudes(): void {
    if (!this.esMesero()) return;
    this.servicio.listarSolicitudes(this.sesionSeleccionada()?.token).subscribe({ next: r => { this.solicitudes.set(r.solicitudes ?? []); this.solicitudesVencidas.set(r.vencidas ?? []); }, error: () => undefined });
  }

  aceptarSolicitud(solicitud: SolicitudPreorden): void {
    this.confirmDialog.confirm({ title: 'Aceptar solicitud', message: `¿Confirmas la preorden de ${solicitud.cliente}? El stock reservado se descontará y la preorden quedará programada.`, confirmText: 'Aceptar preorden', confirmColor: 'success' }).subscribe(confirmado => {
      if (!confirmado) return;
    this.procesando.set(`aceptar-solicitud-${solicitud.id}`);
    this.servicio.aceptarSolicitud(solicitud.id, this.sesionSeleccionada()?.token).subscribe({
      next: () => { this.procesando.set(null); this.solicitudes.update(items => items.filter(x => x.id !== solicitud.id)); this.toastr.success('Solicitud aceptada. Ya aparece como preorden programada.'); this.cargar(false); },
      error: e => { this.procesando.set(null); this.toastr.error(e?.error?.message || 'No se pudo aceptar la solicitud.'); this.cargarSolicitudes(); }
    });
    });
  }

  rechazarSolicitud(solicitud: SolicitudPreorden): void {
    this.confirmDialog.confirm({ title: 'Rechazar solicitud', message: `¿Confirmas que deseas rechazar la solicitud de ${solicitud.cliente}? Se liberará el stock reservado.`, confirmText: 'Rechazar solicitud', confirmColor: 'danger' }).subscribe(confirmado => {
      if (!confirmado) return;
    this.procesando.set(`rechazar-solicitud-${solicitud.id}`);
    this.servicio.rechazarSolicitud(solicitud.id, this.motivoRechazo(), this.sesionSeleccionada()?.token).subscribe({
      next: () => { this.procesando.set(null); this.motivoRechazo.set(''); this.solicitudes.update(items => items.filter(x => x.id !== solicitud.id)); this.toastr.info('Solicitud rechazada.'); },
      error: e => { this.procesando.set(null); this.toastr.error(e?.error?.message || 'No se pudo rechazar la solicitud.'); }
    });
    });
  }

  reactivarSolicitud(solicitud: SolicitudPreorden): void {
    this.procesando.set(`revisar-solicitud-${solicitud.id}`);
    this.servicio.disponibilidadSolicitud(solicitud.id, this.sesionSeleccionada()?.token).subscribe({
      next: resultado => {
        this.procesando.set(null);
        if (!resultado.hora_valida) {
          const minima = new Date(resultado.hora_minima).toLocaleTimeString('es-BO', { hour: '2-digit', minute: '2-digit' });
          this.confirmDialog.confirm({ title: 'Debes cambiar la hora', message: `La hora solicitada ya no deja 20 minutos completos de preparación. El horario mínimo ahora es ${minima}.`, confirmText: 'Editar solicitud', cancelText: 'Cancelar', confirmColor: 'warning' })
            .subscribe(editar => { if (editar) this.abrirEdicionSolicitud(solicitud, resultado.faltantes); });
          return;
        }
        if (!resultado.disponible) {
          const detalle = resultado.faltantes.map(item => `${item.nombre}: necesita ${item.necesarias}, hay ${item.disponibles}`).join('. ');
          this.confirmDialog.confirm({ title: 'Stock insuficiente', message: `${detalle}. Puedes editar la solicitud para acordar reemplazos o reducir cantidades.`, confirmText: 'Editar solicitud', cancelText: 'Cancelar', confirmColor: 'warning' })
            .subscribe(editar => { if (editar) this.abrirEdicionSolicitud(solicitud, resultado.faltantes); });
          return;
        }
        this.confirmDialog.confirm({ title: 'Reactivar solicitud', message: 'Hay stock suficiente. ¿Deseas reservarlo nuevamente durante 20 minutos?', confirmText: 'Reactivar 20 min', confirmColor: 'success' })
          .subscribe(confirmado => { if (confirmado) this.confirmarReactivacion(solicitud); });
      },
      error: e => { this.procesando.set(null); this.toastr.error(e?.error?.message || 'No se pudo comprobar el stock.'); }
    });
  }

  editarSolicitud(solicitud: SolicitudPreorden): void {
    this.procesando.set(`revisar-solicitud-${solicitud.id}`);
    this.servicio.disponibilidadSolicitud(solicitud.id, this.sesionSeleccionada()?.token).subscribe({
      next: resultado => { this.procesando.set(null); this.abrirEdicionSolicitud(solicitud, resultado.faltantes); },
      error: () => { this.procesando.set(null); this.abrirEdicionSolicitud(solicitud, []); },
    });
  }

  private abrirEdicionSolicitud(solicitud: SolicitudPreorden, faltantes: { nombre: string }[]): void {
    this.solicitudesAbiertas.set(false);
    this.router.navigate(['/preordenes/nueva'], { queryParams: { edit: 'true', orderId: solicitud.id, solicitudCliente: 'true', solicitudEstado: solicitud.estado, faltantes: faltantes.map(item => item.nombre).join('|') } });
  }

  private confirmarReactivacion(solicitud: SolicitudPreorden): void {
    this.procesando.set(`reactivar-solicitud-${solicitud.id}`);
    this.servicio.reactivarSolicitud(solicitud.id, this.sesionSeleccionada()?.token).subscribe({
      next: () => { this.procesando.set(null); this.toastr.success('Solicitud reactivada. El stock quedó reservado por 20 minutos.'); this.cargarSolicitudes(); },
      error: e => { this.procesando.set(null); this.toastr.error(e?.error?.message || 'No se pudo reactivar la solicitud.'); }
    });
  }

  cerrarPreordenes(): void {
    this.preordenesAbiertas.set(false);
    this.consultaPreorden.set('');
  }

  activarPreorden(ficha: ServicioFicha): void {
    if (!this.sesionSeleccionada()) { this.toastr.warning('Selecciona una sesión de Mesero.'); return; }
    if (this.procesando()) return;
    if (ficha.tipo_orden === 'delivery') { this.toastr.info('El delivery se activa automáticamente tres minutos antes.'); return; }
    this.preordenConfirmar.set(ficha);
  }

  cancelarLlegadaPreorden(): void { if (!this.procesando()) this.preordenConfirmar.set(null); }

  confirmarLlegadaPreorden(): void {
    const ficha = this.preordenConfirmar();
    if (!ficha || !this.sesionSeleccionada() || this.procesando()) return;
    this.procesando.set('activar-preorden-' + ficha.id);
    this.servicio.activarPreorden(ficha.id, this.sesionSeleccionada()?.token).subscribe({
      next: () => {
        this.preordenesProgramadas.update(items => items.filter(item => item.id !== ficha.id));
        this.preordenesAsignadas.update(items => items.filter(item => item.id !== ficha.id));
        this.avisoLlegada.update(items => items.filter(item => item.id !== ficha.id));
        this.preordenConfirmar.set(null); this.procesando.set(null);
        this.toastr.success('Llegada confirmada para la preorden #' + ficha.numero_orden + '.');
        this.cargar(false);
      },
      error: error => {
        this.preordenConfirmar.set(null); this.procesando.set(null);
        if (error?.status === 409) this.toastr.info('Otro mesero ya confirmó la llegada. Se actualizará la ficha.');
        else this.toastr.error(error?.error?.message || 'No se pudo activar la preorden.');
        this.cargar(false);
      },
    });
  }

  estaVencidaPreorden(ficha: ServicioFicha): boolean { return preordenLlegadaVencida(ficha, this.relojOfertas()); }
  esPreordenProxima(ficha: ServicioFicha): boolean {
    const date = new Date(ficha.fecha_programada || '').getTime();
    return ficha.tipo_orden !== 'delivery' && Number.isFinite(date) && date <= this.relojOfertas() + 5 * 60_000;
  }
  alternarPreorden(ficha: ServicioFicha): void {
    this.preordenesDesplegadas.update(current => { const next = new Set(current); if (next.has(ficha.id)) next.delete(ficha.id); else next.add(ficha.id); return next; });
  }
  cerrarAvisoLlegada(): void { this.avisoLlegada.set([]); }
  revisarFichasPreorden(): void {
    const fichas = this.avisoLlegada();
    this.preordenesDesplegadas.update(ids => new Set([...ids, ...fichas.map(f => f.id)]));
    this.avisoLlegada.set([]);
    this.viendoAyuda.set(false); this.viendoTodas.set(false); this.viendoEntregadas.set(false);
    requestAnimationFrame(() => document.getElementById('mis-preordenes-pendientes')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }
  private claveAvisoLlegada(ficha: ServicioFicha): string { return this.sesionSeleccionada()?.user.id + ':' + ficha.id + ':' + new Date(ficha.fecha_programada || '').getTime(); }
  private leerAvisosLlegada(): Set<string> {
    try { const saved = JSON.parse(localStorage.getItem('servicio_preorden_llegada_avisos_v1') || '[]'); return new Set(Array.isArray(saved) ? saved.filter(v => typeof v === 'string') : []); }
    catch { return new Set(); }
  }
  private revisarAvisosLlegada(): void {
    const vencidas = this.misPreordenesPendientes().filter(f => preordenLlegadaVencida(f, Date.now()));
    this.avisoLlegada.update(items => items.filter(f => vencidas.some(v => v.id === f.id && v.fecha_programada === f.fecha_programada)));
    if (document.visibilityState !== 'visible' || !this.sesionSeleccionada() || this.fechaTablero() !== this.fechaHoy
      || this.avisoLlegada().length || this.preordenConfirmar() || this.procesando() || this.preordenesAbiertas() || this.mostrarIngreso() || document.querySelector('.modal-overlay,.cdk-overlay-pane')) return;
    const nuevas = vencidas.filter(f => !this.avisosLlegadaVistos.has(this.claveAvisoLlegada(f)));
    if (!nuevas.length) return;
    for (const ficha of nuevas) this.avisosLlegadaVistos.add(this.claveAvisoLlegada(ficha));
    try { localStorage.setItem('servicio_preorden_llegada_avisos_v1', JSON.stringify([...this.avisosLlegadaVistos].slice(-300))); } catch { /* El aviso sigue disponible en memoria. */ }
    this.avisoLlegada.set(nuevas);
    this.reproducirAvisoSolicitud();
  }

  buscarOrdenes(): void {
    const q = this.consultaOrden().trim();
    if (q.length < 1) { this.resultadosOrden.set([]); this.procesando.set(null); return; }
    const secuencia = ++this.busquedaOrdenSecuencia;
    this.procesando.set('buscar-orden');
    this.servicio.buscarOrdenes(q, this.sesionSeleccionada()?.token).subscribe({
      next: response => { if (secuencia !== this.busquedaOrdenSecuencia) return; this.resultadosOrden.set(response.ordenes ?? []); this.procesando.set(null); },
      error: error => { if (secuencia !== this.busquedaOrdenSecuencia) return; this.procesando.set(null); this.toastr.error(error?.error?.message || 'No se pudieron buscar órdenes.'); },
    });
  }

  actualizarConsultaOrden(valor: string): void {
    this.consultaOrden.set(valor);
    this.consultaOrdenCambios.next(valor.trim());
  }

  seleccionarOrden(orden: OrdenServicioResumen, abrirProductos = false): void {
    this.procesando.set('cargar-orden');
    this.servicio.obtenerOrden(orden.id, this.sesionSeleccionada()?.token).subscribe({
      next: response => {
        this.ordenSeleccionada.set(response.orden);
        this.procesando.set(null);
        if (abrirProductos && response.orden.puede_agregar) {
          this.abrirSelectorProducto();
        } else if (abrirProductos) {
          this.buscarOrdenAbierto.set(true);
        }
      },
      error: error => { this.procesando.set(null); this.toastr.error(error?.error?.message || 'No se pudo abrir la orden.'); },
    });
  }

  abrirEdicionOrden(ficha: ServicioFicha): void {
    const sesion = this.requerirSesion();
    if (!sesion) return;
    const tokenEdicion = sesion.token || this.auth.getToken();
    if (!tokenEdicion) {
      this.toastr.error('La sesión del mesero expiró. Vuelve a seleccionarla.');
      return;
    }
    sessionStorage.setItem('servicio_edicion_token', tokenEdicion);
    sessionStorage.setItem('servicio_edicion_orden_id', String(ficha.id));
    this.router.navigate(['/servicio/editar-pedido'], {
      queryParams: { edit: 'true', orderId: ficha.id, origen: 'servicio',
        volver: this.vistaMovilActiva(), fecha: this.fechaTablero(), ficha: this.claveFicha(ficha),
        numeroFicha: this.numeroVisualFicha(ficha),
      },
      state: { deliveryHabilitado: this.tableroDeliveryHabilitado() },
    }).then(navigated => {
      if (navigated) return;
      sessionStorage.removeItem('servicio_edicion_token');
      sessionStorage.removeItem('servicio_edicion_orden_id');
    });
  }

  solicitarCancelacionOrden(ficha: ServicioFicha): void {
    this.motivoCancelacionOrden.set('');
    this.autorizadorCancelacionId.set(null);
    this.pinAutorizacionCancelacion.set('');
    this.fichaACancelar.set(ficha);
    const sesion = this.requerirSesion();
    if (!sesion) return;
    this.cargandoAutorizadoresCancelacion.set(true);
    this.servicio.listarAutorizadoresCancelacion(sesion.token).subscribe({
      next: response => {
        this.autorizadoresCancelacion.set(response.autorizadores ?? []);
        this.cargandoAutorizadoresCancelacion.set(false);
      },
      error: error => {
        this.cargandoAutorizadoresCancelacion.set(false);
        this.toastr.error(error?.error?.message || 'No se pudieron cargar los encargados autorizados.');
      },
    });
  }

  cerrarCancelacionOrden(): void {
    this.fichaACancelar.set(null);
    this.motivoCancelacionOrden.set('');
    this.autorizadorCancelacionId.set(null);
    this.pinAutorizacionCancelacion.set('');
  }

  seleccionarAutorizadorCancelacion(value: string): void {
    const id = Number(value);
    this.autorizadorCancelacionId.set(Number.isFinite(id) && id > 0 ? id : null);
  }

  actualizarPinAutorizacion(value: string): void {
    this.pinAutorizacionCancelacion.set(value.replace(/\D/g, '').slice(0, 6));
  }

  cancelarOrden(): void {
    const ficha = this.fichaACancelar();
    const sesion = this.requerirSesion();
    const autorizadorId = this.autorizadorCancelacionId();
    const motivo = this.motivoCancelacionOrden().trim();
    const pin = this.pinAutorizacionCancelacion();
    if (!ficha || !sesion || !autorizadorId || motivo.length < 3 || !/^\d{4,6}$/.test(pin) || this.procesando() === `cancelar-orden-${ficha.id}`) return;
    this.procesando.set(`cancelar-orden-${ficha.id}`);
    this.servicio.cancelarOrden(ficha.id, { motivo, autorizador_id: autorizadorId, pin }, sesion.token).subscribe({
      next: response => {
        this.procesando.set(null);
        this.cerrarCancelacionOrden();
        this.misFichas.update(items => items.filter(item => item.id !== ficha.id));
        this.disponibles.update(items => items.filter(item => item.id !== ficha.id));
        this.todasFichas.update(items => items.filter(item => item.id !== ficha.id));
        this.toastr.success(response.message || 'Pedido cancelado y stock devuelto.');
        this.cargar(false);
      },
      error: error => {
        this.procesando.set(null);
        this.toastr.error(error?.error?.message || 'No se pudo cancelar el pedido.');
      },
    });
  }

  abrirSelectorProducto(): void {
    this.selectorProductoAbierto.set(true);
    this.productoSeleccionado.set(null);
    this.busquedaProducto.set('');
    this.servicio.listarProductos(this.sesionSeleccionada()?.token, this.reservaSesion).subscribe({
      next: response => this.productos.set((response.productos ?? []).filter(producto => producto.activo)),
      error: error => this.toastr.error(error?.error?.message || 'No se pudieron cargar los productos.'),
    });
  }

  seleccionarProducto(producto: Producto): void {
    if (!this.productoDisponible(producto)) return;
    this.productoSeleccionado.set(producto);
    this.cantidadAdicional.set(1);
    this.notaAdicional.set('');
    this.opcionesSeleccionadas.set((producto.modificadores ?? []).flatMap(grupo =>
      (grupo.opciones ?? []).filter(opcion => opcion.predeterminado && opcion.activo !== false && (!opcion.maneja_stock || opcion.stock_disponible == null || opcion.stock_disponible > 0)).map(opcion => opcion.id)));
  }

  actualizarBusquedaProducto(valor: string): void {
    this.busquedaProducto.set(valor);
    if (this.temporizadorBusquedaProducto) clearTimeout(this.temporizadorBusquedaProducto);
    const consulta = valor.trim().toLocaleLowerCase();
    if (!consulta) return;
    this.temporizadorBusquedaProducto = setTimeout(() => {
      if (this.busquedaProducto().trim().toLocaleLowerCase() !== consulta) return;
      const coincidencias = this.productosFiltrados().filter(producto => this.productoDisponible(producto));
      if (coincidencias.length === 1) this.seleccionarProducto(coincidencias[0]);
    }, 350);
  }

  productoDisponible(producto: Producto): boolean {
    const stock = this.stockProducto(producto);
    return producto.activo && (stock == null || stock > 0);
  }

  stockProducto(producto: Producto): number | null {
    const limites: number[] = [];
    if (producto.maneja_stock && (producto.stock_disponible ?? producto.stock) != null) limites.push(Number(producto.stock_disponible ?? producto.stock));
    for (const grupo of producto.modificadores ?? []) {
      const requerida = grupo.cantidad_es_maxima ? 0 : Number(grupo.cantidad_requerida ?? (grupo.requerido ? 1 : 0));
      if (!requerida) continue;
      const opciones = (grupo.opciones ?? []).filter(o => o.activo !== false);
      if (opciones.some(o => !o.maneja_stock || (o.stock_disponible ?? o.stock) == null)) continue;
      limites.push(Math.floor(opciones.reduce((suma, o) => suma + Number(o.stock_disponible ?? o.stock ?? 0), 0) / requerida));
    }
    return limites.length ? Math.max(0, Math.min(...limites)) : null;
  }

  textoStockProducto(producto: Producto): string {
    const stock = this.stockProducto(producto);
    if (stock == null) return 'Disponible';
    return stock > 0 ? `${stock} disponibles` : 'Sin stock';
  }

  toggleOpcion(grupo: ModificadorEstructurado, opcion: ModificadorOpcion): void {
    if (opcion.activo === false) return;
    const actuales = this.opcionesSeleccionadas();
    const limite = grupo.cantidad_requerida == null ? null : Number(grupo.cantidad_requerida);
    const idsGrupo = new Set((grupo.opciones ?? []).map(item => item.id));
    const seleccionadas = actuales.filter(id => idsGrupo.has(id));
    const cantidadOpcion = seleccionadas.filter(id => id === opcion.id).length;
    if (cantidadOpcion && (grupo.cantidad_es_maxima || limite == null || limite > 2)) {
      this.opcionesSeleccionadas.set(actuales.filter(id => id !== opcion.id));
      return;
    }
    if (cantidadOpcion && (limite === 1 || cantidadOpcion >= limite!)) return;
    if (opcion.maneja_stock && opcion.stock_disponible != null && opcion.stock_disponible < (cantidadOpcion + 1) * this.cantidadAdicional()) return;
    if (limite != null && seleccionadas.length >= limite) {
      if (limite > 2) return;
      const index = actuales.findIndex(id => idsGrupo.has(id) && (!cantidadOpcion || id !== opcion.id));
      if (index >= 0) this.opcionesSeleccionadas.set([...actuales.filter((_, position) => position !== index), opcion.id]);
      return;
    }
    this.opcionesSeleccionadas.set(grupo.tipo === 'unico' && limite == null
      ? [...actuales.filter(id => !idsGrupo.has(id)), opcion.id]
      : [...actuales, opcion.id]);
  }

  opcionSeleccionada(id: number): boolean { return this.opcionesSeleccionadas().includes(id); }
  cantidadOpcionSeleccionada(id: number): number { return this.opcionesSeleccionadas().filter(selected => selected === id).length; }
  problemaSeleccionAdicional(): string | null {
    const producto = this.productoSeleccionado();
    if (!producto) return null;
    const stock = this.stockProducto(producto);
    if (stock != null && this.cantidadAdicional() > stock) return 'No hay suficiente stock disponible.';
    for (const opcion of (producto.modificadores ?? []).flatMap(g => g.opciones ?? [])) {
      const disponible = opcion.stock_disponible ?? opcion.stock;
      if (opcion.maneja_stock && disponible != null && this.cantidadOpcionSeleccionada(opcion.id) * this.cantidadAdicional() > disponible) return `No hay suficientes unidades de ${opcion.nombre}.`;
    }
    const activasProducto = new Set((producto.modificadores ?? []).flatMap(grupo => (grupo.opciones ?? []).filter(opcion => opcion.activo !== false).map(opcion => opcion.id)));
    if (this.opcionesSeleccionadas().some(id => !activasProducto.has(id))) return 'Una opción fue desactivada. Elige otra.';
    for (const grupo of producto.modificadores ?? []) {
      const activas = new Set((grupo.opciones ?? []).filter(opcion => opcion.activo !== false).map(opcion => opcion.id));
      const elegidas = this.opcionesSeleccionadas().filter(id => (grupo.opciones ?? []).some(opcion => opcion.id === id));
      if (elegidas.some(id => !activas.has(id))) return `Una opción de ${grupo.nombre} fue desactivada. Elige otra.`;
      if (grupo.cantidad_requerida != null) {
        const limite = Number(grupo.cantidad_requerida);
        if (grupo.cantidad_es_maxima ? elegidas.length > limite : elegidas.length !== limite) return `Debes elegir ${grupo.cantidad_es_maxima ? 'hasta' : 'exactamente'} ${limite} en ${grupo.nombre}.`;
      } else if (grupo.requerido && elegidas.length === 0) return `Elige una opción de ${grupo.nombre}.`;
    }
    return null;
  }
  disminuirCantidadAdicional(): void { this.cantidadAdicional.set(Math.max(1, this.cantidadAdicional() - 1)); }
  aumentarCantidadAdicional(): void { this.cantidadAdicional.set(Math.min(20, this.cantidadAdicional() + 1)); }

  agregarAdicional(): void {
    const orden = this.ordenSeleccionada();
    const producto = this.productoSeleccionado();
    if (!orden || !producto || this.reservando() || this.procesando() === 'agregar-adicional') return;
    if (!producto.activo) { this.toastr.warning(producto.nombre + ' está desactivado. Selecciona otro producto.'); return; }
    const problema = this.problemaSeleccionAdicional();
    if (problema) { this.toastr.warning(problema); return; }
    this.procesando.set('agregar-adicional');
    this.servicio.agregarAdicional(orden.id, {
      producto_id: producto.id,
      reserva_sesion: this.reservaSesion,
      cantidad: this.cantidadAdicional(),
      nota: this.notaAdicional().trim() || null,
      modificador_opcion_ids: this.opcionesSeleccionadas(),
    }, this.sesionSeleccionada()?.token).subscribe({
      next: response => {
        this.ordenSeleccionada.set(response.orden);
        this.selectorProductoAbierto.set(false);
        this.productoSeleccionado.set(null);
        this.procesando.set(null);
        this.viendoEntregadas.set(false);
        this.toastr.success('Producto agregado a la orden.');
        this.cargar(false);
      },
      error: error => { this.procesando.set(null); this.toastr.error(error?.error?.message || 'No se pudo agregar el producto.'); },
    });
  }

  cargar(mostrarCarga = true): void {
    this.cancelarRecargaTablero();
    if (this.cerrandoSesion || (!this.sesionSeleccionada() && this.esAccesoPrincipal())) return;
    if (this.fichasSaliendo().size) {
      this.programarRecargaTablero();
      return;
    }
    if (mostrarCarga) this.loading.set(true);
    const sesion = this.sesionSeleccionada();
    this.cargaSub?.unsubscribe();
    this.cargaSub = this.servicio.listar(sesion?.token, this.fechaTablero()).subscribe({
      next: tablero => {
        this.tableroDeliveryHabilitado.set(tablero.tablero_delivery_habilitado === true);
        if (!this.tableroDeliveryHabilitado()) this.viendoTableroDelivery.set(false);
        // Una lectura iniciada antes del guardado no debe deshacer el check optimista.
        const confirmaciones = this.confirmacionesPendientes();
        if (confirmaciones.size) {
          const pendientes = new Map([...this.misFichas(), ...this.todasFichas()].flatMap(ficha => ficha.detalles)
            .filter(detalle => confirmaciones.has(detalle.id)).map(detalle => [detalle.id, detalle]));
          for (const fichas of [tablero.todas_fichas, tablero.disponibles, tablero.mis_fichas]) {
            for (const ficha of fichas ?? []) {
              if (!ficha.detalles.some(detalle => pendientes.has(detalle.id))) continue;
              ficha.detalles = ficha.detalles.map(detalle => pendientes.has(detalle.id)
                ? { ...detalle, listo: pendientes.get(detalle.id)!.listo, servido: pendientes.get(detalle.id)!.servido } : detalle);
              ficha.listos = ficha.detalles.filter(detalle => detalle.listo).length;
              ficha.todo_listo = ficha.listos === ficha.detalles.length;
            }
          }
        }
        if (typeof tablero.modo_logros_habilitado === 'boolean') this.configuracion.modoLogrosHabilitado.set(tablero.modo_logros_habilitado);
        this.ayudasPendientes.set((tablero.ayudas_pendientes ?? []).filter(ayuda => ayuda.fecha === this.fechaLocal(new Date())));
        this.logros.set(tablero.logros ?? null);
        this.colasEstaciones.set(tablero.cola_estaciones ?? []);
        this.todasFichas.set(this.ordenarPorLlegada(tablero.todas_fichas ?? []));
        this.disponibles.set(this.ordenarPorLlegada(tablero.disponibles ?? []));
        this.misFichas.set(this.ordenarPorLlegada(tablero.mis_fichas ?? []));
        this.misEntregadas.set(tablero.mis_entregadas ?? []);
        this.preordenesProgramadas.set((tablero.preordenes_programadas ?? []).filter(f => this.fechaLocal(new Date(f.fecha_programada || '')) === this.fechaHoy));
        this.preordenesAsignadas.set(tablero.mis_preordenes_programadas ?? (tablero.preordenes_programadas ?? []).filter(f => f.mesero_id === this.sesionSeleccionada()?.user.id));
        if (this.abrirDeliveryAlCargar) {
          this.abrirDeliveryAlCargar = false;
          this.navegarServicioMovil('delivery');
        }
        if (tablero.disponibilidad) this.aplicarDisponibilidad(tablero.disponibilidad);
        const fichaSalida = this.fichaSalidaInmediataActual();
        if (this.salidaInmediataFichaId() !== null && (!fichaSalida || !this.tieneSalidaInmediataServicio(fichaSalida))) {
          this.cerrarSalidaInmediata();
        }
        const sesionActual = this.sesionSeleccionada();
        if (sesionActual) this.guardarTableroSesion(sesionActual);
        this.loading.set(false);
        this.enfocarFichaDesdeNotificacion();
      },
      error: error => {
        this.loading.set(false);
        if (error.status === 401 && sesion) {
          if (this.sesiones401Notificadas.has(sesion.session_id)) return;
          this.sesiones401Notificadas.add(sesion.session_id);
          this.quitarSesionLocal(sesion.session_id);
          this.toastr.warning('La sesión de Servicio expiró. Ingresa nuevamente.');
          if (sesion.principal) {
            this.finalizarSalidaDelDispositivo();
            this.auth.salirSoloDeEsteDispositivo();
          } else {
            this.cargar(false);
          }
          return;
        }
        if (connectivityFailure(error) && sesion) {
          void this.deliveryLocal.leer(sesion.user.id).then(datos => {
            if (this.sesionSeleccionada()?.session_id === sesion.session_id && Object.keys(datos.tableros).length) {
              this.tableroDeliveryHabilitado.set(true);
            }
          }).catch(() => undefined);
        } else {
          this.toastr.error(error?.error?.message || 'No se pudo actualizar Servicio.');
        }
      }
    });
  }

  seleccionarSesion(sesion: ServicioSesion): void {
    const anterior = this.sesionSeleccionada();
    if (anterior?.session_id === sesion.session_id) return;
    if (anterior) this.guardarTableroSesion(anterior);
    this.sesiones401Notificadas.delete(sesion.session_id);
    this.viendoTableroDelivery.set(false);
    this.tableroDeliveryHabilitado.set(false);
    this.sesionSeleccionada.set(sesion);
    this.reiniciarPaginaHistorial();
    this.viendoAyuda.set(false);
    this.notificacionesAbiertas.set(false);
    this.ayudasPendientes.set([]);
    this.logros.set(null);
    this.colasEstaciones.set([]);
    this.estacionColaSeleccionada.set(null);
    this.meseroDisponible.set(true);
    this.ocupadoHasta.set(null);
    this.avisoFinOcupadoMostrado = false;
    const cache = this.tableroPorSesion.get(this.claveTableroSesion(sesion));
    this.misFichas.set(cache?.mis_fichas ?? []);
    this.misEntregadas.set(cache?.mis_entregadas ?? []);
    this.loading.set(false);
    this.cargar(false);
  }

  abrirCalendario(input: HTMLInputElement): void {
    input.focus();
    try { input.showPicker?.(); } catch { /* El campo sigue disponible para edición por teclado. */ }
  }

  cambiarFechaTablero(value: string): void {
    if (!value) return;
    this.reiniciarPaginaHistorial();
    this.colasEstaciones.set([]);
    this.estacionColaSeleccionada.set(null);
    this.fechaTablero.set(value);
    this.cargar();
  }

  volverAHoy(): void {
    const hoy = this.fechaHoy;
    if (this.fechaTablero() === hoy) return;
    this.cambiarFechaTablero(hoy);
  }

  abrirIngreso(): void {
    if (!this.permiteSesionesPin()) return;
    this.mostrarIngreso.set(true);
    this.meseroSeleccionado.set(null);
    this.pin.reset();
    this.errorIngreso.set(null);
    if (this.meseros().length) return;
    this.auth.listarMeserosAccesoRapido().subscribe({
      next: response => this.meseros.set(response.meseros ?? []),
      error: () => this.errorIngreso.set('No se pudo cargar la lista de meseros.')
    });
  }

  elegirMesero(mesero: Mesero): void {
    if (this.sesiones().some(sesion => sesion.user.id === mesero.id)) {
      this.toastr.info(`${mesero.name} ya tiene una sesión activa en este dispositivo.`);
      return;
    }
    this.meseroSeleccionado.set(mesero);
    this.pin.reset();
    this.errorIngreso.set(null);
  }

  ingresar(): void {
    const mesero = this.meseroSeleccionado();
    if (!mesero || this.pin.invalid || this.procesando() === 'ingreso') {
      this.pin.markAsTouched();
      return;
    }
    this.procesando.set('ingreso');
    this.auth.loginConPin(mesero.id, this.pin.value).subscribe({
      next: response => {
        const sesion: ServicioSesion = {
          session_id: response.session_id,
          token: response.token,
          expires_at: Date.now() + response.expires_in * 1000,
          user: { id: response.user.id, name: response.user.name }
        };
        this.sesiones.set(this.servicio.agregarSesion(sesion));
        this.sesionSeleccionada.set(sesion);
        this.sesiones401Notificadas.delete(sesion.session_id);
        this.mostrarIngreso.set(false);
        this.procesando.set(null);
        this.pin.reset();
        this.cargar(false);
      },
      error: error => {
        this.errorIngreso.set(error?.error?.message || 'PIN incorrecto.');
        this.procesando.set(null);
        this.pin.reset();
      }
    });
  }

  tomar(ficha: ServicioFicha): void {
    const sesion = this.requerirSesion();
    const clave = this.claveFicha(ficha);
    if (!sesion || this.procesando() === `tomar-${clave}`) return;
    const indiceOriginal = this.disponibles().findIndex(item => this.claveFicha(item) === clave);
    this.registrarActualizacionLocal(ficha.id);
    this.disponibles.update(fichas => fichas.filter(item => this.claveFicha(item) !== clave));
    this.misFichas.update(fichas => fichas.some(item => this.claveFicha(item) === clave)
      ? fichas
      : [...fichas, { ...ficha, mesero: sesion.user.name, mesero_id: sesion.user.id }]);
    this.procesando.set(`tomar-${clave}`);
    this.servicio.tomar(ficha.id, ficha.destino_entrega, sesion.token).subscribe({
      next: response => {
        this.procesando.set(null);
        if (response.recomendacion) this.toastr.info(response.recomendacion);
        this.cargar(false);
      },
      error: error => {
        this.descartarActualizacionLocal(ficha.id);
        this.misFichas.update(fichas => fichas.filter(item => this.claveFicha(item) !== clave));
        this.disponibles.update(fichas => {
          if (fichas.some(item => this.claveFicha(item) === clave)) return fichas;
          const restauradas = [...fichas];
          restauradas.splice(Math.max(0, indiceOriginal), 0, ficha);
          return restauradas;
        });
        this.procesando.set(null);
        this.toastr.warning(error?.error?.message || 'La ficha ya fue tomada.');
        this.cargar(false);
      }
    });
  }

  private enfocarFichaDesdeNotificacion(): void {
    const fichaId = this.fichaDesdeNotificacion;
    if (!fichaId) return;
    const fichas = this.viendoTodas() ? this.todasFichas() : this.viendoEntregadas() ? this.misEntregadas()
      : this.viendoAyuda() ? [...this.disponibles(), ...this.todasFichas()] : this.misFichas();
    const ficha = fichas.find(item => this.claveFicha(item) === String(fichaId) || item.id === fichaId);
    if (!ficha) return;
    this.fichaDesdeNotificacion = null;
    window.setTimeout(() => {
      const tarjeta = document.getElementById(`servicio-ficha-${this.claveFicha(ficha)}`);
      (tarjeta?.querySelector('.service-category-guide') ?? tarjeta)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { ficha: null, fichaEditada: null },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    }, 80);
  }

  aceptarOfertaAsistente(oferta: OfertaAsistenteMesero): void {
    if ((oferta.tipo === 'salida_inmediata' || oferta.tipo === 'salida_reservada') && oferta.detalle) {
      if (oferta.tipo === 'salida_reservada') this.pausarNuevasOfertas();
      this.colaborar(oferta.detalle.id, oferta.tipo === 'salida_inmediata' ? 'llevar' : 'entregar');
      return;
    }
    if (oferta.tipo === 'asignacion') {
      this.pausarNuevasOfertas();
      this.tomar(oferta.ficha);
      return;
    }
    if (oferta.tipo === 'apoyo_reservado') this.pausarNuevasOfertas();
    this.procesarApoyo(oferta.ficha, oferta.tipo === 'apoyo' ? 'llevar' : 'entregar');
  }

  pasarOfertaAsistente(oferta: OfertaAsistenteMesero): void {
    if (oferta.tipo === 'salida_reservada' && oferta.detalle) {
      this.pausarNuevasOfertas();
      this.colaborar(oferta.detalle.id, 'cancelar');
      return;
    }
    if (oferta.tipo === 'apoyo_reservado') {
      this.pausarNuevasOfertas();
      this.procesarApoyo(oferta.ficha, 'cancelar');
      return;
    }
    const sesion = this.sesionSeleccionada();
    if (!sesion) return;
    const clave = oferta.tipo === 'salida_inmediata' && oferta.detalle
      ? `${sesion.user.id}:inmediata:${oferta.detalle.id}`
      : `${sesion.user.id}:ficha:${oferta.ficha.id}`;
    const siguientes = {
      ...this.ofertasPasadas(),
      [clave]: Date.now() + this.pausaOfertaMs,
      [`${sesion.user.id}:pausa`]: Date.now() + this.pausaEntreOfertasMs,
    };
    this.ofertasPasadas.set(siguientes);
    this.guardarOfertasPasadas(siguientes);
    this.relojOfertas.set(Date.now());
    this.toastr.info(oferta.tipo === 'salida_inmediata'
      ? 'La sopa o bebida se ofrecerá a otro mesero.'
      : 'La ficha se ofrecerá a otro mesero. Volverá a consultarte en 2 minutos si sigue libre.');
  }

  private pausarNuevasOfertas(): void {
    const sesion = this.sesionSeleccionada();
    if (!sesion) return;
    const siguientes = {
      ...this.ofertasPasadas(),
      [`${sesion.user.id}:pausa`]: Date.now() + this.pausaEntreOfertasMs,
    };
    this.ofertasPasadas.set(siguientes);
    this.guardarOfertasPasadas(siguientes);
    this.relojOfertas.set(Date.now());
  }

  procesarApoyo(ficha: ServicioFicha, accion: 'llevar' | 'cancelar' | 'entregar'): void {
    const sesion = this.requerirSesion();
    const claveProceso = `apoyo-${accion}-${ficha.id}`;
    if (!sesion || this.procesando() === claveProceso) return;
    this.procesando.set(claveProceso);
    this.servicio.apoyar(ficha.id, accion, ficha.destino_entrega, sesion.token).subscribe({
      next: () => {
        this.procesando.set(null);
        this.toastr.success(accion === 'llevar'
          ? `Ficha #${ficha.numero_orden} reservada. Llévala completa.`
          : accion === 'cancelar' ? 'La ficha volvió a quedar disponible.' : 'Pedido entregado.');
        this.cargar(false);
      },
      error: error => {
        this.procesando.set(null);
        this.toastr.warning(error?.error?.message || 'No se pudo actualizar la ayuda.');
        this.cargar(false);
      },
    });
  }

  darToqueCocina(ficha: ServicioFicha): void {
    const sesion = this.requerirSesion();
    if (!sesion || !ficha.destino_entrega) return;
    const claveProceso = `toque-cocina-${ficha.ficha_clave || ficha.id}`;
    if (this.procesando()) return;
    this.procesando.set(claveProceso);
    this.servicio.darToqueCocina(ficha.id, ficha.destino_entrega, sesion.token).subscribe({
      next: respuesta => {
        this.procesando.set(null);
        this.toastr.success(respuesta.message || 'Toque enviado a Cocina y Parrilla.');
      },
      error: error => {
        this.procesando.set(null);
        this.toastr.warning(error?.error?.message || 'No se pudo enviar el toque.');
      },
    });
  }

  resumenOferta(ficha: ServicioFicha): string {
    return ficha.detalles.map(detalle => `${detalle.cantidad}× ${detalle.producto}`).join(' · ');
  }

  confirmar(detalleId: number, servidoMostrado?: boolean): void {
    const sesion = this.requerirSesion();
    if (!sesion || this.confirmacionesPendientes().has(detalleId)) return;
    const ficha = [...this.misFichas(), ...this.todasFichas()].find(item => item.detalles.some(detalle => detalle.id === detalleId));
    const detalle = ficha?.detalles.find(item => item.id === detalleId);
    if (!ficha || !detalle || ficha.estado === 'entregado') return;
    if (this.viendoAyuda() && detalle.servido && !this.puedeMarcarAyuda(ficha, detalle)) {
      this.toastr.warning('Este producto fue entregado por ' + (detalle.entregado_por || 'otro mesero') + '. En Ayudar solo puedes desmarcar tus propias entregas. El mesero responsable puede corregirlo desde Mis fichas.', 'No puedes desmarcar esta entrega');
      return;
    }
    if (servidoMostrado ?? detalle.servido) {
      this.confirmDialog.confirm({
        title: 'Desmarcar producto servido',
        message: `¿Confirmas que deseas devolver “${detalle.producto}” a su estado anterior? Volverá a aparecer en Cocina o Parrilla si aún estaba en preparación.`,
        confirmText: 'Sí, desmarcar',
        cancelText: 'Cancelar',
        confirmColor: 'warning',
      }).subscribe(confirmado => {
        if (confirmado) this.desconfirmarDetalle(ficha, detalle, sesion.token);
      });
      return;
    }
    const estadoAnterior = { listo: detalle.listo, servido: !!detalle.servido };
    this.cargaSub?.unsubscribe();
    this.registrarActualizacionLocal(ficha.id);
    this.actualizarDetalleLocal(detalleId, true, true);
    this.marcarConfirmacionPendiente(detalleId, true);
    this.servicio.confirmar(detalleId, sesion.token, this.viendoAyuda()).subscribe({
      next: () => {
        this.cargaSub?.unsubscribe();
        this.actualizarDetalleLocal(detalleId, true, true);
        this.marcarConfirmacionPendiente(detalleId, false);
        const sesionActual = this.sesionSeleccionada();
        if (sesionActual) this.guardarTableroSesion(sesionActual);
        if (this.viendoAyuda()) this.cargar(false);
      },
      error: error => {
        this.descartarActualizacionLocal(ficha.id);
        this.actualizarDetalleLocal(detalleId, estadoAnterior.listo, estadoAnterior.servido);
        this.marcarConfirmacionPendiente(detalleId, false);
        this.toastr.warning(error?.error?.message || 'No se pudo confirmar el producto.');
        this.cargar(false);
      }
    });
  }

  private readonly claveGuiaEntregaCategoria = 'tonito:guia-entrega-categoria-v2';
  private readonly guiaEntregaCategoriaVista = signal(this.leerGuiaEntregaCategoria());
  private readonly anclaGuiaEntregaCategoria = viewChild<ElementRef<HTMLElement>>('anclaGuiaEntregaCategoria');
  private guiaEntregaCategoriaSituada = false;
  readonly destinoGuiaEntregaCategoria = computed(() => {
    if (this.guiaEntregaCategoriaVista() || !this.sesionSeleccionada()
      || this.viendoAyuda() || this.viendoTodas() || this.viendoEntregadas()) return null;
    for (const ficha of this.misFichas()) {
      for (const grupos of this.agruparCategoriasFicha(this.agruparDetalles(ficha))) {
        const id = grupos[0].categoriaId;
        if (id && this.claveEntregaCategoria(ficha, id)) return { ficha: this.claveFicha(ficha), id };
      }
    }
    return null;
  });

  private guiaEntregaFueraDeVista(): HTMLElement | null {
    if (this.guiaEntregaCategoriaSituada) return null;
    const guia = this.anclaGuiaEntregaCategoria()?.nativeElement;
    if (!guia) return null;
    this.guiaEntregaCategoriaSituada = true;
    if (this.route.snapshot.queryParamMap.has('ficha')) return null;

    const arriba = guia.parentElement?.getBoundingClientRect().top ?? guia.getBoundingClientRect().top;
    const abajo = guia.getBoundingClientRect().bottom;
    return arriba < 48 || abajo > window.innerHeight - 24 ? guia : null;
  }

  private leerGuiaEntregaCategoria(): boolean {
    try { return localStorage.getItem(this.claveGuiaEntregaCategoria) === '1'; }
    catch { return false; }
  }

  cerrarGuiaEntregaCategoria(): void {
    this.guiaEntregaCategoriaVista.set(true);
    try { localStorage.setItem(this.claveGuiaEntregaCategoria, '1'); } catch {}
  }

  etiquetaEntregaCategoria(categoria: string): string {
    switch (categoria.toLocaleLowerCase('es')) {
      case 'pescados': return 'Todos los pescados';
      case 'pollos': return 'Todos los pollos';
      case 'bebidas': return 'Todas las bebidas';
      default: return `Entregar todo · ${categoria}`;
    }
  }

  productosParaEntregaCategoria(ficha: ServicioFicha, categoriaId: number): ServicioDetalle[] {
    const sesion = this.sesionSeleccionada();
    if (!sesion || ficha.mesero_id !== sesion.user.id || ficha.estado === 'entregado' || ficha.estado === 'cancelado'
      || ficha.version == null || !ficha.destino_entrega || this.viendoAyuda()) return [];
    const detalles = ficha.detalles.filter(detalle => detalle.categoria_directa_id === categoriaId && !detalle.servido);
    return detalles.length >= 2 && detalles.every(detalle => (!detalle.llevando_por_id || detalle.llevando_por_id === sesion.user.id)
      && !this.confirmacionesPendientes().has(detalle.id)) ? detalles : [];
  }

  confirmarEntregaCategoria(ficha: ServicioFicha, categoriaId: number, categoria: string): void {
    const sesion = this.sesionSeleccionada();
    const detalles = this.productosParaEntregaCategoria(ficha, categoriaId);
    if (!sesion || !detalles.length || ficha.version == null) return;
    const version = ficha.version;
    const guia = this.destinoGuiaEntregaCategoria();
    if (guia?.ficha === this.claveFicha(ficha) && guia?.id === categoriaId) this.cerrarGuiaEntregaCategoria();
    const cantidad = detalles.reduce((total, detalle) => total + detalle.cantidad, 0);
    const ids = detalles.map(detalle => detalle.id);
    this.cargaSub?.unsubscribe();
    this.confirmacionesPendientes.update(pendientes => new Set([...pendientes, ...ids]));
    this.servicio.entregarCategoria(ficha.id, ficha.destino_entrega, version, categoriaId, ids, sesion.token).subscribe({
      next: respuesta => {
        this.actualizarDetallesLocales(respuesta.detalle_ids.map(id => ({ id, listo: true, servido: true })), ficha.id);
        this.toastr.success(`${categoria} · ${cantidad} productos entregados`);
        this.programarRecargaTablero();
      },
      error: error => {
        this.toastr.warning(error?.error?.message || 'No se pudo entregar esta categoría.');
        this.programarRecargaTablero();
      },
    }).add(() => this.confirmacionesPendientes.update(pendientes => {
      const restantes = new Set(pendientes);
      ids.forEach(id => restantes.delete(id));
      return restantes;
    }));
  }

  private desconfirmarDetalle(ficha: ServicioFicha, detalle: ServicioDetalle, token?: string): void {
    if (this.confirmacionesPendientes().has(detalle.id)) return;
    this.cargaSub?.unsubscribe();
    this.registrarActualizacionLocal(ficha.id);
    this.marcarConfirmacionPendiente(detalle.id, true);
    this.servicio.desconfirmar(detalle.id, token).subscribe({
      next: estado => {
        this.cargaSub?.unsubscribe();
        this.actualizarDetalleLocal(detalle.id, estado.listo, false, estado.preparacion);
        this.marcarConfirmacionPendiente(detalle.id, false);
        const sesionActual = this.sesionSeleccionada();
        if (sesionActual) this.guardarTableroSesion(sesionActual);
        this.cargar(false);
      },
      error: error => {
        this.descartarActualizacionLocal(ficha.id);
        this.marcarConfirmacionPendiente(detalle.id, false);
        this.toastr.warning(error?.error?.message || 'No se pudo desmarcar el producto servido.');
        this.cargar(false);
      },
    });
  }

  readonly esFichaDeMesa = esFichaDeMesa;
  readonly destinoVisualFicha = destinoVisualFicha;
  readonly faltanCubiertos = faltanCubiertos;

  alternarCubiertos(ficha: ServicioFicha): void {
    const sesion = this.requerirSesion();
    if (!sesion || !esFichaDeMesa(ficha) || this.procesando() === `cubiertos-${ficha.id}`) return;
    const anterior = !!ficha.cubiertos_entregados;
    const siguiente = !anterior;
    const clave = this.claveFicha(ficha);
    this.registrarActualizacionLocal(ficha.id);
    this.actualizarCubiertosLocal(clave, siguiente);
    this.procesando.set(`cubiertos-${ficha.id}`);
    this.servicio.actualizarCubiertos(ficha.id, siguiente, sesion.token).subscribe({
      next: () => {
        this.procesando.set(null);
        const sesionActual = this.sesionSeleccionada();
        if (sesionActual) this.guardarTableroSesion(sesionActual);
      },
      error: error => {
        this.descartarActualizacionLocal(ficha.id);
        this.actualizarCubiertosLocal(clave, anterior);
        this.procesando.set(null);
        this.toastr.warning(error?.error?.message || 'No se pudo actualizar el estado de los cubiertos.');
        this.cargar(false);
      },
    });
  }

  private marcarConfirmacionPendiente(detalleId: number, pendiente: boolean): void {
    this.confirmacionesPendientes.update(actuales => {
      const siguientes = new Set(actuales);
      if (pendiente) siguientes.add(detalleId);
      else siguientes.delete(detalleId);
      return siguientes;
    });
  }

  abrirUbicacion(ficha: ServicioFicha): void {
    this.fichaUbicacion.set(ficha);
    this.editandoUbicacion.set(false);
    this.eliminandoFotoUbicacion.set(false);
  }

  editarUbicacion(): void {
    const ubicacion = this.fichaUbicacion()?.ubicacion_entrega;
    this.ubicacionForm.reset({
      direccion: ubicacion?.direccion ?? '',
      referencia_ubicacion: ubicacion?.referencia ?? '',
      latitud: ubicacion?.latitud ?? null,
      longitud: ubicacion?.longitud ?? null,
      foto_local: null,
    });
    this.eliminandoFotoUbicacion.set(false);
    this.editandoUbicacion.set(true);
  }

  actualizarPuntoEntrega(ubicacion: MapLocation): void { this.ubicacionForm.patchValue(ubicacion); }

  guardarUbicacion(): void {
    const ficha = this.fichaUbicacion();
    if (!ficha?.cliente_id || this.procesando() === 'guardar-ubicacion') return;
    const data = new FormData();
    const valores = this.ubicacionForm.value;
    data.append('direccion', valores.direccion ?? '');
    data.append('referencia_ubicacion', valores.referencia_ubicacion ?? '');
    if (valores.latitud != null) data.append('latitud', String(valores.latitud));
    if (valores.longitud != null) data.append('longitud', String(valores.longitud));
    if (valores.foto_local instanceof File) data.append('foto_local', valores.foto_local);
    if (this.eliminandoFotoUbicacion()) data.append('eliminar_foto', '1');
    this.procesando.set('guardar-ubicacion');
    this.servicio.actualizarUbicacionCliente(ficha.cliente_id, data, this.sesionSeleccionada()?.token).subscribe({
      next: response => {
        const actualizar = (items: ServicioFicha[]) => items.map(item => item.cliente_id === ficha.cliente_id
          ? { ...item, ubicacion_entrega: response.ubicacion_entrega }
          : item);
        this.misFichas.update(actualizar);
        this.todasFichas.update(actualizar);
        this.disponibles.update(actualizar);
        this.fichaUbicacion.update(item => item ? { ...item, ubicacion_entrega: response.ubicacion_entrega } : null);
        this.procesando.set(null);
        this.editandoUbicacion.set(false);
        this.toastr.success('Ubicación actualizada.');
      },
      error: error => {
        this.procesando.set(null);
        this.toastr.error(error?.error?.message || 'No se pudo guardar la ubicación.');
      },
    });
  }

  indicacionesUrl(ficha: ServicioFicha): string | null {
    const ubicacion = ficha.ubicacion_entrega;
    if (ubicacion?.latitud == null || ubicacion.longitud == null) return null;
    const destino = encodeURIComponent(`${ubicacion.latitud},${ubicacion.longitud}`);
    const origen = this.configuracion.ubicacionRestaurante();
    if (!origen) return `https://www.google.com/maps/search/?api=1&query=${destino}`;
    return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(`${origen.latitud},${origen.longitud}`)}&destination=${destino}&travelmode=walking`;
  }

  agruparDetalles(ficha: ServicioFicha): GrupoDetalleServicio[] {
    const guardados = ServicioHome.gruposPorDetalles.get(ficha.detalles);
    if (guardados) return guardados;
    const grupos = this.agruparListaDetalles(ficha.detalles, true);
    ServicioHome.gruposPorDetalles.set(ficha.detalles, grupos);
    return grupos;
  }

  private readonly categoriasPorGrupos = new WeakMap<GrupoDetalleServicio[], GrupoDetalleServicio[][]>();

  agruparCategoriasFicha(grupos: GrupoDetalleServicio[]): GrupoDetalleServicio[][] {
    const guardadas = this.categoriasPorGrupos.get(grupos);
    if (guardadas) return guardadas;
    const categorias: GrupoDetalleServicio[][] = [];
    for (const grupo of grupos) {
      if (grupo.inicioCategoria) categorias.push([]);
      categorias.at(-1)?.push(grupo);
    }
    this.categoriasPorGrupos.set(grupos, categorias);
    return categorias;
  }

  claveEntregaCategoria(ficha: ServicioFicha, categoriaId?: number | null): string {
    if (!categoriaId) return '';
    const ids = this.productosParaEntregaCategoria(ficha, categoriaId).map(detalle => detalle.id);
    return ids.length ? [ficha.version, ...ids].join(':') : '';
  }

  agruparDetallesOrden(detalles: ServicioFicha['detalles']): GrupoDetalleServicio[] {
    return this.agruparListaDetalles(detalles, false);
  }

  private agruparListaDetalles(detalles: ServicioFicha['detalles'], separarPorEstado: boolean): GrupoDetalleServicio[] {
    const grupos = new Map<string, GrupoDetalleServicio>();
    detalles.forEach(detalle => {
      const opciones = [...(detalle.opciones || [])].sort((a, b) => a.localeCompare(b));
      const nota = detalle.nota?.trim() || null;
      const precioUnitario = Number(detalle.precio_unitario ?? 0);
      const categoria = (separarPorEstado ? detalle.categoria_directa : null)?.trim() || detalle.categoria?.trim() || 'Sin categoría';
      const categoriaId = separarPorEstado ? detalle.categoria_directa_id : null;
      const estado = separarPorEstado ? [detalle.listo, detalle.llevando_por_id, detalle.servido, detalle.entregado_por,
        detalle.preparacion?.cocina, detalle.preparacion?.parrilla] : null;
      const clave = JSON.stringify([detalle.producto_id ?? null, categoriaId, categoria, detalle.producto.trim().toLocaleLowerCase(), precioUnitario.toFixed(2), opciones.map(opcion => opcion.toLocaleLowerCase()), detalle.opciones_resumen ?? null, nota?.toLocaleLowerCase() || '', estado]);
      const grupo: GrupoDetalleServicio = grupos.get(clave) || {
        clave,
        categoria,
        categoriaId,
        cantidad: 0,
        producto: detalle.producto,
        imagenUrl: detalle.imagen_url,
        precioUnitario,
        opciones,
        opcionesEstilo: detalle.opciones_resumen?.map(nombre => ({ nombre })) ?? detalle.opciones_estilo ?? opciones.map(nombre => ({ nombre })),
        nota,
        listo: detalle.listo,
        detalles: [],
      };
      grupo.cantidad += Number(detalle.cantidad || 1);
      grupo.detalles.push(detalle);
      grupos.set(clave, grupo);
    });
    const ordenados = [...grupos.values()].sort((a, b) => a.categoria.localeCompare(b.categoria, 'es') || (a.categoriaId ?? 0) - (b.categoriaId ?? 0));
    return ordenados.map((grupo, indice) => ({ ...grupo, inicioCategoria: indice === 0 || ordenados[indice - 1].categoria !== grupo.categoria || ordenados[indice - 1].categoriaId !== grupo.categoriaId }));
  }

  abrirTodas(): void {
    if (!this.viendoTodas()) this.reiniciarPaginaHistorial();
    this.viendoAyuda.set(false);
    this.viendoTodas.set(true);
    this.cargar(false);
  }

  abrirEntregadas(): void {
    if (this.viendoTodas() || !this.viendoEntregadas()) this.reiniciarPaginaHistorial();
    this.viendoTodas.set(false);
    this.viendoAyuda.set(false);
    this.viendoEntregadas.set(true);
  }

  reiniciarPaginaHistorial(): void {
    this.paginaHistorial.set(1);
  }

  moverPaginaHistorial(paso: -1 | 1, inicio: HTMLElement): void {
    const { pagina, paginas } = this.historialVisible();
    this.paginaHistorial.set(Math.max(1, Math.min(pagina + paso, paginas)));
    inicio.scrollIntoView({ block: 'start' });
  }

  resolverAyuda(ayuda: ServicioAyuda, confirmada: boolean): void {
    const sesion = this.requerirSesion();
    if (!sesion || this.procesando()) return;
    this.procesando.set('ayuda-' + ayuda.orden_id);
    this.servicio.resolverAyuda(ayuda, confirmada, sesion.token).subscribe({
      next: () => { this.procesando.set(null); this.cargar(false); },
      error: error => { this.procesando.set(null); this.toastr.warning(error?.error?.message || 'No se pudo resolver la ayuda.'); this.cargar(false); },
    });
  }

  colaborar(detalleId: number, accion: 'llevar' | 'cancelar' | 'entregar'): void {
    const sesion = this.requerirSesion();
    if (!sesion || this.procesando()) return;
    this.procesando.set('colaborar-' + detalleId);
    this.servicio.colaborar(detalleId, accion, sesion.token).subscribe({
      next: () => { this.procesando.set(null); this.cargar(false); },
      error: error => { this.procesando.set(null); this.toastr.warning(error?.error?.message || 'No se pudo registrar la entrega.'); this.cargar(false); },
    });
  }

  estadoFicha(ficha: ServicioFicha): string {
    return ({ pendiente: 'Pendiente', preparando: 'En preparación', listo: 'Listo', entregado: 'Entregado', cancelado: 'Cancelado' } as Record<string, string>)[ficha.estado ?? ''] ?? 'En atención';
  }

  tieneProductosEnCamino(ficha: ServicioFicha): boolean {
    return ficha.detalles.some(detalle => !!detalle.llevando_por_id);
  }

  formatearPrecio(precio: number | string): string {
    return formatCurrency(precio);
  }

  formatearEspera(minutos: number): string {
    const total = Math.max(0, Math.floor(Number(minutos) || 0));
    if (total < 60) return `${total}m`;
    const horas = Math.floor(total / 60);
    const restantes = total % 60;
    return restantes ? `${horas}h ${restantes}m` : `${horas}h`;
  }

  claveFicha(ficha: ServicioFicha): string {
    return ficha.ficha_clave || String(ficha.id);
  }

  numeroVisualFicha(ficha: ServicioFicha): string {
    return `#${ficha.numero_orden}${ficha.sufijo_ficha ? `-${ficha.sufijo_ficha}` : ''}`;
  }

  entregar(ficha: ServicioFicha): void {
    const sesion = this.requerirSesion();
    const clave = this.claveFicha(ficha);
    if (this.entregasPendientes.has(clave) || ficha.detalles.some(detalle => this.confirmacionesPendientes().has(detalle.id))) return;
    if (!sesion || !ficha.todo_listo || faltanCubiertos(ficha) || this.tieneProductosEnCamino(ficha) || this.procesando() === `entregar-${ficha.id}`) return;
    const entregada: ServicioFicha = { ...ficha, entregada_en: new Date().toISOString() };
    this.entregasPendientes.add(clave);
    this.registrarActualizacionLocal(ficha.id);
    this.procesando.set(`entregar-${ficha.id}`);
    this.servicio.entregar(ficha.id, ficha.destino_entrega, sesion.token).subscribe({
      next: () => this.animarSalidaFicha(clave, () => {
        this.entregasPendientes.delete(clave);
        this.misFichas.update(fichas => fichas.filter(item => this.claveFicha(item) !== clave));
        this.todasFichas.update(fichas => fichas.filter(item => this.claveFicha(item) !== clave));
        this.misEntregadas.update(fichas => fichas.some(item => this.claveFicha(item) === clave) ? fichas : [entregada, ...fichas]);
        this.procesando.set(null);
        this.toastr.success(`Ficha ${this.numeroVisualFicha(ficha)} entregada.`);
        this.cargar(false);
      }),
      error: error => {
        this.entregasPendientes.delete(clave);
        this.descartarActualizacionLocal(ficha.id);
        this.procesando.set(null);
        this.toastr.error(error?.error?.message || 'No se pudo entregar la ficha.');
      }
    });
  }

  solicitarLiberacion(ficha: ServicioFicha): void { this.fichaALiberar.set(ficha); }

  readonly destinoRapidoAbierto = signal(false);
  readonly destinoRapido = signal<'mesa' | 'llevar' | 'delivery'>('mesa');
  abrirAccionesFicha(ficha: ServicioFicha): void {
    this.destinoRapidoAbierto.set(false);
    this.destinoRapido.set(ficha.destino_entrega ?? (ficha.tipo_orden === 'delivery' ? 'delivery' : ficha.tipo_orden === 'to-go' ? 'llevar' : 'mesa'));
    this.fichaAcciones.set(ficha);
  }
  guardarDestinoRapido(ficha: ServicioFicha): void {
    const sesion = this.requerirSesion();
    if (!sesion || this.procesando()) return;
    const actual = ficha.destino_entrega ?? (ficha.tipo_orden === 'delivery' ? 'delivery' : ficha.tipo_orden === 'to-go' ? 'llevar' : 'mesa');
    if (actual === this.destinoRapido()) { this.destinoRapidoAbierto.set(false); return; }
    this.procesando.set('destino-' + ficha.id);
    this.servicio.actualizarDestino(ficha.id, this.destinoRapido(), actual, sesion.token).subscribe({
      next: () => { this.procesando.set(null); this.cerrarAccionesFicha(); this.toastr.success('Destino del pedido actualizado.'); this.cargar(false); },
      error: error => { this.procesando.set(null); this.toastr.error(error?.error?.message || 'No se pudo cambiar el destino.'); },
    });
  }

  cerrarAccionesFicha(): void { this.fichaAcciones.set(null); }

  puedeDeshacerEntrega(ficha: ServicioFicha): boolean {
    const meseroId = this.sesionSeleccionada()?.user.id;
    return ficha.estado === 'entregado' && !!ficha.cierre_entrega_id && !!meseroId
      && (ficha.mesero_id === meseroId || ficha.cerrada_por_id === meseroId);
  }

  confirmarDeshacerEntrega(ficha: ServicioFicha): void {
    const sesion = this.sesionSeleccionada();
    const cierreId = ficha.cierre_entrega_id;
    const destino = ficha.destino_entrega;
    if (!sesion || !cierreId || !destino || !this.puedeDeshacerEntrega(ficha) || this.procesando()) return;
    this.cerrarAccionesFicha();
    this.confirmDialog.confirm({
      title: `¿Deshacer la entrega de la ficha ${this.numeroVisualFicha(ficha)}?`,
      message: 'La ficha volverá a Servicio. Los productos que se marcaron al cerrarla recuperarán su estado anterior.',
      confirmText: 'Sí, deshacer entrega',
      cancelText: 'Volver',
      confirmColor: 'danger',
    }).subscribe(confirmado => {
      if (!confirmado || this.procesando() || this.sesionSeleccionada()?.session_id !== sesion.session_id) return;
      this.procesando.set(`deshacer-entrega-${this.claveFicha(ficha)}`);
      this.servicio.deshacerEntrega(ficha.id, destino, cierreId, sesion.token).subscribe({
        next: () => {
          this.procesando.set(null);
          if (this.sesionSeleccionada()?.session_id === sesion.session_id) {
            this.viendoEntregadas.set(false);
            this.viendoTodas.set(false);
          }
          this.toastr.success(`Entrega de la ficha ${this.numeroVisualFicha(ficha)} deshecha.`);
          this.cargar(false);
        },
        error: error => {
          this.procesando.set(null);
          this.toastr.error(error?.error?.message || 'No se pudo deshacer la entrega.');
          if (error?.status === 409) this.cargar(false);
        },
      });
    });
  }

  confirmarLiberacion(): void {
    const ficha = this.fichaALiberar();
    const sesion = this.requerirSesion();
    const clave = ficha ? this.claveFicha(ficha) : '';
    if (!ficha || !sesion || this.procesando() === `liberar-${clave}`) return;
    const indiceOriginal = this.misFichas().findIndex(item => this.claveFicha(item) === clave);
    const fichaLiberada: ServicioFicha = { ...ficha, mesero: null, mesero_id: null };
    this.registrarActualizacionLocal(ficha.id);
    this.misFichas.update(fichas => fichas.filter(item => this.claveFicha(item) !== clave));
    this.todasFichas.update(fichas => fichas.map(item => this.claveFicha(item) === clave ? fichaLiberada : item));
    this.disponibles.update(fichas => fichas.some(item => this.claveFicha(item) === clave)
      ? this.ordenarPorLlegada(fichas.map(item => this.claveFicha(item) === clave ? fichaLiberada : item))
      : this.ordenarPorLlegada([...fichas, fichaLiberada]));
    this.fichaALiberar.set(null);
    this.procesando.set(`liberar-${clave}`);
    this.servicio.liberar(ficha.id, ficha.destino_entrega, sesion.token).subscribe({
      next: () => {
        this.procesando.set(null);
        this.toastr.success(`Ficha #${ficha.numero_orden} liberada.`);
        this.cargar(false);
      },
      error: error => {
        this.descartarActualizacionLocal(ficha.id);
        this.disponibles.update(fichas => fichas.filter(item => this.claveFicha(item) !== clave));
        this.todasFichas.update(fichas => fichas.map(item => this.claveFicha(item) === clave ? ficha : item));
        this.misFichas.update(fichas => {
          if (fichas.some(item => this.claveFicha(item) === clave)) return fichas;
          const restauradas = [...fichas];
          restauradas.splice(Math.max(0, indiceOriginal), 0, ficha);
          return restauradas;
        });
        this.procesando.set(null);
        this.toastr.error(error?.error?.message || 'No se pudo liberar la ficha.');
      }
    });
  }

  cerrarMiSesion(): void {
    const sesion = this.sesionSeleccionada() ?? this.sesionPrincipal;
    if (!sesion || this.procesando()) return;
    if (this.viendoPerfilMovil() || this.misFichas().length > 0 || this.preordenesAsignadas().length > 0) {
      this.confirmarCierre.set(true);
      return;
    }
    this.ejecutarCierre(false);
  }

  cerrarYLiberar(): void {
    this.ejecutarCierre(true);
  }

  etiquetaTipo(ficha: ServicioFicha): string {
    return ficha.tipo_orden === 'dine-in' ? 'En mesa' : ficha.tipo_orden === 'delivery' ? 'Delivery' : 'Para llevar';
  }

  etiquetaUbicacion(ficha: ServicioFicha): string {
    if (ficha.destino_entrega === 'delivery') return 'Delivery';
    if (ficha.destino_entrega === 'llevar') return 'Para llevar';
    return ficha.mesa ? `Mesa ${ficha.mesa}` : this.etiquetaTipo(ficha);
  }

  confirmarEntregaCompleta(ficha: ServicioFicha): void {
    const sesion = this.requerirSesion();
    if (!sesion || this.entregasPendientes.has(this.claveFicha(ficha)) || this.procesando() === `entregar-completa-${ficha.id}`) return;
    if (this.tieneProductosEnCamino(ficha)) {
      this.toastr.warning('Hay productos que otro mesero está llevando.');
      return;
    }
    this.confirmDialog.confirm({
      title: `¿Entregar toda la ficha ${this.numeroVisualFicha(ficha)}?`,
      message: ficha.todo_listo
        ? `Se entregarán únicamente los productos de ${this.etiquetaDestinoFicha(ficha)}${ficha.destino_entrega === 'mesa' ? ' junto con los cubiertos.' : '.'}`
        : `También se marcarán como terminados en Cocina y Parrilla únicamente los productos de ${this.etiquetaDestinoFicha(ficha)}. Luego se confirmará su entrega${ficha.destino_entrega === 'mesa' ? ' con los cubiertos.' : '.'}`,
      confirmText: 'Sí, entregar todo',
      cancelText: 'Cancelar',
      confirmColor: 'success',
    }).subscribe(confirmado => {
      if (confirmado) this.entregarCompleta(ficha, sesion.token);
    });
  }

  private etiquetaDestinoFicha(ficha: ServicioFicha): string {
    return ficha.destino_entrega === 'delivery'
      ? 'Delivery'
      : ficha.destino_entrega === 'llevar' ? 'Para llevar' : 'Mesa';
  }

  private entregarCompleta(ficha: ServicioFicha, token?: string): void {
    const clave = this.claveFicha(ficha);
    if (this.entregasPendientes.has(clave)) return;
    const entregada: ServicioFicha = {
      ...ficha,
      estado: 'entregado',
      cubiertos_entregados: true,
      listos: ficha.total_items,
      todo_listo: true,
      entregada_en: new Date().toISOString(),
      detalles: ficha.detalles.map(detalle => ({ ...detalle, listo: true, servido: true })),
    };
    this.entregasPendientes.add(clave);
    this.registrarActualizacionLocal(ficha.id);
    this.procesando.set(`entregar-completa-${ficha.id}`);
    this.servicio.entregarCompleta(ficha.id, ficha.destino_entrega, token).subscribe({
      next: () => this.animarSalidaFicha(clave, () => {
        this.entregasPendientes.delete(clave);
        this.misFichas.update(fichas => fichas.filter(item => this.claveFicha(item) !== clave));
        this.todasFichas.update(fichas => fichas.filter(item => this.claveFicha(item) !== clave));
        this.misEntregadas.update(fichas => fichas.some(item => this.claveFicha(item) === clave) ? fichas : [entregada, ...fichas]);
        this.procesando.set(null);
        this.toastr.success(`Ficha ${this.numeroVisualFicha(ficha)} entregada.`);
        this.cargar(false);
      }),
      error: error => {
        this.entregasPendientes.delete(clave);
        this.descartarActualizacionLocal(ficha.id);
        this.procesando.set(null);
        this.toastr.error(error?.error?.message || 'No se pudo completar la entrega de la ficha.');
        this.cargar(false);
      },
    });
  }

  avisoDeliveryProgramado(ficha: ServicioFicha): string {
    if (!ficha.fecha_programada) return 'DELIVERY';
    const programada = new Date(ficha.fecha_programada);
    if (Date.now() >= programada.getTime()) return 'YA HAY QUE LLEVAR';
    return `LLEVAR A LAS ${programada.toLocaleTimeString('es-BO', { hour: '2-digit', minute: '2-digit' })}`;
  }

  private ejecutarCierre(liberarFichas: boolean): void {
    const sesion = this.sesionSeleccionada() ?? this.sesionPrincipal;
    if (!sesion || this.procesando()) return;
    this.cerrandoSesion = true;
    this.detenerActividadAutomatica();
    this.procesando.set('cerrar');
    this.servicio.cerrarSesion(sesion.token, liberarFichas).subscribe({
      next: () => this.finalizarCierre(sesion),
      error: error => {
        if (error.status === 401 && sesion.principal) {
          this.toastr.warning('Tu sesión expiró. Vuelve a ingresar para revisar tus fichas.');
          this.finalizarSalidaDelDispositivo();
          this.auth.salirSoloDeEsteDispositivo();
          return;
        }
        this.cerrandoSesion = false;
        this.activarTiempoReal();
        this.procesando.set(null);
        if (error.status === 409 && error?.error?.requiere_confirmacion) {
          this.confirmarCierre.set(true);
          this.cargar(false);
          return;
        }
        this.toastr.error(error?.error?.message || 'No se pudo cerrar la sesión.');
      }
    });
  }

  cerrarIngreso(): void { this.mostrarIngreso.set(false); this.pin.reset(); }

  private finalizarCierre(sesion: ServicioSesion): void {
    if (sesion.principal) {
      this.finalizarSalidaDelDispositivo();
      this.auth.logout().subscribe({ error: () => undefined });
      return;
    }
    this.confirmarCierre.set(false);
    this.quitarSesionLocal(sesion.session_id);
    this.cerrandoSesion = false;
    this.procesando.set(null);
    this.activarTiempoReal();
    this.cargar(false);
  }

  private quitarSesionLocal(sessionId: string): void {
    if (this.sesionSeleccionada()?.principal && this.sesionSeleccionada()?.session_id === sessionId) {
      this.sesiones.set([]);
      this.sesionSeleccionada.set(null);
      this.misFichas.set([]);
      this.misEntregadas.set([]);
      return;
    }
    const sesiones = this.servicio.quitarSesion(sessionId);
    this.sesiones.set(sesiones);
    if (this.sesionSeleccionada()?.session_id === sessionId) {
      this.sesionSeleccionada.set(sesiones[0] ?? null);
      this.misFichas.set([]);
      this.misEntregadas.set([]);
    }
  }

  private registrarActividadServicio(): void {
    if (this.cerrandoSesion || document.visibilityState !== 'visible') return;
    const sesion = this.sesionSeleccionada();
    if (!sesion) return;
    this.servicio.registrarActividad(sesion.token).subscribe({
      next: response => {
        this.aplicarDisponibilidad(response);
        if (response.asignadas?.some(id => !this.misFichas().some(ficha => ficha.id === id))) this.cargar(false);
      },
      error: () => undefined,
    });
  }

  cambiarDisponibilidad(): void {
    const sesion = this.sesionSeleccionada();
    if (!sesion || this.cambiandoDisponibilidad()) return;
    this.accionesRapidasAbiertas.set(false);
    const disponible = !this.meseroDisponible();
    this.cambiandoDisponibilidad.set(true);
    this.servicio.actualizarDisponibilidad(disponible, sesion.token).subscribe({
      next: response => {
        this.cambiandoDisponibilidad.set(false);
        this.aplicarDisponibilidad(response);
        if (disponible) {
          this.toastr.success('Ya puedes recibir nuevas fichas.');
          if (response.asignadas?.length) this.cargar(false);
        } else {
          this.toastr.info('Conservas tus fichas actuales, pero no recibirás nuevas durante 10 minutos.');
        }
      },
      error: error => {
        this.cambiandoDisponibilidad.set(false);
        this.toastr.error(error?.error?.message || 'No se pudo cambiar tu disponibilidad.');
      },
    });
  }

  private aplicarDisponibilidad(estado: { disponible: boolean; ocupado_hasta?: string | null }): void {
    const hasta = estado.ocupado_hasta ? new Date(estado.ocupado_hasta).getTime() : null;
    this.meseroDisponible.set(estado.disponible || !hasta || hasta <= Date.now());
    this.ocupadoHasta.set(estado.disponible ? null : hasta);
    if (estado.disponible) this.avisoFinOcupadoMostrado = false;
  }

  cambiarTamanoTexto(tamano: 'normal' | 'large' | 'largest'): void {
    this.tamanoTexto.set(tamano);
    try { localStorage.setItem('tonito_service_text_size_v1', tamano); }
    catch { /* La preferencia funciona durante esta sesión si no hay almacenamiento. */ }
  }

  alternarModoLigero(): void {
    this.modoLigero.update(activo => !activo);
    try { localStorage.setItem('tonito_service_lightweight', this.modoLigero() ? '1' : '0'); }
    catch { /* La opción también funciona sin almacenamiento local. */ }
  }

  private leerModoLigero(): boolean {
    try { return localStorage.getItem('tonito_service_lightweight') === '1'; }
    catch { return false; }
  }

  private leerTamanoTexto(): 'normal' | 'large' | 'largest' {
    try {
      const guardado = localStorage.getItem('tonito_service_text_size_v1');
      return guardado === 'large' || guardado === 'largest' ? guardado : 'normal';
    } catch { return 'normal'; }
  }

  alternarAccionesRapidas(): void {
    if (this.ignorarSiguienteClickAccionesRapidas) {
      this.ignorarSiguienteClickAccionesRapidas = false;
      return;
    }
    this.accionesRapidasAbiertas.update(abiertas => !abiertas);
  }

  iniciarArrastreAccionesRapidas(event: PointerEvent): void {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    this.inicioArrastreAccionesRapidasY = event.clientY;
    this.origenArrastreAccionesRapidasY = this.accionesRapidasY();
    this.accionesRapidasFueronArrastradas = false;
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  }

  moverAccionesRapidas(event: PointerEvent): void {
    if (this.inicioArrastreAccionesRapidasY === null) return;
    const desplazamiento = event.clientY - this.inicioArrastreAccionesRapidasY;
    if (Math.abs(desplazamiento) > 4) this.accionesRapidasFueronArrastradas = true;
    this.accionesRapidasY.set(this.limitarPosicionAccionesRapidas(this.origenArrastreAccionesRapidasY + desplazamiento));
    if (this.accionesRapidasFueronArrastradas) event.preventDefault();
  }

  terminarArrastreAccionesRapidas(event: PointerEvent): void {
    if (this.inicioArrastreAccionesRapidasY === null) return;
    (event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId);
    this.inicioArrastreAccionesRapidasY = null;
    if (!this.accionesRapidasFueronArrastradas) return;
    this.ignorarSiguienteClickAccionesRapidas = true;
    // Algunos navegadores móviles no emiten el click posterior a un arrastre.
    // Liberar el bloqueo al terminar este ciclo evita consumir el siguiente
    // toque real del mesero; si el click del arrastre sí llega, se ignora antes.
    window.setTimeout(() => {
      this.ignorarSiguienteClickAccionesRapidas = false;
    }, 0);
    try { localStorage.setItem('servicio_acciones_rapidas_y', String(this.accionesRapidasY())); } catch { /* Posición temporal si el navegador bloquea el almacenamiento. */ }
  }

  @HostListener('window:resize')
  ajustarPosicionAccionesRapidas(): void {
    this.accionesRapidasY.update(posicion => this.limitarPosicionAccionesRapidas(posicion));
  }

  private leerPosicionAccionesRapidas(): number {
    if (typeof window === 'undefined') return 260;
    try {
      const guardada = Number(localStorage.getItem('servicio_acciones_rapidas_y'));
      if (Number.isFinite(guardada) && guardada > 0) return this.limitarPosicionAccionesRapidas(guardada);
    } catch { /* Usa la posición inicial si no hay almacenamiento. */ }
    return this.limitarPosicionAccionesRapidas(Math.round(window.innerHeight * .55));
  }

  private limitarPosicionAccionesRapidas(posicion: number): number {
    if (typeof window === 'undefined') return posicion;
    return Math.min(Math.max(76, posicion), Math.max(76, window.innerHeight - 76));
  }

  private revisarFinOcupado(ahora: number): void {
    const hasta = this.ocupadoHasta();
    if (!hasta || this.meseroDisponible()) return;
    const restante = hasta - ahora;
    if (restante <= 0) {
      this.meseroDisponible.set(true);
      this.ocupadoHasta.set(null);
      this.avisoFinOcupadoMostrado = false;
      this.toastr.info('Volviste a estar disponible para recibir fichas.');
      this.registrarActividadServicio();
    } else if (restante <= 60000 && !this.avisoFinOcupadoMostrado) {
      this.avisoFinOcupadoMostrado = true;
      this.toastr.warning('En 1 minuto volverás a recibir fichas automáticamente.');
    }
  }

  private requerirSesion(): ServicioSesion | null {
    const sesion = this.sesionSeleccionada();
    if (!sesion) {
      this.abrirIngreso();
      this.toastr.info('Ingresa como mesero para continuar.');
    }
    return sesion;
  }

  iniciarSesionPrincipal(): void {
    if (!this.sesionPrincipal) return;
    this.sesiones401Notificadas.delete(this.sesionPrincipal.session_id);
    this.sesiones.set([this.sesionPrincipal]);
    this.sesionSeleccionada.set(this.sesionPrincipal);
    this.activarTiempoReal();
    this.cargar();
  }

  private actualizarCatalogoSelector(): void {
    const secuencia = ++this.catalogoSecuencia;
    this.servicio.listarProductos(this.sesionSeleccionada()?.token, this.reservaSesion).subscribe({
      next: response => {
        if (secuencia !== this.catalogoSecuencia || this.destruido) return;
        const productos = (response.productos ?? []).filter(item => item.activo);
        this.productos.set(productos);
        const actual = this.productoSeleccionado();
        const fresco = productos.find(item => item.id === actual?.id);
        if (!actual || !fresco) return;
        const activas = new Set((fresco.modificadores ?? []).flatMap(grupo => (grupo.opciones ?? []).filter(opcion => opcion.activo !== false).map(opcion => opcion.id)));
        const validas = this.opcionesSeleccionadas().filter(id => activas.has(id));
        if (validas.length !== this.opcionesSeleccionadas().length) {
          this.opcionesSeleccionadas.set(validas);
          this.toastr.warning('Una opción fue desactivada. Elige otra para completar el producto.');
        }
        this.productoSeleccionado.set(fresco);
      },
    });
  }

  private activarTiempoReal(): void {
    if (this.subs.length) return;
    this.subs.push(
      this.reverb.escucharCanal('canal-configuracion', '.ConfiguracionActualizada').subscribe(() => this.cargar(false)),
      this.reverb.escucharCanal('canal-inventario', '.ProductoActualizado').subscribe((evento: { producto?: Partial<Producto> & Pick<Producto, 'id' | 'precio' | 'activo'> }) => {
        const producto = evento.producto;
        if (!producto) return;
        const seleccionado = this.productoSeleccionado();
        if (seleccionado?.id === producto.id) {
          if (Number(seleccionado.precio) !== Number(producto.precio)) this.toastr.info(seleccionado.nombre + ': el precio cambió a ' + this.formatearPrecio(producto.precio) + '.');
          if (seleccionado.activo !== producto.activo) this.toastr.warning(seleccionado.nombre + (producto.activo ? ' volvió a estar activo.' : ' fue desactivado. Selecciona otro producto.'));
          this.productoSeleccionado.set({ ...seleccionado, ...producto });
        }
        this.productos.update(items => items.map(item => item.id === producto.id ? { ...item, ...producto } : item));
        if (this.selectorProductoAbierto()) this.actualizarCatalogoSelector();
        if (this.selectorProductoAbierto() && !this.productos().some(item => item.id === producto.id) && producto.activo) {
          this.servicio.listarProductos(this.sesionSeleccionada()?.token, this.reservaSesion).subscribe({ next: response => this.productos.set(response.productos ?? []) });
        }
      }),
      this.reverb.escucharCanal('canal-inventario', '.StockActualizado').subscribe(() => {
        if (this.selectorProductoAbierto()) this.actualizarCatalogoSelector();
      }),
      this.reverb.escucharCanal('canal-inventario', '.ReservaStockActualizada').subscribe(() => {
        if (this.selectorProductoAbierto()) this.actualizarCatalogoSelector();
      }),
      this.reverb.escucharCanal('canal-ordenes', '.OrdenCreada').subscribe(() => this.programarRecargaTablero()),
      this.reverb.escucharCanal('canal-ordenes', '.ServicioFichaActualizada').subscribe((evento: { orden_id?: number; accion?: string; mesero_id?: number | null; destino_entrega?: 'mesa' | 'llevar' | 'delivery' | null; ficha?: ServicioFicha | null; actividad?: { user_id: number; mensaje: string } | null }) => {
        const ordenId = Number(evento.orden_id || 0);
        if (!ordenId) return;
        const claveEvento = evento.ficha
          ? this.claveFicha(evento.ficha)
          : evento.destino_entrega ? `${ordenId}-${evento.destino_entrega}` : String(ordenId);
        const corresponde = (ficha: ServicioFicha) => evento.destino_entrega || evento.ficha
          ? this.claveFicha(ficha) === claveEvento
          : ficha.id === ordenId;
        // La respuesta HTTP controla la animación de nuestra propia entrega.
        if (evento.accion === 'entregada' && this.entregasPendientes.has(claveEvento)) return;
        if (evento.accion === 'entregada') this.retirarFichaDeColas(ordenId, evento.destino_entrega || evento.ficha?.destino_entrega);
        if (evento.accion === 'entrega_deshecha') {
          this.cargar(false);
          return;
        }
        const sesion = this.sesionSeleccionada();
        if (evento.actividad && sesion && sesion.user.id === evento.mesero_id && evento.actividad.user_id !== sesion.user.id) {
          this.toastr.info(evento.actividad.mensaje);
        }
        if ((evento.accion === 'colaboracion' || evento.accion === 'cubiertos') && evento.ficha) {
          this.aplicarFichaTiempoReal(evento.ficha);
          this.consumirActualizacionLocal(ordenId);
          return;
        }
        if (evento.accion === 'preorden_programada') {
          const quitarOrden = (fichas: ServicioFicha[]) => fichas.filter(ficha => ficha.id !== ordenId);
          this.disponibles.update(quitarOrden);
          this.misFichas.update(quitarOrden);
          this.todasFichas.update(quitarOrden);
          this.misEntregadas.update(quitarOrden);
          this.cargar(false);
          return;
        }
        if (this.consumirActualizacionLocal(ordenId)) return;
        if (this.viendoTodas() || this.viendoAyuda() || evento.accion === 'colaboracion' || evento.accion === 'adicional') { this.cargar(false); return; }

        if (['tomada','liberada'].includes(evento.accion ?? '')) {
          if(evento.ficha) {
            const ficha=evento.ficha;
            const actualizar=(fila: import('../../services/servicio-service').ServicioColaFila) => corresponde({id:fila.orden_id,ficha_clave:fila.ficha_clave} as ServicioFicha)
              ? {...fila,mesero_id:ficha.mesero_id,mesero:ficha.mesero} : fila;
            this.colasEstaciones.update(colas=>colas.map(cola=>({...cola,pendientes:cola.pendientes.map(actualizar),terminadas:cola.terminadas.map(actualizar)})));
          } else if(this.estacionColaSeleccionada()!==null && Number(evento.mesero_id)!==sesion?.user.id) this.cargar(false);
        }
        if (evento.accion === 'tomada') {
          this.disponibles.update(fichas => fichas.filter(ficha => !corresponde(ficha)));
          if (sesion && Number(evento.mesero_id) === sesion.user.id) this.cargar(false);
          return;
        }
        if (evento.accion === 'entregada') {
          this.disponibles.update(fichas => fichas.filter(ficha => !corresponde(ficha)));
          if (this.misFichas().some(corresponde)) {
            this.animarSalidaFicha(claveEvento, () => this.misFichas.update(fichas => fichas.filter(ficha => !corresponde(ficha))));
          } else {
            this.misFichas.update(fichas => fichas.filter(ficha => !corresponde(ficha)));
          }
          return;
        }
        if (evento.accion === 'liberada' && evento.ficha) {
          this.misFichas.update(fichas => fichas.filter(ficha => !corresponde(ficha)));
          this.disponibles.update(fichas => this.ordenarPorLlegada(
            fichas.some(corresponde) ? fichas.map(ficha => corresponde(ficha) ? evento.ficha! : ficha) : [...fichas, evento.ficha!]
          ));
          return;
        }
        // Los cambios de productos listos actualizan contadores y bordes del tablero.
        // También sirve de respaldo si una versión antigua del servidor no envía la ficha.
        this.cargar(false);
      }),
      this.reverb.escucharCanal('canal-ordenes', '.OrdenCocinaActualizada').subscribe((evento: { orden_id?: number; origen?: string | null; detalles?: { id: number; listo: boolean; servido?: boolean; preparacion?: ServicioPreparacion }[] }) => {
        // Los cambios de Servicio llegan por el evento liviano anterior. Evita una
        // segunda descarga completa del tablero en cada toma de ficha.
        if (evento.origen === 'servicio') return;
        const pendientes = this.confirmacionesPendientes();
        const detalles = (evento.detalles ?? []).filter(detalle => !pendientes.has(detalle.id))
          .map(({ id, listo, servido, preparacion }) => ({
            id, listo, preparacion, servido: evento.origen === 'servicio_categoria' ? servido : undefined,
          }));
        this.actualizarDetallesLocales(detalles, evento.orden_id);
        // La cola y los cambios que no trae el evento aún se concilian con el tablero.
        this.programarRecargaTablero();
      }),
      this.reverb.escucharCanal('canal-ordenes', '.PreordenActualizada').subscribe((evento: { tipo?: string }) => {
        // Al editar una ficha como preorden, el evento específico de Servicio la
        // retira inmediatamente y hace una sola recarga. Los demás cambios de
        // preorden (creación, activación o cancelación) siguen usando este canal.
        if (evento.tipo !== 'preorden_actualizada') this.cargar(false);
        if (evento.tipo?.startsWith('solicitud_')) {
          this.cargarSolicitudes();
          if (evento.tipo === 'solicitud_creada') {
            this.reproducirAvisoSolicitud();
            this.toastr.info('Nueva solicitud de preorden. Revísala antes de que venza la reserva de stock.');
          }
        }
      }),
      this.reverb.escucharCanal('canal-ordenes', '.ServicioSesionActualizada').subscribe(evento => {
        if (this.cerrandoSesion) return;
        if (evento?.tipo === 'sesion_cerrada' && evento?.session_id) this.quitarSesionLocal(evento.session_id);
        this.cargar(false);
      })
    );
  }

  private reproducirAvisoSolicitud(): void {
    if (!this.avisosSonorosHabilitados || this.contextoAvisos?.state !== 'running') return;
    try {
      const contexto = this.contextoAvisos;
      const inicio = contexto.currentTime;
      [659, 880, 1046].forEach((frecuencia, indice) => {
        const cuando = inicio + indice * .14;
        const tono = contexto.createOscillator();
        const volumen = contexto.createGain();
        tono.type = 'sine'; tono.frequency.value = frecuencia;
        volumen.gain.setValueAtTime(.0001, cuando);
        volumen.gain.exponentialRampToValueAtTime(.12, cuando + .02);
        volumen.gain.exponentialRampToValueAtTime(.0001, cuando + .12);
        tono.connect(volumen).connect(contexto.destination);
        tono.start(cuando); tono.stop(cuando + .13);
      });
    } catch { /* El aviso visual sigue disponible. */ }
  }

  private registrarActualizacionLocal(ordenId: number): void {
    const cantidad = this.actualizacionesLocales.get(ordenId)?.cantidad ?? 0;
    this.actualizacionesLocales.set(ordenId, { cantidad: cantidad + 1, fecha: Date.now() });
  }

  private actualizarDetalleLocal(detalleId: number, listo: boolean, servido: boolean, preparacion?: ServicioPreparacion): void {
    this.actualizarDetallesLocales([{ id: detalleId, listo, servido, preparacion }]);
  }

  private actualizarDetallesLocales(cambios: { id: number; listo: boolean; servido?: boolean; preparacion?: ServicioPreparacion }[], ordenId?: number): void {
    if (!cambios.length) return;
    const porId = new Map(cambios.map(cambio => [cambio.id, cambio]));
    const actualizarFichas = (fichas: ServicioFicha[]): ServicioFicha[] => {
      let actualizadas: ServicioFicha[] | undefined;
      fichas.forEach((ficha, indice) => {
        if (ordenId != null && ficha.id !== ordenId) return;
        if (!ficha.detalles.some(detalle => porId.has(detalle.id))) return;
        let cambioFicha = false;
        const detalles = ficha.detalles.map(detalle => {
          const cambio = porId.get(detalle.id);
          if (!cambio || (cambio.servido === undefined && detalle.servido)) return detalle;
          const servido = cambio.servido ?? detalle.servido;
          const preparacion = cambio.preparacion ?? detalle.preparacion;
          if (detalle.listo === cambio.listo && detalle.servido === servido
            && detalle.preparacion?.cocina === preparacion?.cocina
            && detalle.preparacion?.parrilla === preparacion?.parrilla) return detalle;
          cambioFicha = true;
          return { ...detalle, listo: cambio.listo, servido, preparacion };
        });
        if (!cambioFicha) return;
        const listos = detalles.filter(detalle => detalle.listo).length;
        actualizadas ??= [...fichas];
        actualizadas[indice] = { ...ficha, detalles, listos, todo_listo: listos === detalles.length };
      });
      return actualizadas ?? fichas;
    };
    this.misFichas.update(actualizarFichas);
    this.todasFichas.update(actualizarFichas);
    this.disponibles.update(actualizarFichas);
  }

  private aplicarFichaTiempoReal(actualizada: ServicioFicha): void {
    const clave = this.claveFicha(actualizada);
    const reemplazar = (fichas: ServicioFicha[]): ServicioFicha[] => fichas.map(ficha =>
      this.claveFicha(ficha) === clave ? actualizada : ficha);
    this.misFichas.update(reemplazar);
    this.todasFichas.update(reemplazar);
    this.disponibles.update(reemplazar);
    const sesion = this.sesionSeleccionada();
    if (sesion) this.guardarTableroSesion(sesion);
  }

  private actualizarCubiertosLocal(clave: string, entregados: boolean): void {
    const actualizar = (fichas: ServicioFicha[]): ServicioFicha[] => fichas.map(ficha =>
      this.claveFicha(ficha) === clave ? { ...ficha, cubiertos_entregados: entregados } : ficha);
    this.misFichas.update(actualizar);
    this.misEntregadas.update(actualizar);
    this.todasFichas.update(actualizar);
    this.disponibles.update(actualizar);
  }

  private animarSalidaFicha(ordenId: number | string, finalizar: () => void): void {
    if (this.fichasSaliendo().has(ordenId)) return;
    // Una consulta iniciada antes de cerrar la ficha puede devolverla como pendiente.
    this.cargaSub?.unsubscribe();
    this.fichasSaliendo.update(actuales => new Set(actuales).add(ordenId));
    this.programarRecargaTablero();
    const temporizador = setTimeout(() => {
      finalizar();
      this.fichasSaliendo.update(actuales => {
        const siguientes = new Set(actuales);
        siguientes.delete(ordenId);
        return siguientes;
      });
      this.temporizadoresSalida.delete(temporizador);
    }, 440);
    this.temporizadoresSalida.add(temporizador);
  }

  private consumirActualizacionLocal(ordenId: number): boolean {
    const actualizacion = this.actualizacionesLocales.get(ordenId);
    if (!actualizacion || Date.now() - actualizacion.fecha >= 10000) {
      if (actualizacion) this.actualizacionesLocales.delete(ordenId);
      return false;
    }
    if (actualizacion.cantidad <= 1) this.actualizacionesLocales.delete(ordenId);
    else this.actualizacionesLocales.set(ordenId, { ...actualizacion, cantidad: actualizacion.cantidad - 1 });
    return true;
  }

  private descartarActualizacionLocal(ordenId: number): void {
    const actualizacion = this.actualizacionesLocales.get(ordenId);
    if (!actualizacion || actualizacion.cantidad <= 1) this.actualizacionesLocales.delete(ordenId);
    else this.actualizacionesLocales.set(ordenId, { ...actualizacion, cantidad: actualizacion.cantidad - 1 });
  }

  private ordenarPorLlegada(fichas: ServicioFicha[]): ServicioFicha[] {
    return [...fichas].sort((a, b) => {
      const deliveryProgramado = (ficha: ServicioFicha) => ficha.tipo_orden === 'delivery'
        && ficha.tipo_flujo === 'preorden' && ficha.estado_preorden === 'activada';
      if (deliveryProgramado(a) !== deliveryProgramado(b)) return deliveryProgramado(a) ? -1 : 1;
      const fechaA = new Date(a.preorden_activada_en || a.created_at).getTime();
      const fechaB = new Date(b.preorden_activada_en || b.created_at).getTime();
      if (Number.isFinite(fechaA) && Number.isFinite(fechaB) && fechaA !== fechaB) return fechaA - fechaB;
      return a.id - b.id;
    });
  }

  private claveTableroSesion(sesion: ServicioSesion): string {
    return `${sesion.session_id}:${this.fechaTablero()}`;
  }

  private guardarTableroSesion(sesion: ServicioSesion): void {
    this.tableroPorSesion.set(this.claveTableroSesion(sesion), {
      mis_fichas: this.misFichas(),
      mis_entregadas: this.misEntregadas(),
    });
  }

  private detenerActividadAutomatica(): void {
    this.cancelarRecargaTablero();
    this.cargaSub?.unsubscribe();
    this.cargaSub = undefined;
    this.subs.forEach(sub => sub.unsubscribe());
    this.subs = [];
  }

  private programarRecargaTablero(): void {
    if (this.recargaTableroTimer !== undefined) return;
    this.recargaTableroTimer = setTimeout(() => {
      this.recargaTableroTimer = undefined;
      if (this.cargaSub && !this.cargaSub.closed) this.programarRecargaTablero();
      else this.cargar(false);
    }, 250);
  }

  private cancelarRecargaTablero(): void {
    clearTimeout(this.recargaTableroTimer);
    this.recargaTableroTimer = undefined;
  }

  private limpiarTablero(): void {
    this.colasEstaciones.set([]);
    this.estacionColaSeleccionada.set(null);
    this.viendoAyuda.set(false);
    this.filtroAyuda.set('');
    this.fichasRapidasAbiertas.set(new Set());
    this.notificacionesAbiertas.set(false);
    this.ayudasPendientes.set([]);
    this.logros.set(null);
    this.todasFichas.set([]);
    this.disponibles.set([]);
    this.misFichas.set([]);
    this.misEntregadas.set([]);
    this.preordenesProgramadas.set([]);
    this.preordenesAsignadas.set([]); this.avisoLlegada.set([]); this.preordenConfirmar.set(null);
    this.loading.set(false);
    this.confirmarCierre.set(false);
    this.fichaALiberar.set(null);
    this.fichaAcciones.set(null);
  }

  private leerOfertasPasadas(): Record<string, number> {
    try {
      const guardadas = JSON.parse(localStorage.getItem('servicio_ofertas_pasadas') ?? '{}') as Record<string, number>;
      const ahora = Date.now();
      return Object.fromEntries(Object.entries(guardadas).filter(([, hasta]) => Number(hasta) > ahora));
    } catch { return {}; }
  }

  private guardarOfertasPasadas(ofertas: Record<string, number>): void {
    try { localStorage.setItem('servicio_ofertas_pasadas', JSON.stringify(ofertas)); } catch { /* La pausa sigue activa durante esta sesión. */ }
  }

  private fechaLocal(fecha: Date): string {
    const año = fecha.getFullYear();
    const mes = String(fecha.getMonth() + 1).padStart(2, '0');
    const día = String(fecha.getDate()).padStart(2, '0');
    return `${año}-${mes}-${día}`;
  }
}


