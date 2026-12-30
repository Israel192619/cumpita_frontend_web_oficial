import { describe, expect, it } from 'vitest';
import { Calculo, calcular } from './calculadora';

const caja: Calculo = {
  tipo: 'unidad', rinde: 12, merma: 0, envase: 0, ml: 250,
  partes: [{ nombre: 'Botellas', precio: 60, compra: 1, uso: 1, unidad: 'ud' }],
};

describe('Calculadora de costos', () => {
  it('divide la caja entre unidades vendibles y suma el envase una sola vez', () => {
    expect(calcular(caja)?.costo).toBe(5);
    expect(calcular({ ...caja, merma: 2, envase: 0.5 })?.costo).toBe(6.5);
  });

  it('prorratea las compras y la merma por presentación', () => {
    const bebida: Calculo = {
      ...caja, tipo: 'bebida', rinde: 10, merma: 2, envase: .5,
      partes: [
        { nombre: 'Azúcar', precio: 40, compra: 5000, uso: 600, unidad: 'g' },
        { nombre: 'Otros', precio: 35.2, compra: 1, uso: 1, unidad: 'ud' },
      ],
    };
    expect(calcular(bebida)).toEqual({ total: 40, base: 5, costo: 1.75 });
    expect(calcular({ ...bebida, ml: 2000 })?.costo).toBe(10.5);
    expect(calcular({ ...bebida, ml: 8100 })).toBeNull();
  });

  it('rechaza cantidades vacías, divisores cero y merma excesiva', () => {
    expect(calcular({ ...caja, rinde: null })).toBeNull();
    expect(calcular({ ...caja, merma: 12 })).toBeNull();
    expect(calcular({ ...caja, partes: [{ ...caja.partes[0], compra: 0 }] })).toBeNull();
  });
});
