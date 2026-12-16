import { Component, computed, inject, input, output } from '@angular/core';
import { ConfirmDialogService } from '../../../../shared/services/confirm-dialog-service';
import { ServiceOrderDraft } from '../../services/service-order-draft';

@Component({
  selector: 'app-service-order-draft-banner',
  template: `
    @if (draft(); as pedido) {
      <div class="draft-banner" aria-label="Pedido en borrador">
        <span><strong>Pedido en borrador</strong>
          @if (productos() > 0) { <small>{{ productos() }} {{ productos() === 1 ? 'producto' : 'productos' }}</small> }
        </span>
        @if (!enPos()) { <button type="button" [disabled]="bloqueado()" (click)="retomar.emit()">Retomar</button> }
        <button type="button" class="discard" [disabled]="bloqueado()" (click)="confirmarDescarte(pedido.savedAt)">Descartar</button>
      </div>
    }
  `,
  styles: `
    :host { display: block; position: sticky; top: env(safe-area-inset-top, 0px); z-index: 700; }
    .draft-banner { display: flex; align-items: center; gap: .25rem; padding: .25rem .5rem;
      border: 1px solid var(--color-border); border-radius: .6rem; background: var(--color-surface);
      color: var(--color-text); font-size: .8125rem; }
    span { display: grid; flex: 1; min-width: 0; }
    small { color: var(--color-text-secondary); }
    button { min-height: 40px; padding-inline: .55rem; border: 0; border-radius: .4rem;
      background: transparent; color: var(--color-primary); font: inherit; font-weight: 700; cursor: pointer; }
    .discard { color: var(--color-danger); }
    button:disabled { opacity: .5; cursor: default; }
  `,
})
export class ServiceOrderDraftBanner {
  readonly userId = input.required<number>();
  readonly bloqueado = input(false);
  readonly enPos = input(false);
  readonly retomar = output<void>();
  readonly descartado = output<void>();
  private readonly drafts = inject(ServiceOrderDraft);
  private readonly confirm = inject(ConfirmDialogService);
  readonly draft = computed(() => this.drafts.read(this.userId()));
  readonly productos = computed(() => this.draft()?.cart.reduce((total, item) => total + item.cantidad, 0) ?? 0);

  confirmarDescarte(savedAt: number): void {
    const userId = this.userId();
    this.confirm.confirm({
      title: '¿Descartar el pedido en borrador?',
      message: 'Se borrará el carrito del pedido nuevo.',
      confirmText: 'Descartar pedido',
      confirmColor: 'danger',
    }).subscribe(confirmado => {
      if (!confirmado || this.drafts.read(userId)?.savedAt !== savedAt) return;
      this.drafts.write(userId, null);
      this.descartado.emit();
    });
  }
}
