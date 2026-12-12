import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom, Observable, timeout } from 'rxjs';
import { ServicioService } from './servicio-service';
import type { CobroOfflineDelivery, OperacionDelivery, ReciboDelivery, ServicioSesion, TableroDelivery, TarjetaDelivery, UbicacionDelivery, UbicacionesAplicadasDelivery } from './servicio-service';

export interface EstadoDeliveryLocal {
  tableros: Record<string, { datos: TableroDelivery; actualizado: number }>;
  pendientes: OperacionDelivery[];
  borradores: Record<number, string>;
  cobroRapido?: boolean;
}

function aplicarCobro(tablero: TableroDelivery, cobro: CobroOfflineDelivery, saldo?: number | null): TableroDelivery {
  const pendientes = (tablero.cobros_pendientes ?? []).filter(item => item.id !== cobro.id);
  if (cobro.estado !== 'registrado') pendientes.push(cobro);
  return {
    ...tablero, cobros_pendientes: pendientes,
    pedidos: saldo == null ? tablero.pedidos : tablero.pedidos.map(pedido => pedido.id === cobro.orden_id
      ? { ...pedido, saldo, pago: saldo > 0 ? 'parcial' : 'pagado' } : pedido),
  };
}

export function destinosUltimaVez(tablero: TableroDelivery, ordenes?: Set<number>): UbicacionesAplicadasDelivery[] {
  const activas = new Set(tablero.ubicaciones.map(item => item.id));
  const grupos = new Map<number, TarjetaDelivery[]>();
  for (const pedido of tablero.pedidos) {
    const id = pedido.ultima_ubicacion?.id;
    if (pedido.ubicacion_id !== null || pedido.ubicacion_manual || id === undefined || !activas.has(id)
      || (ordenes && !ordenes.has(pedido.id))) continue;
    const grupo = grupos.get(id) ?? [];
    grupo.push(pedido);
    grupos.set(id, grupo);
  }
  return Array.from(grupos, ([ubicacion_id, nuevas]) => {
    const actuales = tablero.pedidos.filter(item => item.ubicacion_id === ubicacion_id);
    const posicion = (item: TarjetaDelivery) =>
      item.ultima_ubicacion?.id === ubicacion_id ? item.ultima_ubicacion.posicion ?? Infinity : Infinity;
    const automaticas = [...actuales.filter(item => item.ubicacion_manual === false), ...nuevas]
      .sort((a, b) => posicion(a) - posicion(b) || a.id - b.id);
    let indice = 0;
    return {
      ubicacion_id,
      ordenes: nuevas.map(pedido => pedido.id),
      orden_columna: [...actuales, ...nuevas].map(pedido =>
        pedido.ubicacion_id === ubicacion_id && pedido.ubicacion_manual !== false
          ? pedido.id : automaticas[indice++].id),
    };
  });
}

