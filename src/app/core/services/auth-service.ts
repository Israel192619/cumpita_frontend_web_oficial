import { Injectable, signal } from '@angular/core';
import { environment } from '../../../environments/environment';
import { HttpClient } from '@angular/common/http';
import { catchError, defer, finalize, from, Observable, of, shareReplay, tap } from 'rxjs';
import { Router } from '@angular/router';
import { User } from '../models';
import { TvSessionService } from './tv-session-service';
import { connectivityFailure } from './connection-state';


@Injectable({
  providedIn: 'root',
})
export class AuthService {
  private apiUrl = environment.apiUrl;
  private readonly servicioCerradoKey = 'servicio_celular_cerrado';
  private readonly usuarioCacheKey = 'auth_user';
  private meRequest?: Observable<User>;
  readonly usuarioActual = signal<User | null>(null);

  constructor(private http: HttpClient, private router:Router, private tvSession: TvSessionService) {
    this.usuarioActual.set(this.usuarioGuardado());
    window.addEventListener('tonito:reconnected', () => { this.meRequest = undefined; });
  }

  login(credentials: { identificador: string; password: string }, tvOptions?: { remember: boolean; pin: boolean }): Observable<any> {
    const request = tvOptions ? this.tvSession.login(credentials, tvOptions) : this.http.post(`${this.apiUrl}/login`, credentials);
    return request.pipe(
      tap((res: any) => {
        if (res?.token) {
          localStorage.setItem('auth_token', res.token);
          this.meRequest = undefined;
          this.limpiarCierreServicioCelular();
        }
      })
    );
  }

  register(data: { name: string; email: string; password: string; password_confirmation: string }) {
    return this.http.post(`${this.apiUrl}/register`, data);
  }

  logout() {
    return defer(() => {
      if (this.tvSession.remembered) {
        return this.tvSession.logout().pipe(finalize(() => this.salirSoloDeEsteDispositivo()));
      }
      const token = this.getToken();
      this.salirSoloDeEsteDispositivo();
      return token ? this.http.post(`${this.apiUrl}/logout`, {}, {
        headers: { Authorization: `Bearer ${token}` },
        keepalive: true,
      }) : of(null);
    });
  }

  salirSoloDeEsteDispositivo(): void {
    // No llamar a logout ni a Servicio: las fichas y otras sesiones se conservan.
    for (const key of ['auth_token', 'servicio_sesiones', 'tonito-perfil-servicio']) localStorage.removeItem(key);
    for (const key of [this.usuarioCacheKey, 'tonito-read-cache-v1', 'servicio_edicion_token', 'servicio_edicion_orden_id', this.servicioCerradoKey]) sessionStorage.removeItem(key);
    this.usuarioActual.set(null);
    this.meRequest = undefined;
    void this.router.navigateByUrl('/login', { replaceUrl: true });
  }

  getToken() {
    return localStorage.getItem('auth_token');
  }

  me(): Observable<User> {
    if (!this.meRequest) {
      const token = this.getToken();
      this.meRequest = this.http.get<User>(`${this.apiUrl}/me`).pipe(
        tap(user => {
          if (this.getToken() !== token) return;
          sessionStorage.setItem(this.usuarioCacheKey, JSON.stringify(user));
          this.usuarioActual.set(user);
        }),
        shareReplay({ bufferSize: 1, refCount: false })
      );
    }
    return this.meRequest;
  }

  meServicio(): Observable<User> {
    const token = this.getToken();
    if (!token) return this.me();
    return this.me().pipe(
      tap(usuario => {
        void this.huellaServicio(token).then(huella => {
          if (this.getToken() === token && ['mesero', 'despacho'].includes(usuario.role?.nombre.trim().toLowerCase() ?? '')) {
            const { id, name, role_id, role } = usuario;
            localStorage.setItem('tonito-perfil-servicio', JSON.stringify({ huella, usuario: { id, name, role_id, role } }));
          }
        }).catch(() => undefined);
      }),
      catchError(error => {
        if (!connectivityFailure(error)) throw error;
        return from(this.huellaServicio(token).then(huella => {
          const guardado = JSON.parse(localStorage.getItem('tonito-perfil-servicio') ?? 'null');
          if (this.getToken() !== token || guardado?.huella !== huella) throw error;
          this.usuarioActual.set(guardado.usuario);
          return guardado.usuario as User;
        }));
      }),
    );
  }

  private async huellaServicio(token: string): Promise<string> {
    const base64 = token.split('.')[1]?.replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(atob(base64 ?? ''));
    if (!Number.isFinite(payload.exp) || Date.now() >= payload.exp * 1000) throw new Error('Sesión expirada.');
    const bytes = new TextEncoder().encode(token);
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
  }

  usuarioGuardado(): User | null {
    try {
      const value = sessionStorage.getItem(this.usuarioCacheKey);
      return value ? JSON.parse(value) as User : null;
    } catch {
      return null;
    }
  }

  actualizarPerfil(data: FormData): Observable<User> {
    const token = this.getToken();
    return this.http.post<User>(`${this.apiUrl}/me/profile`, data).pipe(
      tap(user => {
        if (this.getToken() !== token) return;
        sessionStorage.setItem(this.usuarioCacheKey, JSON.stringify(user));
        this.usuarioActual.set(user);
        this.meRequest = undefined;
      })
    );
  }

  olvidasteContrasena(identificador: string) {
    return this.http.post(`${this.apiUrl}/olvide-mi-contrasena`, { identificador });
  }

  reestablecerContrasena(credentials: {
    email: string;
    token: string;
    password: string;
    password_confirmation: string;
  }): Observable<any> {
    return this.http.post(`${this.apiUrl}/reestablecer-contrasena`, credentials).pipe(
      tap((res: any) => {
        if (res?.access_token) {
          localStorage.setItem('auth_token', res.access_token);
        }
      })
    );
  }
  listarMeserosAccesoRapido(): Observable<{ meseros: { id: number; name: string }[] }> {
    return this.http.get<{ meseros: { id: number; name: string }[] }>(`${this.apiUrl}/acceso-rapido/meseros`);
  }

  servicioCelularCerrado(): boolean {
    return sessionStorage.getItem(this.servicioCerradoKey) === '1';
  }

  limpiarCierreServicioCelular(): void {
    sessionStorage.removeItem(this.servicioCerradoKey);
  }

  loginConPin(userId: number, pin: string): Observable<{
    token: string;
    session_id: string;
    expires_in: number;
    user: User;
  }>{
    return this.http.post<any>(`${this.apiUrl}/acceso-rapido/pin`, { user_id: userId, pin }, {
      headers: { 'X-Service-Login': '1' }
    });
  }
}
