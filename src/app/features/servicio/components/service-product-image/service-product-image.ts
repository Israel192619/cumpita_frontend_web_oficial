import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { resolveApiAssetUrl } from '../../../../core/utils/asset-url';
import { environment } from '../../../../../environments/environment';
@Component({
 selector: 'app-service-product-image',
 changeDetection: ChangeDetectionStrategy.OnPush,
 template: `@if (source(); as src) {
   <img [src]="src" alt="" width="52" height="52" loading="lazy" decoding="async" (error)="registrarError(src)">
 } @else { <ng-container [ngTemplateOutlet]="placeholder" /> }
 <ng-template #placeholder><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="5"/><path d="M2 4v5m-1-5v3h2V4m-1 5v11M22 4v16" stroke-linecap="round"/></svg></ng-template>`,
 imports: [NgTemplateOutlet],
 styles: [`:host{display:grid;place-items:center;width:52px;height:52px;flex-shrink:0;overflow:hidden;border:1px solid var(--color-border);border-radius:11px;background:var(--color-hover);color:var(--color-text-muted);box-sizing:border-box}img{display:block;width:100%;height:100%;object-fit:cover}svg{width:26px;height:26px;opacity:.65}@media(max-width:440px){:host{width:44px;height:44px;border-radius:9px}}`]
})
export class ServiceProductImage {
 readonly url = input<string | null | undefined>();
 private readonly original = computed(() => resolveApiAssetUrl(this.url()));
 private readonly miniatura = computed(() => {
  const archivo = this.url()?.match(/^\/?storage\/productos\/([A-Za-z0-9_-]+\.(?:jpe?g|png|webp))$/i)?.[1];
  return archivo ? `${environment.apiUrl}/servicio/miniaturas/${archivo}` : null;
 });
 private readonly miniaturaFallida = signal<string | null>(null);
 private readonly originalFallida = signal<string | null>(null);
 readonly source = computed(() => {
  const miniatura = this.miniatura();
  if (miniatura && miniatura !== this.miniaturaFallida()) return miniatura;
  const original = this.original();
  return original === this.originalFallida() ? null : original;
 });

 registrarError(src: string): void {
  if (src === this.miniatura()) this.miniaturaFallida.set(src);
  else this.originalFallida.set(src);
 }
}

