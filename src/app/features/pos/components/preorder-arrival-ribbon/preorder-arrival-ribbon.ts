import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { ConnectionState } from '../../../../core/services/connection-state';
import type { Order } from '../../services/pos-service';

export function arrivalDay(value:number):string {return new Intl.DateTimeFormat('en-CA',{timeZone:'America/La_Paz',year:'numeric',month:'2-digit',day:'2-digit'}).format(value);}
export function overdueArrivals(orders:Order[],now:number):Order[] {
 return orders.filter(o=>o.tipo_flujo==='preorden' && o.estado_preorden==='programada' && o.tipo_orden!=='delivery'
  && !['cancelado','entregado'].includes(o.estado ?? '') && !['pendiente','rechazada','vencida'].includes(o.estado_solicitud ?? '')
  && Number.isFinite(Date.parse(o.fecha_programada ?? '')) && arrivalDay(Date.parse(o.fecha_programada!))===arrivalDay(now) && Date.parse(o.fecha_programada!)<=now)
  .sort((a,b)=>Date.parse(a.fecha_programada!)-Date.parse(b.fecha_programada!) || a.id-b.id);
}
@Component({selector:'app-preorder-arrival-ribbon',imports:[],templateUrl:'./preorder-arrival-ribbon.html',styleUrl:'./preorder-arrival-ribbon.css',changeDetection:ChangeDetectionStrategy.OnPush})
export class PreorderArrivalRibbon {
 readonly orders=input<Order[]>([]);readonly busy=input<number | null>(null);readonly fresh=input(true);
 readonly arrive=output<Order>();readonly refresh=output<void>();
 private readonly toastr=inject(ToastrService);
 readonly connection=inject(ConnectionState);private readonly destroy=inject(DestroyRef);
 readonly now=signal(Date.now());readonly due=computed(()=>overdueArrivals(this.orders(),this.now()));
 readonly notice=signal<Order[]>([]);readonly soundReady=signal(false);
 private audio?:AudioContext;private timer?:ReturnType<typeof setTimeout>;private seen=new Set<string>();private day=arrivalDay(Date.now());
 private readonly storageKey='tonito:pos:arrival-alerts:v1';
 constructor(){
  try{const stored=JSON.parse(sessionStorage.getItem(this.storageKey)||'[]');if(Array.isArray(stored))this.seen=new Set(stored.filter(v=>typeof v==='string').slice(-200));}catch{}
  const visible=()=>{if(document.visibilityState==='visible'){this.now.set(Date.now());this.refresh.emit();this.schedule();}};
  const unlock=()=>{void this.enableSound(false);};
  document.addEventListener('visibilitychange',visible);document.addEventListener('pointerdown',unlock,{once:true,capture:true});document.addEventListener('keydown',unlock,{once:true,capture:true});
  effect(()=>{this.orders();this.connection.unavailable();this.fresh();untracked(()=>{this.now.set(Date.now());this.schedule();});});
  this.destroy.onDestroy(()=>{clearTimeout(this.timer);document.removeEventListener('visibilitychange',visible);document.removeEventListener('pointerdown',unlock,true);document.removeEventListener('keydown',unlock,true);void this.audio?.close().catch(()=>{});});
 }
 time(order:Order):string{return new Intl.DateTimeFormat('es-BO',{timeZone:'America/La_Paz',hour:'2-digit',minute:'2-digit',hour12:false}).format(Date.parse(order.fecha_programada!));}
 dismiss():void {this.notice.set([]);this.schedule();}
 confirm(order:Order):void {this.notice.set([]);this.arrive.emit(order);}
 async enableSound(play=true):Promise<void>{
  try{if(this.audio?.state==='running'&&!play)return;this.audio ??= new AudioContext();if(this.audio.state==='suspended')await this.audio.resume();this.soundReady.set(this.audio.state==='running');if(play || this.notice().length>0)this.beep();}catch{this.soundReady.set(false);}
 }
 private key(o:Order):string{return o.id+':'+o.fecha_programada;}
 private beep():void {
  const audio=this.audio;if(!audio||audio.state!=='running')return;
  for(const [i,f]of [660,880].entries()){const oscillator=audio.createOscillator(),gain=audio.createGain(),start=audio.currentTime+i*.18;oscillator.type='sine';oscillator.frequency.value=f;gain.gain.setValueAtTime(.0001,start);gain.gain.exponentialRampToValueAtTime(.07,start+.02);gain.gain.exponentialRampToValueAtTime(.0001,start+.16);oscillator.connect(gain);gain.connect(audio.destination);oscillator.start(start);oscillator.stop(start+.17);}
 }
 private schedule():void {
  clearTimeout(this.timer);const now=Date.now(),day=arrivalDay(now);if(day!==this.day){this.day=day;this.refresh.emit();}
  const due=overdueArrivals(this.orders(),now);this.notice.update(items=>items.filter(o=>due.some(d=>this.key(d)===this.key(o))));
  const pending=due.filter(o=>!this.seen.has(this.key(o)));
  const blocked=document.visibilityState!=='visible'||this.connection.unavailable()||!this.fresh();
  if(pending.length && !blocked){for(const order of pending)this.seen.add(this.key(order));try{sessionStorage.setItem(this.storageKey,JSON.stringify([...this.seen].slice(-200)));}catch{}this.notice.set(pending);
   const names=pending.slice(0,3).map(o=>'#'+(o.numero_orden || o.id)+' · '+(o.cliente_nombre || 'Sin cliente')).join(', ');
   this.toastr.info('Revisa si ya llegó '+names+(pending.length>3?' y '+(pending.length-3)+' más.':'.'),'Hora de llegada',{timeOut:7000,closeButton:true,enableHtml:false});this.beep();}
  const future=this.orders().filter(o=>o.estado_preorden==='programada'&&o.tipo_orden!=='delivery').map(o=>Date.parse(o.fecha_programada ?? '')).filter(t=>Number.isFinite(t)&&t>now);
  const midnight=Date.parse(arrivalDay(now)+'T00:00:00-04:00')+86400000;
  const delay=Math.max(100,Math.min(midnight-now,...future.map(t=>t-now),pending.length&&blocked?5000:86400000));
  this.timer=setTimeout(()=>{this.now.set(Date.now());this.schedule();},delay);
 }
}


