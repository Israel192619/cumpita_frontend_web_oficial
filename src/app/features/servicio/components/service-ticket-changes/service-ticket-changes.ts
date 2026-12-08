import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import type { ServicioCambioFicha, ServicioDetalleCambio } from '../../services/servicio-service';

@Component({
  selector: 'app-service-ticket-changes',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './service-ticket-changes.html',
  styleUrl: './service-ticket-changes.css',
})
export class ServiceTicketChanges {
  readonly cambios = input.required<ServicioCambioFicha[]>();
  readonly ficha = input.required<string>();
  readonly mesero = input<number | null>(null);
  readonly estacion = input<number | null>(null);
  readonly abierto = signal(false);
  private readonly revisado = signal<{ clave: string; id: number } | null>(null);
  private readonly clave = computed(() => `servicio_cambios_revisados:${this.estacion() === null ? this.mesero() : 'kds:' + this.estacion()}:${this.ficha()}`);
  readonly panelId = computed(() => 'cambios-ficha-' + this.ficha());

  readonly pendientes = computed(() => {
    const clave = this.clave();
    const revision = this.revisado();
    let ultimo = revision?.clave === clave ? revision.id : 0;
    try { ultimo = Math.max(ultimo, Number(localStorage.getItem(clave)) || 0); } catch {}
    return this.cambios().filter(cambio => cambio.id > ultimo && (this.mesero() === null || cambio.usuario_id !== this.mesero()));
  });

  marcarRevisado(): void {
    const clave = this.clave();
    const id = Math.max(0, ...this.pendientes().map(cambio => cambio.id));
    if (id > 0) {
      this.revisado.set({ clave, id });
      try { localStorage.setItem(clave, String(id)); } catch {}
    }
    this.abierto.set(false);
  }

  describir(detalle: ServicioDetalleCambio): string {
    return [`${detalle.cantidad}× ${detalle.producto}`, detalle.combinacion, ...detalle.opciones, detalle.nota]
      .filter(Boolean).join(' · ');
  }
}
