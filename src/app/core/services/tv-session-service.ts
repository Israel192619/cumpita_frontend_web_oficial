import { Injectable, inject } from '@angular/core';
import { HttpBackend, HttpClient } from '@angular/common/http';
import { Observable, catchError, finalize, shareReplay, tap, throwError } from 'rxjs';

export const isTvDevice = (): boolean => typeof window !== 'undefined' && (
  (window as Window & { __tonitoTVRemote?: boolean }).__tonitoTVRemote === true || /TonitoTV\//.test(navigator.userAgent)
);
interface TvLoginResponse { token: string; remembered: boolean; remembered_until: string | null; pin_disponible: boolean; }

@Injectable({ providedIn: 'root' })
export class TvSessionService {
  private readonly raw = new HttpClient(inject(HttpBackend));
  // Mismo origen: la cookie privada pertenece a esta TV, también al desarrollar con el proxy.
  private readonly url = '/api/auth/tv';
  private refreshRequest?: Observable<TvLoginResponse>;
  readonly rememberedKey = 'tonito_tv_recordada';
  get identifier(): string { return localStorage.getItem('tonito_tv_usuario') ?? ''; }
  get hasPin(): boolean { return localStorage.getItem('tonito_tv_pin') === '1'; }
  get remembered(): boolean { return isTvDevice() && localStorage.getItem(this.rememberedKey) === '1'; }
  login(credentials: { identificador: string; password: string }, options: { remember: boolean; pin: boolean }): Observable<TvLoginResponse> {
    const body = { identificador: credentials.identificador, remember_device: options.remember, device_name: 'Toñito TV',
      ...(options.pin ? { pin: credentials.password } : { password: credentials.password }) };
    return this.raw.post<TvLoginResponse>(`${this.url}/login`, body, { withCredentials: true }).pipe(tap(response => {
      localStorage.setItem('tonito_tv_usuario', credentials.identificador.trim());
      localStorage.setItem('tonito_tv_pin', response.pin_disponible ? '1' : '0');
      this.store(response);
    }));
  }
  refresh(): Observable<TvLoginResponse> {
    if (!this.refreshRequest) {
      this.refreshRequest = this.raw.post<TvLoginResponse>(`${this.url}/refresh`, {}, { withCredentials: true }).pipe(
        tap(response => this.store(response)),
        catchError(error => {
          if (error.status === 401 || error.status === 403) this.forget();
          return throwError(() => error);
        }),
        finalize(() => { this.refreshRequest = undefined; }),
        shareReplay({ bufferSize: 1, refCount: false }),
      );
    }
    return this.refreshRequest;
  }
  logout(): Observable<unknown> {
    const token = localStorage.getItem('auth_token');
    return this.raw.post(`${this.url}/logout`, {}, { withCredentials: true,
      headers: token ? { Authorization: `Bearer ${token}` } : {} }).pipe(finalize(() => this.forget()));
  }
  private store(response: TvLoginResponse): void {
    localStorage.setItem('auth_token', response.token);
    if (response.remembered) localStorage.setItem(this.rememberedKey, '1');
    else localStorage.removeItem(this.rememberedKey);
  }
  private forget(): void {
    localStorage.removeItem(this.rememberedKey);
    localStorage.removeItem('auth_token');
  }
}
