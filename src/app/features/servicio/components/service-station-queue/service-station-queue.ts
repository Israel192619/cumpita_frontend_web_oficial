import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { Modal } from '../../../../shared/components/modal/modal';
import type { ServicioColaEstacion } from '../../services/servicio-service';
@Component({selector:'app-service-station-queue',imports:[Modal],templateUrl:'./service-station-queue.html',styleUrl:'./service-station-queue.css',changeDetection:ChangeDetectionStrategy.OnPush})
export class ServiceStationQueue {
 readonly queues=input<ServicioColaEstacion[]>([]);
 readonly userId=input<number | null>(null);
 readonly selected=input<number | null>(null);
 readonly focusedKey=input<string | null>(null);
 readonly select=output<number>();
 readonly close=output<void>();
 readonly current=computed(()=>this.queues().find(q=>q.id===this.selected()));
 readonly focusedRow=computed(()=>this.queues().flatMap(q=>[...q.pendientes,...q.terminadas]).find(row=>row.ficha_clave===this.focusedKey()));
 readonly focusedCompleted=computed(()=>this.current()?.terminadas.some(row=>row.ficha_clave===this.focusedKey()) ?? false);
}
