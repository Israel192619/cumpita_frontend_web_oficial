import { TestBed } from '@angular/core/testing';
import { PreorderClock } from './preorder-clock';
import { inferPreorderHour, normalizePreorderTime, preorderDateLabel, preorderInMinutes } from './preorder-time';

describe('Reloj de preórdenes', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-16T23:51:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  function open(initialValue: string | null = null, editing = false) {
    TestBed.configureTestingModule({ imports: [PreorderClock] });
    const fixture = TestBed.createComponent(PreorderClock);
    fixture.componentRef.setInput('initialValue', initialValue);
    fixture.componentRef.setInput('editing', editing);
    const changes: string[] = [];
    fixture.componentInstance.confirmed.subscribe(value => changes.push(value));
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const button = (text: string) => Array.from(root.querySelectorAll('button')).find(item => item.textContent?.trim() === text)!;
    const click = (text: string) => { button(text).click(); fixture.detectChanges(); };
    const toggleTyping = () => {
      root.querySelector<HTMLButtonElement>('.clock-type')!.click();
      fixture.detectChanges();
    };
    return { root, button, click, changes, toggleTyping };
  }

  it('abre con +20 resaltado, deja elegir otro atajo y sólo aplica con Listo', () => {
    const clock = open();
    expect(clock.button('+20 min').getAttribute('aria-pressed')).toBe('true');
    expect(clock.button('p. m.').getAttribute('aria-pressed')).toBe('true');
    expect(clock.root.querySelector('button[aria-label="Seleccionar minutos"]')?.textContent?.trim()).toBe('11');
    clock.click('+30 min');
    expect(clock.changes).toEqual([]);
    expect(clock.button('+30 min').getAttribute('aria-pressed')).toBe('true');
    clock.click('Listo');
    expect(clock.changes).toEqual(['2026-12-16T20:21:00']);
  });

  it('mantiene los segundos y la fecha de una preorden existente incluso si su hora ya pasó', () => {
    const clock = open('2026-12-16T17:15:47-04:00', true);
    expect(clock.button('+20 min').getAttribute('aria-pressed')).toBe('false');
    expect(clock.button('Listo').disabled).toBe(false);
    clock.click('Listo');
    expect(clock.changes).toEqual(['2026-12-16T17:15:47']);
  });

  it('deduce p. m. por la tarde y conserva la hora al cambiar de fecha', () => {
    const clock = open();
    clock.click('8');
    clock.click('15');
    clock.click('Cambiar fecha');
    const date = clock.root.querySelector<HTMLInputElement>('input[type="date"]')!;
    date.value = '2026-12-18';
    date.dispatchEvent(new Event('change'));
    clock.click('Listo');
    expect(clock.changes).toEqual(['2026-12-18T20:15:00']);
  });

  it('permite reemplazar la hora desde el lápiz y aplicar los minutos sin salir del campo', () => {
    const clock = open('2026-12-17T21:16:00');
    clock.toggleTyping();
    const hour = clock.root.querySelector<HTMLInputElement>('input[aria-label="Hora"]')!;
    expect(hour.selectionStart).toBe(0);
    expect(hour.selectionEnd).toBe(2);
    const minutes = clock.root.querySelector<HTMLInputElement>('input[aria-label="Minutos"]')!;
    const type = (field: HTMLInputElement, value: string) => {
      field.value = value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    };
    type(hour, '1');
    expect(hour.value).toBe('1');
    type(hour, '12');
    type(minutes, '05');
    clock.click('Listo');
    expect(clock.changes).toEqual(['2026-12-17T12:05:00']);
  });

  it('no confirma un campo vacío o fuera de rango y respeta el período seleccionado', () => {
    const clock = open('2026-12-17T09:16:00');
    clock.toggleTyping();
    const minutes = clock.root.querySelector<HTMLInputElement>('input[aria-label="Minutos"]')!;
    const type = (value: string) => {
      minutes.value = value;
      minutes.dispatchEvent(new Event('input', { bubbles: true }));
    };
    type('');
    clock.click('Listo');
    type('60');
    clock.click('Listo');
    expect(clock.changes).toEqual([]);
    type('40');
    clock.click('p. m.');
    clock.click('Listo');
    expect(clock.changes).toEqual(['2026-12-17T21:40:00']);
  });

  it('distingue las 12 del mediodía y maneja el cruce de medianoche en Bolivia', () => {
    expect(normalizePreorderTime('2026-12-17T01:15:45Z')).toBe('2026-12-16T21:15:45');
    expect(inferPreorderHour('2026-12-17', 12, 0, 11, '2026-12-16T20:00:00')).toBe(12);
    const night = new Date('2026-12-17T03:50:00Z');
    expect(preorderInMinutes(20, night)).toBe('2026-12-17T00:10:00');
    vi.setSystemTime(night);
    const clock = open();
    expect(clock.button('Listo').disabled).toBe(true);
    expect(clock.root.querySelector('.clock-error')?.textContent).toContain('6:00 a. m.');
    expect(clock.changes).toEqual([]);
  });

  it('muestra las fechas cercanas según el día de Bolivia, incluso al cambiar de año', () => {
    vi.setSystemTime(new Date('2027-01-01T01:00:00Z'));
    expect(preorderDateLabel('2026-12-31')).toBe('Hoy');
    expect(preorderDateLabel('2027-01-01')).toBe('Mañana');
    expect(preorderDateLabel('2026-12-30')).toBe('Ayer');
    expect(preorderDateLabel('2027-01-02')).toMatch(/sáb.*2.*ene.*2027/i);
  });
});
