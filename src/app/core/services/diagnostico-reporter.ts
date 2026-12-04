import { HttpClient, HttpContext, HttpContextToken, HttpErrorResponse } from '@angular/common/http';
import { ErrorHandler, Injectable, Injector, inject } from '@angular/core';
import { Router } from '@angular/router';
import { environment } from '../../../environments/environment';
import { AuthService } from './auth-service';
import { isTvDevice } from './tv-session-service';

export const REPORTE_DIAGNOSTICO = new HttpContextToken(() => false);

export interface DetalleErrorInterfaz {
  clase: 'modulo' | 'peticion' | 'tipo' | 'referencia' | 'sintaxis' | 'otra';
  dispositivo: 'tv' | 'web';
  referencia?: string;
}

export function detalleErrorInterfaz(error: unknown, origenPagina: string, dispositivo: DetalleErrorInterfaz['dispositivo']): DetalleErrorInterfaz {
  const causa = typeof ErrorEvent !== 'undefined' && error instanceof ErrorEvent ? error.error : error;
  const mensaje = causa instanceof Error ? causa.message : typeof causa === 'string' ? causa : '';
  const clase = causa instanceof HttpErrorResponse ? 'peticion'
    : /ChunkLoadError|Loading chunk [^\n]+ failed|dynamically imported module|Importing a module script failed/i.test(mensaje) ? 'modulo'
    : causa instanceof TypeError ? 'tipo'
    : causa instanceof ReferenceError ? 'referencia'
    : causa instanceof SyntaxError ? 'sintaxis'
    : 'otra';
  const detalle: DetalleErrorInterfaz = { clase, dispositivo };

  // Solo se conserva el nombre de un archivo compilado del propio sitio y su posición.
  const stack = causa instanceof Error && typeof causa.stack === 'string' ? causa.stack.slice(0, 6000) : '';
  const ubicaciones = stack.matchAll(/(https?:\/\/[^\s()"'?#]+\.js):([1-9]\d{0,6}):([1-9]\d{0,6})(?=$|[\s)])/g);
  for (const [, url, linea, columna] of ubicaciones) {
    if (!url.startsWith(origenPagina + '/')) continue;
    const archivo = url.slice(origenPagina.length + 1);
    if (!/^(?:main|chunk|polyfills)-[A-Za-z0-9_-]{6,24}\.js$/.test(archivo)) continue;
    detalle.referencia = [archivo, linea, columna].join(':');
    break;
  }
  return detalle;
}

@Injectable({ providedIn: 'root' })
export class DiagnosticoReporter {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly ultimo = new Map<string, number>();
  private conexionPendiente: string | null = null;

  errorInterfaz(error: unknown): void {
    const origen = this.origen();
    if (origen) {
      this.enviar(origen, 'error-de-interfaz', detalleErrorInterfaz(error, window.location.origin, isTvDevice() ? 'tv' : 'web'));
    }
  }

  conexionPerdida(): void {
    this.conexionPendiente ??= this.origen();
  }

  conexionRestaurada(): void {
    if (!this.conexionPendiente) return;
    this.enviar(this.conexionPendiente, 'conexion-perdida');
    this.conexionPendiente = null;
  }

  private origen(): string | null {
    if (!this.auth.usuarioActual() && !this.auth.usuarioGuardado()) return null;
    const ruta = this.router.url;
    if (/^\/(pos|preordenes)(\/|\?|$)/.test(ruta)) return 'Caja';
    if (ruta.startsWith('/app/ajustes-stock')) return 'Inventario';
    if (ruta.startsWith('/cocina/parrilla')) return 'Parrilla';
    if (ruta.startsWith('/cocina')) return 'Cocina';
    if (ruta.startsWith('/servicio')) return 'Servicio';
    return null;
  }

  private enviar(origen: string, operacion: string, detalle?: DetalleErrorInterfaz): void {
    const clave = [origen, operacion, detalle?.clase].join(':');
    const ahora = Date.now();
    if (ahora - (this.ultimo.get(clave) ?? 0) < 60_000) return;
    this.ultimo.set(clave, ahora);
    this.http.post(`${environment.apiUrl}/diagnostico/incidencias`, { origen, operacion, detalle }, {
      context: new HttpContext().set(REPORTE_DIAGNOSTICO, true),
    }).subscribe({ error: () => undefined });
  }
}

@Injectable()
export class DiagnosticoErrorHandler extends ErrorHandler {
  private readonly injector = inject(Injector);

  override handleError(error: unknown): void {
    super.handleError(error);
    this.injector.get(DiagnosticoReporter).errorInterfaz(error);
  }
}
