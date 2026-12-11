import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom, Observable, timeout } from 'rxjs';
import { ServicioService } from './servicio-service';
import type { CobroOfflineDelivery, OperacionDelivery, ReciboCobroOffline, ReciboDelivery, ServicioSesion, TableroDelivery } from './servicio-service';

export interface EstadoDeliveryLocal {
  tableros: Record<string, { datos: TableroDelivery; actualizado: number }>;
  pendientes: OperacionDelivery[];
  borradores: Record<number, string>;
}

function aplicarCobro(tablero: TableroDelivery, cobro: CobroOfflineDelivery, saldo?: number | null): TableroDelivery {
  const pendientes = (tablero.cobros_pendientes ?? []).filter(item => item.id !== cobro.id);
  if (cobro.estado !== 'registrado' && cobro.estado !== 'descartado') pendientes.push(cobro);
  return {
    ...tablero, cobros_pendientes: pendientes,
    pedidos: saldo == null ? tablero.pedidos : tablero.pedidos.map(pedido => pedido.id === cobro.orden_id
      ? { ...pedido, saldo, pago: saldo > 0 ? 'parcial' : 'pagado' } : pedido),
  };
}

export function actualizarCobroDelivery(estado: EstadoDeliveryLocal, recibo: ReciboCobroOffline): void {
  for (const entrada of Object.values(estado.tableros)) {
    entrada.datos = aplicarCobro(entrada.datos, recibo.cobro, recibo.saldo_pendiente);
    entrada.actualizado = Date.now();
  }
}

function aplicar(tablero: TableroDelivery, op: OperacionDelivery, recibo?: ReciboDelivery): TableroDelivery {
  if (op.tipo === 'cobro_offline') {
    const confirmado = recibo?.cobro ?? (tablero.cobros_pendientes ?? []).find(item => item.id === op.id);
    const cobro: CobroOfflineDelivery = confirmado ?? {
      id: op.id, orden_id: op.orden_id, numero_orden: op.numero_orden, metodo_pago: op.metodo_pago,
      monto_recibido: op.monto_recibido, referencia: op.referencia,
      cambio_devuelto: op.metodo_pago === 'efectivo' ? Math.max(0, Math.round((op.monto_recibido - op.saldo_esperado) * 100) / 100) : 0,
      estado: op.bloqueado ? 'por_revisar' : 'pendiente_sync',
      motivo: op.bloqueado,
    };
    return aplicarCobro(tablero, cobro, recibo?.saldo_pendiente);
  }
  if (op.tipo === 'ubicacion') {
    const nueva = recibo?.ubicacion ?? { id: op.id, nombre: op.nombre };
    return tablero.ubicaciones.some(item => item.id === nueva.id)
      ? tablero : { ...tablero, ubicaciones: [...tablero.ubicaciones, nueva] };
  }
  if (op.tipo === 'renombrar') {
    return { ...tablero, ubicaciones: tablero.ubicaciones.map(item => item.id === op.ubicacion_id
      ? { ...item, nombre: op.nombre } : item) };
  }
  if (op.tipo === 'eliminar_ubicacion') {
    if (op.bloqueado) return tablero;
    return {
      ubicaciones: tablero.ubicaciones.filter(item => item.id !== op.ubicacion_id),
      pedidos: tablero.pedidos.map(item => item.ubicacion_id === op.ubicacion_id ? { ...item, ubicacion_id: null } : item),
    };
  }
  if (op.tipo === 'ordenar' || op.tipo === 'ordenar_grupo') {
    const ids = op.tipo === 'ordenar_grupo' ? op.ordenes : [op.orden_id];
    const porId = new Map(tablero.pedidos.map(item => [item.id, item]));
    const tarjetas = ids.map(id => porId.get(id)).filter(item => item !== undefined);
    if (!tarjetas.length) return tablero;
    const movidas = new Set(ids);
    const pedidos = tablero.pedidos.filter(item => !movidas.has(item.id));
    const indice = pedidos.findIndex(item => item.id === op.antes_de && item.ubicacion_id === op.ubicacion_id);
    pedidos.splice(indice === -1 ? pedidos.length : indice, 0,
      ...tarjetas.map(item => ({ ...item, ubicacion_id: op.ubicacion_id })));
    return { ...tablero, pedidos };
  }
  return { ...tablero, pedidos: tablero.pedidos.map(pedido => {
    if (pedido.id !== op.orden_id) return pedido;
    if (op.tipo === 'mover') return { ...pedido, ubicacion_id: op.ubicacion_id };
    if (op.tipo === 'platos') return { ...pedido, platos_devueltos: op.platos_devueltos };
    const comentarios = pedido.comentarios ?? [];
    if (comentarios.some(nota => nota.id === op.id)) return pedido;
    return { ...pedido, comentarios: [...comentarios, { id: op.id, texto: op.texto }] };
  }) };
}

export function proyectarDelivery(estado: EstadoDeliveryLocal, fecha: string): TableroDelivery | null {
  const tablero = estado.tableros[fecha]?.datos;
  return tablero ? estado.pendientes.reduce((datos, op) => aplicar(datos, op), tablero) : null;
}

