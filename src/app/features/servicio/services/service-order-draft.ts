import { DestroyRef, Injectable, inject, signal } from '@angular/core';

const STORAGE_KEY = 'tonito-order-draft-v2:phone';
const MIGRATION_KEY = 'tonito-service-order-draft-migrated';
const MAX_AGE = 24 * 60 * 60 * 1000;

interface DraftRecord {
  version: number;
  savedAt: number;
  cart: { cantidad: number }[];
}

@Injectable({ providedIn: 'root' })
export class ServiceOrderDraft {
  private readonly revision = signal(0);

  constructor() {
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith(STORAGE_KEY)) this.changed();
    };
    window.addEventListener('storage', onStorage);
    inject(DestroyRef).onDestroy(() => window.removeEventListener('storage', onStorage));
  }

  read<T extends DraftRecord>(userId: number): T | null {
    this.revision();
    try {
      const draft = JSON.parse(localStorage.getItem(this.key(userId)) ?? 'null') as T | null;
      return draft?.version === 1 && Date.now() - draft.savedAt <= MAX_AGE && Array.isArray(draft.cart) ? draft : null;
    } catch {
      return null;
    }
  }

  migrate(userId: number): void {
    try {
      const userLegacyKey = `tonito-order-draft-v1:${userId}:phone`;
      const keys = localStorage.getItem(MIGRATION_KEY) ? [userLegacyKey] : [userLegacyKey, STORAGE_KEY];
      const ownKey = this.key(userId);
      if (localStorage.getItem(ownKey) === null) {
        const previous = keys.map(key => localStorage.getItem(key)).find(Boolean);
        if (previous) localStorage.setItem(ownKey, previous);
      }
      for (const key of keys) localStorage.removeItem(key);
      localStorage.setItem(MIGRATION_KEY, '1');
      this.changed();
    } catch { /* El POS sigue disponible si el navegador bloquea el almacenamiento. */ }
  }

  write(userId: number, draft: DraftRecord | null): void {
    try {
      if (draft) localStorage.setItem(this.key(userId), JSON.stringify(draft));
      else localStorage.removeItem(this.key(userId));
      this.changed();
    } catch { /* El pedido abierto sigue disponible en memoria. */ }
  }

  private key(userId: number): string { return `${STORAGE_KEY}:${userId}`; }
  private changed(): void { this.revision.update(value => value + 1); }
}
