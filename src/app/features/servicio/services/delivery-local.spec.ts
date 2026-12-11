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

  it('mueve juntas las fichas seleccionadas a una ubicación que todavía no se sincronizó', () => {
    const crear: OperacionDelivery = { id: 'nueva', tipo: 'ubicacion', nombre: 'Centro' };
    const mover: OperacionDelivery = {
      id: 'grupo', tipo: 'ordenar_grupo', ordenes: [2, 1], ubicacion_id: crear.id, antes_de: null, fecha,
    };
    const datos = estado([crear, mover]);
    datos.tableros[fecha].datos.pedidos.push({ ...datos.tableros[fecha].datos.pedidos[0], id: 2 });
    expect(proyectarDelivery(datos, fecha)?.pedidos.map(item => [item.id, item.ubicacion_id])).toEqual([
      [2, crear.id], [1, crear.id],
    ]);
    confirmarDelivery(datos, crear, { ubicacion: { id: 22, nombre: 'Centro' } });
    const siguiente = siguienteOperacion(datos)!;
    expect(siguiente).toEqual({ ...mover, ubicacion_id: 22 });
    confirmarDelivery(datos, siguiente, { guardado: true });
    expect(datos.pendientes).toEqual([]);
    expect(proyectarDelivery(datos, fecha)?.pedidos.map(item => [item.id, item.ubicacion_id])).toEqual([[2, 22], [1, 22]]);
  });

  it('restaura una ubicación si el servidor pide confirmar y conserva las fichas al eliminarla', () => {
    const eliminar: OperacionDelivery = {
      id: 'eliminar', tipo: 'eliminar_ubicacion', ubicacion_id: 22, confirmado: false,
    };
    const datos = estado([eliminar]);
    datos.tableros[fecha].datos.ubicaciones = [{ id: 22, nombre: 'Centro' }];
    datos.tableros[fecha].datos.pedidos[0].ubicacion_id = 22;
    expect(proyectarDelivery(datos, fecha)?.pedidos[0].ubicacion_id).toBeNull();
    eliminar.bloqueado = 'Hay fichas';
    eliminar.requiereConfirmacion = true;
    expect(proyectarDelivery(datos, fecha)?.ubicaciones[0].id).toBe(22);
    expect(proyectarDelivery(datos, fecha)?.pedidos[0].ubicacion_id).toBe(22);
    const confirmado = { ...eliminar, id: 'confirmado', confirmado: true, bloqueado: undefined };
    datos.pendientes = [confirmado];
    confirmarDelivery(datos, confirmado, { guardado: true });
    expect(proyectarDelivery(datos, fecha)?.ubicaciones).toEqual([]);
    expect(proyectarDelivery(datos, fecha)?.pedidos.map(item => [item.id, item.ubicacion_id])).toEqual([[1, null]]);
  });

  it('mantiene el saldo hasta que se confirma el pago y conserva el QR anotado hasta verificarlo', () => {
    const cobro: OperacionDelivery = {
      id: 'cobro-demo', tipo: 'cobro_offline', orden_id: 1, numero_orden: 1, metodo_pago: 'qr',
      saldo_esperado: 80, monto_recibido: 80, referencia: 'Q-12',
    };
    const datos = estado([cobro]);
    datos.tableros[fecha].datos.pedidos[0].saldo = 80;
    datos.tableros[fecha].datos.pedidos[0].pago = 'pendiente';
    const anotado = proyectarDelivery(datos, fecha)?.cobros_pendientes?.[0];
    expect(anotado?.estado).toBe('pendiente_sync');
    expect(proyectarDelivery(datos, fecha)?.pedidos[0].saldo).toBe(80);
    const pendiente = { ...anotado!, estado: 'por_verificar' as const };
    confirmarDelivery(datos, cobro, { cobro: pendiente, saldo_pendiente: null });
    expect(datos.pendientes).toEqual([]);
    expect(proyectarDelivery(datos, fecha)?.cobros_pendientes?.[0].estado).toBe('por_verificar');
    expect(proyectarDelivery(datos, fecha)?.pedidos[0].saldo).toBe(80);
    const efectivo: OperacionDelivery = { ...cobro, id: 'efectivo', metodo_pago: 'efectivo' };
    datos.pendientes.push(efectivo);
    confirmarDelivery(datos, efectivo, {
      cobro: { ...pendiente, id: efectivo.id, metodo_pago: 'efectivo', estado: 'registrado' },
      saldo_pendiente: 0,
    });
    expect(proyectarDelivery(datos, fecha)?.cobros_pendientes).toEqual([pendiente]);
    expect(proyectarDelivery(datos, fecha)?.pedidos[0].pago).toBe('pagado');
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
