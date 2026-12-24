import { Mesa } from '../../pos/services/pos-service';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { Producto } from '../../../core/models/producto';

export interface ServicioDetalle { id: number; cantidad: number; producto: string; categoria?: string | null; precio_unitario?: number | string; nota?: string | null; destino_entrega?: 'mesa' | 'llevar' | 'delivery' | null; opciones: string[]; opciones_estilo?: { nombre: string; color_fondo?: string | null }[]; listo: boolean; servido?: boolean; llevando_por_id?: number | null; llevando_por?: string | null; llevando_hasta?: string | null; entregado_por_id?: number | null; entregado_por?: string | null; agregado_por?: string | null; }
export interface ServicioUbicacionEntrega { direccion?: string | null; referencia?: string | null; latitud?: number | null; longitud?: number | null; foto_local_url?: string | null; }
export interface ServicioFicha { id: number; numero_orden: number; ficha_clave?: string; destino_entrega?: 'mesa' | 'llevar' | 'delivery'; es_mixta?: boolean; sufijo_ficha?: 'A' | 'B' | 'C' | null; mesa?: string | null; cliente?: string | null; cliente_id?: number | null; ubicacion_entrega?: ServicioUbicacionEntrega | null; mesero?: string | null; mesero_id?: number | null; apoyo_por_id?: number | null; apoyo_por?: string | null; apoyo_hasta?: string | null; estado?: string; cubiertos_entregados?: boolean; tipo_orden: 'dine-in' | 'to-go' | 'delivery'; tipo_flujo?: 'normal' | 'preorden' | null; hora: string; tiempo_espera_minutos: number; detalles: ServicioDetalle[]; listos: number; total_items: number; todo_listo: boolean; created_at: string; entregada_en?: string | null; fecha_programada?: string | null; estado_preorden?: string | null; preorden_activada_en?: string | null; bloqueada?: boolean; preorden_cliente_no_llego?: boolean; preorden_proxima?: boolean; total?: number | null; saldo_pendiente?: number | null; entregado_por_ids?: number[]; entregado_por_nombres?: string[]; delivery_monto_esperado?: number | null; delivery_cambio_preparado?: boolean; delivery_cambio?: number | null; delivery_cambio_preparado_por?: string | null; delivery_cambio_preparado_en?: string | null; }
export interface ServicioDetalleCambio { producto: string; cantidad: number; combinacion: string | null; opciones: string[]; nota: string | null; }
export interface ServicioCambioFicha { id: number; usuario_id: number | null; antes: ServicioDetalleCambio | null; despues: ServicioDetalleCambio | null; }
export interface ServicioFicha { version?: number; cambios?: ServicioCambioFicha[]; }
export interface ServicioFicha { observaciones?: string | null; tomada_en?: string | null; }
export interface ServicioFicha { cierre_entrega_id?: number | null; cerrada_por_id?: number | null; }
export interface ServicioPreparacion { cocina: boolean | null; parrilla: boolean | null; }
export interface ServicioDetalle { categoria_directa_id?: number | null; categoria_directa?: string | null; producto_id?: number | null; imagen_url?: string | null; opciones_resumen?: string[]; preparacion?: ServicioPreparacion; }
export interface ServicioSesion { session_id: string; token?: string; expires_at: number; user: { id: number; name: string }; principal?: boolean; }
export interface ServicioDisponibilidad { disponible: boolean; ocupado_hasta?: string | null; }
export interface ServicioAyuda { orden_id: number; numero_orden: number; destino_entrega: 'mesa' | 'llevar' | 'delivery'; ayudante_id: number; ayudante: string; productos: string[]; fecha?: string; }
export interface ServicioLogrosResumen { habilitado_desde?: string; es_historial?: boolean; usuario_id: number; fecha: string; fichas_cerradas: number; fichas_ayudadas?: number; puntos?: number; metas: { cantidad: number; nombre: string }[]; }
export interface ServicioColaFila { ficha_clave: string; orden_id: number; numero_orden: number; sufijo_ficha?: string | null; cliente?: string | null; mesa?: string | null; destino_entrega: string; mesero_id?: number | null; mesero?: string | null; preorden: boolean; espera_otra_estacion: boolean; estado: 'pendiente' | 'en_preparacion' | 'terminada'; posicion: number | null; }
export interface ServicioColaEstacion { id: number; nombre: string; codigo: string; pendientes: ServicioColaFila[]; terminadas: ServicioColaFila[]; }
export interface ServicioTablero { tablero_delivery_habilitado?: boolean; ayudas_pendientes?: ServicioAyuda[]; cola_estaciones?: ServicioColaEstacion[]; modo_logros_habilitado?: boolean; logros?: ServicioLogrosResumen | null; todas_fichas?: ServicioFicha[]; disponibles: ServicioFicha[]; mis_fichas: ServicioFicha[]; mis_entregadas?: ServicioFicha[]; preordenes_programadas?: ServicioFicha[]; mis_preordenes_programadas?: ServicioFicha[]; disponibilidad?: ServicioDisponibilidad; }
export interface PuntoRecorridoDelivery { latitud: number; longitud: number; es_origen_restaurante?: true; }
export interface UbicacionDelivery {
  id: number | string | null;
  nombre: string;
  recorrido?: { fecha: string; puntos: PuntoRecorridoDelivery[] } | null;
}
export interface UltimaUbicacionDelivery {
  id: number; nombre: string; posicion: number | null; archivada: boolean;
}
export interface UbicacionesAplicadasDelivery {
  ubicacion_id: number;
  ordenes: number[];
  orden_columna?: number[];
}
export interface ComentarioDelivery { id: string; texto: string; }
export interface DatosAnotacionDelivery {
  monto_centavos: number; saldo_centavos: number;
}
export interface AnotacionCobroDelivery extends DatosAnotacionDelivery { revision: string; }
export interface TarjetaDelivery {
  id: number; numero_orden: number; cliente: string | null; direccion: string | null; saldo: number;
  pago: 'pagado' | 'parcial' | 'pendiente'; ubicacion_id: UbicacionDelivery['id']; platos_devueltos: boolean;
  anotacion_cobro?: AnotacionCobroDelivery | null;
  ubicacion_manual?: boolean; ultima_ubicacion?: UltimaUbicacionDelivery | null;
  comentarios?: ComentarioDelivery[]; resumen_productos?: ProductosDelivery;
}
export interface TableroDelivery {
  origen_restaurante?: PuntoRecorridoDelivery | null;
  ubicaciones: UbicacionDelivery[];
  ubicaciones_archivadas?: UbicacionDelivery[];
  ultima_vez_activa?: boolean;
  pedidos: TarjetaDelivery[];
  cobros_pendientes?: CobroOfflineDelivery[];
}
export interface CobroOfflineDelivery {
  id: string;
  orden_id: number | null;
  numero_orden: number;
  metodo_pago: 'efectivo' | 'qr';
  monto_recibido: number;
  cambio_devuelto: number;
  referencia?: string | null;
  estado: 'pendiente_sync' | 'por_revisar' | 'registrado';
  motivo?: string | null;
}
export interface RegistroCobroOffline {
  tipo: 'cobro_offline';
  orden_id: number;
  numero_orden: number;
  metodo_pago: CobroOfflineDelivery['metodo_pago'];
  saldo_esperado: number;
  monto_recibido: number;
  referencia?: string;
}
export interface ProductosDelivery {
  cantidad: number;
  entregadas: number;
  productos: { id: number; nombre: string; cantidad: number; entregadas: number }[];
}
export type CambioDelivery =
  | { tipo: 'ubicacion'; nombre: string; fecha?: string }
  | { tipo: 'renombrar'; ubicacion_id: NonNullable<UbicacionDelivery['id']>; nombre: string; fecha?: string }
  | { tipo: 'eliminar_ubicacion'; ubicacion_id: NonNullable<UbicacionDelivery['id']>; confirmado: boolean; fecha?: string }
  | { tipo: 'recorrido_ubicacion'; ubicacion_id: NonNullable<UbicacionDelivery['id']>; fecha: string; puntos: PuntoRecorridoDelivery[] }
  | { tipo: 'restaurar_ubicacion'; ubicacion_id: number; fecha: string }
  | { tipo: 'preferencia_ultima_vez'; fecha: string; activa: boolean }
  | { tipo: 'ultima_vez'; ordenes: number[]; fecha: string }
  | { tipo: 'ordenar_grupo'; ordenes: number[]; ubicacion_id: UbicacionDelivery['id']; antes_de: number | null; fecha: string }
  | { tipo: 'ordenar'; orden_id: number; ubicacion_id: UbicacionDelivery['id']; antes_de: number | null; fecha: string }
  | { tipo: 'mover'; orden_id: number; ubicacion_id: UbicacionDelivery['id'] }
  | { tipo: 'platos'; orden_id: number; platos_devueltos: boolean }
  | ({ tipo: 'anotacion_cobro'; orden_id: number; recibido: boolean; revision_base: string | null } & DatosAnotacionDelivery)
  | { tipo: 'comentario'; orden_id: number; texto: string }
  | RegistroCobroOffline;
