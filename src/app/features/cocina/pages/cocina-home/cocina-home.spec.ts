import { vi } from 'vitest';
import { computed, signal } from '@angular/core';
import { of, Subject } from 'rxjs';
import { CocinaHome, compararLlegadaKds, conservarPosicionesSalida, construirColaAsistenteKds, fusionarPedidosKds } from './cocina-home';

describe('Asistente de Cocina y Parrilla', () => {
  const orden = (id: number, fecha: string, estado = 'pendiente', extra: any = {}) => ({
    id, numero_orden: id, created_at: fecha, fecha_orden: fecha, estado: 'preparando', tipo_orden: 'dine-in',
    detalles: [{ id: id * 10, cantidad: 1, estado_cocina: estado, bloqueado: false, producto: { id, nombre: `Pescado ${id}` } }],
    ...extra,
  }) as any;

  it('recomienda primero la preorden activada y conserva tres tareas siguientes', () => {
    const normalAntigua = orden(1, '2026-09-25T11:00:00');
    const normalNueva = orden(2, '2026-09-25T11:10:00');
    const preorden = orden(3, '2026-09-25T11:20:00', 'pendiente', { tipo_flujo: 'preorden', estado_preorden: 'activada' });
    const cola = construirColaAsistenteKds([normalNueva, normalAntigua, preorden], new Date('2026-09-25T11:30:00').getTime());
    expect(cola.map(tarea => tarea.orden.id)).toEqual([3, 1, 2]);
    expect(cola[0].motivo).toContain('Preorden activada');
  });

  it('omite productos terminados y conserva fichas bloqueadas en la cola prevista', () => {
    const terminada = orden(1, '2026-09-25T11:00:00', 'servido');
    const bloqueada = orden(2, '2026-09-25T11:01:00');
    bloqueada.detalles[0].bloqueado = true;
    const activa = orden(3, '2026-09-25T11:02:00');
    const cola = construirColaAsistenteKds([terminada, bloqueada, activa]);
    expect(cola.map(tarea => tarea.orden.id)).toEqual([2, 3]);
    expect(cola[0].tipo).toBe('espera_estacion');
  });

  it('no mueve ni selecciona toda la ficha solo por contener una sopa', () => {
    const antigua = orden(1, '2026-09-25T11:00:00');
    const sopa = orden(2, '2026-09-25T11:20:00');
    sopa.detalles[0].producto = { id: 2, nombre: 'Sopa de pollo', categoria: { id: 4, nombre: 'Sopas' } };
    const cola = construirColaAsistenteKds([antigua, sopa], new Date('2026-09-25T11:30:00').getTime());
    expect(cola.map(tarea => tarea.orden.id)).toEqual([1]);
    expect([antigua, sopa].sort(compararLlegadaKds).map(item => item.id)).toEqual([1, 2]);
  });

  it('mantiene las subcategorias locales de bebidas fuera de la prioridad de ficha', () => {
    const gaseosa = orden(1, '2026-09-25T11:00:00');
    gaseosa.detalles[0].producto = { id: 1, nombre: 'Coca Cola', categoria: { id: 2, nombre: 'Gaseosas' } };
    expect(construirColaAsistenteKds([gaseosa], new Date('2026-09-25T11:01:00').getTime())).toEqual([]);
  });

  it('no aumenta la prioridad parcial al terminar una sopa o bebida', () => {
    const pedido = orden(1, '2026-09-25T11:20:00');
    pedido.detalles.push({
      id: 12,
      cantidad: 1,
      estado_cocina: 'servido',
      bloqueado: false,
      producto: { id: 2, nombre: 'Sopa de maní', categoria: { id: 4, nombre: 'Sopas' } },
    });

    const tarea = construirColaAsistenteKds([pedido], new Date('2026-09-25T11:30:00').getTime())[0];

    expect(tarea.tipo).toBe('espera');
    expect(tarea.puntaje).toBe(20);
  });

  it('coloca arriba el delivery programado cuando se activa tres minutos antes', () => {
    const normal = orden(1, '2026-09-25T11:00:00');
    const delivery = orden(2, '2026-09-25T11:20:00', 'pendiente', {
      tipo_orden: 'delivery', tipo_flujo: 'preorden', estado_preorden: 'activada',
      fecha_programada: '2026-09-25T11:23:00', preorden_activada_en: '2026-09-25T11:20:00',
    });
    expect([normal, delivery].sort(compararLlegadaKds).map(item => item.id)).toEqual([2, 1]);
  });

  it('mantiene al final las preordenes de mesa y para llevar mientras esperan al cliente', () => {
    const normal = orden(1, '2026-09-25T11:20:00');
    const mesa = orden(2, '2026-09-25T10:00:00', 'pendiente', {
      tipo_orden: 'dine-in', tipo_flujo: 'preorden', estado_preorden: 'programada',
      fecha_programada: '2026-09-25T10:30:00', preorden_temprana: true,
    });
    const llevar = orden(3, '2026-09-25T10:01:00', 'pendiente', {
      tipo_orden: 'to-go', tipo_flujo: 'preorden', estado_preorden: 'programada',
      fecha_programada: '2026-09-25T10:31:00', preorden_temprana: true,
    });

    expect([mesa, llevar, normal].sort(compararLlegadaKds).map(item => item.id)).toEqual([1, 2, 3]);
  });

  it('sube la preorden de mesa o para llevar despues de confirmar que llego', () => {
    const normal = orden(1, '2026-09-25T11:00:00');
    const llegada = orden(2, '2026-09-25T11:20:00', 'pendiente', {
      tipo_orden: 'to-go', tipo_flujo: 'preorden', estado_preorden: 'activada',
      fecha_programada: '2026-09-25T11:15:00', preorden_activada_en: '2026-09-25T11:20:00',
    });

    expect([normal, llegada].sort(compararLlegadaKds).map(item => item.id)).toEqual([2, 1]);
  });

  it('resalta la ficha desde que Parrilla libera una guarnición hasta que Cocina la sirve', () => {
    const component = Object.create(CocinaHome.prototype) as CocinaHome;
    Object.assign(component, {
      estacionActual: () => ({ id: 1, codigo: 'COCINA' }),
      verServidos: () => false,
    });
    const ficha = orden(12, '2026-09-25T11:00:00');
    const pescado = ficha.detalles[0];
    pescado.bloqueado = true;
    ficha.detalles.push({ ...pescado, id: pescado.id + 1 });

    expect(component.requiereAtencionDeCocina(ficha)).toBe(false);
    pescado.bloqueado = false;
    pescado.listo_para_atender = true;
    expect(component.requiereAtencionDeCocina(ficha)).toBe(true);
    pescado.estado_cocina = 'servido';
    expect(component.requiereAtencionDeCocina(ficha)).toBe(false);
  });

  it('mantiene la ficha en la cola prevista mientras espera Parrilla', () => {
    const mixta = orden(1, '2026-09-25T11:00:00');
    mixta.detalles = [
      { id: 11, cantidad: 1, estado_cocina: 'pendiente', bloqueado: false, producto: { id: 1, nombre: 'Pollo', categoria: { id: 1, nombre: 'Pollos' } } },
      { id: 12, cantidad: 1, estado_cocina: 'pendiente', bloqueado: true, producto: { id: 2, nombre: 'Pescado', categoria: { id: 2, nombre: 'Pescados' } } },
    ];
    expect(construirColaAsistenteKds([mixta])[0].tipo).toBe('espera_estacion');
    mixta.detalles[1].bloqueado = false;
    mixta.detalles[1].listo_para_atender = true;
    expect(construirColaAsistenteKds([mixta])[0].tipo).toBe('dependencia');
  });
});

