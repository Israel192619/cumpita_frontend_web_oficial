import { resumenCobroRapido } from './delivery-quick-payment';
import { confirmarDelivery, ordenesAutomaticas, proyectarDelivery, siguienteOperacion } from './delivery-local';
import type { EstadoDeliveryLocal } from './delivery-local';
import type { CobroOfflineDelivery, OperacionDelivery } from './servicio-service';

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

  it('conserva el QR local y aplica el nuevo saldo cuando el servidor acepta el cobro', () => {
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
    confirmarDelivery(datos, cobro, {
      cobro: { ...anotado!, estado: 'registrado' }, saldo_pendiente: 0,
    });
    expect(datos.pendientes).toEqual([]);
    expect(proyectarDelivery(datos, fecha)?.cobros_pendientes).toEqual([]);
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
  it('conserva las ubicaciones anteriores al renombrar y archivar una fecha', () => {
    const ayer = '2026-12-09';
    const ubicacion = { id: 9, nombre: 'Centro' };
    const renombrar: OperacionDelivery = { id: 'a', tipo: 'renombrar', fecha, ubicacion_id: 9, nombre: 'Centro nuevo' };
    const archivar: OperacionDelivery = { id: 'b', tipo: 'eliminar_ubicacion', fecha, ubicacion_id: 9, confirmado: true };
    const datos = estado([renombrar, archivar]);
    const tablero = datos.tableros[fecha].datos;
    tablero.ubicaciones = [ubicacion];
    tablero.pedidos[0].ubicacion_id = 9;
    datos.tableros[ayer] = { actualizado: 1, datos: structuredClone(tablero) };
    expect(proyectarDelivery(datos, fecha)?.ubicaciones_archivadas).toEqual([{ id: 9, nombre: 'Centro nuevo' }]);
    confirmarDelivery(datos, renombrar, { guardado: true });
    confirmarDelivery(datos, archivar, { guardado: true });
    expect(proyectarDelivery(datos, ayer)?.ubicaciones).toEqual([ubicacion]);
    expect(proyectarDelivery(datos, ayer)?.pedidos[0].ubicacion_id).toBe(9);
    expect(proyectarDelivery(datos, fecha)?.pedidos[0].ubicacion_id).toBeNull();
  });

  it('aplica Última vez desde la cola solo al día y a los clientes elegibles', () => {
    const op: OperacionDelivery = { id: 'ultima', tipo: 'ultima_vez', fecha, ordenes: [1, 2, 3, 4, 5] };
    const datos = estado([op]);
    const tablero = datos.tableros[fecha].datos;
    tablero.ubicaciones = [{ id: 9, nombre: 'Centro' }];
    const ficha = tablero.pedidos[0];
    const recuerdo = { id: 9, nombre: 'Centro', posicion: 2, archivada: false };
    tablero.pedidos = [
      { ...ficha, ultima_ubicacion: recuerdo },
      { ...ficha, id: 2, ultima_ubicacion: { ...recuerdo, posicion: 0 } },
      { ...ficha, id: 3, ultima_ubicacion: recuerdo, ubicacion_id: 9, ubicacion_manual: true },
      { ...ficha, id: 4, ultima_ubicacion: { ...recuerdo, id: 10, archivada: true } },
      { ...ficha, id: 5 },
    ];
    const enCentro = () => proyectarDelivery(datos, fecha)?.pedidos.filter(item => item.ubicacion_id === 9).map(item => item.id);
    expect(enCentro()).toEqual([3, 2, 1]);
    confirmarDelivery(datos, op, { ubicaciones_aplicadas: [{ ubicacion_id: 9, ordenes: [2] }] });
    expect(enCentro()).toEqual([3, 2]);
    expect(datos.pendientes).toEqual([]);
  });

  it('desactiva las asignaciones automáticas del día sin perder las manuales ni el historial', () => {
    const apagar: OperacionDelivery = { id: 'off', tipo: 'preferencia_ultima_vez', fecha, activa: false };
    const datos = estado([apagar]);
    const tablero = datos.tableros[fecha].datos;
    tablero.ubicaciones = [{ id: 9, nombre: 'Centro' }];
    const ficha = { ...tablero.pedidos[0], ultima_ubicacion: { id: 9, nombre: 'Centro', posicion: 0, archivada: false } };
    tablero.pedidos = [
      { ...ficha, ubicacion_id: 9, ubicacion_manual: false },
      { ...ficha, id: 2, ubicacion_id: 9, ubicacion_manual: true },
      { ...ficha, id: 3 },
    ];
    const anterior = '2026-12-09';
    datos.tableros[anterior] = { actualizado: 1, datos: structuredClone(tablero) };
    expect(proyectarDelivery(datos, fecha)?.ultima_vez_activa).toBe(false);
    expect(proyectarDelivery(datos, fecha)?.pedidos.map(pedido => pedido.ubicacion_id)).toEqual([null, 9, null]);
    expect(proyectarDelivery(datos, anterior)?.pedidos[0].ubicacion_id).toBe(9);
    expect(ordenesAutomaticas(datos, fecha)).toEqual([]);
    datos.pendientes.push(
      { tipo: 'ordenar', id: 'manual', fecha, orden_id: 1, ubicacion_id: 10, antes_de: null },
      { ...apagar, id: 'on', activa: true },
    );
    confirmarDelivery(datos, apagar, { ordenes_reiniciadas: [1] });
    expect(proyectarDelivery(datos, fecha)?.pedidos.find(pedido => pedido.id === 1)?.ubicacion_id).toBe(10);
    expect(ordenesAutomaticas(datos, fecha)).toEqual([3]);
  });

  it('restaura la referencia de un recorrido guardado sin conexión y conserva las otras fechas', () => {
    const ayer = '2026-12-09';
    const manana = '2026-12-11';
    const crear: OperacionDelivery = { id: 'provisional', tipo: 'ubicacion', fecha: ayer, nombre: 'Centro' };
    const puntos = [{ latitud: -17.39, longitud: -66.15 }, { latitud: -17.4, longitud: -66.16 }];
    const recorrer: OperacionDelivery = {
      id: 'trayecto', tipo: 'recorrido_ubicacion', fecha, ubicacion_id: crear.id, puntos,
    };
    const datos = estado([crear, recorrer]);
    datos.tableros[ayer] = { actualizado: 1, datos: structuredClone(datos.tableros[fecha].datos) };
    datos.tableros[manana] = { actualizado: 1, datos: structuredClone(datos.tableros[fecha].datos) };
    expect(proyectarDelivery(datos, fecha)?.ubicaciones[0].recorrido?.puntos).toEqual(puntos);
    expect(proyectarDelivery(datos, ayer)?.ubicaciones[0].recorrido).toBeUndefined();

    confirmarDelivery(datos, crear, { ubicacion: { id: 22, nombre: 'Centro' } });
    const cambio = siguienteOperacion(datos)!;
    expect(cambio).toEqual({ ...recorrer, ubicacion_id: 22 });

    const trazadoPosterior = { fecha: manana, puntos: [...puntos].reverse() };
    datos.tableros[manana].datos.ubicaciones = [{ id: 22, nombre: 'Centro', recorrido: trazadoPosterior }];
    confirmarDelivery(datos, cambio, { guardado: true });
    expect(proyectarDelivery(datos, fecha)?.ubicaciones[0].recorrido?.puntos).toEqual(puntos);
    expect(proyectarDelivery(datos, manana)?.ubicaciones[0].recorrido).toEqual(trazadoPosterior);
    expect(datos.pendientes).toEqual([]);
  });


  it('suma los importes anotados de la zona sin clasificar el método ni cambiar el pago', () => {
    const recibido: OperacionDelivery = { id: 'recibido', tipo: 'anotacion_cobro', orden_id: 1, revision_base: null,
      recibido: true, monto_centavos: 13000, saldo_centavos: 13000 };
    const datos = estado([
      recibido,
      { ...recibido, id: 'otro', orden_id: 2, monto_centavos: 5000, saldo_centavos: 5000 },
      { ...recibido, id: 'parcial', orden_id: 3, monto_centavos: 4000, saldo_centavos: 10000 },
    ]);
    const tablero = datos.tableros[fecha].datos;
    const ficha = { ...tablero.pedidos[0], saldo: 130, pago: 'pendiente' as const };
    tablero.pedidos = [ficha, { ...ficha, id: 2, saldo: 50 }, { ...ficha, id: 3, saldo: 100 }];
    const resumen = () => resumenCobroRapido(proyectarDelivery(datos, fecha)!.pedidos);
    expect(resumen()).toEqual({ total: 220, porCobrar: 60, anotadas: 3 });
    confirmarDelivery(datos, recibido, { guardado: true });
    expect(proyectarDelivery(datos, fecha)?.pedidos[0]).toMatchObject({ pago: 'pendiente', saldo: 130 });
    expect(resumen()).toEqual({ total: 220, porCobrar: 60, anotadas: 3 });

    datos.pendientes.push({ ...recibido, id: 'quitar', orden_id: 2, revision_base: 'otro', recibido: false, monto_centavos: 0 });
    expect(resumen()).toEqual({ total: 170, porCobrar: 110, anotadas: 2 });
  });

  it('descuenta el cobro sin señal y evita descontar otra vez la parte registrada en Caja', () => {
    const datos = estado([]);
    const base = datos.tableros[fecha].datos.pedidos[0];
    const cobro: CobroOfflineDelivery = { id: 'offline', orden_id: 3, numero_orden: 3, metodo_pago: 'efectivo',
      monto_recibido: 20, cambio_devuelto: 2, estado: 'pendiente_sync' };
    const resultado = resumenCobroRapido([
      { ...base, saldo: 0 },
      { ...base, id: 2, saldo: 15, anotacion_cobro: { revision: 'nota', saldo_centavos: 3000, monto_centavos: 2500 } },
      { ...base, id: 3, saldo: 30 },
    ], new Map([[3, cobro]]));

    expect(resultado).toEqual({ total: 25, porCobrar: 17, anotadas: 1 });
  });

  it('recupera el orden de llegadas automáticas sucesivas y deja fija la ficha situada a mano', () => {
    const datos = estado([]);
    const tablero = datos.tableros[fecha].datos;
    const ficha = tablero.pedidos[0];
    const memoria = { id: 9, nombre: 'Centro', archivada: false };
    tablero.ubicaciones = [{ id: 9, nombre: 'Centro' }];
    tablero.pedidos = [
      { ...ficha, ubicacion_id: 9, ubicacion_manual: true },
      { ...ficha, id: 2, ultima_ubicacion: { ...memoria, posicion: 4 } },
      { ...ficha, id: 3, ultima_ubicacion: { ...memoria, posicion: 0 } },
    ];
    const primera: OperacionDelivery = { id: 'primera', tipo: 'ultima_vez', ordenes: [2], fecha };
    const segunda: OperacionDelivery = { ...primera, id: 'segunda', ordenes: [3] };

    datos.pendientes.push(primera, segunda);
    const orden = () => proyectarDelivery(datos, fecha)?.pedidos.filter(item => item.ubicacion_id === 9).map(item => item.id);
    expect(orden()).toEqual([1, 3, 2]);
    confirmarDelivery(datos, primera, { ubicaciones_aplicadas: [{ ubicacion_id: 9, ordenes: [2], orden_columna: [1, 2] }] });
    confirmarDelivery(datos, segunda, { ubicaciones_aplicadas: [{ ubicacion_id: 9, ordenes: [3], orden_columna: [1, 3, 2] }] });
    expect(orden()).toEqual([1, 3, 2]);
  });

});
