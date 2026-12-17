import { orderCreatorLabel } from './order-creator';

describe('Autor original de la orden en Caja', () => {
  it('destaca a un mesero u otro cajero de la misma manera', () => {
    expect(orderCreatorLabel({ creado_por_id: 7, creado_por_nombre: ' Sam ' }, 6))
      .toEqual({ text: 'Creado por Sam', other: true });
    expect(orderCreatorLabel({ creado_por_id: 8, creado_por_nombre: 'Otro cajero' }, 6))
      .toEqual({ text: 'Creado por Otro cajero', other: true });
  });

  it('distingue el pedido propio por ID, aunque el nombre no esté disponible', () => {
    expect(orderCreatorLabel({ creado_por_id: 6 }, 6))
      .toEqual({ text: 'Creado por mí', other: false });
  });

  it('no atribuye a nadie una orden sin autor confirmado', () => {
    expect(orderCreatorLabel({}, 6))
      .toEqual({ text: 'Creador no disponible', other: false });
    expect(orderCreatorLabel({ creado_por_id: 7, creado_por_nombre: ' ' }, 6))
      .toEqual({ text: 'Creador no disponible', other: false });
  });

  it('no muestra el indicador fuera de la sesión de Caja', () => {
    expect(orderCreatorLabel({ creado_por_id: 7, creado_por_nombre: 'Sam' }, null)).toBeNull();
  });
});
