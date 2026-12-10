import { Component, inject } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ConnectionState } from '../../../core/services/connection-state';
@Component({
  selector: 'app-connection-notice', imports: [DatePipe],
  template: `@if (state.unavailable() && !state.deliveryOfflineActivo()) {
    <aside role="status" aria-live="polite">
      <span class="dot"></span><div><strong>{{ state.restored() ? 'Conexión disponible' : state.offline() ? 'Sin conexión a internet' : 'Servidor no disponible' }}</strong>
      <p>{{ state.restored() ? 'Actualizando los datos. Si esta pantalla no se recupera, vuelve a abrirla.' : 'Reconectando automáticamente. Los cambios requieren conexión.' }}</p>
      @if (state.savedAt(); as at) { <small>Datos guardados · {{ at | date:'dd/MM HH:mm' }} · Solo consulta</small> }
      </div><button type="button" (click)="state.retry()" [disabled]="state.checking()">{{state.checking() ? 'Comprobando…' : 'Reintentar'}}</button>
    </aside>
  }`,
  styles: [`:host{display:block}aside{position:fixed;bottom:16px;left:50%;transform:translateX(-50%);z-index:4000;display:flex;align-items:center;gap:12px;width:min(640px,calc(100% - 24px));box-sizing:border-box;padding:16px;border:1px solid #63bfb5;border-radius:16px;background:#f0fdfa;color:#123d3b;box-shadow:0 8px 30px #0003;font:14px/1.4 system-ui}p{margin:4px 0;font-size:12px}small{display:block;font-size:11px}.dot{width:9px;height:9px;border-radius:50%;background:#0f9488;flex-shrink:0}button{margin-left:auto;border:0;border-radius:10px;background:#087f78;color:white;padding:10px 12px;cursor:pointer;font:inherit}button:disabled{opacity:.6}:host-context([data-theme='dark']) aside{background:#061c1b;color:#d7fffa;border-color:#168e87}@media(max-width:480px){aside{padding:12px;gap:8px}button{font-size:12px;padding:10px}}`]
})
export class ConnectionNotice { readonly state = inject(ConnectionState); }
