import { HttpClient, HttpContext, HttpContextToken } from '@angular/common/http';
import { ErrorHandler, Injectable, Injector, inject } from '@angular/core';
import { Router } from '@angular/router';
import { environment } from '../../../environments/environment';
import { AuthService } from './auth-service';

export const REPORTE_DIAGNOSTICO = new HttpContextToken(() => false);

@Injectable({ providedIn: 'root' })
export class DiagnosticoReporter {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly ultimo = new Map<string, number>();
  private conexionPendiente: string | null = null;

  errorInterfaz(): void {
    const origen = this.origen();
    if (origen) this.enviar(origen, 'error-de-interfaz');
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

  private enviar(origen: string, operacion: string): void {
    const clave = origen + operacion;
    const ahora = Date.now();
    if (ahora - (this.ultimo.get(clave) ?? 0) < 60_000) return;
    this.ultimo.set(clave, ahora);
    this.http.post(`${environment.apiUrl}/diagnostico/incidencias`, { origen, operacion }, {
      context: new HttpContext().set(REPORTE_DIAGNOSTICO, true),
    }).subscribe({ error: () => undefined });
  }
}

@Injectable()
export class DiagnosticoErrorHandler extends ErrorHandler {
  private readonly injector = inject(Injector);

  override handleError(error: unknown): void {
    super.handleError(error);
    this.injector.get(DiagnosticoReporter).errorInterfaz();
  }
}
