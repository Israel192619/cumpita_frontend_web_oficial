import { ToastrService } from 'ngx-toastr';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { PreorderArrivalRibbon,overdueArrivals } from './preorder-arrival-ribbon';
import { ConnectionState } from '../../../../core/services/connection-state';
import type { Order } from '../../services/pos-service';
const base=Date.parse('2026-11-05T12:29:50-04:00');
const order=(id=1,extra:Partial<Order>={})=>({id,numero_orden:String(id),cliente_nombre:'Ariana',tipo_orden:'dine-in',tipo_flujo:'preorden',estado_preorden:'programada',estado:'pendiente',fecha_programada:'2026-11-05T12:30:00-04:00',...extra} as Order);
describe('Llegadas de preórdenes en POS',()=>{
 const unavailable=signal(false);let tones=0;const toast={info:vi.fn()};
 beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(base);sessionStorage.clear();unavailable.set(false);tones=0;toast.info.mockClear();vi.spyOn(document,'visibilityState','get').mockReturnValue('visible');
 vi.stubGlobal('AudioContext',class {state='running';currentTime=0;destination={};resume=async()=>{};close=async()=>{};createOscillator(){tones++;return {type:'',frequency:{value:0},connect(){},start(){},stop(){}};}createGain(){return {gain:{setValueAtTime(){},exponentialRampToValueAtTime(){}},connect(){}};}});
 TestBed.configureTestingModule({imports:[PreorderArrivalRibbon],providers:[{provide:ConnectionState,useValue:{unavailable}},{provide:ToastrService,useValue:toast}]});});
 afterEach(()=>{TestBed.resetTestingModule();vi.restoreAllMocks();vi.unstubAllGlobals();vi.useRealTimers();sessionStorage.clear();});
 const create=(orders:Order[])=>{const f=TestBed.createComponent(PreorderArrivalRibbon);f.componentRef.setInput('orders',orders);f.detectChanges();return f;};
 it('solo incluye mesa/llevar de hoy vencidas, aceptadas y pendientes de llegada',()=>{
  const now=base+20000;
  const rows=[order(),order(2,{tipo_orden:'to-go'}),order(3,{tipo_orden:'delivery'}),order(4,{estado:'cancelado'}),order(5,{fecha_programada:'2026-11-06T12:00:00-04:00'}),order(6,{fecha_programada:'2026-11-04T12:00:00-04:00'}),order(7,{estado_preorden:'activada'}),order(8,{estado_solicitud:'pendiente'})];
  expect(overdueArrivals(rows,now).map(o=>o.id)).toEqual([1,2]);
 });
 it('avisa al llegar la hora con un sonido breve y no repite por refrescar datos',async()=>{
  const f=create([order()]);await f.componentInstance.enableSound(false);expect(f.componentInstance.due()).toEqual([]);
  vi.advanceTimersByTime(10000);f.detectChanges();expect(f.componentInstance.notice()).toHaveLength(1);expect(tones).toBe(2);expect(toast.info).toHaveBeenCalledTimes(1);
  f.componentInstance.dismiss();expect(f.componentInstance.due()).toHaveLength(1);expect(f.componentInstance.notice()).toEqual([]);
  f.componentRef.setInput('orders',[order()]);f.detectChanges();expect(f.componentInstance.notice()).toEqual([]);expect(tones).toBe(2);
  f.destroy();const restored=create([order()]);expect(restored.componentInstance.due()).toHaveLength(1);expect(restored.componentInstance.notice()).toEqual([]);
 });
 it('espera conexión y pestaña visible antes de dar por avisada la llegada',()=>{
  unavailable.set(true);vi.setSystemTime(base+20000);const f=create([order()]);expect(f.componentInstance.notice()).toEqual([]);
  const visibility=vi.spyOn(document,'visibilityState','get').mockReturnValue('hidden');unavailable.set(false);f.detectChanges();expect(f.componentInstance.notice()).toEqual([]);
  visibility.mockReturnValue('visible');document.dispatchEvent(new Event('visibilitychange'));f.detectChanges();expect(f.componentInstance.notice()).toHaveLength(1);
 });
 it('no borra por cerrar el aviso y retira la ficha al activarse o cambiar de día',()=>{
  vi.setSystemTime(base+20000);const f=create([order()]);f.componentInstance.dismiss();expect(f.componentInstance.due()).toHaveLength(1);
  f.componentRef.setInput('orders',[order(1,{estado_preorden:'activada'})]);f.detectChanges();expect(f.componentInstance.due()).toEqual([]);
  f.componentRef.setInput('orders',[order()]);f.detectChanges();vi.setSystemTime('2026-11-06T00:00:01-04:00');document.dispatchEvent(new Event('visibilitychange'));f.detectChanges();expect(f.componentInstance.due()).toEqual([]);
 });
});
