import type { PaymentMethodType } from '../../pos/components/checkout-modal/checkout-modal';
import type { DatosAnotacionDelivery, TarjetaDelivery } from './servicio-service';

export function montoAnotado(nota: DatosAnotacionDelivery, metodo: PaymentMethodType): number | null {
  if (!nota[metodo]) return null;
  return nota[`${metodo}_centavos`] ?? (nota.efectivo && nota.qr ? null : nota.saldo_centavos);
}

export function resumenCobroRapido(tarjetas: readonly TarjetaDelivery[]) {
  let efectivo = 0;
  let mixtas = 0;
  let anotadas = 0;
  for (const tarjeta of tarjetas) {
    const nota = tarjeta.anotacion_cobro;
    if (!nota) continue;
    anotadas++;
    if (nota.efectivo && nota.qr) {
      mixtas++;
      // La parte en mano se cuenta cuando se anotaron ambos importes.
      if (nota.efectivo_centavos === null || nota.qr_centavos === null) continue;
    }
    efectivo += montoAnotado(nota, 'efectivo') ?? 0;
  }
  return { efectivo: efectivo / 100, mixtas, anotadas };
}
