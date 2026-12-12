import type { CobroOfflineDelivery, TarjetaDelivery } from './servicio-service';

export function porCobrarCentavos(tarjeta: TarjetaDelivery, cobroPendiente?: CobroOfflineDelivery): number {
  const saldo = Math.round(tarjeta.saldo * 100);
  const nota = tarjeta.anotacion_cobro;
  // Si Caja ya redujo el saldo, esa diferencia no debe descontarse dos veces.
  const anotado = nota ? Math.max(0, nota.monto_centavos - Math.max(0, nota.saldo_centavos - saldo)) : 0;
  const cobrado = cobroPendiente && cobroPendiente.estado !== 'registrado'
    ? Math.round((cobroPendiente.monto_recibido - cobroPendiente.cambio_devuelto) * 100) : 0;
  return Math.max(0, saldo - Math.max(anotado, cobrado));
}

export function resumenCobroRapido(
  tarjetas: readonly TarjetaDelivery[], cobros?: ReadonlyMap<number | null, CobroOfflineDelivery>,
) {
  let recibido = 0;
  let porCobrar = 0;
  let anotadas = 0;
  for (const tarjeta of tarjetas) {
    porCobrar += porCobrarCentavos(tarjeta, cobros?.get(tarjeta.id));
    const nota = tarjeta.anotacion_cobro;
    if (!nota) continue;
    anotadas++;
    recibido += nota.monto_centavos;
  }
  return { total: recibido / 100, porCobrar: porCobrar / 100, anotadas };
}
