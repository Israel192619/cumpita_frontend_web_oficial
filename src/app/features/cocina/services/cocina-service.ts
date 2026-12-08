import type { ServicioCambioFicha } from '../../servicio/services/servicio-service';
import { HttpClient } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { environment } from '../../../../environments/environment';
import { Observable } from 'rxjs';

export interface KdsCategoria {
  id: number;
  nombre: string;
}

export interface KdsProducto {
  id: number;
  nombre: string;
  categoria?: KdsCategoria | null;
}

export interface KdsEstacion {
  id: number;
  nombre: string;
  codigo: string;
}

export interface KdsDetalle {
  id: number;
  cantidad: number;
  precio_unitario?: number | string;
  nota?: string | null;
  combinacion_nombre?: string | null;
  combinacion_ajustes?: Array<{ nombre: string; color_fondo?: string | null }>;
  combinacion_resumen?: string | null;
  // Expanded states for the detail lifecycle. UI will remain backwards-compatible.
  estado_cocina: 'pendiente' | 'en_preparacion' | 'listo_para_recoger' | 'recogido' | 'servido';
  producto: KdsProducto;
  estacion_id?: number | null;
  estacion?: KdsEstacion | null;
  estado_estacion_id?: number;
  incluye_producto?: boolean;
  bloqueado?: boolean;
  entrega_deshecha?: boolean;
  listo_para_atender?: boolean;
  destino_entrega?: 'mesa' | 'llevar' | 'delivery';
  opciones?: KdsDetalleOpcion[];
}

export interface KdsDetalleOpcion {
  id: number;
  modificador_opcion?: {
    id: number;
    nombre: string;
    modificador?: { id: number; nombre: string; estacion_id?: number | null; color_fondo?: string | null } | null;
  } | null;
}

export interface KdsCambioOrden {
  id: number;
  tipo_cambio: 'detalle_agregado' | 'detalle_modificado' | 'detalle_eliminado' | 'estado_cambiado' | 'orden_cancelada';
  cantidad_anterior?: number | null;
  cantidad_nueva?: number | null;
  datos_anterior?: { producto_id?: number; producto_nombre?: string | null; cantidad?: number; nota?: string | null; modificadores?: string[] } | null;
  datos_nuevo?: { producto_id?: number; producto_nombre?: string | null; cantidad?: number; nota?: string | null; modificadores?: string[] } | null;
  producto?: { id: number; nombre: string } | null;
}

export interface KdsOrden {
  id: number;
  version?: number;
  numero_orden: number;
  created_at: string;
  fecha_orden?: string | null;
  tipo_orden: 'dine-in' | 'to-go' | 'delivery';
  estado: string;
  cliente?: { id: number; nombre: string; direccion?: string | null; referencia_ubicacion?: string | null; latitud?: number | null; longitud?: number | null; foto_local_url?: string | null } | null;
  mesero?: { id: number; name: string } | null;
  mesa?: { id: number; numero: string } | null;
  detalles: KdsDetalle[];
  cambios_recientes?: KdsCambioOrden[];
  cambios?: ServicioCambioFicha[];
  fecha_programada?: string | null;
  preorden_activada_en?: string | null;
  tipo_flujo?: 'normal' | 'preorden';
  estado_preorden?: 'programada' | 'activada' | null;
  preorden_temprana?: boolean;
  preorden_cliente_no_llego?: boolean;
  bloqueada?: boolean;
  asignacion?: { user_id: number; nombre: string; color: 'amarillo' | 'indigo' | 'salmon' | 'verde' } | null;
  observaciones?: string | null;
  ficha_clave?: string;
  destino_entrega?: 'mesa' | 'llevar' | 'delivery';
  es_mixta?: boolean;
  sufijo_ficha?: 'A' | 'B' | 'C' | null;
}

export interface ActualizacionEstadoCocinaResponse {
  detalle: KdsDetalle;
  orden_estado: string;
  orden_id: number;
}

