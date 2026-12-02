import { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, switchMap, throwError } from 'rxjs';
import { environment } from '../../../environments/environment';
import { TvSessionService } from '../services/tv-session-service';

export const tvSessionInterceptor: HttpInterceptorFn = (request, next) => {
  const tv = inject(TvSessionService);
  const scoped = request.headers.has('X-Service-Request') || request.headers.has('X-Service-Session') || request.headers.has('X-Service-Login');
  if (!tv.remembered || scoped || !request.url.startsWith(environment.apiUrl) || request.url.includes('/auth/tv/') || request.url.endsWith('/login')) return next(request);
  return next(request).pipe(catchError(error => {
    if (error.status !== 401) return throwError(() => error);
    return tv.refresh().pipe(
      catchError(() => throwError(() => error)),
      switchMap(response => next(request.clone({ setHeaders: { Authorization: `Bearer ${response.token}` } }))),
    );
  }));
};
