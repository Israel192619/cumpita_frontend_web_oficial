import { Component, computed, HostListener, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../../core/services/auth-service';
import { isAdministrator } from '../../../core/auth/role-access';

@Component({
  selector: 'app-admin-quick-actions',
  imports: [RouterLink],
  templateUrl: './admin-quick-actions.html',
  styleUrl: './admin-quick-actions.css',
})
export class AdminQuickActions {
  private readonly auth = inject(AuthService);
  readonly visible = computed(() => {
    const user = this.auth.usuarioActual() ?? this.auth.usuarioGuardado();
    return !!user && isAdministrator(user);
  });
  readonly open = signal(false);
  readonly position = signal(this.readPosition());
  private drag: { pointer: number; start: number; origin: number; moved: boolean } | null = null;
  private ignoreClick = false;
  private trigger: HTMLButtonElement | null = null;

  toggle(event: MouseEvent): void {
    this.trigger = event.currentTarget as HTMLButtonElement;
    if (this.ignoreClick && event.detail !== 0) { this.ignoreClick = false; return; }
    this.ignoreClick = false;
    this.open.update(value => !value);
  }

  close(restoreFocus = false): void {
    this.open.set(false);
    if (restoreFocus) this.trigger?.focus();
  }

  @HostListener('document:keydown.escape')
  escape(): void { if (this.open()) this.close(true); }

  @HostListener('window:resize')
  resize(): void { this.position.update(value => this.clamp(value)); }

  startDrag(event: PointerEvent): void {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    this.drag = { pointer: event.pointerId, start: event.clientY, origin: this.position(), moved: false };
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  }

  moveDrag(event: PointerEvent): void {
    if (!this.drag || this.drag.pointer !== event.pointerId) return;
    const delta = event.clientY - this.drag.start;
    if (Math.abs(delta) > 5) {
      this.drag.moved = true;
      this.open.set(false);
      this.position.set(this.clamp(this.drag.origin + delta));
      event.preventDefault();
    }
  }

  endDrag(event: PointerEvent): void {
    if (!this.drag || this.drag.pointer !== event.pointerId) return;
    const target = event.currentTarget as HTMLElement;
    if (target.hasPointerCapture?.(event.pointerId)) target.releasePointerCapture(event.pointerId);
    this.ignoreClick = this.drag.moved;
    this.drag = null;
    try { localStorage.setItem('admin_quick_actions_y', String(this.position())); } catch { /* Posición temporal. */ }
  }

  private clamp(value: number): number {
    const margin = Math.min(150, window.innerHeight / 2);
    return Math.max(margin, Math.min(window.innerHeight - margin, value));
  }
  private readPosition(): number {
    try {
      const stored = localStorage.getItem('admin_quick_actions_y');
      if (stored !== null && Number.isFinite(Number(stored))) return this.clamp(Number(stored));
    } catch { /* Almacenamiento no disponible. */ }
    return this.clamp(window.innerHeight * .35);
  }
}
