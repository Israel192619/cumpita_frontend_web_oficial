import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { environment } from '../../../environments/environment';
import { TvSessionService } from './tv-session-service';
import { tvSessionInterceptor } from '../interceptors/tv-session-interceptor';

describe('Acceso recordado de TV', () => {
  let http: HttpClient, backend: HttpTestingController, tv: TvSessionService;
  const flag = window as Window & { __tonitoTVRemote?: boolean };
  beforeEach(() => {
    flag.__tonitoTVRemote = true;
    for (const key of ['auth_token', 'tonito_tv_recordada', 'tonito_tv_usuario', 'tonito_tv_pin']) localStorage.removeItem(key);
    TestBed.configureTestingModule({ providers: [provideHttpClient(withInterceptors([tvSessionInterceptor])), provideHttpClientTesting()] });
    http = TestBed.inject(HttpClient); backend = TestBed.inject(HttpTestingController); tv = TestBed.inject(TvSessionService);
  });
  afterEach(() => {
    backend.verify(); delete flag.__tonitoTVRemote;
    for (const key of ['auth_token', 'tonito_tv_recordada', 'tonito_tv_usuario', 'tonito_tv_pin']) localStorage.removeItem(key);
  });
  function remember() { localStorage.setItem('tonito_tv_recordada', '1'); localStorage.setItem('auth_token', 'vencido'); }
  it('renueva una sola vez ante dos 401 simultáneos y reintenta ambos con el token nuevo', () => {
    remember(); const results: unknown[] = [];
    http.get(environment.apiUrl + '/me').subscribe(v => results.push(v));
    http.get(environment.apiUrl + '/kds/pedidos').subscribe(v => results.push(v));
    backend.expectOne(environment.apiUrl + '/me').flush({}, { status: 401, statusText: 'Unauthorized' });
    backend.expectOne(environment.apiUrl + '/kds/pedidos').flush({}, { status: 401, statusText: 'Unauthorized' });
    const refresh = backend.expectOne('/api/auth/tv/refresh');
    expect(refresh.request.withCredentials).toBe(true); expect(refresh.request.body).toEqual({});
    refresh.flush({ token: 'nuevo', remembered: true });
    const retries = backend.match(r => r.url === environment.apiUrl + '/me' || r.url === environment.apiUrl + '/kds/pedidos');
    expect(retries.length).toBe(2);
    for (const retry of retries) { expect(retry.request.headers.get('Authorization')).toBe('Bearer nuevo'); retry.flush({ ok: true }); }
    expect(results.length).toBe(2); expect(localStorage.getItem('auth_token')).toBe('nuevo');
  });
  it('un fallo de red no borra el acceso recordado ni intenta renovarlo', () => {
    remember(); let failed = false;
    http.get(environment.apiUrl + '/me').subscribe({ error: () => { failed = true; } });
    backend.expectOne(environment.apiUrl + '/me').error(new ProgressEvent('networkerror'));
    backend.expectNone('/api/auth/tv/refresh'); expect(failed).toBe(true);
    expect(tv.remembered).toBe(true); expect(localStorage.getItem('auth_token')).toBe('vencido');
  });
  it('retirar la TV termina la renovación y conserva únicamente el usuario para reingresar', () => {
    remember(); localStorage.setItem('tonito_tv_usuario', 'tv.demo'); let failed = false;
    http.get(environment.apiUrl + '/me').subscribe({ error: () => { failed = true; } });
    backend.expectOne(environment.apiUrl + '/me').flush({}, { status: 401, statusText: 'Unauthorized' });
    backend.expectOne('/api/auth/tv/refresh').flush({}, { status: 401, statusText: 'Unauthorized' });
    expect(failed).toBe(true); expect(tv.remembered).toBe(false); expect(localStorage.getItem('auth_token')).toBeNull(); expect(tv.identifier).toBe('tv.demo');
  });
  it('el ingreso con PIN no envía contraseña ni la guarda en el dispositivo', () => {
    tv.login({ identificador: 'tv.demo', password: '0471' }, { remember: true, pin: true }).subscribe();
    const login = backend.expectOne('/api/auth/tv/login');
    expect(login.request.body.pin).toBe('0471'); expect(login.request.body.password).toBeUndefined();
    login.flush({ token: 'nuevo', remembered: true, pin_disponible: true });
    expect(tv.identifier).toBe('tv.demo'); expect(tv.hasPin).toBe(true);
    expect(Object.values(localStorage).some(v => v.includes('0471'))).toBe(false);
  });
  it('no interviene en sesiones de Servicio ni en equipos que no son TV', () => {
    remember();
    http.get(environment.apiUrl + '/servicio/fichas', { headers: { 'X-Service-Request': '1' } }).subscribe({ error: () => undefined });
    backend.expectOne(environment.apiUrl + '/servicio/fichas').flush({}, { status: 401, statusText: 'Unauthorized' });
    flag.__tonitoTVRemote = false;
    http.get(environment.apiUrl + '/me').subscribe({ error: () => undefined });
    backend.expectOne(environment.apiUrl + '/me').flush({}, { status: 401, statusText: 'Unauthorized' });
    backend.expectNone('/api/auth/tv/refresh');
  });
});