export type OperacionDelivery = CambioDelivery & { id: string; bloqueado?: string; requiereConfirmacion?: boolean };
export interface ReciboCobroOffline { cobro: CobroOfflineDelivery; saldo_pendiente: number | null; }
export interface ReciboDelivery {
  ubicacion?: { id: number; nombre: string };
  guardado?: boolean;
  ordenes_reiniciadas?: number[];
  ubicaciones_aplicadas?: UbicacionesAplicadasDelivery[];
  cobro?: CobroOfflineDelivery;
  saldo_pendiente?: number | null;
}
export interface DetalleCobroDelivery {
  total: number; saldo: number; efectivo_habilitado: boolean;
  caja_efectivo?: { id: number; responsable: string | null } | null;
  aviso_efectivo?: string | null;
  productos: { id: number; producto: string; cantidad: number; precio: number; descuento: number }[];
}
type ResultadoCobroDelivery = { saldo_pendiente: number; cambio_devuelto?: number; pagos?: { cambio_devuelto: number | string }[] };
export interface OrdenServicioResumen { id: number; numero_orden: number; mesa?: string | null; cliente?: string | null; tipo_orden: string; estado: string; puede_agregar: boolean; }
export interface OrdenServicioDetalle extends OrdenServicioResumen { subtotal: number; total: number; saldo_pendiente: number; detalles: ServicioDetalle[]; }
export interface SolicitudPreorden { id: number; codigo: string; estado: string; cliente: string; telefono: string; tipo_orden: 'dine-in' | 'to-go'; fecha_programada: string; expira_en?: string | null; observaciones?: string | null; total: number; items: { producto: string; cantidad: number; nota?: string | null; opciones: string[] }[]; }
export interface FaltanteSolicitud { tipo: 'producto' | 'modificador'; nombre: string; necesarias: number; disponibles: number; faltan: number; }
export interface AutorizadorCancelacion { id: number; nombre: string; }

