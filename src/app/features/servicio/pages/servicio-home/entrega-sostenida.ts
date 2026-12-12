import { Directive, NgZone, OnDestroy, inject, input, output, signal } from '@angular/core';

@Directive({
  selector: '[appEntregaSostenida]',
  host: {
    '[class.entrega-en-curso]': 'activa()',
    '[style.--entrega-duracion]': 'duracion() + "ms"',
    '(pointerdown)': 'iniciarPuntero($event)',
    '(pointerup)': 'soltarPuntero($event)',
    '(pointercancel)': 'soltarPuntero($event)',
    '(lostpointercapture)': 'soltarPuntero($event)',
    '(keydown)': 'iniciarTecla($event)',
    '(keyup)': 'soltarTecla($event)',
    '(focusout)': 'perderFoco($event)',
    '(window:blur)': 'cancelar()',
  },
})
export class EntregaSostenida implements OnDestroy {
  readonly appEntregaSostenida = input.required<string>();
  readonly entregaSostenida = output<void>();
  readonly activa = signal(false);
  readonly duracion = input(600, { alias: 'entregaDuracion' });
  private readonly zona = inject(NgZone);
  private movimiento?: AbortController;
  private temporizador?: ReturnType<typeof setTimeout>;
  private puntero?: { id: number; x: number; y: number };
  private tecla?: string;

  iniciarPuntero(evento: PointerEvent): void {
    const boton = this.botonEntrega(evento);
    if (!boton || evento.button !== 0 || !evento.isPrimary || this.activa()) return;
    boton.setPointerCapture(evento.pointerId);
    this.puntero = { id: evento.pointerId, x: evento.clientX, y: evento.clientY };
    const movimiento = new AbortController();
    this.movimiento = movimiento;
    this.zona.runOutsideAngular(() => boton.addEventListener('pointermove', evento => {
      const inicio = this.puntero;
      if (inicio?.id === evento.pointerId && Math.hypot(evento.clientX - inicio.x, evento.clientY - inicio.y) > 10) {
        this.zona.run(() => this.cancelar());
      }
    }, { passive: true, signal: movimiento.signal }));
    this.iniciar(boton);
  }

  soltarPuntero(evento: PointerEvent): void {
    if (this.puntero?.id === evento.pointerId) this.cancelar();
  }

  iniciarTecla(evento: KeyboardEvent): void {
    const boton = this.botonEntrega(evento);
    if (!boton || (evento.key !== ' ' && evento.key !== 'Enter')) return;
    evento.preventDefault();
    if (evento.repeat || this.activa()) return;
    this.tecla = evento.key;
    this.iniciar(boton);
  }

  soltarTecla(evento: KeyboardEvent): void {
    if (this.tecla === evento.key) this.cancelar();
  }

  perderFoco(evento: FocusEvent): void {
    if (this.botonEntrega(evento)) this.cancelar();
  }

  cancelar(): void {
    clearTimeout(this.temporizador);
    this.movimiento?.abort();
    this.movimiento = undefined;
    this.puntero = undefined;
    this.tecla = undefined;
    this.activa.set(false);
  }

  ngOnDestroy(): void { this.cancelar(); }

  private iniciar(boton: HTMLButtonElement): void {
    const clave = this.appEntregaSostenida();
    if (!clave) return;
    this.activa.set(true);
    this.temporizador = setTimeout(() => {
      this.cancelar();
      if (!boton.disabled && this.appEntregaSostenida() === clave) this.entregaSostenida.emit();
    }, this.duracion());
  }

  private botonEntrega(evento: Event): HTMLButtonElement | null {
    const boton = evento.target instanceof Element
      ? evento.target.closest<HTMLButtonElement>('button[data-entrega-categoria], button[data-entrega-sostenida]')
      : null;
    return boton && !boton.disabled ? boton : null;
  }
}
