import { DOCUMENT } from '@angular/common';
import { DestroyRef, inject, Injectable, InjectionToken, NgZone, signal } from '@angular/core';
import { SwUpdate } from '@angular/service-worker';

export const UPDATE_WINDOW = new InjectionToken<Window | null>('UPDATE_WINDOW', {
  providedIn: 'root', factory: () => inject(DOCUMENT).defaultView,
});

@Injectable({ providedIn: 'root' })
export class AppUpdateService {
  private readonly updates = inject(SwUpdate, { optional: true });
  private readonly browser = inject(UPDATE_WINDOW);
  private readonly document = inject(DOCUMENT);
  private readonly zone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);
  readonly available = signal(false);
  readonly revision = signal('');
  readonly recovery = signal(false);
  private checking = false;
  private lastCheck = -Infinity;
  private destroyed = false;

  constructor() {
    const updates = this.updates;
    const browser = this.browser;
    if (!updates?.isEnabled || !browser?.navigator.serviceWorker) return;
    const versions = updates.versionUpdates.subscribe(event => {
      if (event.type === 'VERSION_READY') {
        this.revision.set(event.latestVersion.hash);
        this.available.set(true);
      }
    });
    const recovery = updates.unrecoverable.subscribe(() => {
      this.recovery.set(true);
      this.revision.set('recovery');
      this.available.set(true);
    });
    let timer: ReturnType<typeof setInterval> | undefined;
    const check = () => void this.check();
    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      versions.unsubscribe();
      recovery.unsubscribe();
      if (timer) clearInterval(timer);
      browser.removeEventListener('focus', check);
      browser.removeEventListener('online', check);
      this.document.removeEventListener('visibilitychange', check);
    });
    // La comprobación espera al registro real; no depende de que el POS deje de sondear.
    void browser.navigator.serviceWorker.ready.then(() => {
      if (this.destroyed) return;
      this.zone.runOutsideAngular(() => {
        browser.addEventListener('focus', check);
        browser.addEventListener('online', check);
        this.document.addEventListener('visibilitychange', check);
        timer = setInterval(check, 60_000);
        check();
      });
    }).catch(() => undefined);
  }

  private async check(): Promise<void> {
    if (this.destroyed || this.checking || this.available() || this.document.visibilityState === 'hidden'
      || this.browser?.navigator.onLine === false || Date.now() - this.lastCheck < 30_000) return;
    this.checking = true;
    this.lastCheck = Date.now();
    try {
      await this.updates!.checkForUpdate();
    } catch {
      // Una caída de conexión no interrumpe el trabajo; se reintenta en la próxima revisión.
    } finally {
      this.checking = false;
    }
  }

  reload(): void {
    // Solo tras una acción explícita. Conserva los avisos beforeunload del carrito.
    // Recargar evita mezclar fragmentos de dos versiones (no usamos activateUpdate).
    if (this.available()) this.browser?.location.reload();
  }
}
