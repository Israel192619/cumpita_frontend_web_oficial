import type { PuntoRecorridoDelivery } from './servicio-service';

export const MAX_PUNTOS_RECORRIDO = 200;

export function mismaPosicion(a: PuntoRecorridoDelivery, b: PuntoRecorridoDelivery): boolean {
  return a.latitud.toFixed(6) === b.latitud.toFixed(6) && a.longitud.toFixed(6) === b.longitud.toFixed(6);
}

export function separarOrigen(puntos: PuntoRecorridoDelivery[], restaurante: PuntoRecorridoDelivery | null) {
  const primero = puntos[0];
  const origen = primero?.es_origen_restaurante ? primero : restaurante;
  return { origen, paradas: primero && origen && mismaPosicion(primero, origen) ? puntos.slice(1) : puntos };
}

export function trazarRecorrido(paradas: PuntoRecorridoDelivery[], origen: PuntoRecorridoDelivery | null): PuntoRecorridoDelivery[] {
  return origen ? [{ latitud: origen.latitud, longitud: origen.longitud, es_origen_restaurante: true }, ...paradas] : paradas;
}
