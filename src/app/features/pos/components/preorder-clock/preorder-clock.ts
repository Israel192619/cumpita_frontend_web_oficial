import { Component, computed, input, OnInit, output, signal } from '@angular/core';
import {
  DEFAULT_PREORDER_DELAY, inferPreorderHour, normalizePreorderTime, PREORDER_SHORTCUTS, PreorderDelay,
  preorderDateLabel, preorderInMinutes, preorderLocalTime, preorderTimeError, twoDigits,
} from './preorder-time';

const dialPositions = Array.from({ length: 12 }, (_, index) => {
  const angle = index * Math.PI / 6;
  return { x: 50 + 39 * Math.sin(angle), y: 50 - 39 * Math.cos(angle) };
});

@Component({
  selector: 'app-preorder-clock',
  templateUrl: './preorder-clock.html',
  styleUrl: './preorder-clock.css',
})
export class PreorderClock implements OnInit {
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
  protected readonly shortcut = signal<PreorderDelay | null>(null);
  protected readonly shortcuts = PREORDER_SHORTCUTS;
  protected readonly positions = dialPositions;
  protected readonly pad = twoDigits;
  private readonly now = signal(preorderLocalTime(new Date()));
  private readonly original = signal<string | null>(null);
  protected readonly today = computed(() => this.now().slice(0, 10));
  protected readonly displayDate = computed(() => this.date() === this.today() ? 'Hoy' : preorderDateLabel(this.date()));
  protected readonly displayHour = computed(() => this.hour() % 12 || 12);
  protected readonly pm = computed(() => this.hour() >= 12);
  protected readonly dialAngle = computed(() => this.selecting() === 'hour' ? this.displayHour() * 30 : this.minute() * 6);
  private readonly selection = computed(() => `${this.date()}T${twoDigits(this.hour())}:${twoDigits(this.minute())}:00`);
  private readonly latestValue = computed(() => {
    const original = this.original();
    return original?.slice(0, 16) === this.selection().slice(0, 16) ? original : this.selection();
  });
  protected readonly error = computed(() => {
    const value = this.latestValue();
    if (this.editing() && value === this.original()) return '';
    return preorderTimeError(value, this.now());
  });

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

  protected pickMinuteOnFace(event: MouseEvent): void {
    if (this.selecting() !== 'minute' || this.disabled()) return;
    const face = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const x = event.clientX - face.left - face.width / 2;
    const y = face.height / 2 - (event.clientY - face.top);
    if (Math.hypot(x, y) < face.width / 8) return;
    this.pickMinute((Math.round(Math.atan2(x, y) * 30 / Math.PI) + 60) % 60);
  }

  protected adjustMinute(event: KeyboardEvent): void {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    this.pickMinute((this.minute() + (event.key === 'ArrowUp' ? 1 : 59)) % 60);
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
