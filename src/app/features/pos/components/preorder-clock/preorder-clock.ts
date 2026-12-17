import { ChangeDetectorRef, Component, computed, ElementRef, inject, input, OnDestroy, OnInit, output, signal, viewChild } from '@angular/core';
import { Icon } from '../../../../shared/components/icon/icon';
import {
  DEFAULT_PREORDER_DELAY, inferPreorderHour, normalizePreorderTime, PREORDER_SHORTCUTS, PreorderDelay,
  preorderDateLabel, preorderInMinutes, preorderLocalTime, preorderTimeError, twoDigits,
} from './preorder-time';

const dialPositions = Array.from({ length: 12 }, (_, index) => {
  const angle = index * Math.PI / 6;
  return { x: 50 + 39 * Math.sin(angle), y: 50 - 39 * Math.cos(angle) };
});

interface DialPointer {
  id: number;
  centerX: number;
  centerY: number;
  deadZone: number;
  startX: number;
  startY: number;
  label: number | undefined;
  mode: 'hour' | 'minute';
  initialHour: number;
  moved: boolean;
}

@Component({
  selector: 'app-preorder-clock',
  imports: [Icon],
  templateUrl: './preorder-clock.html',
  styleUrl: './preorder-clock.css',
})
export class PreorderClock implements OnInit, OnDestroy {
  readonly initialValue = input<string | null>(null);
  readonly editing = input(false);
  readonly disabled = input(false);
  readonly confirmLabel = input('Listo');
  readonly confirmed = output<string>();

  protected readonly date = signal('');
  protected readonly hour = signal(0);
  protected readonly minute = signal(0);
  protected readonly selecting = signal<'hour' | 'minute'>('hour');
  protected readonly changingDate = signal(false);
  protected readonly typingTime = signal(false);
  protected readonly typedHour = signal('');
  protected readonly typedMinute = signal('');
  protected readonly validTypedHour = computed(() => {
    const value = this.typedHour();
    return /^\d{1,2}$/.test(value) && +value >= 1 && +value <= 12;
  });
  protected readonly validTypedMinute = computed(() => {
    const value = this.typedMinute();
    return /^\d{1,2}$/.test(value) && +value <= 59;
  });
  private readonly manualHour = viewChild<ElementRef<HTMLInputElement>>('manualHour');
  private readonly changeDetector = inject(ChangeDetectorRef);
  protected readonly shortcut = signal<PreorderDelay | null>(null);
  protected readonly shortcuts = PREORDER_SHORTCUTS;
  protected readonly positions = dialPositions;
  protected readonly pad = twoDigits;
  private readonly now = signal(preorderLocalTime(new Date()));
  private readonly original = signal<string | null>(null);
  protected readonly today = computed(() => this.now().slice(0, 10));
  protected readonly displayDate = computed(() => preorderDateLabel(this.date(), this.today()));
  protected readonly displayHour = computed(() => this.hour() % 12 || 12);
  protected readonly pm = computed(() => this.hour() >= 12);
  protected readonly dialAngle = computed(() => this.selecting() === 'hour' ? this.displayHour() * 30 : this.minute() * 6);
  private readonly selection = computed(() => `${this.date()}T${twoDigits(this.hour())}:${twoDigits(this.minute())}:00`);
  private readonly latestValue = computed(() => {
    const original = this.original();
    return original?.slice(0, 16) === this.selection().slice(0, 16) ? original : this.selection();
  });
  protected readonly error = computed(() => {
    if (this.typingTime()) {
      if (!this.validTypedHour()) return 'Escribe una hora entre 1 y 12.';
      if (!this.validTypedMinute()) return 'Escribe los minutos entre 00 y 59.';
    }
    const value = this.latestValue();
    if (this.editing() && value === this.original()) return '';
    return preorderTimeError(value, this.now());
  });
  private pointer: DialPointer | null = null;
  private moveFrame = 0;

  ngOnDestroy(): void { cancelAnimationFrame(this.moveFrame); }

  ngOnInit(): void {
    const now = new Date();
    this.now.set(preorderLocalTime(now));
    const original = normalizePreorderTime(this.initialValue());
    this.original.set(original);
    const defaultValue = preorderInMinutes(DEFAULT_PREORDER_DELAY, now);
    this.setValue(original ?? defaultValue);
    if (!original || (!this.editing() && original === defaultValue)) this.shortcut.set(DEFAULT_PREORDER_DELAY);
  }

  protected pickDate(value: string): void {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
    this.refreshTime();
    this.date.set(value);
    this.shortcut.set(null);
    this.changingDate.set(false);
  }

  protected pickShortcut(delay: PreorderDelay): void {
    const now = this.refreshTime();
    if (this.date() !== this.today()) return;
    const value = preorderInMinutes(delay, now);
    // Los atajos parten de ahora. Si cruzan medianoche, el reloj muestra la fecha resultante.
    this.setValue(value);
    this.syncTypedTime();
    this.shortcut.set(delay);
  }

  protected dialLabel(index: number): string {
    return this.selecting() === 'hour' ? String(index || 12) : twoDigits(index * 5);
  }

  protected pickDial(index: number): void {
    if (this.selecting() === 'hour') {
      this.pickHour(index || 12);
      this.selecting.set('minute');
    } else {
      this.pickMinute(index * 5);
    }
  }

