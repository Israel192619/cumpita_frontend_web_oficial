import type { TarjetaDelivery } from './servicio-service';

export function resumenCobroRapido(tarjetas: readonly TarjetaDelivery[]) {
  let centavos = 0;
  let anotadas = 0;
  for (const tarjeta of tarjetas) {
    const nota = tarjeta.anotacion_cobro;
    if (!nota) continue;
    anotadas++;
    centavos += nota.monto_centavos;
  }
  return { total: centavos / 100, anotadas };
}
