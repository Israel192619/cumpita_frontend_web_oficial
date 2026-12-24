import { signal } from '@angular/core';
import { of, Subject } from 'rxjs';
import { Producto } from '../../../../core/models/producto';
import { construirColaAsistenteServicio, seleccionarOfertaAsistenteMesero, ServicioHome, preordenLlegadaVencida, estimarUtensiliosServicio } from './servicio-home';

describe('Asistente de Servicio', () => {
  const ficha = (cambios: any = {}) => ({
    id: 1,
    numero_orden: 10,
    tipo_orden: 'dine-in',
    estado: 'preparando',
    hora: '12:00',
    tiempo_espera_minutos: 8,
    detalles: [{ id: 11, cantidad: 1, producto: 'Pescado', opciones: [], listo: false, servido: false }],
    listos: 0,
    total_items: 1,
    todo_listo: false,
    cubiertos_entregados: false,
    created_at: '2026-09-25T12:00:00-04:00',
    ...cambios,
  });

  it('estima tres cubiertos, una cuchara y cuatro vasos para tres platos y una sopa', () => {
    const detalle = (producto: string, categoria: string, categoria_directa: string, cantidad: number, extra = {}) =>
      ({ id: 1, producto, categoria, categoria_directa, cantidad, opciones: [], listo: false, ...extra });
    const pedido = ficha({ detalles: [
      detalle('Pescado mediano', 'Platillos', 'Pescados', 2, { servido: true }),
      detalle('Pollo doble presa', 'Platillos', 'Pollos', 1, { opciones: ['Pierna', 'Pecho', 'Arroz'] }),
      detalle('Sopa de maní', 'Platillos', 'Sopa de maní', 1),
      detalle('Coca-Cola', 'Bebidas', 'Gaseosas', 2),
      detalle('Papa frita extra', 'Extras', 'Extras', 2),
      detalle('Pescado grande', 'Platillos', 'Pescados', 2, { destino_entrega: 'llevar' }),
    ] });
    expect(estimarUtensiliosServicio(pedido)).toEqual({ cubiertos: 3, cucharas: 1, vasos: 4 });
    // The estimate reflects the full table, not only pending items or current preparation.
    pedido.detalles[2].cantidad = 2;
    expect(estimarUtensiliosServicio(pedido)).toEqual({ cubiertos: 3, cucharas: 2, vasos: 5 });
  });

  it('estima cucharas y vasos para sopas sin platos y no duplica bebidas ni extras', () => {
    const pedido = ficha({ detalles: [
      { id: 1, cantidad: 2, producto: 'Sopa de maní', categoria: 'Extras', listo: false, opciones: [] },
      { id: 2, cantidad: 4, producto: 'Refresco', categoria: 'Bebidas', listo: true, opciones: [] },
      { id: 3, cantidad: 1, producto: 'Arroz extra', categoria: 'Extras', listo: false, opciones: [] }
    ] });
    expect(estimarUtensiliosServicio(pedido)).toEqual({ cubiertos: 0, cucharas: 2, vasos: 2 });
    expect(estimarUtensiliosServicio({ ...pedido, destino_entrega: 'llevar' })).toEqual({ cubiertos: 0, cucharas: 0, vasos: 0 });
    expect(estimarUtensiliosServicio({ ...pedido, estado: 'cancelado' })).toEqual({ cubiertos: 0, cucharas: 0, vasos: 0 });
    expect(estimarUtensiliosServicio(ficha({ detalles: [{ id: 1, cantidad: 1, producto: 'Pescado', listo: false, opciones: [] }] }))).toEqual({ cubiertos: 1, cucharas: 0, vasos: 1 });
  });

  it('solo vuelve a agrupar los productos de la ficha modificada', () => {
    const primera = ficha();
    const otra = ficha({ id: 2, detalles: [{ ...primera.detalles[0], id: 21 }] });
    const c = Object.assign(Object.create(ServicioHome.prototype), {
      misFichas: signal([primera, otra]), todasFichas: signal([primera, otra]), disponibles: signal([]),
    });
    const gruposPrimera = c.agruparDetalles(primera);
    const gruposOtra = c.agruparDetalles(otra);
    c.actualizarDetallesLocales([{ id: 11, listo: true, servido: false }], primera.id);
    const [actualizada, intacta] = c.misFichas();
    expect(actualizada.todo_listo).toBe(true);
    expect(c.agruparDetalles(actualizada)).not.toBe(gruposPrimera);
    expect(intacta).toBe(otra);
    expect(c.agruparDetalles(intacta)).toBe(gruposOtra);
    const fichas = c.misFichas();
    c.actualizarDetallesLocales([{ id: 11, listo: true, servido: false }], primera.id);
    expect(c.misFichas()).toBe(fichas);
  });

  it('agrupa recargas simultáneas y espera una consulta en curso', () => {
    vi.useFakeTimers();
    try {
      const c = Object.assign(Object.create(ServicioHome.prototype), { cargar: vi.fn(), cargaSub: { closed: false } });
      c.programarRecargaTablero();
      c.programarRecargaTablero();
      vi.advanceTimersByTime(250);
      expect(c.cargar).not.toHaveBeenCalled();
      c.cargaSub.closed = true;
      vi.advanceTimersByTime(250);
      expect(c.cargar).toHaveBeenCalledExactlyOnceWith(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('muestra la preparación de cada estación sin marcar ni quitar la entrega por Reverb', () => {
    const inicial = ficha();
    const segundo = { ...inicial.detalles[0], id: 12, preparacion: { cocina: false, parrilla: false } };
    inicial.detalles = [{ ...segundo, id: 11 }, segundo];
    inicial.total_items = 2;
    const cocina = new Subject();
    const component = Object.assign(Object.create(ServicioHome.prototype), {
      misFichas: signal([inicial]), todasFichas: signal([inicial]), disponibles: signal([]),
      confirmacionesPendientes: signal(new Set()), subs: [], programarRecargaTablero: vi.fn(),
      reverb: { escucharCanal: (_: string, evento: string) => evento === '.OrdenCocinaActualizada' ? cocina : new Subject() },
    });
    component.activarTiempoReal();
    const emitir = (listo: boolean, parrilla: boolean, cocinaLista: boolean) => cocina.next({
      orden_id: 1, origen: 'kds', detalles: [{ id: 11, listo, servido: listo, preparacion: { cocina: cocinaLista, parrilla } }],
    });
    const actual = () => component.misFichas()[0];

    expect(component.agruparDetalles(actual())).toHaveLength(1);
    emitir(false, true, false);
    expect(actual().detalles[0]).toMatchObject({ listo: false, servido: false, preparacion: { cocina: false, parrilla: true } });
    expect(component.agruparDetalles(actual())).toHaveLength(2);
    emitir(true, true, true);
    expect(actual().detalles[0]).toMatchObject({ listo: true, servido: false });
    component.actualizarDetalleLocal(11, true, true);
    emitir(false, true, false);
    expect(actual().detalles[0]).toMatchObject({ listo: true, servido: true });
    expect(component.programarRecargaTablero).toHaveBeenCalledTimes(3);
  });

  it('prioriza una ficha propia completa antes de tomar otra ficha', () => {
    const propia = ficha({ id: 1, numero_orden: 20, todo_listo: true, cubiertos_entregados: true, detalles: [{ id: 11, cantidad: 1, producto: 'Pescado', opciones: [], listo: true, servido: true }] });
    const disponible = ficha({ id: 2, numero_orden: 10, tiempo_espera_minutos: 30 });
    const cola = construirColaAsistenteServicio([propia], [disponible]);
    expect(cola[0].accion).toBe('entregar');
    expect(cola[0].ficha.id).toBe(1);
  });

  it('indica cubiertos antes de entregar una ficha lista', () => {
    const lista = ficha({ todo_listo: true, cubiertos_entregados: false, detalles: [{ id: 11, cantidad: 1, producto: 'Pescado', opciones: [], listo: true, servido: true }] });
    const cola = construirColaAsistenteServicio([lista], []);
    expect(cola[0].accion).toBe('cubiertos');
  });

  it('conserva los cubiertos por ficha y permite entregar la parte para llevar sin cubiertos', () => {
    const mesa = ficha({ ficha_clave: '1-mesa', destino_entrega: 'mesa', sufijo_ficha: 'A', todo_listo: true, cubiertos_entregados: true });
    const llevar = ficha({ ficha_clave: '1-llevar', destino_entrega: 'llevar', sufijo_ficha: 'B', tipo_orden: 'to-go', todo_listo: true,
      detalles: [{ id: 12, cantidad: 1, producto: 'Pescado para llevar', opciones: [], listo: true, servido: true }] });
    const entregar = vi.fn(() => of({}));
    const component = Object.assign(Object.create(ServicioHome.prototype), {
      misFichas: signal([mesa, llevar]), misEntregadas: signal([]),
      todasFichas: signal([mesa, llevar]), disponibles: signal([]),
      requerirSesion: () => ({ token: 'mesero' }), procesando: signal(null),
      confirmacionesPendientes: signal(new Set()), entregasPendientes: new Set(),
      registrarActualizacionLocal: vi.fn(), animarSalidaFicha: (_clave: string, terminar: () => void) => terminar(),
      servicio: { actualizarCubiertos: () => of({}), entregar }, sesionSeleccionada: () => null,
      toastr: { success: vi.fn() }, cargar: vi.fn(),
    });

    component.alternarCubiertos(mesa);
    expect(component.misFichas()[0].cubiertos_entregados).toBe(false);
    expect(component.misFichas()[1]).toBe(llevar);
    expect(construirColaAsistenteServicio([llevar], [])[0].accion).toBe('entregar');

    component.entregar(llevar);
    expect(entregar).toHaveBeenCalledExactlyOnceWith(1, 'llevar', 'mesero');
    expect(component.misFichas().map((item: typeof mesa) => item.ficha_clave)).toEqual(['1-mesa']);
  });

  it('invalida la consulta anterior y espera a que la ficha entregada termine de salir', () => {
    vi.useFakeTimers();
    try {
      const atrasada = new Subject();
      const listar = vi.fn().mockReturnValueOnce(atrasada).mockReturnValue(new Subject());
      const component = Object.assign(Object.create(ServicioHome.prototype), {
        servicio: { listar },
        fichasSaliendo: signal(new Set()),
        temporizadoresSalida: new Set(),
        sesionSeleccionada: () => ({ token: 'mesero' }),
        fechaTablero: () => '2026-09-25',
      });
      const terminar = vi.fn();
      component.cargar(false);
      expect(atrasada.observed).toBe(true);

      component.animarSalidaFicha('1-llevar', terminar);
      expect(atrasada.observed).toBe(false);
      component.cargar(false);
      vi.advanceTimersByTime(439);
      expect(listar).toHaveBeenCalledTimes(1);
      expect(terminar).not.toHaveBeenCalled();

      vi.advanceTimersByTime(61);
      expect(terminar).toHaveBeenCalledOnce();
      expect(listar).toHaveBeenCalledTimes(2);
      expect(component.fichasSaliendo().size).toBe(0);
      component.cargaSub.unsubscribe();
    } finally {
      vi.useRealTimers();
    }
  });

  it('pide confirmación antes de deshacer la entrega del destino seleccionado', () => {
    const entregada = ficha({ estado: 'entregado', ficha_clave: '1-llevar', destino_entrega: 'llevar',
      sufijo_ficha: 'B', mesero_id: 7, cerrada_por_id: 7, cierre_entrega_id: 35 });
    const decision = new Subject<boolean>();
    const deshacerEntrega = vi.fn(() => of({}));
    const component = Object.assign(Object.create(ServicioHome.prototype), {
      sesionSeleccionada: signal({ session_id: 'mesero-7', token: 'mesero', user: { id: 7 } }),
      procesando: signal(null), fichaAcciones: signal(entregada), viendoEntregadas: signal(true),
      viendoTodas: signal(false), confirmDialog: { confirm: vi.fn(() => decision) },
      servicio: { deshacerEntrega }, toastr: { success: vi.fn() }, cargar: vi.fn(),
    });
    expect(component.puedeDeshacerEntrega({ ...entregada, mesero_id: 8, cerrada_por_id: 8 })).toBe(false);
    component.confirmarDeshacerEntrega(entregada);
    expect(component.confirmDialog.confirm).toHaveBeenCalledWith(expect.objectContaining({ confirmColor: 'danger' }));
    expect(deshacerEntrega).not.toHaveBeenCalled();
    decision.next(true);
    expect(deshacerEntrega).toHaveBeenCalledExactlyOnceWith(1, 'llevar', 35, 'mesero');
    expect(component.viendoEntregadas()).toBe(false);
    expect(component.cargar).toHaveBeenCalledWith(false);
  });

  it('no selecciona toda la ficha solamente por contener una bebida inmediata', () => {
    const propia = ficha({ detalles: [{ id: 11, cantidad: 1, producto: 'Mocochinchi', categoria: 'Bebidas', opciones: [], listo: false, servido: false }] });
    const cola = construirColaAsistenteServicio([propia], [ficha({ id: 2 })]);
    expect(cola[0].ficha.id).toBe(2);
    expect(cola.find(tarea => tarea.ficha.id === propia.id)?.accion).toBe('esperar');
    expect(cola.find(tarea => tarea.ficha.id === propia.id)?.puntaje).toBe(16);
  });

  it('no aumenta la prioridad parcial al servir una sopa o bebida', () => {
    const conSopaServida = ficha({ id: 1, detalles: [
      { id: 11, cantidad: 1, producto: 'Pescado', categoria: 'Pescados', opciones: [], listo: false, servido: false },
      { id: 12, cantidad: 1, producto: 'Sopa de maní', categoria: 'Sopas', opciones: [], listo: true, servido: true },
    ] });
    const sinSalidaServida = ficha({ id: 2, detalles: [
      { id: 21, cantidad: 1, producto: 'Pescado', categoria: 'Pescados', opciones: [], listo: false, servido: false },
    ] });
    const cola = construirColaAsistenteServicio([conSopaServida, sinSalidaServida], []);
    const component = Object.create(ServicioHome.prototype) as ServicioHome;

    expect(cola.find(tarea => tarea.ficha.id === conSopaServida.id)?.puntaje).toBe(16);
    expect(cola.find(tarea => tarea.ficha.id === sinSalidaServida.id)?.puntaje).toBe(16);
    expect(component.estadoColaboracion(conSopaServida)).toBe('En preparación');
  });

  it('espera el pedido principal completo y conserva aparte la señal de sopa o bebida', () => {
    const propia = ficha({ detalles: [
      { id: 11, cantidad: 2, producto: 'Mocochinchi', categoria: 'Bebidas', opciones: [], listo: false, servido: false },
      { id: 12, cantidad: 1, producto: 'Sopa', categoria: 'Sopas', opciones: [], listo: false, servido: false },
      { id: 13, cantidad: 1, producto: 'Pescado', categoria: 'Pescados', opciones: [], listo: true, servido: false },
    ] });
    const component = Object.create(ServicioHome.prototype) as ServicioHome;
    const cola = construirColaAsistenteServicio([propia], []);
    expect(cola[0].accion).toBe('esperar');
    expect(cola[0].titulo).toBe('PRÓXIMA A SERVIR');
    expect(component.tieneSalidaInmediataServicio(propia)).toBe(true);
    expect(component.esGrupoSalidaInmediataServicio({
      categoria: 'Sopas', producto: 'Sopa', listo: false, detalles: [propia.detalles[1]],
    } as any)).toBe(true);
  });

  it('mantiene visibles los hervidos en modo rápido aunque todavía no estén listos', () => {
    const detalle = (id: number, producto: string, categoria: string, categoria_directa: string, categoria_directa_id: number, extra = {}) =>
      ({ id, cantidad: 1, producto, categoria, categoria_directa, categoria_directa_id,
        opciones: [], listo: false, servido: false, ...extra });
    const pedido = ficha({ detalles: [
      detalle(1, 'AJONJOLÍ GRANDE', 'Bebidas', 'Hervidos', 3),
      detalle(2, 'Mocochinchi pequeño', 'Bebidas', 'Hervidos', 3),
      detalle(3, 'Tamarindo', 'Bebidas', 'Naturales', 10),
      detalle(4, 'Té de canela', 'Hervidos', 'Hervidos', 3),
      detalle(5, 'Sopa de maní', 'Platillos', 'Sopa de maní', 9),
      detalle(6, 'Pollo doble presa', 'Platillos', 'Pollos', 6),
      detalle(7, 'Papa hervida', 'Extras', 'Guarniciones', 12),
    ] });
    const component = Object.assign(Object.create(ServicioHome.prototype), { categoriasPorGrupos: new WeakMap() }) as ServicioHome;
    const grupos = component.agruparDetalles(pedido);
    const visibles = component.categoriasRapidas(component.agruparCategoriasFicha(grupos)).flat();
    expect(visibles.map(g => g.producto)).toEqual(['Sopa de maní', 'AJONJOLÍ GRANDE', 'Mocochinchi pequeño', 'Té de canela', 'Tamarindo']);
    expect(component.esGrupoSalidaInmediataServicio(grupos.find(g => g.producto === 'AJONJOLÍ GRANDE')!, pedido)).toBe(true);
    expect(component.esGrupoSalidaInmediataServicio(grupos.find(g => g.producto === 'AJONJOLÍ GRANDE')!, { ...pedido, tipo_orden: 'to-go' })).toBe(false);

    const servido = ficha({ detalles: [{ ...pedido.detalles[0], servido: true }] });
    expect(component.categoriasRapidas(component.agruparCategoriasFicha(component.agruparDetalles(servido)))).toEqual([]);
    expect(component.bebidasMarcadasRapidas(servido).cantidad).toBe(1);
  });

  it('nombra exactamente sopa, bebida o ambas y oculta la señal al servirlas', () => {
    const component = Object.create(ServicioHome.prototype) as ServicioHome;
    const pedido = ficha({ detalles: [
      { id: 11, cantidad: 1, producto: 'Sopa de maní', categoria: 'Sopas', opciones: [], listo: false, servido: false },
      { id: 12, cantidad: 1, producto: 'Mocochinchi', categoria: 'Bebidas', opciones: [], listo: false, servido: false },
    ] });
    expect(component.etiquetaSalidaInmediataServicio(pedido)).toBe('SOPA Y BEBIDA · SERVIR PRIMERO');
    pedido.detalles[1].servido = true;
    expect(component.etiquetaSalidaInmediataServicio(pedido)).toBe('SOPA · SERVIR PRIMERO');
    pedido.detalles[0].servido = true;
    expect(component.tieneSalidaInmediataServicio(pedido)).toBe(false);
  });

  it('ofrece una ficha normal hasta completar dos responsabilidades', () => {
    const disponibles = [ficha({ id: 2 })];
    const oferta = seleccionarOfertaAsistenteMesero([ficha({ id: 1 })], disponibles, disponibles, 7, {}, 1000);
    expect(oferta?.tipo).toBe('asignacion');
    expect(oferta?.ficha.id).toBe(2);
  });

  it('ofrece apoyo urgente sin añadir una tercera ficha y respeta pasar a otro', () => {
    const propias = [ficha({ id: 1 }), ficha({ id: 2 })];
    const lista = ficha({ id: 3, todo_listo: true });
    expect(seleccionarOfertaAsistenteMesero(propias, [lista], [lista], 7, {}, 1000)?.tipo).toBe('apoyo');
    expect(seleccionarOfertaAsistenteMesero(propias, [lista], [lista], 7, { '7:ficha:3': 2000 }, 1000)).toBeNull();
  });

  it('prioriza el trabajo propio urgente antes de ofrecer ayuda', () => {
    const propias = [ficha({ id: 1, todo_listo: true }), ficha({ id: 2 })];
    const lista = ficha({ id: 3, todo_listo: true });
    expect(seleccionarOfertaAsistenteMesero(propias, [lista], [lista], 7, {}, 1000)).toBeNull();
  });

  it('mantiene la confirmación de una ayuda ya reservada por el mesero', () => {
    const reservada = ficha({ id: 3, todo_listo: true, apoyo_por_id: 7, apoyo_por: 'Mesero A' });
    const oferta = seleccionarOfertaAsistenteMesero([ficha({ id: 1 }), ficha({ id: 2 })], [reservada], [reservada], 7, {}, 1000);
    expect(oferta?.tipo).toBe('apoyo_reservado');
  });

  it('ofrece una sopa de cualquier ficha aunque el mesero ya tenga dos', () => {
    const propias = [ficha({ id: 1 }), ficha({ id: 2 })];
    const lejana = ficha({ id: 9, numero_orden: 30, mesero_id: 15, detalles: [
      { id: 91, cantidad: 2, producto: 'Sopa de maní', categoria: 'Sopas', opciones: [], listo: false, servido: false },
    ] });
    const oferta = seleccionarOfertaAsistenteMesero(propias, [], [lejana], 7, {}, 1000);
    expect(oferta?.tipo).toBe('salida_inmediata');
    expect(oferta?.detalle?.id).toBe(91);
    expect(oferta?.ficha.id).toBe(9);
  });

  it('pide confirmar una bebida reservada por el mismo mesero', () => {
    const bebida = ficha({ id: 9, detalles: [
      { id: 91, cantidad: 1, producto: 'Mocochinchi', categoria: 'Bebidas', opciones: [], listo: false, servido: false, llevando_por_id: 7 },
    ] });
    const oferta = seleccionarOfertaAsistenteMesero([], [], [bebida], 7, {}, 1000);
    expect(oferta?.tipo).toBe('salida_reservada');
  });

  it('no ofrece una salida inmediata que lleva otro mesero', () => {
    const bebida = ficha({ id: 9, detalles: [
      { id: 91, cantidad: 1, producto: 'Refresco', categoria: 'Bebidas', opciones: [], listo: false, servido: false, llevando_por_id: 8 },
    ] });
    expect(seleccionarOfertaAsistenteMesero([ficha({ id: 1 }), ficha({ id: 2 })], [], [bebida], 7, {}, 1000)).toBeNull();
  });

  it('no adelanta sopas ni bebidas de fichas para llevar', () => {
    const paraLlevar = ficha({ id: 9, tipo_orden: 'to-go', detalles: [
      { id: 91, cantidad: 1, producto: 'Sopa', categoria: 'Sopas', opciones: [], listo: false, servido: false },
    ] });
    expect(seleccionarOfertaAsistenteMesero([ficha({ id: 1 }), ficha({ id: 2 })], [], [paraLlevar], 7, {}, 1000)).toBeNull();
  });

  it('solo ofrece ayudar cuando existe algo que el mesero puede llevar o entregar', () => {
    const component = Object.create(ServicioHome.prototype) as any;
    component.sesionSeleccionada = signal({ user: { id: 7 } });
    const preparando = ficha();
    const listo = ficha({ detalles: [{ ...preparando.detalles[0], listo: true }] });
    const reservado = ficha({ detalles: [{ ...preparando.detalles[0], llevando_por_id: 7 }] });
    expect(component.tieneAccionColaboracion(preparando)).toBe(false);
    expect(component.tieneAccionColaboracion(listo)).toBe(true);
    expect(component.tieneAccionColaboracion(reservado)).toBe(true);
  });

  it('hace una pausa antes de mostrar otra recomendación al mismo mesero', () => {
    const disponible = ficha({ id: 3 });
    expect(seleccionarOfertaAsistenteMesero([], [disponible], [disponible], 7, { '7:pausa': 2000 }, 1000)).toBeNull();
  });

  it('mantiene visible una entrega ya reservada aunque exista una pausa', () => {
    const bebida = ficha({ id: 9, detalles: [
      { id: 91, cantidad: 1, producto: 'Refresco', categoria: 'Bebidas', opciones: [], listo: false, servido: false, llevando_por_id: 7 },
    ] });
    expect(seleccionarOfertaAsistenteMesero([], [], [bebida], 7, { '7:pausa': 2000 }, 1000)?.tipo).toBe('salida_reservada');
  });

  it('identifica la ubicación por el destino individual de la ficha', () => {
    const component = Object.create(ServicioHome.prototype) as any;

    expect(component.etiquetaUbicacion(ficha({ tipo_orden: 'dine-in', destino_entrega: 'delivery' }))).toBe('Delivery');
    expect(component.etiquetaUbicacion(ficha({ tipo_orden: 'delivery', destino_entrega: 'llevar' }))).toBe('Para llevar');
    expect(component.etiquetaUbicacion(ficha({ tipo_orden: 'to-go', destino_entrega: 'llevar' }))).toBe('Para llevar');
    expect(component.etiquetaUbicacion(ficha({ tipo_orden: 'dine-in', destino_entrega: 'mesa', mesa: '8' }))).toBe('Mesa 8');
  });
});

describe('Stock compartido de adicionales', () => {
  it('elimina de inmediato el responsable de una ficha liberada en todas las vistas', () => {
    const component = Object.create(ServicioHome.prototype) as any;
    const asignada = {
      id: 1, numero_orden: 10, estado: 'preparando', tipo_orden: 'dine-in',
      mesero_id: 7, mesero: 'Marco', detalles: [], listos: 0, total_items: 0,
      todo_listo: false, cubiertos_entregados: false,
    };
    component.fichaALiberar = signal(asignada);
    component.procesando = signal(null);
    component.misFichas = signal([asignada]);
    component.todasFichas = signal([asignada]);
    component.disponibles = signal([]);
    component.requerirSesion = () => ({ token: 'mesero' });
    component.registrarActualizacionLocal = () => undefined;
    component.ordenarPorLlegada = (items: any[]) => items;
    component.servicio = { liberar: () => of({}) };
    component.toastr = { success: () => undefined, error: () => undefined };
    component.cargar = () => undefined;

    component.confirmarLiberacion();

    expect(component.misFichas()).toHaveLength(0);
    expect(component.todasFichas()[0].mesero_id).toBeNull();
    expect(component.todasFichas()[0].mesero).toBeNull();
    expect(component.disponibles()[0].mesero_id).toBeNull();
  });

  it('pide confirmación para desmarcar lo mostrado aunque exista una copia anterior', () => {
    const component = Object.create(ServicioHome.prototype) as any;
    const respuesta = new Subject<boolean>();
    let confirmaciones = 0;
    let restauraciones = 0;
    component.requerirSesion = () => ({ token: 'mesero' });
    component.confirmacionesPendientes = signal(new Set());
    component.misFichas = signal([{ id: 1, estado: 'preparando', detalles: [{ id: 42, servido: false, producto: 'Pollo' }] }]);
    component.todasFichas = signal([]);
    component.confirmDialog = { confirm: () => { confirmaciones++; return respuesta; } };
    component.desconfirmarDetalle = () => restauraciones++;
    component.viendoAyuda = signal(false);
    component.confirmar(42, true);
    expect(confirmaciones).toBe(1);
    expect(restauraciones).toBe(0);
    respuesta.next(true);
    expect(restauraciones).toBe(1);
  });
  it('actualiza servido y los contadores de Servicio sin esperar una consulta', () => {
    const component = Object.create(ServicioHome.prototype) as any;
    const ficha = { id: 1, detalles: [{ id: 42, listo: false, servido: false }], listos: 0, todo_listo: false };
    component.misFichas = signal([ficha]);
    component.todasFichas = signal([ficha]);
    component.disponibles = signal([ficha]);
    component.actualizarDetalleLocal(42, true, true);
    for (const fichas of [component.misFichas, component.todasFichas, component.disponibles]) {
      expect(fichas()[0].detalles[0].servido).toBe(true);
      expect(fichas()[0].listos).toBe(1);
      expect(fichas()[0].todo_listo).toBe(true);
    }
    component.actualizarDetalleLocal(42, false, false);
    expect(component.misFichas()[0].listos).toBe(0);
    expect(component.misFichas()[0].detalles[0].servido).toBe(false);
  });
  it('aplica la ficha completa recibida en tiempo real y muestra quien ayudó', () => {
    const component = Object.create(ServicioHome.prototype) as any;
    const anterior = { id: 1, ficha_clave: '1-mesa', detalles: [{ id: 42, servido: false }], listos: 0 };
    const otraMitad = { id: 1, ficha_clave: '1-llevar', detalles: [{ id: 43, servido: false }], listos: 0 };
    const actualizada = { id: 1, ficha_clave: '1-mesa', detalles: [{ id: 42, servido: true, entregado_por: 'Belén' }], listos: 1 };
    component.misFichas = signal([anterior, otraMitad]);
    component.todasFichas = signal([anterior, otraMitad]);
    component.disponibles = signal([]);
    component.sesionSeleccionada = signal(null);
    component.aplicarFichaTiempoReal(actualizada);
    expect(component.misFichas()[0].detalles[0].servido).toBe(true);
    expect(component.misFichas()[0].detalles[0].entregado_por).toBe('Belén');
    expect(component.misFichas()[1].detalles[0].id).toBe(43);
    expect(component.misFichas()[1].listos).toBe(0);
    expect(component.todasFichas()[0].listos).toBe(1);
  });
  it('calcula platos por las presas disponibles, incluyendo pollo doble', () => {
    const component = Object.create(ServicioHome.prototype) as ServicioHome;
    const producto = {
      activo: true, maneja_stock: false,
      modificadores: [{ requerido: true, cantidad_requerida: 2, opciones: [
        { id: 1, activo: true, maneja_stock: true, stock: 12, stock_disponible: 3 },
        { id: 2, activo: true, maneja_stock: true, stock: 8, stock_disponible: 2 },
      ] }],
    } as Producto;
    expect(component.stockProducto(producto)).toBe(2);
    expect(component.textoStockProducto(producto)).toBe('2 disponibles');
    producto.modificadores![0].opciones!.forEach(opcion => opcion.stock_disponible = 0);
    expect(component.productoDisponible(producto)).toBe(false);
  });

  it('libera la selección cancelada después de terminar una reserva en vuelo', () => {
    const component = Object.create(ServicioHome.prototype) as any;
    const respuestas: Subject<unknown>[] = [];
    const demandas: unknown[] = [];
    component.reservando = signal(false);
    component.reservaSesion = 'sesion';
    component.servicio = { sincronizarReservas: (_: string, items: unknown[], opciones: unknown[]) => {
      demandas.push({ items, opciones });
      const respuesta = new Subject<unknown>();
      respuestas.push(respuesta);
      return respuesta;
    } };
    component.encolarReserva({ items: [{ producto_id: 1, cantidad: 1 }], opciones: [] });
    component.encolarReserva({ items: [], opciones: [] });
    expect(demandas.length).toBe(1);
    respuestas[0].next({});
    expect(demandas).toEqual([
      { items: [{ producto_id: 1, cantidad: 1 }], opciones: [] },
      { items: [], opciones: [] },
    ]);
    respuestas[1].next({});
    expect(component.reservando()).toBe(false);
  });
});

describe('Mesas de Servicio', () => {
  it('abre el selector de inmediato aunque cubiertos siga procesandose', () => {
    const component = Object.create(ServicioHome.prototype) as any;
    const respuesta = new Subject<any>();
    const ficha = { id: 8, numero_orden: 25, mesa: null, tipo_orden: 'dine-in' };
    component.fichaMesa = signal(null);
    component.mesasDisponibles = signal([]);
    component.seleccionMesaAbierta = signal(false);
    component.cargandoMesas = signal(false);
    component.procesando = signal('cubiertos-8');
    component.requerirSesion = () => ({ token: 'sesion-mesero' });
    component.servicio = { listarMesas: () => respuesta };
    component.toastr = { error: () => {} };

    component.abrirMesas(ficha);

    expect(component.seleccionMesaAbierta()).toBe(true);
    expect(component.fichaMesa()).toBe(ficha);
    expect(component.cargandoMesas()).toBe(true);
    respuesta.next({ mesas: [{ id: 4, numero: '4' }] });
    expect(component.mesasDisponibles()).toEqual([{ id: 4, numero: '4' }]);
    expect(component.cargandoMesas()).toBe(false);
  });

  it('usa la sesion del mesero y actualiza las fichas solo al confirmar el servidor', () => {
    const component = Object.create(ServicioHome.prototype) as any;
    const respuesta = new Subject<any>();
    const ficha = { id: 8, numero_orden: 25, mesa: null, tipo_orden: 'dine-in' };
    const llamadas: any[] = [];
    component.fichaMesa = signal(ficha);
    component.asignandoMesaId = signal(null);
    component.procesando = signal('cubiertos-8');
    component.requerirSesion = () => ({ token: 'sesion-mesero' });
    for (const nombre of ['misFichas', 'todasFichas', 'disponibles', 'preordenesProgramadas']) component[nombre] = signal([ficha]);
    component.servicio = { actualizarMesa: (...args: any[]) => { llamadas.push(args); return respuesta; } };
    component.toastr = { success: () => {}, error: () => {} };
    component.cargar = () => {};
    component.asignarMesa({ id: 4, numero: '4' });
    expect(llamadas).toEqual([[8, 4, 'sesion-mesero']]);
    expect(component.misFichas()[0].mesa).toBeNull();
    respuesta.next({ orden_id: 8, mesa: '4' });
    for (const nombre of ['misFichas', 'todasFichas', 'disponibles', 'preordenesProgramadas']) expect(component[nombre]()[0].mesa).toBe('4');
    expect(component.asignandoMesaId()).toBeNull();
  });
});

describe('Presentación de guarniciones en Servicio', () => {
  it('muestra el resumen con presas sin cambiar las opciones originales', () => {
    const component = Object.create(ServicioHome.prototype) as ServicioHome;
    const grupos = component.agruparDetalles({ detalles: [{ id: 1, cantidad: 1, producto: 'Pollo', categoria: 'Pollos', precio_unitario: 28, opciones: ['Papa', 'Arroz', 'Pierna'], opciones_resumen: ['Normal', 'Pierna'], listo: true }] } as any);
    expect(grupos[0].opcionesEstilo.map(o => o.nombre)).toEqual(['Normal', 'Pierna']);
    expect(grupos[0].opciones).toContain('Papa');
  });
  it('conserva la lista completa si el servidor no envía resumen', () => {
    const component = Object.create(ServicioHome.prototype) as ServicioHome;
    const grupos = component.agruparDetalles({ detalles: [{ id: 1, cantidad: 1, producto: 'Pescado', opciones: ['Yuca', 'Mote'], listo: true }] } as any);
    expect(grupos[0].opcionesEstilo.map(o => o.nombre)).toEqual(['Mote', 'Yuca']);
  });
});


describe('Llegada de preórdenes', () => {
  const ficha = (extra: any = {}) => ({ id: 90, numero_orden: 34, cliente: 'ARIANA', tipo_orden: 'dine-in', estado_preorden: 'programada', fecha_programada: new Date(Date.now() - 1000).toISOString(), mesero_id: 7, ...extra }) as any;
  const component = () => {
    const c = Object.create(ServicioHome.prototype) as any;
    c.sesionSeleccionada = signal({ user: { id: 7 }, token: 'test' }); c.procesando = signal(null); c.preordenConfirmar = signal(null);
    c.preordenesProgramadas = signal([]); c.preordenesAsignadas = signal([]); c.avisoLlegada = signal([]); c.avisosLlegadaVistos = new Set();
    c.toastr = { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() }; c.cargar = vi.fn();
    c.relojOfertas = signal(Date.now()); c.fechaHoy = '2026-11-04'; c.fechaTablero = () => '2026-11-04'; c.preordenesAbiertas = () => false; c.mostrarIngreso = () => false;
    c.reproducirAvisoSolicitud = vi.fn(); c.misPreordenesPendientes = () => c.preordenesAsignadas();
    return c;
  };
  it('cambia a vencida justo a la hora prevista sin afectar deliveries o preórdenes activadas', () => {
    const time = Date.parse('2026-11-04T14:00:00-04:00'); const f = ficha({ fecha_programada: '2026-11-04T14:00:00-04:00' });
    expect(preordenLlegadaVencida(f, time - 1)).toBe(false); expect(preordenLlegadaVencida(f, time)).toBe(true);
    expect(preordenLlegadaVencida({ ...f, tipo_orden: 'delivery' }, time)).toBe(false);
    expect(preordenLlegadaVencida({ ...f, estado_preorden: 'activada' }, time)).toBe(false);
    expect(preordenLlegadaVencida({ ...f, fecha_programada: 'invalida' }, time)).toBe(false);
  });
  it('pide confirmación antes de llamar a activar y permite cancelarla', () => {
    const c = component(); c.servicio = { activarPreorden: vi.fn(() => of({})) }; const f = ficha({ mesero_id: 8 });
    c.activarPreorden(f); expect(c.preordenConfirmar()).toBe(f); expect(c.servicio.activarPreorden).not.toHaveBeenCalled();
    c.cancelarLlegadaPreorden(); expect(c.preordenConfirmar()).toBeNull();
    c.activarPreorden(f); c.confirmarLlegadaPreorden(); expect(c.servicio.activarPreorden).toHaveBeenCalledWith(90,'test'); expect(c.cargar).toHaveBeenCalledWith(false);
  });
  it('bloquea la doble confirmación mientras se procesa y retira la tarjeta después de activar', () => {
    const c = component(), response = new Subject(); c.servicio = { activarPreorden: vi.fn(() => response) }; const f = ficha();
    c.preordenesProgramadas.set([f]); c.preordenesAsignadas.set([f]); c.activarPreorden(f); c.confirmarLlegadaPreorden(); c.confirmarLlegadaPreorden();
    expect(c.servicio.activarPreorden).toHaveBeenCalledOnce(); response.next({});
    expect(c.preordenesAsignadas()).toEqual([]); expect(c.preordenConfirmar()).toBeNull(); expect(c.procesando()).toBeNull();
  });
  it('agrupa avisos vencidos una sola vez y conserva las tarjetas rojas después de aceptar el aviso', () => {
    vi.spyOn(document,'visibilityState','get').mockReturnValue('visible');
    const c = component(), one = ficha(), two = ficha({ id: 91 }), future = ficha({ id: 92, fecha_programada: new Date(Date.now()+60000).toISOString() });
    c.preordenesAsignadas.set([one,two,future]); c.revisarAvisosLlegada();
    expect(c.avisoLlegada()).toEqual([one,two]); expect(c.reproducirAvisoSolicitud).toHaveBeenCalledOnce();
    c.cerrarAvisoLlegada(); c.revisarAvisosLlegada(); expect(c.avisoLlegada()).toEqual([]); expect(c.preordenesAsignadas()).toHaveLength(3);
    expect(c.reproducirAvisoSolicitud).toHaveBeenCalledOnce(); vi.restoreAllMocks();
  });
  it('no interrumpe la pantalla oculta ni otro modal; avisa al quedar libre', () => {
    const c = component(); c.preordenesAsignadas.set([ficha()]);
    vi.spyOn(document,'visibilityState','get').mockReturnValue('hidden'); c.revisarAvisosLlegada(); expect(c.avisoLlegada()).toEqual([]);
    vi.spyOn(document,'visibilityState','get').mockReturnValue('visible'); c.preordenesAbiertas = () => true; c.revisarAvisosLlegada(); expect(c.avisoLlegada()).toEqual([]);
    c.preordenesAbiertas = () => false; c.revisarAvisosLlegada(); expect(c.avisoLlegada()).toHaveLength(1); vi.restoreAllMocks();
  });
});

describe('Respaldo de sincronización de Servicio', () => {
  const crear = () => {
    const c = Object.create(ServicioHome.prototype) as any;
    c.destruido = false; c.cerrandoSesion = false;
    c.sesionSeleccionada = signal({ user: { id: 7 } }); c.procesando = signal(null);
    c.confirmacionesPendientes = signal(new Set()); c.cargar = vi.fn();
    return c;
  };
  it('reconcilia aunque no haya llegado un evento de ficha', () => {
    const c = crear(); c.sincronizarTableroRespaldo();
    expect(c.cargar).toHaveBeenCalledWith(false);
  });
  it('no interrumpe checks ni consultas que siguen pendientes', () => {
    const c = crear(); c.confirmacionesPendientes.set(new Set([11]));
    c.sincronizarTableroRespaldo();expect(c.cargar).not.toHaveBeenCalled();
    c.confirmacionesPendientes.set(new Set()); c.cargaSub = { closed: false };
    c.sincronizarTableroRespaldo();expect(c.cargar).not.toHaveBeenCalled();
    c.cargaSub.closed = true; c.sincronizarTableroRespaldo();expect(c.cargar).toHaveBeenCalledTimes(1);
  });
  it('se detiene al cerrar sesión o destruir la pantalla', () => {
    const c = crear(); c.sesionSeleccionada.set(null);c.sincronizarTableroRespaldo();
    c.sesionSeleccionada.set({user:{id:7}});c.destruido=true;c.sincronizarTableroRespaldo();
    expect(c.cargar).not.toHaveBeenCalled();
  });
});

describe('Navegación móvil de Servicio', () => {
  const preparar = (tieneSesion = true, deliveryHabilitado = true) => Object.assign(
    Object.create(ServicioHome.prototype),
    {
      esMesero: signal(true),
      route: { snapshot: {} },
      router: { navigate: vi.fn().mockResolvedValue(true) },
      menuMasServicioAbierto: signal(false),
      viendoPerfilMovil: signal(false),
      viendoTableroDelivery: signal(false),
      tableroDeliveryHabilitado: signal(deliveryHabilitado),
      sesionSeleccionada: signal(tieneSesion ? { session_id: 1 } : null),
      viendoAyuda: signal(false),
      viendoTodas: signal(false),
      viendoEntregadas: signal(false),
      paginaHistorial: signal(3),
      seccionServicioPorEnfocar: signal(null),
      navegacionServicioMovilBloqueada: signal(false),
      cargar: vi.fn(),
      elementRef: { nativeElement: { querySelector: () => null } }
    }
  ) as ServicioHome;

  it('reemplaza la vista anterior en el enlace al volver a Mis fichas', () => {
    const vista = preparar();
    const { router, route } = vista as any;
    vista.seleccionarPestanaServicio('todas');
    expect(router.navigate).toHaveBeenLastCalledWith([], {
      relativeTo: route, queryParams: { vista: 'todas' }, queryParamsHandling: 'merge', replaceUrl: true,
    });

    (vista as any).abrirDeliveryAlCargar = true;
    vista.seleccionarPestanaServicio('mis-fichas');
    expect(vista.viendoTodas()).toBe(false);
    expect((vista as any).abrirDeliveryAlCargar).toBe(false);
    expect(router.navigate).toHaveBeenLastCalledWith([], {
      relativeTo: route, queryParams: { vista: null }, queryParamsHandling: 'merge', replaceUrl: true,
    });
  });

  it('no guarda una vista no disponible ni reescribe el enlace durante la restauración', () => {
    const vista = preparar(true, false);
    const { router } = vista as any;
    vista.seleccionarPestanaServicio('delivery');
    vista.navegarServicioMovil('todas');
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('al cerrar Delivery guarda la vista de fichas que vuelve a quedar visible', () => {
    const vista = preparar();
    Object.assign(vista, { vistaMovilActiva: () => vista.viendoTableroDelivery() ? 'delivery' : 'ayuda' });
    vista.navegarServicioMovil('delivery');
    vista.cerrarTableroDeliveryMovil();
    expect((vista as any).router.navigate).toHaveBeenLastCalledWith([], expect.objectContaining({
      queryParams: { vista: 'ayuda' }, replaceUrl: true,
    }));
  });

  it('al salir de Delivery vuelve a Mis fichas, sin conservar los filtros de otra vista', () => {
    const vista = preparar();
    vista.viendoTodas.set(true);
    vista.navegarServicioMovil('delivery');
    expect(vista.viendoTableroDelivery()).toBe(true);
    expect(vista.viendoTodas()).toBe(true);

    vista.navegarServicioMovil('mis-fichas');
    expect(vista.viendoTableroDelivery()).toBe(false);
    expect(vista.viendoTodas()).toBe(false);
    expect(vista.viendoAyuda()).toBe(false);
    expect(vista.viendoEntregadas()).toBe(false);
  });

  it('mantiene Delivery abierto mientras se procesa el cobro', () => {
    const vista = preparar();
    vista.navegarServicioMovil('delivery');
    Object.assign(vista, { navegacionServicioMovilBloqueada: signal(true) });

    vista.navegarServicioMovil('mis-fichas');
    vista.navegarServicioMovil('entregadas');

    expect(vista.viendoTableroDelivery()).toBe(true);
    expect(vista.viendoEntregadas()).toBe(false);
  });

  it('usa las acciones existentes de Ayudar y Entregadas', () => {
    const vista = preparar();
    vista.navegarServicioMovil('ayuda');
    expect(vista.viendoAyuda()).toBe(true);
    expect(vista.cargar).toHaveBeenCalledWith(false);

    vista.navegarServicioMovil('entregadas');
    expect(vista.viendoEntregadas()).toBe(true);
    expect(vista.viendoAyuda()).toBe(false);
  });

  it('abre Todas desde Más y cierra el menú', () => {
    const vista = preparar();
    vista.menuMasServicioAbierto.set(true);
    vista.navegarServicioMovil('todas');
    expect(vista.viendoTodas()).toBe(true);
    expect(vista.menuMasServicioAbierto()).toBe(false);
  });

  it('no abre Delivery si no está habilitado ni permite Ayudar sin sesión', () => {
    const sinDelivery = preparar(true, false);
    sinDelivery.navegarServicioMovil('delivery');
    expect(sinDelivery.viendoTableroDelivery()).toBe(false);

    const sinSesion = preparar(false);
    sinSesion.navegarServicioMovil('delivery');
    sinSesion.navegarServicioMovil('ayuda');
    expect(sinSesion.viendoTableroDelivery()).toBe(false);
    expect(sinSesion.viendoAyuda()).toBe(false);
    expect(sinSesion.cargar).not.toHaveBeenCalled();
  });
});

describe('Cierre de sesión de Servicio', () => {
  const preparar = (principal: boolean) => {
    const sesion = { session_id: principal ? 'principal-7' : 'pin-7', token: principal ? undefined : 'pin', principal };
    const respuesta = new Subject();
    const componente = Object.assign(Object.create(ServicioHome.prototype), {
      sesionSeleccionada: signal(sesion), sesiones: signal([sesion]), confirmarCierre: signal(true),
      procesando: signal(null), menuUsuarioAbierto: signal(false),
      servicio: { cerrarSesion: vi.fn(() => respuesta) },
      auth: { logout: vi.fn(() => of(null)), salirSoloDeEsteDispositivo: vi.fn() },
      toastr: { error: vi.fn() },
      detenerActividadAutomatica: vi.fn(), limpiarTablero: vi.fn(),
      activarTiempoReal: vi.fn(), quitarSesionLocal: vi.fn(), cargar: vi.fn(),
    });
    return { componente, respuesta };
  };

  it('confirma la liberación antes de cerrar la cuenta y bloquea acciones repetidas', () => {
    const { componente, respuesta } = preparar(true);
    componente.cerrarYLiberar();
    componente.cerrarYLiberar();
    componente.salirSoloDeEsteDispositivo();

    expect(componente.servicio.cerrarSesion).toHaveBeenCalledExactlyOnceWith(undefined, true);
    expect(componente.confirmarCierre()).toBe(true);
    expect(componente.auth.logout).not.toHaveBeenCalled();
    expect(componente.auth.salirSoloDeEsteDispositivo).not.toHaveBeenCalled();

    respuesta.next({});
    expect(componente.auth.logout).toHaveBeenCalledOnce();
    expect(componente.sesionSeleccionada()).toBeNull();
  });

  it('conserva la sesión y permite reintentar si el servidor no confirma la liberación', () => {
    const { componente, respuesta } = preparar(true);
    componente.cerrarYLiberar();
    respuesta.error({ status: 0 });

    expect(componente.auth.logout).not.toHaveBeenCalled();
    expect(componente.sesionSeleccionada()).not.toBeNull();
    expect(componente.confirmarCierre()).toBe(true);
    expect(componente.procesando()).toBeNull();
  });

  it('conserva la cuenta de despacho al cerrar una sesión de mesero por PIN', () => {
    const { componente, respuesta } = preparar(false);
    componente.cerrarYLiberar();
    respuesta.next({});

    expect(componente.servicio.cerrarSesion).toHaveBeenCalledExactlyOnceWith('pin', true);
    expect(componente.quitarSesionLocal).toHaveBeenCalledWith('pin-7');
    expect(componente.auth.logout).not.toHaveBeenCalled();
  });
});
