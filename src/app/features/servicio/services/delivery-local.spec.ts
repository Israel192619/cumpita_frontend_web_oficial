import { confirmarDelivery, proyectarDelivery, siguienteOperacion } from './delivery-local';
import type { EstadoDeliveryLocal } from './delivery-local';
import type { OperacionDelivery } from './servicio-service';

describe('Cola local de delivery', () => {
  const fecha = '2026-12-10';

  function estado(pendientes: OperacionDelivery[]): EstadoDeliveryLocal {
    return {
      pendientes, borradores: {},
      tableros: { [fecha]: { actualizado: 1, datos: {
        ubicaciones: [],
        pedidos: [
          { id: 1, numero_orden: 1, cliente: null, direccion: null, saldo: 0,
            pago: 'pagado', ubicacion_id: null, platos_devueltos: false },
        ],
      } } },
    };
  }

  it('sustituye la ubicación provisional por el ID confirmado antes de enviar el movimiento', () => {
    const crear: OperacionDelivery = { id: 'ubicacion-local', tipo: 'ubicacion', nombre: 'Centro' };
    const mover: OperacionDelivery = { id: 'mover-local', tipo: 'mover', orden_id: 1, ubicacion_id: crear.id };
    const datos = estado([crear, mover]);
    expect(proyectarDelivery(datos, fecha)?.pedidos[0].ubicacion_id).toBe(crear.id);
    expect(siguienteOperacion(datos)).toBe(crear);
    confirmarDelivery(datos, crear, { ubicacion: { id: 22, nombre: 'Centro' } });
    expect(siguienteOperacion(datos)).toEqual({ ...mover, ubicacion_id: 22 });
    expect(proyectarDelivery(datos, fecha)?.pedidos[0].ubicacion_id).toBe(22);
  });

  it('conserva los cambios rechazados y permite enviar los de otros pedidos', () => {
    const rechazado: OperacionDelivery = { id: 'a', tipo: 'platos', orden_id: 1, platos_devueltos: true, bloqueado: 'Ficha reasignada' };
    const posterior: OperacionDelivery = { id: 'b', tipo: 'platos', orden_id: 1, platos_devueltos: false };
    const ajeno: OperacionDelivery = { id: 'c', tipo: 'comentario', orden_id: 2, texto: 'Recoger platos.' };
    const datos = estado([rechazado, posterior, ajeno]);
    expect(siguienteOperacion(datos)).toEqual(ajeno);
    confirmarDelivery(datos, ajeno, { guardado: true });
    expect(datos.pendientes).toEqual([rechazado, posterior]);
    expect(siguienteOperacion(datos)).toBeUndefined();
  });
});
