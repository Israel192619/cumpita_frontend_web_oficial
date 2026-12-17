import { nombreVisibleLogro } from '../servicio/components/service-achievements/service-achievement-appearance';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ConfiguracionService } from '../../core/services/configuracion-service';
import { environment } from '../../../environments/environment';
interface Meta { cantidad: number; nombre: string; material?: string; }
interface ResumenAdmin { habilitado: boolean; fecha: string; metas: Meta[]; meseros: { id: number; nombre: string; fichas_cerradas: number; fichas_ayudadas?: number; puntos?: number; insignias: Meta[] }[]; }
@Component({selector:'app-servicio-logros-admin',templateUrl:'./servicio-logros-admin.html',styleUrl:'./servicio-logros-admin.css'})
export class ServicioLogrosAdmin {
 readonly nombreVisibleLogro = nombreVisibleLogro;
 readonly config=inject(ConfiguracionService);
 private readonly http=inject(HttpClient); private readonly destroy=inject(DestroyRef);
 readonly today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/La_Paz',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 readonly fecha=signal(this.today); readonly result=signal<ResumenAdmin|null>(null);
 readonly loading=signal(false); readonly saving=signal(false); readonly status=signal(''); readonly error=signal('');
 constructor(){this.cargar();}
 cargar():void {
  if(!this.fecha())return;
  this.loading.set(true);this.error.set('');
  this.http.get<ResumenAdmin>(environment.apiUrl+'/servicio/logros',{params:{fecha:this.fecha()}}).pipe(takeUntilDestroyed(this.destroy)).subscribe({
   next:data=>{this.result.set(data);this.config.modoLogrosHabilitado.set(data.habilitado);this.loading.set(false);},
   error:()=>{this.loading.set(false);this.error.set('No se pudo cargar el progreso. Vuelve a intentar.');}
  });
 }
 cambiarModo(value:boolean):void {
  if(this.saving()||!this.result())return;
  const previous=this.config.modoLogrosHabilitado();this.config.modoLogrosHabilitado.set(value);
  this.saving.set(true);this.error.set('');this.status.set('Guardando…');
  this.config.guardarModoLogros(value).pipe(takeUntilDestroyed(this.destroy)).subscribe({
   next:()=>{this.saving.set(false);this.status.set(value?'Modo de logros habilitado':'Modo de logros deshabilitado');},
   error:()=>{this.config.modoLogrosHabilitado.set(previous);this.saving.set(false);this.status.set('');this.error.set('El cambio no se guardó. Intenta nuevamente.');}
  });
 }
 fechaVisible(value:string):string{return value.split('-').reverse().join('/');}
}