function aplicar(tablero: TableroDelivery, fecha: string, op: OperacionDelivery, recibo?: ReciboDelivery): TableroDelivery {
  if (op.tipo === 'preferencia_ultima_vez') {
    if (op.bloqueado) return tablero;
    const reiniciadas = recibo?.ordenes_reiniciadas && new Set(recibo.ordenes_reiniciadas);
    const pedidos = op.activa || fecha !== op.fecha ? tablero.pedidos : tablero.pedidos.map(pedido =>
      (reiniciadas ? reiniciadas.has(pedido.id) : pedido.ubicacion_id !== null && pedido.ubicacion_manual === false)
        ? { ...pedido, ubicacion_id: null, ubicacion_manual: false } : pedido);
    return { ...tablero, ultima_vez_activa: op.activa, pedidos };
  }
  if ('fecha' in op && op.fecha && (op.tipo === 'ordenar' || op.tipo === 'ordenar_grupo' || op.tipo === 'ultima_vez'
    ? fecha !== op.fecha : fecha < op.fecha)) return tablero;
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
  if (op.tipo === 'recorrido_ubicacion') {
    if (op.bloqueado) return tablero;
    const actualizar = (ubicacion: UbicacionDelivery): UbicacionDelivery =>
      ubicacion.id === op.ubicacion_id && (!ubicacion.recorrido || ubicacion.recorrido.fecha <= op.fecha)
        ? { ...ubicacion, recorrido: { fecha: op.fecha, puntos: op.puntos } } : ubicacion;
    return {
      ...tablero, ubicaciones: tablero.ubicaciones.map(actualizar),
      ubicaciones_archivadas: tablero.ubicaciones_archivadas?.map(actualizar),
    };
  }
  if (op.tipo === 'renombrar') {
    if (op.bloqueado) return tablero;
    return { ...tablero, ubicaciones: tablero.ubicaciones.map(item => item.id === op.ubicacion_id
      ? { ...item, nombre: op.nombre } : item),
    pedidos: tablero.pedidos.map(item => item.ultima_ubicacion?.id === op.ubicacion_id
      ? { ...item, ultima_ubicacion: { ...item.ultima_ubicacion, nombre: op.nombre } } : item) };
  }
  if (op.tipo === 'eliminar_ubicacion' || op.tipo === 'restaurar_ubicacion') {
    if (op.bloqueado) return tablero;
    const archivando = op.tipo === 'eliminar_ubicacion';
    const archivadas = tablero.ubicaciones_archivadas ?? [];
    const origen = archivando ? tablero.ubicaciones : archivadas;
    const ubicacion = origen.find(item => item.id === op.ubicacion_id);
    if (!ubicacion) return tablero;
    return {
      ...tablero,
      ubicaciones: archivando ? tablero.ubicaciones.filter(item => item.id !== op.ubicacion_id)
        : [...tablero.ubicaciones, ubicacion],
      ubicaciones_archivadas: archivando ? [...archivadas, ubicacion]
        : archivadas.filter(item => item.id !== op.ubicacion_id),
      pedidos: tablero.pedidos.map((item, posicion) => {
        const referencia = item.ultima_ubicacion;
        if (archivando && item.ubicacion_id === op.ubicacion_id) {
          const ultima_ubicacion = typeof ubicacion.id === 'number' && item.ubicacion_manual
            ? { id: ubicacion.id, nombre: ubicacion.nombre, posicion, archivada: true }
            : referencia?.id === op.ubicacion_id ? { ...referencia, archivada: true } : referencia;
          return { ...item, ubicacion_id: null, ubicacion_manual: false, ultima_ubicacion };
        }
        return referencia?.id === op.ubicacion_id
          ? { ...item, ultima_ubicacion: { ...referencia, archivada: archivando } }
          : item;
      }),
    };
  }
  if (op.tipo === 'ultima_vez') {
    if (op.bloqueado || tablero.ultima_vez_activa === false) return tablero;
    const destinos = recibo?.ubicaciones_aplicadas ?? destinosUltimaVez(tablero, new Set(op.ordenes));
    const columnas = destinos.map(destino => {
      const movidas = new Set(destino.ordenes);
      const elegibles = tablero.pedidos.filter(item => item.ubicacion_id === destino.ubicacion_id
        || (movidas.has(item.id) && !item.ubicacion_manual));
      const porId = new Map(elegibles.map(item => [item.id, item]));
      const orden = new Set(destino.orden_columna ?? [...elegibles
        .filter(item => item.ubicacion_id === destino.ubicacion_id).map(item => item.id), ...destino.ordenes]);
      for (const item of elegibles) orden.add(item.id);
      return Array.from(orden).flatMap(id => {
        const item = porId.get(id);
        if (!item) return [];
        return [movidas.has(id) && !item.ubicacion_manual
          ? { ...item, ubicacion_id: destino.ubicacion_id, ubicacion_manual: false } : item];
      });
    });
    const agrupadas = new Set(columnas.flatMap(columna => columna.map(item => item.id)));
    const pedidos = [...tablero.pedidos.filter(item => !agrupadas.has(item.id)), ...columnas.flat()];
    return { ...tablero, pedidos };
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
      ...tarjetas.map(item => ({ ...item, ubicacion_id: op.ubicacion_id, ubicacion_manual: true })));
    return { ...tablero, pedidos };
  }
  return { ...tablero, pedidos: tablero.pedidos.map(pedido => {
    if (pedido.id !== op.orden_id) return pedido;
    if (op.tipo === 'mover') return { ...pedido, ubicacion_id: op.ubicacion_id, ubicacion_manual: true };
    if (op.tipo === 'platos') return { ...pedido, platos_devueltos: op.platos_devueltos };
    if (op.tipo === 'anotacion_cobro') {
      if (op.bloqueado || (pedido.anotacion_cobro?.revision ?? null) !== op.revision_base) return pedido;
      const { recibido, monto_centavos, saldo_centavos } = op;
      return { ...pedido, anotacion_cobro: recibido
        ? { revision: op.id, monto_centavos, saldo_centavos } : null };
    }
    const comentarios = pedido.comentarios ?? [];
    if (comentarios.some(nota => nota.id === op.id)) return pedido;
    return { ...pedido, comentarios: [...comentarios, { id: op.id, texto: op.texto }] };
  }) };
}

export function proyectarDelivery(estado: EstadoDeliveryLocal, fecha: string): TableroDelivery | null {
  const tablero = estado.tableros[fecha]?.datos;
  return tablero ? estado.pendientes.reduce((datos, op) => aplicar(datos, fecha, op), tablero) : null;
}

export function ordenesAutomaticas(estado: EstadoDeliveryLocal, fecha: string): number[] {
  const tablero = proyectarDelivery(estado, fecha);
  if (!tablero || tablero.ultima_vez_activa === false) return [];
  const bloqueadas = new Set(estado.pendientes.flatMap(op =>
    op.tipo === 'ultima_vez' && op.bloqueado && op.fecha === fecha ? op.ordenes : []));
  return destinosUltimaVez(tablero).flatMap(grupo => grupo.ordenes.filter(id => !bloqueadas.has(id)));
}

export function confirmarDelivery(estado: EstadoDeliveryLocal, op: OperacionDelivery, recibo: ReciboDelivery): void {
  if (!estado.pendientes.some(item => item.id === op.id)) return;
  for (const [fecha, entrada] of Object.entries(estado.tableros)) {
    const datos = aplicar(entrada.datos, fecha, op, recibo);
    if (datos === entrada.datos) continue;
    entrada.datos = datos;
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
    if (op.tipo === 'preferencia_ultima_vez') {
      if (!op.bloqueado) return op;
    } else if (op.tipo === 'ubicacion') {
      if (!op.bloqueado) return op;
    } else if (op.tipo === 'renombrar' || op.tipo === 'eliminar_ubicacion' || op.tipo === 'restaurar_ubicacion' || op.tipo === 'recorrido_ubicacion') {
      if (typeof op.ubicacion_id === 'number') {
        if (!op.bloqueado && !ubicaciones.has(op.ubicacion_id)) return op;
        ubicaciones.add(op.ubicacion_id);
      }
    } else {
      const ids = 'ordenes' in op ? op.ordenes : [op.orden_id];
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