@Injectable({ providedIn: 'root' })
export class ServicioService {
  private readonly api = `${environment.apiUrl}/servicio`;
  private readonly storageKey = 'servicio_sesiones';

  constructor(private http: HttpClient) {}

  listar(token?: string, fecha?: string): Observable<ServicioTablero> {
    return this.http.get<ServicioTablero>(`${this.api}/fichas`, {
      ...this.opciones(token),
      params: fecha ? { fecha } : undefined,
    });
  }
  tableroDelivery(fecha: string, token?: string) {
    return this.http.get<TableroDelivery>(this.api + '/delivery', { ...this.opciones(token), params: { fecha } });
  }
  sincronizarDelivery(operacion: OperacionDelivery, token?: string) {
    return this.http.post<ReciboDelivery>(this.api + '/delivery/sincronizar', operacion, {
      headers: this.opciones(token).headers.set('X-Offline-Queue', '1'),
    });
  }
  subirCobroDelivery(operacion: RegistroCobroOffline & { id: string }, token?: string) {
    const { id, orden_id, metodo_pago, saldo_esperado, monto_recibido, referencia } = operacion;
    return this.http.post<ReciboCobroOffline>(this.api + '/delivery/cobros-sin-conexion', {
      id, orden_id, metodo_pago, saldo_esperado, monto_recibido, referencia,
    }, { headers: this.opciones(token).headers.set('X-Offline-Queue', '1') });
  }
  detalleCobroDelivery(id: number, token?: string) {
    return this.http.get<DetalleCobroDelivery>(this.api + '/delivery/tarjetas/' + id + '/cobro', this.opciones(token));
  }
  productosDelivery(id: number, token?: string) {
    return this.http.get<ProductosDelivery>(this.api + '/delivery/tarjetas/' + id + '/productos', this.opciones(token));
  }
  cobrarDelivery(id: number, saldo: number, pago: { metodo_pago: 'efectivo' | 'qr'; monto_recibido: number }, token?: string, revision_anotacion?: string, caja_esperada_id?: number) {
    return this.http.post<ResultadoCobroDelivery>(this.api + '/delivery/tarjetas/' + id + '/cobro',
      { saldo_esperado: saldo, ...pago, revision_anotacion, caja_esperada_id }, this.opciones(token));
  }
  cobrarDeliveryDividido(id: number, saldo: number, pagos: { metodo_pago: 'efectivo' | 'qr'; monto_aplicado: number; monto_recibido: number }[], token?: string, revision_anotacion?: string, caja_esperada_id?: number) {
    return this.http.post<ResultadoCobroDelivery>(this.api + '/delivery/tarjetas/' + id + '/cobro-dividido',
      { saldo_esperado: saldo, pagos, revision_anotacion, caja_esperada_id }, this.opciones(token));
  }
  tomar(id: number, destino: 'mesa' | 'llevar' | 'delivery' | undefined, token?: string) { return this.http.post<{ message: string; orden_id: number; recomendacion?: string | null }>(`${this.api}/fichas/${id}/tomar`, { destino_entrega: destino }, this.opciones(token)); }
  darToqueCocina(id: number, destino: 'mesa' | 'llevar' | 'delivery', token?: string) { return this.http.post<{ message: string }>(`${this.api}/fichas/${id}/toque-cocina`, { destino_entrega: destino }, this.opciones(token)); }
  apoyar(id: number, accion: 'llevar' | 'cancelar' | 'entregar', destino: 'mesa' | 'llevar' | 'delivery' | undefined, token?: string) { return this.http.post(`${this.api}/fichas/${id}/apoyar`, { accion, destino_entrega: destino }, this.opciones(token)); }
  liberar(id: number, destino: 'mesa' | 'llevar' | 'delivery' | undefined, token?: string) { return this.http.post(`${this.api}/fichas/${id}/liberar`, { destino_entrega: destino }, this.opciones(token)); }
  confirmar(detalleId: number, token?: string, comoAyuda = false) { return this.http.patch(this.api + "/detalles/" + detalleId + "/confirmar", comoAyuda ? { como_ayuda: true } : {}, this.opciones(token)); }
  entregarCategoria(fichaId: number, destino: ServicioFicha['destino_entrega'], version: number, categoriaId: number, ids: number[], token?: string) {
    return this.http.post<{ detalle_ids: number[] }>(`${this.api}/fichas/${fichaId}/entregar-categoria`, {
      destino_entrega: destino, version, categoria_id: categoriaId, detalle_ids: ids,
    }, this.opciones(token));
  }
  desconfirmar(detalleId: number, token?: string) { return this.http.patch<{ detalle_id: number; listo: boolean; servido: false; preparacion?: ServicioPreparacion }>(`${this.api}/detalles/${detalleId}/desconfirmar`, {}, this.opciones(token)); }
  listarMesas(token?: string) { return this.http.get<{ mesas: Mesa[] }>(`${this.api}/mesas`, this.opciones(token)); }
  actualizarMesa(id: number, mesaId: number, token?: string) {
    return this.http.patch<{ orden_id: number; mesa: string }>(`${this.api}/fichas/${id}/mesa`, { mesa_id: mesaId }, this.opciones(token));
  }
  actualizarDestino(id: number, destino: 'mesa' | 'llevar' | 'delivery', actual: 'mesa' | 'llevar' | 'delivery', token?: string) {
    return this.http.patch(`${this.api}/fichas/${id}/destino`, { destino, destino_actual: actual }, this.opciones(token));
  }
  actualizarCubiertos(id: number, entregados: boolean, token?: string) { return this.http.patch<{ cubiertos_entregados: boolean }>(`${this.api}/fichas/${id}/cubiertos`, { cubiertos_entregados: entregados }, this.opciones(token)); }
  actualizarUbicacionCliente(clienteId: number, data: FormData, token?: string) { return this.http.post<{ message: string; ubicacion_entrega: ServicioUbicacionEntrega }>(`${this.api}/clientes/${clienteId}/ubicacion`, data, this.opciones(token)); }
  resolverAyuda(ayuda: ServicioAyuda, confirmada: boolean, token?: string) { return this.http.post(this.api + '/fichas/' + ayuda.orden_id + '/ayuda', { destino_entrega: ayuda.destino_entrega, ayudante_id: ayuda.ayudante_id, confirmada }, this.opciones(token)); }
  colaborar(detalleId: number, accion: 'llevar' | 'cancelar' | 'entregar', token?: string) { return this.http.post(`${this.api}/detalles/${detalleId}/colaborar`, { accion }, this.opciones(token)); }
  entregar(id: number, destino: 'mesa' | 'llevar' | 'delivery' | undefined, token?: string) { return this.http.post(`${this.api}/fichas/${id}/entregar`, { destino_entrega: destino }, this.opciones(token)); }
  entregarCompleta(id: number, destino: 'mesa' | 'llevar' | 'delivery' | undefined, token?: string) { return this.http.post(`${this.api}/fichas/${id}/entregar-completa`, { destino_entrega: destino }, this.opciones(token)); }
  deshacerEntrega(id: number, destino: NonNullable<ServicioFicha['destino_entrega']>, cierreId: number, token?: string) {
    return this.http.post(`${this.api}/fichas/${id}/deshacer-entrega`, { destino_entrega: destino, cierre_entrega_id: cierreId }, this.opciones(token));
  }
  activarPreorden(id: number, token?: string) { return this.http.post(`${this.api}/preordenes/${id}/activar`, {}, this.opciones(token)); }
  listarSolicitudes(token?: string) { return this.http.get<{ solicitudes: SolicitudPreorden[]; vencidas: SolicitudPreorden[] }>(`${environment.apiUrl}/solicitudes-preorden`, this.opciones(token)); }
  aceptarSolicitud(id: number, token?: string) { return this.http.post(`${environment.apiUrl}/solicitudes-preorden/${id}/aceptar`, {}, this.opciones(token)); }
  rechazarSolicitud(id: number, motivo?: string, token?: string) { return this.http.post(`${environment.apiUrl}/solicitudes-preorden/${id}/rechazar`, { motivo: motivo || null }, this.opciones(token)); }
  reactivarSolicitud(id: number, token?: string) { return this.http.post(`${environment.apiUrl}/solicitudes-preorden/${id}/reactivar`, {}, this.opciones(token)); }
  disponibilidadSolicitud(id: number, token?: string) { return this.http.get<{ disponible: boolean; stock_disponible: boolean; hora_valida: boolean; hora_minima: string; faltantes: FaltanteSolicitud[] }>(`${environment.apiUrl}/solicitudes-preorden/${id}/disponibilidad`, this.opciones(token)); }
  cerrarSesion(token?: string, liberarFichas = false) { return this.http.post(`${this.api}/sesion/cerrar`, { liberar_fichas: liberarFichas }, this.opciones(token)); }
  registrarActividad(token?: string) { return this.http.post<{ active: boolean; asignadas: number[] } & ServicioDisponibilidad>(`${this.api}/sesion/actividad`, {}, this.opciones(token)); }
  actualizarDisponibilidad(disponible: boolean, token?: string) { return this.http.patch<{ asignadas: number[] } & ServicioDisponibilidad>(`${this.api}/sesion/disponibilidad`, { disponible }, this.opciones(token)); }
  buscarOrdenes(q: string, token?: string) { return this.http.get<{ ordenes: OrdenServicioResumen[] }>(`${this.api}/ordenes/buscar`, { ...this.opciones(token), params: { q } }); }
  listarProductos(token?: string, reservaSesion?: string) { return this.http.get<{ productos: Producto[] }>(`${this.api}/productos`, { ...this.opciones(token), params: reservaSesion ? { reserva_sesion: reservaSesion } : {} }); }
  sincronizarReservas(sesion_id: string, items: { producto_id: number; cantidad: number }[], opciones: { modificador_opcion_id: number; cantidad: number }[], token?: string) {
    return this.http.post(`${this.api}/reservas-stock/sincronizar`, { sesion_id, items, opciones }, this.opciones(token));
  }
  liberarReservas(sesion_id: string, token?: string) {
    return this.http.delete(`${this.api}/reservas-stock`, { ...this.opciones(token), body: { sesion_id } });
  }
  obtenerOrden(id: number, token?: string) { return this.http.get<{ orden: OrdenServicioDetalle }>(`${this.api}/ordenes/${id}`, this.opciones(token)); }
  agregarAdicional(id: number, data: { producto_id: number; cantidad: number; nota?: string | null; modificador_opcion_ids: number[]; reserva_sesion?: string }, token?: string) {
    return this.http.post<{ message: string; orden: OrdenServicioDetalle }>(`${this.api}/ordenes/${id}/adicionales`, data, this.opciones(token));
  }
  listarAutorizadoresCancelacion(token?: string) {
    return this.http.get<{ autorizadores: AutorizadorCancelacion[] }>(`${this.api}/autorizadores-cancelacion`, this.opciones(token));
  }
  cancelarOrden(id: number, data: { motivo: string; autorizador_id: number; pin: string }, token?: string) {
    return this.http.post<{ message: string }>(`${this.api}/ordenes/${id}/cancelar`, data, this.opciones(token));
  }
  obtenerClaveNotificaciones() { return this.http.get<{ public_key: string }>(`${environment.apiUrl}/web-push/public-key`); }
  registrarNotificaciones(subscription: PushSubscriptionJSON) {
    return this.http.post<{ active: boolean; id: number }>(`${environment.apiUrl}/web-push/subscriptions`, { ...subscription, channel: 'SERVICIO' });
  }
  eliminarNotificaciones(endpoint: string) {
    return this.http.delete<{ active: boolean }>(`${environment.apiUrl}/web-push/subscriptions`, { body: { endpoint } });
  }

