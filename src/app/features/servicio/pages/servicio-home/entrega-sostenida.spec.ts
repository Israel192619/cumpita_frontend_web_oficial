import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { EntregaSostenida } from './entrega-sostenida';

@Component({
  imports: [EntregaSostenida],
  template: `
    <button type="button" data-entrega-sostenida appEntregaSostenida="21"
      [entregaDuracion]="400" (entregaSostenida)="confirmar()">
      <span>Platos devueltos</span>
    </button>
  `,
})
class CheckPlatosPrueba {
  readonly confirmar = vi.fn();
}

describe('Pulsación sostenida del check de platos', () => {
  afterEach(() => vi.useRealTimers());

  function preparar() {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(CheckPlatosPrueba);
    fixture.detectChanges();
    const boton = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    const etiqueta = boton.querySelector('span')!;
    boton.setPointerCapture = vi.fn();
    const puntero = (tipo: string, clientY = 10) => etiqueta.dispatchEvent(new PointerEvent(tipo, {
      isPrimary: true, pointerId: 1, pointerType: 'touch', clientX: 10, clientY, bubbles: true,
    }));
    return { boton, puntero, confirmar: fixture.componentInstance.confirmar };
  }

  it('confirma una vez al completar 400 ms sobre el texto o icono del botón', () => {
    const { puntero, confirmar } = preparar();
    puntero('pointerdown');
    vi.advanceTimersByTime(399);
    expect(confirmar).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(confirmar).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(500);
    puntero('pointerup');
    expect(confirmar).toHaveBeenCalledTimes(1);
  });

  it('cancela al soltar, desplazar el dedo o perder el gesto', () => {
    const { puntero, confirmar } = preparar();
    for (const tipo of ['pointerup', 'pointermove', 'pointercancel', 'lostpointercapture']) {
      puntero('pointerdown');
      vi.advanceTimersByTime(100);
      puntero(tipo, 30);
      vi.advanceTimersByTime(400);
    }
    expect(confirmar).not.toHaveBeenCalled();
  });

  it('exige mantener Espacio y cancela si se deshabilita el botón', () => {
    const { boton, confirmar } = preparar();
    const tecla = (tipo: string) => boton.dispatchEvent(new KeyboardEvent(tipo, { key: ' ', bubbles: true }));
    tecla('keydown');
    tecla('keyup');
    vi.advanceTimersByTime(400);
    expect(confirmar).not.toHaveBeenCalled();

    tecla('keydown');
    vi.advanceTimersByTime(400);
    expect(confirmar).toHaveBeenCalledTimes(1);

    tecla('keydown');
    boton.disabled = true;
    vi.advanceTimersByTime(400);
    expect(confirmar).toHaveBeenCalledTimes(1);
  });
});