describe('Sincronización del monitor de Cocina', () => {
  it('agrupa en Parrilla el mismo producto aunque cambien combinaciones de guarniciones', () => {
    const component = Object.create(CocinaHome.prototype) as any;
    component.estacionActual = () => ({ id: 2, codigo: 'PARRILLA' });
    component.verServidos = () => false;
    const base = {
      estado_cocina: 'pendiente', bloqueado: false, cantidad: 1, precio_unitario: 50,
      incluye_producto: true, producto: { id: 7, nombre: 'Pescado grande', categoria: { id: 3, nombre: 'Pescados' } },
      opciones: [], combinacion_ajustes: [], combinacion_resumen: null,
    };
    const orden = { detalles: [
      { ...base, id: 11, cantidad: 1, combinacion_nombre: 'Normal' },
      { ...base, id: 12, cantidad: 3, combinacion_nombre: 'Alternativa' },
    ] };

    const grupos = component.gruposPorCategoria(orden)[0].grupos;

    expect(grupos).toHaveLength(1);
    expect(grupos[0].cantidad).toBe(4);
  });

  it('mantiene separados en Parrilla los productos con modificadores propios distintos', () => {
    const component = Object.create(CocinaHome.prototype) as any;
    component.estacionActual = () => ({ id: 2, codigo: 'PARRILLA' });
    component.verServidos = () => false;
    const detalle = (id: number, opcionId: number, nombre: string) => ({
      id, estado_cocina: 'pendiente', bloqueado: false, cantidad: 1, precio_unitario: 50,
      incluye_producto: true, producto: { id: 7, nombre: 'Pescado grande', categoria: { id: 3, nombre: 'Pescados' } },
      combinacion_nombre: 'Normal', combinacion_ajustes: [], combinacion_resumen: null,
      opciones: [{ modificador_opcion: { id: opcionId, nombre, modificador: { id: 9, nombre: 'Término', estacion_id: 2 } } }],
    });
    const orden = { detalles: [detalle(11, 31, 'Normal'), detalle(12, 32, 'Bien cocido')] };

    const grupos = component.gruposPorCategoria(orden)[0].grupos;

    expect(grupos).toHaveLength(2);
  });

  it('muestra las presas de una combinación junto al resumen de guarniciones en Cocina', () => {
    const component = Object.create(CocinaHome.prototype) as any;
    component.estacionActual = () => ({ id: 1, codigo: 'COCINA' });
    component.verServidos = () => false;
    const modificador = (id: number, nombre: string, grupo: string) => ({
      modificador_opcion: { id, nombre, modificador: { id: id + 100, nombre: grupo, estacion_id: 1 } },
    });
    const orden = { detalles: [{
      id: 21, estado_cocina: 'pendiente', bloqueado: false, cantidad: 1, precio_unitario: 28,
      incluye_producto: true, producto: { id: 8, nombre: 'Pollo doble presa', categoria: { id: 4, nombre: 'Pollos' } },
      combinacion_nombre: 'Normal', combinacion_resumen: 'Papas fritas y Arroz batido', combinacion_ajustes: [],
      opciones: [
        modificador(31, 'Papas fritas', 'Guarniciones'),
        modificador(32, 'Arroz batido', 'Guarniciones'),
        modificador(41, 'Entre pierna', 'Presas'),
        modificador(41, 'Entre pierna', 'Presas'),
      ],
    }] };

    const grupo = component.gruposPorCategoria(orden)[0].grupos[0];

    expect(component.opcionesAdicionalesCombinacion(grupo)).toEqual([
      { nombre: 'Entre pierna ×2', color_fondo: undefined },
    ]);
  });

  it('no repite las presas cuando la combinación conserva su presentación normal', () => {
    const component = Object.create(CocinaHome.prototype) as any;
    component.normalizar = (valor: string) => valor.toLocaleLowerCase();
    const grupo = {
      combinacionNombre: 'Normal',
      combinacionResumen: null,
      combinacionAjustes: [{ nombre: 'Entre pierna' }, { nombre: 'Pierna' }],
      opciones: [
        { nombre: 'Entre pierna', modificador: 'Presas' },
        { nombre: 'Pierna', modificador: 'Presas' },
      ],
    };

    expect(component.opcionesAdicionalesCombinacion(grupo)).toEqual([]);
  });

  it('anima solo la mitad correspondiente de un pedido mixto', () => {
    const component = Object.create(CocinaHome.prototype) as CocinaHome;
    const mesa = { id: 5, ficha_clave: '5-mesa', destino_entrega: 'mesa' } as any;
    const llevar = { id: 5, ficha_clave: '5-llevar', destino_entrega: 'llevar' } as any;
    component.ordenesSaliendo = signal([mesa]);
    component.idsOrdenesSaliendo = computed(() => new Set(component.ordenesSaliendo().map(orden => component.claveOrden(orden))));

    expect(component.idsOrdenesSaliendo().has(component.claveOrden(mesa))).toBe(true);
    expect(component.idsOrdenesSaliendo().has(component.claveOrden(llevar))).toBe(false);
  });

  it('conserva el identificador visible al actualizar una ficha adicional por pedido', () => {
    const component = Object.create(CocinaHome.prototype) as CocinaHome;
    const original = { id: 9, numero_orden: 1, ficha_clave: '9-mesa', detalles: [] } as any;
    const mesa = { ...original, sufijo_ficha: 'A' };
    const llevar = { ...original, ficha_clave: '9-llevar', sufijo_ficha: 'B' };

    expect(component.numeroVisualFicha(original)).toBe('#1');
    expect(fusionarPedidosKds([original], [mesa, llevar], [9])
      .map(ficha => component.numeroVisualFicha(ficha))).toEqual(['#1-A', '#1-B']);
    expect(fusionarPedidosKds([original], [llevar], [9])
      .map(ficha => component.numeroVisualFicha(ficha))).toEqual(['#1-B']);
  });

  it('Espacio completa en Cocina también su trabajo bloqueado por Parrilla', () => {
    const component = Object.create(CocinaHome.prototype) as any;
    const pendiente = { id: 11, estado_cocina: 'pendiente', bloqueado: false };
    const bloqueado = { id: 12, estado_cocina: 'pendiente', bloqueado: true };
    const orden = { id: 1, estado: 'preparando', detalles: [pendiente, bloqueado] };
    component.estacionActual = () => ({ id: 1, codigo: 'COCINA' });
    component.esPreordenProgramada = () => false;
    component.estaDetalleActualizando = () => false;
    component.marcarServidosMasivo = vi.fn();

    component.completarFichaConTeclado(orden);

    expect(component.marcarServidosMasivo).toHaveBeenCalledWith(
      orden,
      [pendiente, bloqueado],
      true,
      'teclado:1',
      true,
    );
  });

  it('Espacio en Parrilla continúa ignorando productos bloqueados', () => {
    const component = Object.create(CocinaHome.prototype) as any;
    const pendiente = { id: 11, estado_cocina: 'pendiente', bloqueado: false };
    const bloqueado = { id: 12, estado_cocina: 'pendiente', bloqueado: true };
    const orden = { id: 1, estado: 'preparando', detalles: [pendiente, bloqueado] };
    component.estacionActual = () => ({ id: 2, codigo: 'PARRILLA' });
    component.esPreordenProgramada = () => false;
    component.estaDetalleActualizando = () => false;
    component.marcarServido = vi.fn();

    component.completarFichaConTeclado(orden);

    expect(component.marcarServido).toHaveBeenCalledOnce();
    expect(component.marcarServido).toHaveBeenCalledWith(pendiente, true, true);
  });

  it('un único producto bloqueado se completa solo en la estación Cocina', () => {
    const component = Object.create(CocinaHome.prototype) as any;
    const bloqueado = { id: 12, estado_cocina: 'pendiente', bloqueado: true };
    const orden = { id: 1, estado: 'preparando', detalles: [bloqueado] };
    component.soloLecturaCocina = () => true;
    component.estacionActual = () => ({ id: 1, codigo: 'COCINA' });
    component.estaDetalleActualizando = () => false;
    component.ordenes = signal([orden]);
    component.actualizacionesLocales = new Map();
    component.prepararSalidaOrden = vi.fn();
    component.establecerEstadoDetalleLocal = vi.fn();
    component.marcarDetallesActualizando = vi.fn();
    component.cocinaService = { actualizarEstadoDetalle: vi.fn(() => of({ orden_estado: 'preparando' })) };
    component.toastr = { warning: vi.fn() };

    component.marcarServido(bloqueado, true, true);

    expect(component.cocinaService.actualizarEstadoDetalle).toHaveBeenCalledWith(12, 1, 'servido');
  });

  it('Cocina puede desmarcar su pescado servido aunque siga bloqueado por Parrilla', () => {
    const component = Object.create(CocinaHome.prototype) as any;
    const pescado = { id: 12, estado_cocina: 'servido', bloqueado: true };
    const orden = { id: 1, estado: 'preparando', detalles: [pescado] };
    component.soloLecturaCocina = () => false;
    component.estacionActual = () => ({ id: 1, codigo: 'COCINA' });
    component.estaDetalleActualizando = () => false;
    component.ordenes = signal([orden]);
    component.actualizacionesLocales = new Map();
    component.prepararSalidaOrden = vi.fn();
    component.establecerEstadoDetalleLocal = vi.fn();
    component.marcarDetallesActualizando = vi.fn();
    component.cocinaService = { actualizarEstadoDetalle: vi.fn(() => of({ orden_estado: 'preparando' })) };
    component.toastr = { warning: vi.fn() };

    component.marcarServido(pescado, false);

    expect(component.cocinaService.actualizarEstadoDetalle).toHaveBeenCalledWith(12, 1, 'pendiente');
  });

  it('Espacio completa primero solo la sopa y deja pendiente el resto de Cocina', () => {
    const component = Object.create(CocinaHome.prototype) as any;
    const pescadoBloqueado = {
      id: 11,
      estado_cocina: 'pendiente',
      bloqueado: true,
      producto: { nombre: 'Pescado desespinado', categoria: { nombre: 'Pescados' } },
    };
    const sopa = {
      id: 12,
      estado_cocina: 'pendiente',
      bloqueado: false,
      producto: { nombre: 'Sopa de maní', categoria: { nombre: 'Sopas' } },
    };
    const orden = { id: 1, estado: 'preparando', detalles: [pescadoBloqueado, sopa] };
    component.estacionActual = () => ({ id: 1, codigo: 'COCINA' });
    component.esPreordenProgramada = () => false;
    component.estaDetalleActualizando = () => false;
    component.marcarServido = vi.fn();

    component.completarFichaConTeclado(orden);

    expect(component.marcarServido).toHaveBeenCalledOnce();
    expect(component.marcarServido).toHaveBeenCalledWith(sopa, true, true);
  });

  it('en Cocina exige elegir con clic y mantener Espacio durante 600 ms', () => {
    vi.useFakeTimers();
    try {
      const component = Object.create(CocinaHome.prototype) as any;
      const orden = { id: 1, estado: 'preparando', detalles: [{ id: 11 }] };
      component.document = { querySelector: () => null };
      component.objetivoTeclado = () => orden;
      component.objetivoConfirmacionRapidaId = signal(null);
      component.progresoConfirmacionRapida = signal(0);
      component.objetivoSeleccionadoId = signal(null);
      component.isLoading = () => false;
      component.verServidos = () => false;
      component.operacionMasivaActualizando = () => null;
      component.duracionConfirmacionRapidaMs = 600;
      component.espacioPresionado = false;
      component.detallesMarcablesConTeclado = () => orden.detalles;
      component.ordenes = () => [orden];
      component.completarFichaConTeclado = vi.fn();
      component.estacionActual = () => ({ codigo: 'COCINA' });
      const evento = (tagName: string, repeat = false) => ({
        target: { tagName, isContentEditable: false }, repeat,
        code: 'Space', key: ' ',
        altKey: false, ctrlKey: false, metaKey: false, shiftKey: false,
        preventDefault: vi.fn(),
      }) as any;

      component.completarConBarraEspaciadora(evento('INPUT'));
      component.completarConBarraEspaciadora(evento('BODY'));
      expect(component.objetivoConfirmacionRapidaId()).toBeNull();
      component.seleccionarObjetivoDesdeTarjeta(orden, { target: null } as unknown as Event);
      component.completarConBarraEspaciadora(evento('INPUT'));
      expect(component.objetivoConfirmacionRapidaId()).toBeNull();
      component.completarConBarraEspaciadora(evento('BODY'));
      expect(component.objetivoConfirmacionRapidaId()).toBe('1');
      vi.advanceTimersByTime(300);
      expect(component.completarFichaConTeclado).not.toHaveBeenCalled();
      component.soltarBarraEspaciadora(evento('BODY'));
      vi.advanceTimersByTime(400);
      expect(component.completarFichaConTeclado).not.toHaveBeenCalled();
      expect(component.objetivoConfirmacionRapidaId()).toBeNull();

      component.completarConBarraEspaciadora(evento('BODY'));
      component.completarConBarraEspaciadora(evento('BODY', true));
      vi.advanceTimersByTime(620);
      expect(component.completarFichaConTeclado).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });

  it('permite mantener el botón de Parrilla de nuevo sin espera artificial', () => {
    vi.useFakeTimers();
    try {
      const component = Object.create(CocinaHome.prototype) as any;
      const orden = { id: 7, estado: 'preparando', detalles: [{ id: 71 }] };
      component.objetivoConfirmacionRapidaId = signal(null);
      component.progresoConfirmacionRapida = signal(0);
      component.objetivoSeleccionadoId = signal(null);
      component.isLoading = () => false;
      component.verServidos = () => false;
      component.operacionMasivaActualizando = () => null;
      component.estacionActual = () => ({ codigo: 'PARRILLA' });
      component.duracionConfirmacionRapidaMs = 600;
      component.detallesMarcablesConTeclado = () => orden.detalles;
      component.ordenes = () => [orden];
      component.completarFichaConTeclado = vi.fn();

      component.iniciarConfirmacionRapida(orden);
      vi.advanceTimersByTime(620);
      component.iniciarConfirmacionRapida(orden);
      vi.advanceTimersByTime(620);

      expect(component.completarFichaConTeclado).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });

  it('selecciona una tarjeta completa sin interceptar sus controles internos', () => {
    const component = Object.create(CocinaHome.prototype) as any;
    const orden = { id: 9 };
    component.objetivoSeleccionadoId = signal(null);
    component.puedeSeleccionarObjetivo = () => true;
    component.cancelarConfirmacionRapida = vi.fn();
    const evento = (controlInterno: boolean) => ({
      target: { closest: () => controlInterno ? {} : null },
    }) as any;

    component.seleccionarObjetivoDesdeTarjeta(orden, evento(true));
    expect(component.objetivoSeleccionadoId()).toBeNull();
    component.seleccionarObjetivoDesdeTarjeta(orden, evento(false));
    expect(component.objetivoSeleccionadoId()).toBe('9');
    component.seleccionarObjetivoDesdeTarjeta(orden, evento(false));
    expect(component.objetivoSeleccionadoId()).toBeNull();
    component.seleccionarObjetivoDesdeTarjeta({ id: 10 }, evento(false));
    expect(component.objetivoSeleccionadoId()).toBe('10');
  });

  it('mueve el objetivo con las flechas hacia la tarjeta visible más cercana', () => {
    const component = Object.create(CocinaHome.prototype) as any;
    const ordenes = [
      { id: 1, estado: 'preparando', detalles: [{ id: 11 }] },
      { id: 2, estado: 'preparando', detalles: [{ id: 21 }] },
      { id: 3, estado: 'preparando', detalles: [{ id: 31 }] },
    ];
    const tarjeta = (clave: string, left: number, top: number) => ({
      dataset: { orderKey: clave },
      getBoundingClientRect: () => ({ left, top, width: 200, height: 180 }),
      scrollIntoView: vi.fn(),
    });
    const tarjetas = [tarjeta('1', 0, 0), tarjeta('2', 240, 0), tarjeta('3', 0, 220)];
    component.document = { querySelector: () => null };
    component.elementRef = { nativeElement: { querySelectorAll: () => tarjetas } };
    component.objetivoSeleccionadoId = signal('1');
    component.objetivoTeclado = () => ordenes.find(orden => String(orden.id) === component.objetivoSeleccionadoId());
    component.ordenesTablero = () => ordenes;
    component.puedeSeleccionarObjetivo = () => true;
    component.isLoading = () => false;
    component.verServidos = () => false;
    component.cancelarConfirmacionRapida = vi.fn();
    const evento = (key: string) => ({
      key,
      target: { tagName: 'BODY', isContentEditable: false },
      altKey: false, ctrlKey: false, metaKey: false, shiftKey: false,
      preventDefault: vi.fn(),
    }) as any;

    component.navegarEntreFichas(evento('ArrowRight'));
    expect(component.objetivoSeleccionadoId()).toBe('2');
    expect(tarjetas[1].scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center', inline: 'center' });

    component.objetivoSeleccionadoId.set('1');
    component.navegarEntreFichas(evento('ArrowDown'));
    expect(component.objetivoSeleccionadoId()).toBe('3');
  });

  it('abre y cierra el conteo grande cuando existe producción pendiente', () => {
    const component = Object.create(CocinaHome.prototype) as any;
    component.resumenProduccionAbierto = signal(false);
    component.tieneProduccionPendiente = () => true;

    component.abrirResumenProduccion();
    expect(component.resumenProduccionAbierto()).toBe(true);

    component.cerrarResumenProduccion();
    expect(component.resumenProduccionAbierto()).toBe(false);
  });

  it('mantiene cada aviso de pescado hasta aceptar y respeta el orden de llegada', () => {
    vi.useFakeTimers();
    try {
      const component = Object.create(CocinaHome.prototype) as any;
      component.colaAlertasParrilla = [];
      component.alertaParrillaActual = signal(null);
      component.document = { visibilityState: 'visible' };
      const orden = (id: number, nombre: string, cantidad: number, precio: number) => ({
        id,
        detalles: [{
          cantidad,
          precio_unitario: precio,
          incluye_producto: true,
          producto: { id, nombre, categoria: { id: 1, nombre: 'Pescados' } },
        }],
      });

      expect(component.encolarAlertaParrilla(orden(1, 'Pescado grande', 2, 50))).toBe(true);
      expect(component.encolarAlertaParrilla(orden(2, 'Pescado mediano', 3, 45))).toBe(true);
      expect(component.alertaParrillaActual().productos).toEqual([{ nombre: 'Pescado grande', cantidad: 2, precio: 50, nota: '', opciones: [] }]);

      vi.advanceTimersByTime(5 * 60 * 1000);
      expect(component.alertaParrillaActual().ordenId).toBe(1);
      component.aceptarAlertaParrilla();
      expect(component.alertaParrillaActual().productos).toEqual([{ nombre: 'Pescado mediano', cantidad: 3, precio: 45, nota: '', opciones: [] }]);

      component.aceptarAlertaParrilla();
      expect(component.alertaParrillaActual()).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it('incluye comentario general, notas y opciones de Parrilla sin mezclar preparaciones diferentes', () => {
    const component = Object.create(CocinaHome.prototype) as any;
    component.colaAlertasParrilla = [];
    component.alertaParrillaActual = signal(null);
    const detalle = (nota: string, opcion: string, cantidad = 1) => ({
      cantidad, precio_unitario: 50, incluye_producto: true, nota,
      producto: { id: 1, nombre: 'Pescado grande' },
      opciones: [{ modificador_opcion: { nombre: opcion } }],
    });
    component.encolarAlertaParrilla({ id: 8, numero_orden: 34, observaciones: ' SIN SAL ', detalles: [
      detalle('BIEN COCIDO', 'ABIERTO'), detalle('BIEN COCIDO', 'ABIERTO', 2),
      detalle('POCO COCIDO', 'ABIERTO'), detalle('BIEN COCIDO', 'ENTERO'),
    ] });
    const alerta = component.alertaParrillaActual();
    expect(alerta.numeroOrden).toBe(34);
    expect(alerta.observaciones).toBe('SIN SAL');
    expect(alerta.productos).toEqual([
      { nombre: 'Pescado grande', cantidad: 3, precio: 50, nota: 'BIEN COCIDO', opciones: ['ABIERTO'] },
      { nombre: 'Pescado grande', cantidad: 1, precio: 50, nota: 'POCO COCIDO', opciones: ['ABIERTO'] },
      { nombre: 'Pescado grande', cantidad: 1, precio: 50, nota: 'BIEN COCIDO', opciones: ['ENTERO'] },
    ]);
  });

  it('muestra una sola alerta de coccion al entrar en ventana, vencer la hora y confirmar llegada', () => {
    const component = Object.create(CocinaHome.prototype) as any;
    component.preordenesAlertadas = new Set();
    component.ordenesAlertadas = new Set();
    component.estacionActual = () => ({ id: 2, codigo: 'PARRILLA', nombre: 'Parrilla' });
    component.encolarAlertaParrilla = vi.fn(() => true);
    component.reproducirTono = vi.fn();
    component.reproducirAlertaPreorden = vi.fn();
    component.guardarAlertasPreordenMostradas = vi.fn();
    component.toastr = { warning: vi.fn(), info: vi.fn() };
    const detalle = (id: number, nombre: string) => ({
      id, cantidad: 1, precio_unitario: 45, incluye_producto: true,
      producto: { id, nombre, categoria: { id: 1, nombre: 'Pescados' } },
    });
    const base = {
      id: 65, numero_orden: 65, created_at: '2026-10-18T10:00:00',
      fecha_programada: '2026-10-18T12:00:00', tipo_flujo: 'preorden',
      estado_preorden: 'programada', tipo_orden: 'dine-in', cliente: { nombre: 'Prueba' },
    } as any;

    component.avisarPreordenesTempranas([
      { ...base, ficha_clave: '65-mesa', preorden_temprana: true, preorden_cliente_no_llego: false, detalles: [detalle(1, 'Pescado mediano')] },
      { ...base, ficha_clave: '65-llevar', preorden_temprana: true, preorden_cliente_no_llego: false, detalles: [detalle(2, 'Pescado grande')] },
    ]);
    expect(component.encolarAlertaParrilla).toHaveBeenCalledTimes(1);
    expect(component.encolarAlertaParrilla.mock.calls[0][0].detalles).toHaveLength(2);
    expect(component.reproducirTono).not.toHaveBeenCalled();
    expect(component.reproducirAlertaPreorden).not.toHaveBeenCalled();

    component.avisarPreordenesTempranas([
      { ...base, preorden_temprana: true, preorden_cliente_no_llego: true, detalles: [detalle(1, 'Pescado mediano')] },
    ]);
    component.avisarNuevaOrden([
      { ...base, estado_preorden: 'activada', preorden_temprana: false, detalles: [detalle(1, 'Pescado mediano')] },
    ], 65, component.estacionActual());

    expect(component.encolarAlertaParrilla).toHaveBeenCalledTimes(1);
    expect(component.ordenesAlertadas.has(65)).toBe(true);
    expect(component.reproducirTono).toHaveBeenCalledExactlyOnceWith([784, 1046, 1318, 1046], .32);
  });

  it('avisa una vez cuando el cliente llega antes de que exista alerta anticipada', () => {
    const component = Object.create(CocinaHome.prototype) as any;
    component.preordenesAlertadas = new Set();
    component.ordenesAlertadas = new Set();
    component.estacionActual = () => ({ id: 2, codigo: 'PARRILLA', nombre: 'Parrilla' });
    component.encolarAlertaParrilla = vi.fn(() => true);
    component.reproducirTono = vi.fn();
    component.guardarAlertasPreordenMostradas = vi.fn();
    component.toastr = { info: vi.fn() };
    const orden = {
      id: 66, numero_orden: 66, created_at: '2026-10-18T10:00:00',
      fecha_programada: '2026-10-18T13:00:00', tipo_flujo: 'preorden',
      estado_preorden: 'activada', tipo_orden: 'dine-in', detalles: [{
        id: 1, cantidad: 1, precio_unitario: 50, incluye_producto: true,
        producto: { id: 1, nombre: 'Pescado grande', categoria: { id: 1, nombre: 'Pescados' } },
      }],
    } as any;

    component.avisarNuevaOrden([orden], 66, component.estacionActual());
    component.avisarNuevaOrden([orden], 66, component.estacionActual());

    expect(component.encolarAlertaParrilla).toHaveBeenCalledTimes(1);
    expect(component.preordenesAlertadas.size).toBe(1);
    expect(component.reproducirTono).toHaveBeenCalledExactlyOnceWith([784, 1046, 1318, 1046], .32);
  });

  it.each([['PARRILLA', 0], ['COCINA', 1]])('anima la salida en %s y reproduce el tono %s veces', (codigo, llamadas) => {
    vi.useFakeTimers();
    try {
      const component = Object.create(CocinaHome.prototype) as any;
      const orden = { id: 12, detalles: [] };
      component.estacionActual = () => ({ codigo });
      component.idsOrdenesSaliendo = () => new Set();
      component.ordenesSaliendo = signal([]);
      component.tableroDuranteSalida = signal([]);
      component.temporizadoresSalida = new Set();
      component.reproducirTono = vi.fn();

      component.animarSalidaOrden(orden, [orden]);

      expect(component.ordenesSaliendo()).toEqual([orden]);
      expect(component.reproducirTono).toHaveBeenCalledTimes(llamadas);
      vi.advanceTimersByTime(440);
      expect(component.ordenesSaliendo()).toEqual([]);
    } finally { vi.useRealTimers(); }
  });

  it('acepta respuestas lentas sin acumular sondeos ni reabrir una ficha completada', () => {
    const component = Object.create(CocinaHome.prototype) as any;
    const consultasPendientes = [new Subject<any>(), new Subject<any>()];
    let consultas = 0;
    const salidas: number[] = [];
    const orden = { id: 12, detalles: [{ id: 421, estado_cocina: 'pendiente' }] };
    component.subscriptions = [];
    component.ordenes = signal([orden]);
    component.detallesActualizando = signal(new Set());
    component.ordenesVisibles = () => component.ordenes().filter((o: any) => o.detalles.some((d: any) => d.estado_cocina !== 'servido'));
    component.ordenesTablero = () => component.ordenesVisibles();
    component.verServidos = signal(false);
    component.isLoading = signal(false);
    component.fechaSeleccionada = signal('2026-09-20');
    component.estacionSolicitada = signal('cocina');
    component.estacionActual = signal(null);
    component.estacionId = signal(null);
    component.estacionesDisponibles = signal([]);
    component.stockPreparado = signal([]);
    component.vozParrillaHabilitada = signal(false);
    component.tableroVozActualizado = signal(false);
    component.preordenesProgramadas = signal([]);
    component.tieneCambiosRecientes = () => false;
    component.iniciarSesionKds = () => {};
    component.animarSalidaOrden = (o: any) => salidas.push(o.id);
    component.cocinaService = { obtenerPedidos: () => consultasPendientes[consultas++] };
    component.cargarPedidos(false);
    component.cargarPedidos(false);
    component.cargarPedidos(false);
    expect(consultas).toBe(1);
    const estacion = { id: 2, codigo: 'COCINA' };
    consultasPendientes[0].next({ estacion, ordenes: [{ ...orden, detalles: [{ id: 421, estado_cocina: 'servido' }] }] });
    consultasPendientes[0].complete();
    expect(component.ordenesVisibles()).toEqual([]);
    expect(salidas).toEqual([12]);
    component.ordenes.set([orden]);
    component.cargarPedidos(false);
    expect(consultas).toBe(2);
    component.marcarDetallesActualizando([421], true);
    component.establecerEstadoDetalleLocal(12, 421, 'servido');
    component.marcarDetallesActualizando([421], false);
    consultasPendientes[1].next({ estacion, ordenes: [orden] });
    expect(component.ordenesVisibles()).toEqual([]);
    expect(salidas).toEqual([12]);
  });
});

describe('Posicion de la ficha durante su desaparicion', () => {
  for (const id of [1, 2, 3]) {
    it(`mantiene en su sitio la ficha ${id} aunque cambie la prioridad`, () => {
      const anterior = [1, 2, 3].map(id => ({ id, detalles: [] })) as any[];
      const saliendo = anterior.filter(orden => orden.id === id);
      const nuevaPrioridad = anterior.filter(orden => orden.id !== id).reverse();
      expect(conservarPosicionesSalida(nuevaPrioridad, anterior, saliendo).map(orden => orden.id))
        .toEqual([1, 2, 3]);
      expect(conservarPosicionesSalida(nuevaPrioridad, anterior, saliendo)[id - 1]).toBe(saliendo[0]);
    });
  }
});

describe('Actualizaciones parciales del tablero', () => {
  const ficha = (id: number, extra = {}) => ({ id, created_at: `2026-09-21T10:00:0${id}`, detalles: [], ...extra }) as any;
  it('actualiza o elimina solo las fichas consultadas y conserva las demas', () => {
    const primera = ficha(1), segunda = ficha(2);
    expect(fusionarPedidosKds([primera, segunda], [], [1])).toEqual([segunda]);
    const nueva = ficha(1, { estado: 'listo' });
    expect(fusionarPedidosKds([primera, segunda], [nueva], [1])).toEqual([nueva, segunda]);
    expect(fusionarPedidosKds([primera, segunda], [nueva])).toEqual([nueva]);
  });
  it('sube la preorden activada y conserva al final la que espera llegada', () => {
    const normal = ficha(1), activada = ficha(2, { tipo_flujo: 'preorden', estado_preorden: 'activada', preorden_activada_en: '2026-09-21T10:00:02' });
    const anticipada = ficha(3, { tipo_flujo: 'preorden', estado_preorden: 'programada', preorden_temprana: true, fecha_programada: '2026-09-21T11:00:00' });
    expect(fusionarPedidosKds([normal, anticipada], [activada], [2]).map(o => o.id)).toEqual([2, 1, 3]);
  });
  it('agrupa avisos sin perder fichas ni cambios durante una consulta lenta', () => {
    vi.useFakeTimers();
    try {
      const component = Object.create(CocinaHome.prototype) as any;
      component.eventosPendientes = new Map();
      component.estacionActual = () => ({ id: 1 });
      component.cargarPedidos = vi.fn();
      component.cargaPedidosEnCurso = true;
      component.programarActualizacion({ id: 1, nueva: true, cambios: [] });
      component.programarActualizacion({ id: 2, cambios: [{ id: 20 }] });
      component.programarActualizacion({ id: 2, cambios: [{ id: 21 }] });
      vi.advanceTimersByTime(160);
      expect(component.cargarPedidos).not.toHaveBeenCalled();
      component.cargaPedidosEnCurso = false;
      vi.advanceTimersByTime(80);
      expect(component.cargarPedidos).toHaveBeenCalledTimes(1);
      const args = component.cargarPedidos.mock.calls[0];
      expect(args[5]).toEqual([1, 2]);
      expect(args[6][0].nueva).toBe(true);
      expect(args[6][1].cambios).toEqual([{ id: 20 }, { id: 21 }]);
      component.programarActualizacion({ id: 3, cambios: [] });
      component.programarActualizacion();
      vi.advanceTimersByTime(80);
      expect(component.cargarPedidos.mock.calls[1][5]).toBeUndefined();
    } finally { vi.useRealTimers(); }
  });
});

describe('Cancelaciones aceptadas en Cocina', () => {
  beforeEach(() => localStorage.clear());

  it('no vuelve a mostrar una cancelación aceptada al reconciliar el tablero', () => {
    const component = Object.create(CocinaHome.prototype) as any;
    component.claveCancelacionesAceptadas = 'tonito-kds-cancelaciones-aceptadas-v1';
    component.cancelacionesAceptadas = new Map();
    component.estacionActual = () => ({ id: 2, codigo: 'COCINA' });
    component.estacionId = () => 2;
    component.ordenes = signal([
      { id: 40, estado: 'cancelado', detalles: [] },
      { id: 41, estado: 'pendiente', detalles: [] },
    ]);

    component.aceptarCancelacion(40);

    expect(component.ordenes().map((orden: any) => orden.id)).toEqual([41]);
    expect(component.cancelacionFueAceptada({ id: 40, estado: 'cancelado' }, 2)).toBe(true);
    expect(component.cancelacionFueAceptada({ id: 40, estado: 'pendiente' }, 2)).toBe(false);
    expect(JSON.parse(localStorage.getItem(component.claveCancelacionesAceptadas) || '{}')['2:40']).toBeTypeOf('number');
  });

  it('conserva como compactas solo fichas terminadas en Parrilla sin entrega final', () => {
    const component = Object.create(CocinaHome.prototype) as any;
    component.estacionActual = signal({ codigo: 'PARRILLA' });
    const ficha = { id: 18, estado: 'listo', detalles: [{ estado_cocina: 'servido' }] } as any;
    expect(component.esFichaServidaParrilla(ficha)).toBe(true);
    expect(component.esFichaServidaParrilla({ ...ficha, estado: 'entregado' })).toBe(false);
    expect(component.esFichaServidaParrilla({ ...ficha, estado: 'cancelado' })).toBe(false);
    expect(component.esFichaServidaParrilla({ ...ficha, detalles: [] })).toBe(false);
    expect(component.esFichaServidaParrilla({ ...ficha, detalles: [...ficha.detalles, { estado_cocina: 'pendiente' }] })).toBe(false);
    component.estacionActual.set({ codigo: 'COCINA' });
    expect(component.esFichaServidaParrilla(ficha)).toBe(false);
  });

  it('las fichas servidas empiezan desplegadas y se pliegan por destino', () => {
    const component = Object.create(CocinaHome.prototype) as any;
    component.fichasServidasPlegadas = signal(new Set());
    const mesa = { id: 18, ficha_clave: '18:mesa' } as any;
    const llevar = { id: 18, ficha_clave: '18:llevar' } as any;

    expect(component.fichasServidasPlegadas().size).toBe(0);
    component.toggleFichaServida(mesa);
    expect(component.fichasServidasPlegadas().has('18:mesa')).toBe(true);
    expect(component.fichasServidasPlegadas().has('18:llevar')).toBe(false);
    component.toggleFichaServida(llevar);
    component.toggleFichaServida(mesa);
    expect([...component.fichasServidasPlegadas()]).toEqual(['18:llevar']);
  });

  it('conserva el precio unitario registrado para los productos servidos', () => {
    const component = Object.create(CocinaHome.prototype) as CocinaHome;
    const producto = { id: 5, nombre: 'Pescado grande', categoria: { id: 1, nombre: 'Pescados' } };
    const base = { estado_cocina: 'servido', cantidad: 1, producto, incluye_producto: true };
    const ficha = { detalles: [
      { ...base, id: 1, cantidad: 2, precio_unitario: '50.00' },
      { ...base, id: 2, precio_unitario: '45.00' },
    ] } as Parameters<CocinaHome['gruposCompletados']>[0];
    component.estacionActual = signal({ id: 2, codigo: 'PARRILLA', nombre: 'Parrilla' });

    expect(component.gruposCompletados(ficha).map(grupo => [grupo.cantidad, grupo.precioUnitario])).toEqual([[2, 50], [1, 45]]);
  });
});
