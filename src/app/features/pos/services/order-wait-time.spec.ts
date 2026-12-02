import { describe, it, expect } from 'vitest';
import { formatOrderElapsed } from './order-wait-time';
describe('Tiempo desde la creación', () => {
  const start = '2026-10-31T10:00:00-04:00';
  it('calcula horas completas y minutos, incluso tras medianoche', () => {
    expect(formatOrderElapsed(start, Date.parse(start) + 59 * 60000)).toBe('59min');
    expect(formatOrderElapsed(start, Date.parse(start) + 60 * 60000)).toBe('1h 0min');
    expect(formatOrderElapsed(start, Date.parse(start) + 65 * 60000)).toBe('1h 5min');
    expect(formatOrderElapsed(start, Date.parse(start) + 1501 * 60000)).toBe('25h 1min');
  });
  it('respeta zonas horarias y no muestra tiempos negativos', () => {
    expect(formatOrderElapsed(start, Date.parse('2026-10-31T14:09:00Z'))).toBe('9min');
    expect(formatOrderElapsed(start, Date.parse(start) - 60000)).toBe('0min');
  });
  it('omite fechas ausentes o inválidas', () => {
    expect(formatOrderElapsed(null, Date.now())).toBeNull();
    expect(formatOrderElapsed('invalid', Date.now())).toBeNull();
    expect(formatOrderElapsed(start, NaN)).toBeNull();
  });
});