  sesionesGuardadas(): ServicioSesion[] {
    const ahora = Date.now();
    try {
      const sesiones = JSON.parse(localStorage.getItem(this.storageKey) ?? '[]') as ServicioSesion[];
      const vigentes = sesiones.filter(sesion => sesion.token && sesion.expires_at > ahora);
      if (vigentes.length !== sesiones.length) this.guardarSesiones(vigentes);
      return vigentes;
    } catch {
      this.guardarSesiones([]);
      return [];
    }
  }
  agregarSesion(sesion: ServicioSesion): ServicioSesion[] {
    const sesiones = this.sesionesGuardadas().filter(item => item.session_id !== sesion.session_id);
    sesiones.push(sesion);
    this.guardarSesiones(sesiones);
    return sesiones;
  }
  quitarSesion(sessionId: string): ServicioSesion[] {
    const sesiones = this.sesionesGuardadas().filter(item => item.session_id !== sessionId);
    this.guardarSesiones(sesiones);
    return sesiones;
  }
  private guardarSesiones(sesiones: ServicioSesion[]): void { localStorage.setItem(this.storageKey, JSON.stringify(sesiones)); }
  private headers(token: string): HttpHeaders {
    return new HttpHeaders({ Authorization: `Bearer ${token}`, 'X-Service-Session': '1', 'X-Service-Request': '1' });
  }
  private opciones(token?: string): { headers: HttpHeaders } {
    return {
      headers: token
        ? this.headers(token)
        : new HttpHeaders({ 'X-Service-Request': '1' })
    };
  }
}
