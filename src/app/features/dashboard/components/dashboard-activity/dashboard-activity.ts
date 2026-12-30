import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AppCurrencyPipe } from '@app/shared/pipes/app-currency.pipe';
import { DashboardActivityDay, DashboardService } from '../../services/dashboard-service';

const BOLIVIA = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/La_Paz', dateStyle: 'short' });
const MONTH = new Intl.DateTimeFormat('es-BO', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const DATE = new Intl.DateTimeFormat('es-BO', { dateStyle: 'full', timeZone: 'UTC' });
const SHORT_DATE = new Intl.DateTimeFormat('es-BO', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const AMOUNT = new Intl.NumberFormat('es-BO', { maximumFractionDigits: 2 });
const COMPACT_AMOUNT = new Intl.NumberFormat('es-BO', { notation: 'compact', maximumFractionDigits: 1 });

function advanceDate(date: string, days: number): string {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

function dateRange(start: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) => advanceDate(start, index));
}

function monday(date: string): string {
  return advanceDate(date, -((new Date(date).getUTCDay() + 6) % 7));
}

function advanceMonth(month: string, offset: number): string {
  const result = new Date(`${month}-01`);
  result.setUTCMonth(result.getUTCMonth() + offset);
  return result.toISOString().slice(0, 7);
}

@Component({
  selector: 'app-dashboard-activity',
  imports: [AppCurrencyPipe, RouterLink],
  templateUrl: './dashboard-activity.html',
  styleUrl: './dashboard-activity.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardActivity {
  private readonly dashboard = inject(DashboardService);
  private readonly activity = signal<DashboardActivityDay[]>([]);
  private readonly retryCount = signal(0);
  private loadedMonth: string | null = null;
  readonly refresh = input(0);
  readonly showAmounts = input.required<boolean>();
  readonly today = signal(BOLIVIA.format(new Date()));
  readonly selected = signal(this.today());
  readonly month = computed(() => this.selected().slice(0, 7));
  readonly loading = signal(true);
  readonly failed = signal(false);
  readonly compare = signal(false);
  readonly min = Math.min;
  readonly abs = Math.abs;
  readonly weekdayLabels = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
  readonly monthLabel = computed(() => MONTH.format(new Date(`${this.month()}-01`)));
  readonly selectedLabel = computed(() => DATE.format(new Date(this.selected())));
  readonly byDate = computed(() => new Map(this.activity().map(day => [day.fecha, day])));
  readonly monthDates = computed(() => {
    const first = `${this.month()}-01`;
    const next = `${advanceMonth(this.month(), 1)}-01`;
    const start = monday(first);
    const end = monday(advanceDate(next, -1));
    return dateRange(start, Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 7);
  });
  readonly monthSummary = computed(() => {
    const days = this.activity().filter(day => day.fecha.startsWith(this.month()) && day.fecha <= this.today());
    return {
      worked: days.filter(day => day.ordenes > 0).length,
      paid: days.reduce((sum, day) => sum + Math.round(day.cobrado * 100), 0) / 100,
    };
  });
  readonly selectedActivity = computed(() => this.byDate().get(this.selected()));
  readonly weekStart = computed(() => monday(this.selected()));
  readonly weekLabel = computed(() => {
    const start = this.weekStart();
    return `${SHORT_DATE.format(new Date(start))} – ${SHORT_DATE.format(new Date(advanceDate(start, 6)))}`;
  });
  readonly week = computed(() => dateRange(this.weekStart(), 7).map((date, index) => ({
    date,
    name: this.weekdayLabels[index],
    current: date <= this.today() ? this.byDate().get(date) : undefined,
    previous: date <= this.today() ? this.byDate().get(advanceDate(date, -7)) : undefined,
  })));
  readonly weekSummary = computed(() => {
    const week = this.week();
    const worked = week.filter(day => (day.current?.ordenes ?? 0) > 0).length;
    const currentCents = week.reduce((sum, day) => sum + Math.round((day.current?.cobrado ?? 0) * 100), 0);
    const previousCents = week.reduce((sum, day) => sum + Math.round((day.previous?.cobrado ?? 0) * 100), 0);
    return { worked, paid: currentCents / 100, delta: (currentCents - previousCents) / 100 };
  });
  readonly chart = computed(() => {
    const amounts = this.week().flatMap(day => this.compare()
      ? [day.current?.cobrado ?? 0, day.previous?.cobrado ?? 0]
      : [day.current?.cobrado ?? 0]);
    const min = Math.min(0, ...amounts);
    const max = Math.max(0, ...amounts);
    return { min, range: max - min || 1, zero: 100 * -min / (max - min || 1) };
  });

  constructor() {
    effect(onCleanup => {
      const month = this.month();
      this.refresh();
      this.retryCount();
      this.loading.set(month !== this.loadedMonth);
      this.failed.set(false);
      const request = this.dashboard.actividad(month).subscribe({
        next: response => {
          this.loadedMonth = month;
          this.today.set(response.hoy);
          this.activity.set(response.dias);
          this.loading.set(false);
        },
        error: () => {
          this.failed.set(true);
          this.loading.set(false);
        },
      });
      onCleanup(() => request.unsubscribe());
    });
  }

  changeMonth(offset: number): void {
    const month = advanceMonth(this.month(), offset);
    if (month > this.today().slice(0, 7)) return;
    this.selected.set(month === this.today().slice(0, 7)
      ? this.today()
      : advanceDate(`${advanceMonth(month, 1)}-01`, -1));
  }

  select(date: string): void {
    if (date <= this.today()) this.selected.set(date);
  }

  retry(): void { this.retryCount.update(value => value + 1); }

  status(day?: DashboardActivityDay): string {
    if (day?.ordenes) return 'Trabajado';
    return day?.movimientos ? 'Solo cobros o devoluciones' : 'Sin actividad';
  }

  calendarLabel(date: string, day?: DashboardActivityDay): string {
    return `${DATE.format(new Date(date))}, ${this.status(day)}${day && this.showAmounts() ? `, Bs ${AMOUNT.format(day.cobrado)}` : ''}`;
  }

  compactAmount(amount: number): string {
    return Math.abs(amount) >= 1000 ? COMPACT_AMOUNT.format(amount) : AMOUNT.format(amount);
  }

  exactAmount(amount: number): string { return AMOUNT.format(amount); }
}
