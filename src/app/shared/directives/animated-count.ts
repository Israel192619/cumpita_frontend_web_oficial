import { DOCUMENT } from '@angular/common';
import { CURRENCY_CONFIG } from '../../core/config/currency.config';

const currencyFormatter = new Intl.NumberFormat(CURRENCY_CONFIG.locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
import { Directive, ElementRef, inject, Input, NgZone, OnChanges, OnDestroy } from '@angular/core';

/** Anima únicamente el texto: nunca emite cambios de cantidad ni recalcula el carrito. */
@Directive({ selector: '[appAnimatedCount]' })
export class AnimatedCount implements OnChanges, OnDestroy {
  @Input('appAnimatedCount') value = 0;
  @Input() animatedCountCurrency = false;
  private previousCurrency = false;
  private motion?: Animation;
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly browser = inject(DOCUMENT).defaultView;
  private readonly zone = inject(NgZone);
  private frame: number | undefined;
  private displayed: number | undefined;

  ngOnChanges(): void {
    this.cancel();
    const numeric = Number(this.value);
    const target = this.animatedCountCurrency ? Math.round(numeric * 100) / 100 : numeric;
    if (this.previousCurrency !== this.animatedCountCurrency) this.displayed = undefined;
    this.previousCurrency = this.animatedCountCurrency;
    const from = this.displayed;
    if (from === undefined || from === target || !Number.isFinite(from) || !Number.isFinite(target) || (!this.animatedCountCurrency && (!Number.isSafeInteger(from) || !Number.isSafeInteger(target)))
      || !this.browser?.requestAnimationFrame || this.browser.document.visibilityState === 'hidden'
      || this.browser.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      this.show(target);
      return;
    }
    const browser = this.browser;
    const duration = this.animatedCountCurrency ? 300 : Math.min(300, Math.max(120, Math.abs(target - from) * 14));
    const start = browser.performance.now();
    this.zone.runOutsideAngular(() => {
      if (!this.animatedCountCurrency && this.element.animate) {
        this.element.style.display = 'inline-block';
        this.motion = this.element.animate([
          { opacity: .45, transform: 'translateY(' + (target > from ? '3px' : '-3px') + ')' },
          { opacity: 1, transform: 'translateY(0)' },
        ], { duration: 180, easing: 'ease-out' });
      }
      const tick = (time: number) => {
        const progress = Math.min(1, Math.max(0, (time - start) / duration));
        const interpolated = from + (target - from) * progress;
        this.show(progress === 1 ? target : this.animatedCountCurrency ? Math.round(interpolated * 100) / 100 : Math.round(interpolated));
        this.frame = progress < 1 ? browser.requestAnimationFrame(tick) : undefined;
      };
      this.frame = browser.requestAnimationFrame(tick);
    });
  }

  ngOnDestroy(): void { this.cancel(); }

  private show(value: number): void {
    if (this.displayed === value) return;
    this.displayed = value;
    this.element.textContent = this.animatedCountCurrency ? CURRENCY_CONFIG.symbol + ' ' + currencyFormatter.format(value) : String(value);
  }

  private cancel(): void {
    this.motion?.cancel();
    this.motion = undefined;
    if (this.frame !== undefined) this.browser?.cancelAnimationFrame(this.frame);
    this.frame = undefined;
  }
}