  protected startDial(event: PointerEvent): void {
    if (this.disabled() || this.pointer || event.button !== 0) return;
    const face = event.currentTarget as HTMLElement;
    const bounds = face.getBoundingClientRect();
    const label = (event.target as HTMLElement).closest<HTMLElement>('[data-dial-label]')?.dataset['dialLabel'];
    this.refreshTime();
    this.pointer = {
      id: event.pointerId, centerX: bounds.left + bounds.width / 2, centerY: bounds.top + bounds.height / 2,
      deadZone: bounds.width / 8, startX: event.clientX, startY: event.clientY,
      label: label === undefined ? undefined : Number(label), mode: this.selecting(), initialHour: this.hour(), moved: false,
    };
    face.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  protected moveDial(event: PointerEvent): void {
    const pointer = this.pointer;
    if (!pointer || pointer.id !== event.pointerId || this.disabled()) return;
    if (!pointer.moved && Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY) < 5) return;
    pointer.moved = true;
    cancelAnimationFrame(this.moveFrame);
    this.moveFrame = requestAnimationFrame(() => this.applyDialPoint(pointer, event.clientX, event.clientY));
  }

  protected finishDial(event: PointerEvent): void {
    const pointer = this.pointer;
    if (!pointer || pointer.id !== event.pointerId) return;
    this.cancelDial(event);
    if (this.disabled()) return;
    if (!pointer.moved && pointer.label !== undefined) {
      this.pickDial(pointer.label);
    } else if (this.applyDialPoint(pointer, event.clientX, event.clientY) && pointer.mode === 'hour') {
      this.selecting.set('minute');
    }
  }

  protected cancelDial(event: PointerEvent): void {
    if (this.pointer?.id !== event.pointerId) return;
    cancelAnimationFrame(this.moveFrame);
    this.pointer = null;
  }

  private applyDialPoint(pointer: DialPointer, clientX: number, clientY: number): boolean {
    const x = clientX - pointer.centerX;
    const y = pointer.centerY - clientY;
    if (Math.hypot(x, y) < pointer.deadZone) return false;
    const steps = pointer.mode === 'hour' ? 12 : 60;
    const step = (Math.round(Math.atan2(x, y) * steps / (2 * Math.PI)) + steps) % steps;
    if (pointer.mode === 'hour') {
      this.hour.set(inferPreorderHour(this.date(), step, this.minute(), pointer.initialHour, this.now()));
    } else {
      this.minute.set(step);
    }
    this.shortcut.set(null);
    return true;
  }

  protected toggleTyping(): void {
    if (this.typingTime()) {
      this.typingTime.set(false);
      return;
    }
    this.syncTypedTime();
    this.typingTime.set(true);
    // En móvil, el foco debe tomarse durante el toque que abrió el campo.
    this.changeDetector.detectChanges();
    this.manualHour()?.nativeElement.focus({ preventScroll: true });
    this.manualHour()?.nativeElement.select();
  }

  protected typeTime(field: 'hour' | 'minute', target: HTMLInputElement): void {
    const text = target.value.replace(/[^0-9]/g, '').slice(0, 2);
    if (target.value !== text) target.value = text;
    this.shortcut.set(null);
    if (field === 'hour') {
      this.typedHour.set(text);
      if (!this.validTypedHour()) return;
      this.refreshTime();
      // El período manual sólo cambia con el botón a. m. / p. m.
      this.hour.set((+text % 12) + (this.pm() ? 12 : 0));
    } else {
      this.typedMinute.set(text);
      if (this.validTypedMinute()) this.pickMinute(+text);
    }
  }

  protected padTimeField(field: 'hour' | 'minute'): void {
    if (field === 'hour' && this.validTypedHour()) this.typedHour.set(twoDigits(this.displayHour()));
    if (field === 'minute' && this.validTypedMinute()) this.typedMinute.set(twoDigits(this.minute()));
  }

  private syncTypedTime(): void {
    this.typedHour.set(twoDigits(this.displayHour()));
    this.typedMinute.set(twoDigits(this.minute()));
  }

  protected adjustMinute(event: KeyboardEvent): void {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    this.pickMinute((this.minute() + (event.key === 'ArrowUp' ? 1 : 59)) % 60);
    if (this.typingTime()) this.typedMinute.set(twoDigits(this.minute()));
  }

  protected pickMinute(value: number): void {
    if (!Number.isInteger(value) || value < 0 || value > 59) return;
    this.refreshTime();
    this.minute.set(value);
    this.shortcut.set(null);
  }

  protected pickHour(value: number): void {
    if (!Number.isInteger(value) || value < 1 || value > 12) return;
    this.refreshTime();
    this.hour.set(inferPreorderHour(this.date(), value, this.minute(), this.hour(), this.now()));
    this.shortcut.set(null);
  }

  protected pickPeriod(pm: boolean): void {
    this.refreshTime();
    this.hour.set(this.hour() % 12 + (pm ? 12 : 0));
    this.shortcut.set(null);
  }

  protected confirm(): void {
    this.refreshTime();
    if (!this.disabled() && !this.error()) this.confirmed.emit(this.latestValue());
  }

  private setValue(value: string): void {
    this.date.set(value.slice(0, 10));
    this.hour.set(Number(value.slice(11, 13)));
    this.minute.set(Number(value.slice(14, 16)));
  }

  private refreshTime(): Date {
    const now = new Date();
    this.now.set(preorderLocalTime(now));
    return now;
  }
}
