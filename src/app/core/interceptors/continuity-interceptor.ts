import { inject } from '@angular/core';
import { HttpErrorResponse, HttpInterceptorFn, HttpResponse } from '@angular/common/http';
import { catchError, of, tap, throwError, timeout } from 'rxjs';
import { ConnectionState, connectivityFailure } from '../services/connection-state';
import { environment } from '../../../environments/environment';

export const continuityInterceptor: HttpInterceptorFn = (req, next) => {
  const state = inject(ConnectionState);
  if (!req.url.startsWith(environment.apiUrl + '/')) return next(req);
  const path = req.url.split('?')[0].slice(environment.apiUrl.length);
  const snapshot = req.method === 'GET' && (/^\/(me|dashboard|servicio\/fichas|kds\/pedidos|pos\/ordenes-resumen|ordenes(?:\/\d+)?)$/.test(path));
  const credential = req.headers.get('Authorization') || '';
  const cached = () => snapshot ? state.recall(req.urlWithParams, credential) : undefined;
  // Nunca simular el éxito de una entrega, un cobro o una modificación.
  if (state.unavailable() && !['GET','HEAD','OPTIONS'].includes(req.method)
      && !req.headers.has('X-Offline-Queue') && !/\/(login|logout|acceso-rapido)/.test(path)) {
    return throwError(() => new HttpErrorResponse({ status: 0, error: { message: 'Sin conexión. El cambio no se ha guardado.' }, url: req.url }));
  }
  if (state.unavailable() && !state.restored()) {
    const body = cached();
    if (body !== undefined) return of(new HttpResponse({ body, status: 200, url: req.url }));
    // El sondeo centralizado comprueba la recuperación; evita consultas periódicas fallidas.
    // Estos catálogos ya tienen respaldo en el service worker del POS.
    const catalog = /^\/(categorias|productos|clientes|mesas|cajas\/actual|payment-methods)(\/|$)/.test(path);
    if (req.method === 'GET' && !catalog) return throwError(() => new HttpErrorResponse({ status: 0, url: req.url }));
  }
  const response = req.method === 'GET'
    ? next(req).pipe(timeout({ each: 12000 }), catchError(error => throwError(() =>
        error?.name === 'TimeoutError' ? new HttpErrorResponse({ status: 408, url: req.url }) : error)))
    : next(req);
  return response.pipe(
    tap(event => {
      if (event instanceof HttpResponse) {
        if (snapshot) state.remember(req.urlWithParams, credential, event.body);
        const operationalBoard = /^\/(servicio|cocina|pos)(\/|$)/.test(location.pathname);
        if (req.method === 'GET' && path !== '/me' && (snapshot || (!operationalBoard && state.restored()))) state.fresh();
      }
    }),
    catchError(error => {
      if (connectivityFailure(error)) {
        state.fail(credential);
        const body = cached();
        if (body !== undefined) return of(new HttpResponse({ body, status: 200, url: req.url }));
      } else if (error.status === 401 || error.status === 403) {
        // Una denegación real nunca usa la copia de datos guardada.
        state.clear();
      }
      return throwError(() => error);
    })
  );
};
