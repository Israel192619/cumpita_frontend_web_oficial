import { afterNextRender, DestroyRef, Directive, ElementRef, HostListener, inject, input, signal } from '@angular/core';

@Directive({
  selector: '[posMobileKeyboard]',
  host: {
    '[attr.data-pos-teclado]': 'mode()',
    '[style.--pos-visible-height.px]': 'height()',
  },
})
export class PosMobileKeyboard {
  readonly posMobileKeyboard = input(false);
  protected readonly mode = signal<'cliente' | 'carrito' | 'otro' | null>(null);
  protected readonly height = signal<number | null>(null);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly destroy = inject(DestroyRef);
  private normalHeight = 0;
  private screenWidth = 0;
  private frame = 0;

  constructor() {
    afterNextRender(() => {
      const viewport = window.visualViewport;
      viewport?.addEventListener('resize', this.update);
      this.destroy.onDestroy(() => {
        viewport?.removeEventListener('resize', this.update);
        cancelAnimationFrame(this.frame);
      });
      this.update();
    });
  }

  @HostListener('focusin')
  @HostListener('focusout')
  @HostListener('window:resize')
  scheduleUpdate(): void {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(this.update);
  }

  private readonly update = (): void => {
    const viewport = window.visualViewport;
    const visibleHeight = viewport?.height ?? window.innerHeight;
    const active = this.element.ownerDocument.activeElement as HTMLElement | null;
    const typing = active && this.element.contains(active)
      && active.matches('textarea, input:not([readonly], [type=checkbox], [type=radio], [type=button], [type=submit], [type=range]), [contenteditable=true]');
    if (this.screenWidth !== window.innerWidth) {
      this.screenWidth = window.innerWidth;
      this.normalHeight = window.innerHeight;
    }
    const fullHeight = Math.max(this.normalHeight, window.innerHeight);
    const keyboard = this.posMobileKeyboard() && this.screenWidth <= 767 && (typing || this.mode() !== null)
      && (viewport?.scale ?? 1) < 1.1 && fullHeight - visibleHeight > 120;

    if (!keyboard) {
      if (!typing && window.innerHeight - visibleHeight < 120) this.normalHeight = window.innerHeight;
      this.mode.set(null);
      this.height.set(null);
      return;
    }

    // Un toque en un resultado quita el foco antes de que se cierre el teclado.
    // Conserva la distribución hasta recuperar la altura para no mover el botón bajo el dedo.
    if (typing) {
      this.mode.set(active.matches('[data-pos-search="client"]') ? 'cliente' : active.closest('.cart-panel') ? 'carrito' : 'otro');
    }
    this.height.set(Math.floor(visibleHeight));
    if (typing && this.mode() === 'carrito') {
      cancelAnimationFrame(this.frame);
      this.frame = requestAnimationFrame(() => active.scrollIntoView({ block: 'nearest' }));
    }
  };
}
