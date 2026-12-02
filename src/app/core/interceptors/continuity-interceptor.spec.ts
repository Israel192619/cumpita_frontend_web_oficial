import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { firstValueFrom } from 'rxjs';
import { ToastrService } from 'ngx-toastr';
import { Router } from '@angular/router';
import { continuityInterceptor } from './continuity-interceptor';
import { errorInterceptor } from './error-interceptor';
import { ConnectionState } from '../services/connection-state';
import { environment } from '../../../environments/environment';

describe('Continuidad ante cortes', () => {
 let http: HttpClient, backend: HttpTestingController, state: ConnectionState;
 const toast = { error: vi.fn() };
 const url = (path: string) => environment.apiUrl + path;
 const options = { headers: { Authorization: 'Bearer waiter-A' } };
 beforeEach(() => {
  vi.useFakeTimers(); sessionStorage.clear(); localStorage.setItem('auth_token','waiter-A');
  vi.spyOn(navigator,'onLine','get').mockReturnValue(true); toast.error.mockClear();
  TestBed.configureTestingModule({providers:[provideHttpClient(withInterceptors([errorInterceptor, continuityInterceptor])),provideHttpClientTesting(),{provide:ToastrService,useValue:toast},{provide:Router,useValue:{navigate:vi.fn()}}]});
  http=TestBed.inject(HttpClient); backend=TestBed.inject(HttpTestingController); state=TestBed.inject(ConnectionState);
 });
 afterEach(()=>{backend.verify();TestBed.resetTestingModule();vi.useRealTimers();vi.restoreAllMocks();localStorage.clear();sessionStorage.clear();});
 it.each(['/servicio/fichas?fecha=2026-11-04','/kds/pedidos?fecha=2026-11-04&estacion=PARRILLA','/pos/ordenes-resumen','/dashboard?desde=2026-11-04'])('conserva %s y no acumula avisos',async path=>{
  const body={ordenes:[{id:34}],mis_fichas:[{id:34}]};
  const first=firstValueFrom(http.get(url(path),options));backend.expectOne(url(path)).flush(body);await first;
  const failed=firstValueFrom(http.get(url(path),options));backend.expectOne(url(path)).flush('',{status:503,statusText:'Unavailable'});
  expect(await failed).toEqual(body);expect(state.unavailable()).toBe(true);expect(state.savedAt()).not.toBeNull();
  for(let i=0;i<8;i++)expect(await firstValueFrom(http.get(url(path),options))).toEqual(body);
  backend.expectNone(url(path));expect(toast.error).not.toHaveBeenCalled();
 });
 it('un servidor que no responde no deja la pantalla esperando indefinidamente', async()=>{
  const response=firstValueFrom(http.get(url('/servicio/fichas'),options));
  const failed=expect(response).rejects.toMatchObject({status:408});
  backend.expectOne(url('/servicio/fichas'));
  await vi.advanceTimersByTimeAsync(12001);await failed;
  expect(state.unavailable()).toBe(true);expect(toast.error).not.toHaveBeenCalled();
 });
 it('guarda una copia independiente del estado mutable de la pantalla',()=>{
   const body={items:[{servido:false}]};state.remember('fichas','A',body);body.items[0].servido=true;
   expect(state.recall('fichas','A')).toEqual({items:[{servido:false}]});
 });
 it('no mezcla usuario, token de Servicio ni fecha',()=>{
  state.remember('fichas?fecha=hoy','A',{id:1});
  expect(state.recall('fichas?fecha=hoy','B')).toBeUndefined();expect(state.recall('fichas?fecha=ayer','A')).toBeUndefined();
  localStorage.setItem('auth_token','otro');expect(state.recall('fichas?fecha=hoy','A')).toBeUndefined();
 });
 it('recupera una copia tras recrear el servicio, y vence a las 12 horas',()=>{
  state.remember('fichas','A',{id:1});const raw=JSON.parse(sessionStorage.getItem('tonito-read-cache-v1')!);
  expect(raw.entries).toBeTruthy();vi.advanceTimersByTime(12*60*60*1000+1);expect(state.recall('fichas','A')).toBeUndefined();
 });
 it('permite consultar los catálogos que respalda el service worker sin declarar recuperado el servidor',async()=>{
  state.fail();const request=firstValueFrom(http.get(url('/productos'),options));
  backend.expectOne(url('/productos')).flush({productos:[]});await request;
  expect(state.unavailable()).toBe(true);
 });
 it('no guarda entregas ni repite escrituras, pero mantiene la cola del POS',async()=>{
  state.fail();
  await expect(firstValueFrom(http.post(url('/servicio/fichas/1/entregar'),{},options))).rejects.toMatchObject({status:0});
  backend.expectNone(url('/servicio/fichas/1/entregar'));
  const sale=firstValueFrom(http.post(url('/ordenes'),{}, {headers:{...options.headers,'X-Offline-Queue':'1'}}));
  backend.expectOne(url('/ordenes')).flush({ok:true});await sale;
  expect(state.unavailable()).toBe(true);
 });
 it('un 401 real invalida las copias y no devuelve datos antiguos',async()=>{
  state.remember(url('/me'),'Bearer waiter-A',{id:1});
  const result=firstValueFrom(http.get(url('/me'),options));const rejection=expect(result).rejects.toMatchObject({status:401});
  backend.expectOne(url('/me')).flush({}, {status:401,statusText:'Unauthorized'});await rejection;
  expect(state.recall(url('/me'),'Bearer waiter-A')).toBeUndefined();
 });
 it('sondea con espera creciente y notifica la recuperación sin recargar',async()=>{
  const recovered=vi.fn();window.addEventListener('tonito:reconnected',recovered);
  state.fail('Bearer waiter-A');await vi.advanceTimersByTimeAsync(5000);
  backend.expectOne(url('/me')).flush('',{status:503,statusText:'Unavailable'});await Promise.resolve();
  await vi.advanceTimersByTimeAsync(9999);backend.expectNone(url('/me'));
  await vi.advanceTimersByTimeAsync(1);backend.expectOne(url('/me')).flush({id:1});await Promise.resolve();await Promise.resolve();
  expect(recovered).toHaveBeenCalledOnce();expect(state.restored()).toBe(true);
  // El sondeo no habilita operaciones hasta recibir el tablero actualizado.
  expect(state.unavailable()).toBe(true);
  const board=firstValueFrom(http.get(url('/servicio/fichas'),options));backend.expectOne(url('/servicio/fichas')).flush({mis_fichas:[]});await board;
  expect(state.unavailable()).toBe(false);window.removeEventListener('tonito:reconnected',recovered);
 });
});