export function confirmarDelivery(estado: EstadoDeliveryLocal, op: OperacionDelivery, recibo: ReciboDelivery): void {
  if (!estado.pendientes.some(item => item.id === op.id)) return;
  for (const entrada of Object.values(estado.tableros)) {
    entrada.datos = aplicar(entrada.datos, op, recibo);
    entrada.actualizado = Date.now();
  }
  estado.pendientes = estado.pendientes.filter(item => item.id !== op.id);
  const real = recibo.ubicacion?.id;
  if (op.tipo === 'ubicacion' && real !== undefined) {
    estado.pendientes = estado.pendientes.map(item => 'ubicacion_id' in item && item.ubicacion_id === op.id
      ? { ...item, ubicacion_id: real } : item);
  }
}

export function siguienteOperacion(estado: EstadoDeliveryLocal): OperacionDelivery | undefined {
  const ordenes = new Set<number>();
  const ubicaciones = new Set<number>();
  for (const op of estado.pendientes) {
    if (op.tipo === 'ubicacion') {
      if (!op.bloqueado) return op;
    } else if (op.tipo === 'renombrar' || op.tipo === 'eliminar_ubicacion') {
      if (typeof op.ubicacion_id === 'number') {
        if (!op.bloqueado && !ubicaciones.has(op.ubicacion_id)) return op;
        ubicaciones.add(op.ubicacion_id);
      }
    } else {
      const ids = op.tipo === 'ordenar_grupo' ? op.ordenes : [op.orden_id];
      const esperaUbicacion = 'ubicacion_id' in op && typeof op.ubicacion_id === 'string';
      const esperaTarjeta = 'antes_de' in op && op.antes_de !== null && ordenes.has(op.antes_de);
      if (!op.bloqueado && !ids.some(id => ordenes.has(id)) && !esperaUbicacion && !esperaTarjeta) return op;
      for (const id of ids) ordenes.add(id);
    }
  }
  return undefined;
}

@Injectable({ providedIn: 'root' })
export class DeliveryLocal {
  private conexion?: Promise<IDBDatabase>;
  private readonly servicio = inject(ServicioService);

  async sincronizar(sesion: ServicioSesion, estado: EstadoDeliveryLocal, sigueActivo: () => boolean,
    alGuardar?: (actual: EstadoDeliveryLocal) => void): Promise<EstadoDeliveryLocal> {
    const cuenta = sesion.user.id;
    let op = siguienteOperacion(estado);
    while (op && navigator.onLine && sigueActivo()) {
      const actual = op;
      try {
        const solicitud: Observable<ReciboDelivery> = actual.tipo === 'cobro_offline'
          ? this.servicio.subirCobroDelivery(actual, sesion.token)
          : this.servicio.sincronizarDelivery(actual, sesion.token);
        const recibo = await firstValueFrom(solicitud.pipe(timeout(12_000)));
        estado = await this.guardar(cuenta, datos => confirmarDelivery(datos, actual, recibo));
      } catch (error) {
        if (!(error instanceof HttpErrorResponse) || ![403, 404, 409, 422].includes(error.status)) throw error;
        estado = await this.guardar(cuenta, datos => {
          const pendiente = datos.pendientes.find(item => item.id === actual.id);
          if (pendiente) {
            pendiente.bloqueado = error.error?.message || 'Hay un cambio de delivery pendiente de revisión.';
            pendiente.requiereConfirmacion = error.error?.requiere_confirmacion === true;
          }
        });
      }
      alGuardar?.(estado);
      op = siguienteOperacion(estado);
    }
    return estado;
  }

  leer(usuario: number): Promise<EstadoDeliveryLocal> {
    return this.transaccion(usuario);
  }

  guardar(usuario: number, mutar: (estado: EstadoDeliveryLocal) => void): Promise<EstadoDeliveryLocal> {
    return this.transaccion(usuario, mutar);
  }

  private abrir(): Promise<IDBDatabase> {
    return this.conexion ??= new Promise<IDBDatabase>((resolve, reject) => {
      const solicitud = indexedDB.open('tonito-delivery', 1);
      solicitud.onupgradeneeded = () => solicitud.result.createObjectStore('cuentas');
      solicitud.onerror = () => reject(solicitud.error);
      solicitud.onsuccess = () => {
        solicitud.result.onversionchange = () => { solicitud.result.close(); this.conexion = undefined; };
        resolve(solicitud.result);
      };
    }).catch(error => { this.conexion = undefined; throw error; });
  }

  private async transaccion(usuario: number, mutar?: (estado: EstadoDeliveryLocal) => void): Promise<EstadoDeliveryLocal> {
    const db = await this.abrir();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('cuentas', mutar ? 'readwrite' : 'readonly', { durability: 'strict' });
      const store = tx.objectStore('cuentas');
      const lectura = store.get(usuario);
      let estado: EstadoDeliveryLocal;
      lectura.onsuccess = () => {
        estado = lectura.result ?? { tableros: {}, pendientes: [], borradores: {} };
        if (mutar) {
          try { mutar(estado); store.put(estado, usuario); }
          catch (error) { tx.abort(); reject(error); }
        }
      };
      tx.oncomplete = () => resolve(estado);
      tx.onabort = () => reject(tx.error || new Error('El dispositivo no pudo guardar el cambio.'));
      tx.onerror = () => reject(tx.error);
    });
  }
}
