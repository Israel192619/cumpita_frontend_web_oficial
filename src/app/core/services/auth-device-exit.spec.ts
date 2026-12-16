import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router } from '@angular/router';
import { AuthService } from './auth-service';

describe('Salida solo de este dispositivo', () => {
  it('borra credenciales locales sin peticiones al servidor y conserva ventas pendientes y preferencias', () => {
    const navigations: unknown[] = [];
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), {
      provide: Router, useValue: { navigateByUrl: (...args: unknown[]) => { navigations.push(args); return Promise.resolve(true); } },
    }] });
    localStorage.setItem('auth_token', 'sam-token');
    localStorage.setItem('servicio_sesiones', '[{"token":"pin-sam"}]');
    localStorage.setItem('tonito-order-draft-v2:pos', 'venta-pendiente');
    localStorage.setItem('tonito_service_text_size_v1', 'large');
    sessionStorage.setItem('auth_user', JSON.stringify({ id: 7, name: 'Sam' }));
    sessionStorage.setItem('servicio_edicion_token', 'edicion');
    const auth = TestBed.inject(AuthService);
    auth.salirSoloDeEsteDispositivo();
    expect(localStorage.getItem('auth_token')).toBeNull();
    expect(localStorage.getItem('servicio_sesiones')).toBeNull();
    expect(sessionStorage.getItem('auth_user')).toBeNull();
    expect(sessionStorage.getItem('servicio_edicion_token')).toBeNull();
    expect(auth.usuarioActual()).toBeNull();
    expect(localStorage.getItem('tonito-order-draft-v2:pos')).toBe('venta-pendiente');
    expect(localStorage.getItem('tonito_service_text_size_v1')).toBe('large');
    expect(navigations).toEqual([['/login', { replaceUrl: true }]]);
    TestBed.inject(HttpTestingController).expectNone(() => true);
    TestBed.inject(HttpTestingController).verify();
    for (const key of ['tonito-order-draft-v2:pos', 'tonito_service_text_size_v1']) localStorage.removeItem(key);
  });

  it('borra la sesión antes de recibir respuesta y revoca la credencial que se estaba usando', () => {
    const navegar = vi.fn().mockResolvedValue(true);
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), {
      provide: Router, useValue: { navigateByUrl: navegar },
    }] });
    localStorage.setItem('auth_token', 'sam-token');
    sessionStorage.setItem('auth_user', JSON.stringify({ id: 7, name: 'Sam' }));
    const auth = TestBed.inject(AuthService);
    const http = TestBed.inject(HttpTestingController);
    auth.me().subscribe();
    const perfilPendiente = http.expectOne(request => request.url.endsWith('/me'));
    auth.logout().subscribe({ error: () => undefined });
    const revocacion = http.expectOne(request => request.url.endsWith('/logout'));

    expect(revocacion.request.headers.get('Authorization')).toBe('Bearer sam-token');
    expect(localStorage.getItem('auth_token')).toBeNull();
    expect(navegar).toHaveBeenCalledWith('/login', { replaceUrl: true });

    perfilPendiente.flush({ id: 7, name: 'Sam' });
    revocacion.error(new ProgressEvent('error'));

    expect(auth.usuarioActual()).toBeNull();
    expect(sessionStorage.getItem('auth_user')).toBeNull();
    expect(auth.getToken()).toBeNull();
    http.verify();
  });
});
