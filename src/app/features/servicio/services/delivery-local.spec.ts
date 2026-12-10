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

  it('reordena y renombra una ubicación creada sin conexión antes y después de sincronizar', () => {
    const crear: OperacionDelivery = { id: 'nueva', tipo: 'ubicacion', nombre: 'Centro' };
    const renombrar: OperacionDelivery = { id: 'nombre', tipo: 'renombrar', ubicacion_id: crear.id, nombre: 'Centro histórico' };
    const mover: OperacionDelivery = { id: 'mover', tipo: 'ordenar', orden_id: 1, ubicacion_id: crear.id, antes_de: null, fecha };
    const segundo: OperacionDelivery = { ...mover, id: 'otro', orden_id: 2, antes_de: 1 };
    const datos = estado([crear, renombrar, mover, segundo]);
    datos.tableros[fecha].datos.pedidos.push({ ...datos.tableros[fecha].datos.pedidos[0], id: 2 });

    expect(proyectarDelivery(datos, fecha)?.ubicaciones[0].nombre).toBe('Centro histórico');
    expect(proyectarDelivery(datos, fecha)?.pedidos.map(tarjeta => tarjeta.id)).toEqual([2, 1]);
    confirmarDelivery(datos, crear, { ubicacion: { id: 22, nombre: 'Centro' } });
    for (const op of [renombrar, mover, segundo]) {
      const listo = siguienteOperacion(datos);
      expect(listo).toEqual({ ...op, ubicacion_id: 22 });
      confirmarDelivery(datos, listo!, { guardado: true });
    }
    expect(datos.pendientes).toEqual([]);
    expect(proyectarDelivery(datos, fecha)?.ubicaciones).toEqual([{ id: 22, nombre: 'Centro histórico' }]);
    expect(proyectarDelivery(datos, fecha)?.pedidos.map(tarjeta => [tarjeta.id, tarjeta.ubicacion_id])).toEqual([[2, 22], [1, 22]]);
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
