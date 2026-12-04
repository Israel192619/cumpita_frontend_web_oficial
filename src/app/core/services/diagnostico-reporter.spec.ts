import { detalleErrorInterfaz } from './diagnostico-reporter';

describe('detalleErrorInterfaz', () => {
  const toñito = 'https://tonitorestaurante.tech';

  it('clasifica el error y solo conserva referencias a bundles propios', () => {
    const error = new TypeError('Dato privado de ejemplo');
    error.stack = [
      'TypeError: Dato privado de ejemplo',
      '  at externo (https://example.com/chunk-ABCD1234.js:16:2)',
      '  at ruta (https://tonitorestaurante.tech/app/cliente-privado.js:23:8)',
      '  at pantalla (https://tonitorestaurante.tech/chunk-EFGH5678.js:23:41)',
    ].join('\n');

    expect(detalleErrorInterfaz(error, toñito, 'tv')).toEqual({
      clase: 'tipo', dispositivo: 'tv', referencia: 'chunk-EFGH5678.js:23:41',
    });
  });

  it('describe un fallo de carga sin guardar la URL ni sus parámetros', () => {
    const error = new TypeError('Failed to fetch dynamically imported module: https://tonitorestaurante.tech/chunk-EFGH5678.js?dato=privado');
    error.stack = 'TypeError: fallo\n  at recurso (https://tonitorestaurante.tech/chunk-EFGH5678.js?dato=privado:23:41)';

    expect(detalleErrorInterfaz(error, toñito, 'web')).toEqual({ clase: 'modulo', dispositivo: 'web' });
  });
});
