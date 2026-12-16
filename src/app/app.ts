import { Component, ElementRef, HostListener, effect, inject, signal, viewChild } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ConnectionNotice } from './shared/components/connection-notice/connection-notice';
import { AppUpdateNotice } from './shared/components/app-update-notice/app-update-notice';
import { DiagnosticoReporter } from './core/services/diagnostico-reporter';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, AppUpdateNotice, ConnectionNotice],
  templateUrl: './app.html',
  styleUrl: './app.css',
  host: { '[style.--app-notices-height.px]': 'noticeHeight()' },
})
export class App {
  protected readonly title = signal('frontend');
  private readonly diagnostico = inject(DiagnosticoReporter);
  private readonly notices = viewChild<ElementRef<HTMLElement>>('notices');
  protected readonly noticeHeight = signal(0);

  constructor() {
    effect(onCleanup => {
      const element = this.notices()?.nativeElement;
      if (!element || typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(() => this.noticeHeight.set(element.offsetHeight));
      observer.observe(element);
      onCleanup(() => observer.disconnect());
    });
  }

  @HostListener('window:offline')
  reportarDesconexion(): void {
    this.diagnostico.conexionPerdida();
  }

  @HostListener('window:tonito:reconnected')
  reportarReconexion(): void {
    this.diagnostico.conexionRestaurada();
  }
}
