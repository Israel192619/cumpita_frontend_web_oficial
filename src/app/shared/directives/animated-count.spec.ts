import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AnimatedCount } from './animated-count';

@Component({ imports: [AnimatedCount], template: '<span aria-hidden="true" [appAnimatedCount]="quantity()" [animatedCountCurrency]="currency()"></span><span class="real">{{ quantity() }}</span>' })
class Host { quantity = signal(8); currency = signal(false); }

describe('AnimatedCount', () => {
  let now: number, sequence: number, frames: Map<number, FrameRequestCallback>, reduced: boolean;
  beforeEach(() => {
    now = 0; sequence = 0; frames = new Map(); reduced = false;
    vi.spyOn(window.performance, 'now').mockImplementation(() => now);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { const id = ++sequence; frames.set(id, callback); return id; });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
    vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
    TestBed.configureTestingModule({ imports: [Host] });
  });
  afterEach(() => { TestBed.resetTestingModule(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  const tick = (time: number) => { now = time; const pending = [...frames.values()]; frames.clear(); pending.forEach(fn => fn(time)); };
  const create = () => { const fixture = TestBed.createComponent(Host); fixture.detectChanges(); return fixture; };
  const visible = (fixture: any) => fixture.nativeElement.querySelector('[aria-hidden]').textContent;

  it('muestra la cantidad inicial directamente y no inicia trabajo innecesario', () => {
    const f = create(); expect(visible(f)).toBe('8'); expect(frames.size).toBe(0);
    f.detectChanges(); expect(frames.size).toBe(0);
  });
  it('recorre valores intermedios sin retrasar la cantidad real y termina exactamente', () => {
    const f = create(); f.componentInstance.quantity.set(28); f.detectChanges();
    expect(f.nativeElement.querySelector('.real').textContent).toBe('28');
    expect(visible(f)).toBe('8'); tick(140); expect(visible(f)).toBe('18');
    tick(280); expect(visible(f)).toBe('28'); expect(frames.size).toBe(0);
  });
  it('anima también al disminuir', () => {
    const f = create(); f.componentInstance.quantity.set(28); f.detectChanges(); tick(280);
    f.componentInstance.quantity.set(8); f.detectChanges(); tick(420); expect(visible(f)).toBe('18');
    tick(560); expect(visible(f)).toBe('8'); expect(frames.size).toBe(0);
  });
  it('interrumpe la animación anterior al cambiar rápido, partiendo del número visible', () => {
    const f = create(); f.componentInstance.quantity.set(28); f.detectChanges(); tick(70); expect(visible(f)).toBe('13');
    f.componentInstance.quantity.set(4); f.detectChanges(); expect(frames.size).toBe(1);
    tick(133); expect(visible(f)).toBe('9'); tick(196); expect(visible(f)).toBe('4'); expect(frames.size).toBe(0);
  });
  it('respeta movimiento reducido y pestañas ocultas', () => {
    const f = create(); reduced = true; f.componentInstance.quantity.set(28); f.detectChanges();
    expect(visible(f)).toBe('28'); expect(frames.size).toBe(0);
    reduced = false; vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    f.componentInstance.quantity.set(3); f.detectChanges(); expect(visible(f)).toBe('3'); expect(frames.size).toBe(0);
  });
  it('limita la duración incluso para saltos grandes y cancela al destruir la línea', () => {
    const f = create(); f.componentInstance.quantity.set(10000); f.detectChanges(); tick(300);
    expect(visible(f)).toBe('10000'); expect(frames.size).toBe(0);
    f.componentInstance.quantity.set(1); f.detectChanges(); expect(frames.size).toBe(1);
    f.destroy(); expect(frames.size).toBe(0);
  });
  it('anima importes con centavos, formato Bs y destino exacto en ambos sentidos', () => {
    const f = create(); f.componentInstance.currency.set(true); f.componentInstance.quantity.set(8.25); f.detectChanges();
    expect(visible(f)).toBe('Bs 8,25');
    f.componentInstance.quantity.set(28.75); f.detectChanges();
    expect(f.nativeElement.querySelector('.real').textContent).toBe('28.75');
    tick(150); expect(visible(f)).toBe('Bs 18,50'); tick(300); expect(visible(f)).toBe('Bs 28,75');
    f.componentInstance.quantity.set(3.10); f.detectChanges(); tick(600); expect(visible(f)).toBe('Bs 3,10'); expect(frames.size).toBe(0);
  });
  it('muestra directamente el importe final cuando se reduce el movimiento', () => {
    const f = create(); f.componentInstance.currency.set(true); f.detectChanges(); reduced = true;
    f.componentInstance.quantity.set(52.99); f.detectChanges(); expect(visible(f)).toBe('Bs 52,99'); expect(frames.size).toBe(0);
  });
  it('añade una transición visible a los saltos de una unidad y cancela la anterior', () => {
    const f = create(); const element = f.nativeElement.querySelector('[aria-hidden]'); const cancel = vi.fn();
    element.animate = vi.fn(() => ({ cancel }));
    f.componentInstance.quantity.set(9); f.detectChanges(); expect(element.animate).toHaveBeenCalledOnce();
    f.componentInstance.quantity.set(10); f.detectChanges(); expect(cancel).toHaveBeenCalledOnce();
    f.destroy(); expect(cancel).toHaveBeenCalledTimes(2);
  });

});
