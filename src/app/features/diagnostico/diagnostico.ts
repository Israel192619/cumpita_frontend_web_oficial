import { HttpClient } from '@angular/common/http';
import { Component, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { SwPush } from '@angular/service-worker';
import { firstValueFrom, interval } from 'rxjs';
import { environment } from '../../../environments/environment';
import { isAdministrator } from '../../core/auth/role-access';
import { AuthService } from '../../core/services/auth-service';
import type { DetalleErrorInterfaz } from '../../core/services/diagnostico-reporter';

type Seccion = 'incidencias' | 'productos' | 'modificadores' | 'presas';

interface ConteoPresas {
  vendidas: number;
  sin_pago: number;
  pago_parcial: number;
  programadas: number;
}

interface ReportePresas {
  totales: ConteoPresas;
  presas: (ConteoPresas & { presa: string; stock_actual: number | null })[];
}

type RespuestaDiagnostico = { registros: Registro[]; limitado: boolean } | { reporte: ReportePresas };

interface Registro {
  fecha: string;
  operacion: string;
  origen?: string;
  tipo?: string;
  detalle?: DetalleErrorInterfaz;
  estado?: number;
  id?: number;
  nombre?: string;
  campo?: string;
  anterior?: number;
  actual?: number;
}

@Component({
  selector: 'app-diagnostico',
  templateUrl: './diagnostico.html',
  styleUrl: './diagnostico.css',
})
export class Diagnostico implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly destroyRef = inject(DestroyRef);
  private readonly swPush = inject(SwPush);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly url = `${environment.apiUrl}/diagnostico`;
  private readonly formatoFecha = new Intl.DateTimeFormat('es-BO', {
    timeZone: 'America/La_Paz', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  private pedido = 0;

  readonly hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz', dateStyle: 'short' }).format(new Date());
  readonly fecha = signal(this.hoy);
  readonly seccion = signal<Seccion>('incidencias');
  readonly secciones: { valor: Seccion; nombre: string }[] = [
    { valor: 'incidencias', nombre: 'Incidencias' }, { valor: 'productos', nombre: 'Productos' },
    { valor: 'modificadores', nombre: 'Modificadores' },
    { valor: 'presas', nombre: 'Presas de pollo' },
  ];
  readonly registros = signal<Registro[]>([]);
  readonly reportePresas = signal<ReportePresas | null>(null);
  readonly limitado = signal(false);
  readonly cargando = signal(true);
  readonly error = signal('');
  readonly admin = signal(false);
  readonly avisos = signal(false);
  readonly actualizandoAvisos = signal(false);
  readonly resultadoAvisos = signal('');
  readonly preparandoSoporte = signal(false);
  readonly tipos: Record<string, string> = {
    servidor: 'Error del servidor', interfaz: 'Error de pantalla', conexion: 'Conexión interrumpida',
    conflicto: 'Stock actualizado durante la operación',
  };
  readonly clasesError: Record<DetalleErrorInterfaz['clase'], string> = {
    modulo: 'Falló la carga de una parte de la aplicación',
    peticion: 'Falló una solicitud de la pantalla',
    tipo: 'La pantalla encontró un dato inesperado',
    referencia: 'La pantalla no encontró un elemento que esperaba',
    sintaxis: 'La pantalla encontró código que no pudo interpretar',
    otra: 'Error de la aplicación',
  };

  ngOnInit(): void {
    this.cargar();
    interval(30_000).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      if (document.visibilityState === 'visible' && this.fecha() === this.hoy && !this.cargando()) this.cargar(false);
    });
    this.auth.me().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: usuario => {
        this.admin.set(isAdministrator(usuario));
        if (this.admin() && this.swPush.isEnabled) void this.consultarAvisos();
      },
      error: () => undefined,
    });
  }

  fechaHora(fecha: string): string {
    return this.formatoFecha.format(new Date(fecha));
  }

  seleccionarSeccion(seccion: Seccion): void {
    this.seccion.set(seccion);
    this.cargar();
  }

  seleccionarFecha(fecha: string): void {
    this.fecha.set(fecha);
    this.cargar();
  }

  cargar(mostrarCarga = true): void {
    const pedido = ++this.pedido;
    this.error.set('');
    if (!this.fecha()) {
      this.registros.set([]);
      this.reportePresas.set(null);
      this.cargando.set(false);
      return;
    }
    if (mostrarCarga) this.cargando.set(true);
    this.http.get<RespuestaDiagnostico>(this.url, {
      params: { seccion: this.seccion(), fecha: this.fecha() },
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: res => {
        if (pedido !== this.pedido) return;
        if ('reporte' in res) {
          this.reportePresas.set(res.reporte);
        } else {
          this.registros.set(res.registros);
          this.limitado.set(res.limitado);
          this.reportePresas.set(null);
        }
        this.cargando.set(false);
      },
      error: () => {
        if (pedido !== this.pedido) return;
        this.error.set('No pudimos consultar los registros. Elige una fecha de los últimos 14 días e inténtalo de nuevo.');
        this.cargando.set(false);
      },
    });
  }

  async cambiarAvisos(): Promise<void> {
    if (!this.swPush.isEnabled) {
      this.resultadoAvisos.set('Abre Toñito en un navegador o PWA con notificaciones habilitadas.');
      return;
    }
    this.actualizandoAvisos.set(true);
    this.resultadoAvisos.set('');
    try {
      if (!this.avisos() && typeof Notification !== 'undefined' && Notification.permission !== 'granted' &&
        await Notification.requestPermission() !== 'granted') {
        this.resultadoAvisos.set('Permite las notificaciones de Toñito para recibir avisos en este dispositivo.');
        return;
      }
      let suscripcion = await firstValueFrom(this.swPush.subscription);
      if (this.avisos() && suscripcion) {
        await firstValueFrom(this.http.delete(`${this.url}/avisos`, { body: { endpoint: suscripcion.endpoint } }));
        this.avisos.set(false);
        this.resultadoAvisos.set('Avisos desactivados en este dispositivo.');
      } else {
        if (!suscripcion) {
          const { public_key } = await firstValueFrom(this.http.get<{ public_key: string }>(`${environment.apiUrl}/web-push/public-key`));
          suscripcion = await this.swPush.requestSubscription({ serverPublicKey: public_key });
        }
        const resultado = await firstValueFrom(this.http.post<{ activo: boolean; prueba_enviada: boolean }>(`${this.url}/avisos`, suscripcion.toJSON()));
        this.avisos.set(resultado.activo);
        this.resultadoAvisos.set(resultado.prueba_enviada
          ? 'Avisos activados. Se envió un aviso de prueba a este dispositivo.'
          : 'El proveedor de notificaciones no confirmó el aviso de prueba.');
      }
    } catch {
      this.resultadoAvisos.set('No pudimos actualizar los avisos. Revisa el permiso de notificaciones de Toñito.');
    } finally {
      this.actualizandoAvisos.set(false);
    }
  }

  async prepararSoporte(): Promise<void> {
    this.preparandoSoporte.set(true);
    this.resultadoAvisos.set('');
    try {
      const { rol_id } = await firstValueFrom(this.http.post<{ rol_id: number }>(`${this.url}/soporte`, {}));
      await this.router.navigate(['/app/users/create'], { queryParams: { soporte: rol_id } });
    } catch {
      this.resultadoAvisos.set('No pudimos preparar el acceso de soporte. Inténtalo de nuevo.');
    } finally {
      this.preparandoSoporte.set(false);
    }
  }

  private async consultarAvisos(): Promise<void> {
    try {
      const suscripcion = await firstValueFrom(this.swPush.subscription);
      if (!suscripcion) return;
      const estado = await firstValueFrom(this.http.post<{ activo: boolean }>(`${this.url}/avisos/estado`, { endpoint: suscripcion.endpoint }));
      this.avisos.set(estado.activo);
    } catch {
      this.resultadoAvisos.set('No pudimos verificar el estado de los avisos.');
    }
  }
}
