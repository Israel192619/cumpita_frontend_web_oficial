import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { HttpBackend, HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';

export const connectivityFailure = (error: unknown): boolean =>
  error instanceof HttpErrorResponse && [0, 408, 502, 503, 504].includes(error.status);

@Injectable({ providedIn: 'root' })
export class ConnectionState {
  readonly unavailable = signal(false);
  readonly offline = signal(false);
  readonly deliveryOfflineActivo = signal(false);
  readonly checking = signal(false);
  readonly savedAt = signal<number | null>(null);
  readonly restored = signal(false);
  private timer?: ReturnType<typeof setTimeout>;
  private delay = 5000;
  private readonly raw = new HttpClient(inject(HttpBackend));
  private readonly destroy = inject(DestroyRef);
  private readonly cacheKey = 'tonito-read-cache-v1';
  private entries: Record<string, { at: number; body: unknown }> = {};
  private owner = '';
  private credential = '';

  constructor() {
    this.offline.set(navigator.onLine === false);
    const offline = () => { this.offline.set(true); this.fail(); };
    const online = () => { this.offline.set(false); void this.retry(); };
    window.addEventListener('offline', offline);
    window.addEventListener('online', online);
    this.destroy.onDestroy(() => { clearTimeout(this.timer); window.removeEventListener('offline', offline); window.removeEventListener('online', online); });
    if (this.offline()) this.fail();
  }

  private scope(): void {
    const owner = localStorage.getItem('auth_token') || '';
    if (owner === this.owner && this.owner) return;
    this.owner = owner; this.entries = {};
    try {
      const stored = JSON.parse(sessionStorage.getItem(this.cacheKey) || 'null');
      if (owner && stored?.owner === owner) this.entries = stored.entries || {};
      else sessionStorage.removeItem(this.cacheKey);
    } catch { /* La aplicación sigue funcionando sin almacenamiento. */ }
  }
  private key(url: string, credential: string): string { return JSON.stringify([credential, url]); }
  clear(): void {
    this.entries = {}; this.savedAt.set(null);
    try { sessionStorage.removeItem(this.cacheKey); } catch { /* Sin almacenamiento. */ }
  }
  remember(url: string, credential: string, body: unknown): void {
    this.scope(); if (!this.owner) return;
    this.entries[this.key(url, credential)] = { at: Date.now(), body: structuredClone(body) };
    const newest = Object.entries(this.entries).sort((a,b) => Number(b[0].includes('/me\"'))-Number(a[0].includes('/me\"')) || b[1].at-a[1].at).slice(0,40);
    this.entries = Object.fromEntries(newest);
    try { sessionStorage.setItem(this.cacheKey, JSON.stringify({ owner: this.owner, entries: this.entries })); } catch { /* Caché en memoria si no hay espacio. */ }
  }
  recall(url: string, credential: string): unknown | undefined {
    if (credential) this.credential = credential;
    this.scope(); const entry = this.entries[this.key(url, credential)];
    if (!entry || Date.now()-entry.at > 12*60*60*1000) return undefined;
    this.savedAt.set(this.savedAt() === null ? entry.at : Math.min(this.savedAt()!, entry.at));
    return structuredClone(entry.body);
  }
  fail(credential = ''): void {
    if (credential) this.credential = credential;
    this.unavailable.set(true); this.restored.set(false);
    if (!this.timer && !this.checking()) this.schedule();
  }
  private schedule(): void {
    this.timer = setTimeout(() => { this.timer = undefined; void this.retry(); }, this.delay);
    this.delay = Math.min(30000, this.delay*2);
  }
  async retry(): Promise<void> {
    if (this.checking()) return;
    clearTimeout(this.timer); this.timer = undefined;
    if (navigator.onLine === false) { this.offline.set(true); this.schedule(); return; }
    this.checking.set(true);
    try {
      const credential = this.credential || `Bearer ${localStorage.getItem('auth_token') || ''}`;
      await firstValueFrom(this.raw.get(`${environment.apiUrl}/me`, { headers: { Authorization: credential } }).pipe(timeout(8000)));
      this.delay = 5000; this.restored.set(true);
      window.dispatchEvent(new Event('tonito:reconnected'));
    } catch (error) {
      // Un 401 es una respuesta del servidor, pero exige validar de nuevo la sesión.
      if (error instanceof HttpErrorResponse && error.status === 401) {
        this.restored.set(true); window.dispatchEvent(new Event('tonito:reconnected'));
      } else this.schedule();
    } finally { this.checking.set(false); }
  }
  fresh(): void {
    if (!this.unavailable()) return;
    this.unavailable.set(false); this.restored.set(false); this.savedAt.set(null);
    this.delay=5000; clearTimeout(this.timer); this.timer=undefined;
  }
}
