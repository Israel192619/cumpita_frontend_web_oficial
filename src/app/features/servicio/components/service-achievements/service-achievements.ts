import { aparienciaLogroCine, nivelVisualLogro, nombreVisibleLogro, type LogroCine } from './service-achievement-appearance';
import { ServiceFortressFrame } from '../service-fortress-frame/service-fortress-frame';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import type { ServicioLogrosResumen } from '../../services/servicio-service';
import { ConnectionState } from '../../../../core/services/connection-state';
import { ThemeService } from '../../../../core/services/theme-service';

@Component({
 selector: 'app-service-achievements', imports: [ServiceFortressFrame], changeDetection: ChangeDetectionStrategy.OnPush,
 templateUrl: './service-achievements.html', styleUrls: ['./service-achievements.css', './service-achievements-space.css', './service-achievements-cine.css']
})
export class ServiceAchievements {
 readonly summary = input<ServicioLogrosResumen | null>(null);
 readonly connection = inject(ConnectionState);
 readonly closed = computed(() => Math.max(0, this.summary()?.fichas_cerradas || 0));
 readonly helped = computed(() => Math.max(0, this.summary()?.fichas_ayudadas || 0));
 readonly total = computed(() => Math.max(0, this.summary()?.puntos ?? this.closed()));
 readonly available = computed(() => !!this.summary() && this.summary()!.fecha >= (this.summary()!.habilitado_desde ?? '2026-11-18'));
 readonly isHistory = computed(() => this.summary()?.es_historial ?? this.summary()?.fecha !== new Intl.DateTimeFormat('en-CA',{timeZone:'America/La_Paz',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()));
 readonly goals = computed(() => this.available() ? (this.summary()?.metas || []).filter(goal => !this.isHistory() || this.total() >= goal.cantidad)
  .map(goal => ({ ...goal, nombre: nombreVisibleLogro(goal.nombre) })) : []);
 readonly level = computed(() => this.goals().filter(g => this.total() >= g.cantidad).length);
 readonly current = computed<ServicioLogrosResumen['metas'][number] | undefined>(() => this.goals()[this.level()-1]);
 readonly visualLevel = computed(() => nivelVisualLogro(this.current()));
 readonly cine = computed(() => aparienciaLogroCine(this.current()));
 readonly material = computed(() => this.current()?.nombre ?? '');
 readonly next = computed<ServicioLogrosResumen['metas'][number] | undefined>(() => this.goals()[this.level()]);
 readonly progress = computed(() => this.next() ? Math.min(100, this.total()/this.next()!.cantidad*100) : 100);
 readonly dayLabel = computed(() => this.summary()?.fecha.split('-').reverse().join('/') || '');
 readonly celebration = signal<{ key: string; name: string; cantidad: number; guantelete: boolean; compass: boolean; lightsaber: boolean; ring: boolean; delorean: boolean; stormbreaker: boolean; tempad: boolean; yggdrasil: boolean; doom: boolean; matrix: boolean; edison: boolean; luna: boolean; iss: boolean; voyager: boolean; cine?: LogroCine; message: string } | null>(null);
 private readonly destroy = inject(DestroyRef);
 private readonly themeService = inject(ThemeService);
 private readonly storageKey = 'servicio_logros_avisados_v2';
 private seenInMemory: Record<string,number> = {};
 private activeKey = '';
 private timer?: ReturnType<typeof setTimeout>;

 constructor() {
  effect(() => this.checkAchievement());
  const visible = () => this.checkAchievement();
  document.addEventListener('visibilitychange', visible);
  this.destroy.onDestroy(() => {
   clearTimeout(this.timer);
   document.removeEventListener('visibilitychange', visible);
  });
 }

 dismissCelebration(): void {
  clearTimeout(this.timer); this.timer=undefined; this.celebration.set(null);
 }

 private checkAchievement(): void {
  const summary=this.summary(); if(!summary)return;
  const key=summary.usuario_id+':'+summary.fecha, level=this.level();
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/La_Paz',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  if(key!==this.activeKey || summary.fecha!==today)this.dismissCelebration();
  this.activeKey=key;
  if(!this.available() || summary.fecha!==today || this.connection.unavailable() || document.visibilityState!=='visible')return;
  let seen:Record<string,number>={...this.seenInMemory};
  try {
   const stored=JSON.parse(localStorage.getItem(this.storageKey)||'{}');
   if(stored && typeof stored==='object' && !Array.isArray(stored)) {
    for(const [storedKey,value] of Object.entries(stored))seen[storedKey]=Math.max(Number(value)||0,Number(seen[storedKey])||0);
   }
  } catch { /* La deduplicación sigue funcionando en memoria. */ }
  const known=Math.max(0,Number(seen[key])||0);
  if(level>known && this.current()) {
   this.dismissCelebration();
   const goal=this.current()!, appearance=this.visualLevel();
   this.celebration.set({key:key+':'+level,name:goal.nombre,cantidad:goal.cantidad,guantelete:appearance===6,compass:appearance===1,lightsaber:appearance===2,ring:appearance===3,delorean:appearance===4,stormbreaker:appearance===5,tempad:appearance===7,yggdrasil:appearance===8,doom:appearance===9,matrix:appearance===10,edison:appearance===11,luna:appearance===12,iss:appearance===13,voyager:appearance===14,cine:this.cine(),message:appearance===12?'¡Un gran salto: llegaste a la Luna!':appearance===13?'¡Alcanzaste la Estación Espacial Internacional!':appearance===14?'¡Alcanzaste Voyager 1!':appearance===10?'¡Alcanzaste las Pastillas Roja y Azul!':'¡Alcanzaste '+(appearance===5?'':(appearance===1 || appearance===9 || appearance===11)?'la ':'el ')+this.material()+'!'});
   this.timer=setTimeout(()=>{this.timer=undefined;this.celebration.set(null);},2800);
  }
  if(!(key in seen) || level>known) {
   seen[key]=Math.max(level,known);
   this.seenInMemory=Object.fromEntries(Object.entries(seen).slice(-90));
   try {localStorage.setItem(this.storageKey,JSON.stringify(this.seenInMemory));} catch { /* No afecta al conteo del servidor. */ }
  }
  if ((this.visualLevel() === 5 || this.visualLevel() === 6) && level > known) {
   // El registro del logro evita que una recarga vuelva a sustituir la elección manual.
   untracked(() => {
    if (this.themeService.theme() === 'light') {
     try { this.themeService.toggle(); } catch { /* El tema se aplica aunque el navegador impida guardarlo. */ }
    }
   });
  }
 }

}