export interface ActualizacionMasivaEstadoCocinaResponse {
  detalle_ids: number[];
  ordenes: Array<{ orden_id: number; orden_estado: string }>;
}

export interface KdsPedidosResponse {
  voz_parrilla_habilitada?: boolean;
  orden_ids?: number[] | null;
  asignaciones?: Record<number, KdsOrden['asignacion']>;
  ordenes: KdsOrden[];
  preordenes_programadas?: KdsOrden[];
  estacion: KdsEstacion;
  estaciones_disponibles: KdsEstacion[];
  stock_preparado?: StockPreparadoKds[];
}

export interface StockPreparadoKds {
  producto_id: number;
  producto: string;
  stock_total: number;
  stock_preparado: number;
  faltan_preparar: number;
}

@Injectable({
  providedIn: 'root',
})
export class CocinaService {
  private readonly apiUrl = environment.apiUrl;

  constructor(private http: HttpClient) {}

  obtenerPedidos(fecha: string, estacion?: string | number | null, ids?: number[]): Observable<KdsPedidosResponse> {
    const params: Record<string, string> = { fecha };
    if (estacion !== null && estacion !== undefined) params['estacion'] = String(estacion);
    ids?.forEach((id, index) => params[`orden_ids[${index}]`] = String(id));
    return this.http.get<KdsPedidosResponse>(`${this.apiUrl}/kds/pedidos`, { params });
  }

  obtenerPreordenesProximas(fecha: string, estacion?: string | number | null): Observable<{ ids: number[] }> {
    const params: Record<string, string> = { fecha };
    if (estacion !== null && estacion !== undefined) params['estacion'] = String(estacion);
    return this.http.get<{ ids: number[] }>(`${this.apiUrl}/kds/preordenes-proximas`, { params });
  }

  actualizarEstadoDetalle(id: number, estacion_id: number, estado_cocina: 'pendiente' | 'en_preparacion' | 'listo_para_recoger' | 'recogido' | 'servido'): Observable<ActualizacionEstadoCocinaResponse> {
    return this.http.patch<ActualizacionEstadoCocinaResponse>(`${this.apiUrl}/kds/detalles/${id}`, { estacion_id, estado_cocina });
  }

  actualizarEstadoDetalles(ids: number[], estacion_id: number, estado_cocina: 'pendiente' | 'servido',
    confirmacion_voz?: { orden_id: number; version: number }): Observable<ActualizacionMasivaEstadoCocinaResponse> {
    return this.http.patch<ActualizacionMasivaEstadoCocinaResponse>(`${this.apiUrl}/kds/detalles`, { ids, estacion_id, estado_cocina, confirmacion_voz });
  }

  registrarSesion(estacion_id: number): Observable<{ sesion: { id: number; color: string; ultima_actividad: string } }> {
    return this.http.post<{ sesion: { id: number; color: string; ultima_actividad: string } }>(`${this.apiUrl}/kds/sesion`, { estacion_id });
  }

  registrarStockPreparado(productoId: number, cantidad: number, estacion_id: number): Observable<Pick<StockPreparadoKds, 'producto_id' | 'stock_preparado' | 'faltan_preparar'>> {
    return this.http.post<Pick<StockPreparadoKds, 'producto_id' | 'stock_preparado' | 'faltan_preparar'>>(
      `${this.apiUrl}/kds/productos/${productoId}/stock-preparado`, { cantidad, estacion_id },
    );
  }

  obtenerClaveNotificaciones(): Observable<{ public_key: string }> {
    return this.http.get<{ public_key: string }>(`${this.apiUrl}/web-push/public-key`);
  }

  registrarNotificaciones(subscription: PushSubscriptionJSON): Observable<{ active: boolean; id: number }> {
    return this.http.post<{ active: boolean; id: number }>(`${this.apiUrl}/web-push/subscriptions`, { ...subscription, channel: 'PARRILLA' });
  }
}
