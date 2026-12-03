import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
@Component({selector:'app-service-fortress-frame',changeDetection:ChangeDetectionStrategy.OnPush,
 host:{'[attr.data-tier]':'level()','aria-hidden':'true'},
 template: `
  @if (level() === 6) {
   <span class="power-frame">
    <span class="power-trace power-top"></span>
    <span class="power-trace power-bottom"></span>
    <span class="power-trace power-left"></span>
    <span class="power-trace power-right"></span>
    <span class="power-sigil power-northwest"></span>
    <span class="power-sigil power-northeast"></span>
    <span class="power-sigil power-southwest"></span>
    <span class="power-sigil power-southeast"></span>
   </span>
  } @else if (level() === 5) {
   <span class="time-frame">
    <span class="time-runes time-top"></span>
    <span class="time-runes time-bottom"></span>
    <span class="time-runes time-left"></span>
    <span class="time-runes time-right"></span>
    <span class="time-seal time-north"></span>
    <span class="time-seal time-south"></span>
    <span class="time-seal time-west"></span>
    <span class="time-seal time-east"></span>
   </span>
  } @else if (level() > 14) {
   <span class="cine-frame"></span>
  } @else if (level() > 0) {
   <span class="fortress-edge"></span><span class="fortress-rivets"></span>
   <span class="fortress-corner top-left"></span><span class="fortress-corner top-right"></span>
   <span class="fortress-corner bottom-left"></span><span class="fortress-corner bottom-right"></span>
   <span class="fortress-inlays inlays-left">@for(position of sidePositions();track position){<i [style.top.%]="position"></i>}</span>
   <span class="fortress-inlays inlays-right">@for(position of sidePositions();track position){<i [style.top.%]="position"></i>}</span>
   <span class="fortress-inlays inlays-top">@for(position of crownPositions();track position){<i [style.left.%]="position"></i>}</span>
   <span class="fortress-inlays inlays-bottom">@for(position of crownPositions();track position){<i [style.left.%]="position"></i>}</span>
  }
 `,
 styleUrl:'./service-fortress-frame.css'})
export class ServiceFortressFrame {
 readonly level=input(0);
 readonly sidePositions=computed(()=>this.positions([0,2,3,4,6,0,0,5,6,7,8,8,8,8,8]));
 readonly crownPositions=computed(()=>this.positions([0,0,1,2,3,0,0,3,4,5,6,6,6,6,6]));
 private positions(counts:number[]):number[]{
  const count=counts[Math.max(0,Math.min(counts.length-1,this.level()))]||0;
  return Array.from({length:count},(_,index)=>(index+1)*100/(count+1));
 }
}
