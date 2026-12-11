import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { filter, firstValueFrom, interval, timeout } from 'rxjs';

import { formatCurrency } from '../../../../core/config/currency.config';
import { ConfirmDialogService } from '../../../../shared/services/confirm-dialog-service';
import { QrDeliveryCaja, ServicioService } from '../../../servicio/services/servicio-service';

@Component({
  selector: 'app-delivery-qr',
  imports: [DatePipe, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header>
      <div><a routerLink="/pos">Volver al POS</a><h1>QR de Delivery</h1></div>
      <button type="button" (click)="cargar()" [disabled]="cargando() || procesando()">Actualizar</button>
    </header>

    <p>Comprueba el ingreso en la cuenta antes de registrar cada pago.</p>
    @if (error()) { <p role="alert" class="error">{{ error() }}</p> }
    @if (mensaje()) { <p role="status">{{ mensaje() }}</p> }

    <div class="qr-list">
      @for (cobro of cobros(); track cobro.id) {
        <article>
          <div>
            <h2>Pedido #{{ cobro.numero_orden }} <span>{{ moneda(cobro.monto_recibido) }}</span></h2>
            <p>{{ cobro.mesero || 'Mesero sin cuenta activa' }} · {{ cobro.anotado_en | date:'dd/MM HH:mm' }}</p>
            @if (cobro.referencia) { <p>Referencia {{ cobro.referencia }}</p> }
            @if (cobro.motivo) { <p class="error">{{ cobro.motivo }}</p> }
          </div>
          @if (cobro.estado === 'por_verificar') {
            <div class="qr-actions">
              <button class="primary" type="button" (click)="resolver(cobro, 'verificar')"
                [disabled]="cargando() || procesando() !== null">Registrar QR recibido</button>
              <button type="button" (click)="descartar(cobro)" [disabled]="cargando() || procesando() !== null">Descartar</button>
            </div>
          } @else {
            <p class="error">Por revisar</p>
          }
        </article>
      } @empty {
        <p>{{ cargando() ? 'Cargando QR…' : 'No hay QR pendientes.' }}</p>
      }
    </div>
  `,
  styles: [`
    :host { display: block; max-width: 54rem; padding: clamp(1rem, 3vw, 2rem); }
    header, article, .qr-actions { display: flex; flex-wrap: wrap; gap: .6rem; align-items: center; justify-content: space-between; }
    h1, h2, article p { margin: .35rem 0; }
    h2 { font-size: 1rem; }
    h2 span { margin-inline-start: .45rem; color: var(--color-primary); }
    .qr-list { display: grid; gap: .55rem; }
    article { padding: .75rem; border: 1px solid var(--color-border); border-radius: .65rem; background: var(--color-surface); }
    article p { color: var(--color-text-secondary); overflow-wrap: anywhere; }
    a { color: var(--color-primary); }
    button { min-height: 44px; padding: .5rem .7rem; border: 1px solid var(--color-border); border-radius: .5rem; background: var(--color-surface); color: var(--color-text); font: inherit; cursor: pointer; }
    button:disabled { opacity: .6; cursor: default; }
    button.primary { border-color: var(--color-primary); background: var(--color-primary); color: var(--color-on-primary, #fff); }
    .error { color: var(--color-danger, #dc5368); }
  `],
})
export class DeliveryQr {
  private readonly servicio = inject(ServicioService);
  private readonly dialogo = inject(ConfirmDialogService);
  private readonly destroyRef = inject(DestroyRef);

  readonly cobros = signal<QrDeliveryCaja[]>([]);
  readonly cargando = signal(false);
  readonly procesando = signal<string | null>(null);
  readonly error = signal('');
  readonly mensaje = signal('');
  readonly moneda = formatCurrency;

  constructor() {
    this.cargar();
    interval(15_000).pipe(filter(() => document.visibilityState === 'visible'), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.cargar());
  }

  cargar(): void {
    if (this.cargando() || this.procesando()) return;
    this.cargando.set(true);
    this.error.set('');
    this.servicio.listarQrDeliveryCaja().pipe(timeout(12_000), takeUntilDestroyed(this.destroyRef)).subscribe({
      next: cobros => {
        this.cobros.set(cobros);
        this.cargando.set(false);
      },
      error: (error: HttpErrorResponse) => {
        this.error.set(error.error?.message || 'No se pudieron cargar los QR pendientes.');
        this.cargando.set(false);
      },
    });
  }

  async descartar(cobro: QrDeliveryCaja): Promise<void> {
    const aceptado = await firstValueFrom(this.dialogo.confirm({
      title: 'Descartar anotación QR',
      message: 'La anotación se archivará y el saldo del pedido seguirá igual.',
      confirmText: 'Descartar',
      confirmColor: 'danger',
    }).pipe(takeUntilDestroyed(this.destroyRef)), { defaultValue: false });
    if (aceptado) this.resolver(cobro, 'descartar');
  }

  resolver(cobro: QrDeliveryCaja, accion: 'verificar' | 'descartar'): void {
    if (this.procesando() || this.cargando()) return;
    this.procesando.set(cobro.id);
    this.error.set('');
    this.mensaje.set('');
    this.servicio.resolverQrDeliveryCaja(cobro.id, accion)
      .pipe(timeout(12_000), takeUntilDestroyed(this.destroyRef)).subscribe({
        next: recibo => {
          this.procesando.set(null);
          const estado = recibo.cobro.estado;
          this.cobros.update(items => estado === 'por_revisar'
            ? items.map(item => item.id === cobro.id ? { ...item, ...recibo.cobro } : item)
            : items.filter(item => item.id !== cobro.id));
          this.mensaje.set(estado === 'registrado' ? 'Pago QR registrado.'
            : estado === 'descartado' ? 'Anotación descartada.' : 'El saldo cambió o el pedido requiere revisión.');
        },
        error: (error: HttpErrorResponse) => {
          this.procesando.set(null);
          this.error.set(error.error?.message || 'No se pudo confirmar el resultado. Actualiza la bandeja.');
        },
      });
  }
}
