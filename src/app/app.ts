import { Component, HostListener, inject, signal } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ConnectionNotice } from './shared/components/connection-notice/connection-notice';
import { AppUpdateNotice } from './shared/components/app-update-notice/app-update-notice';
import { DiagnosticoReporter } from './core/services/diagnostico-reporter';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, AppUpdateNotice, ConnectionNotice],
  templateUrl: './app.html',
  styleUrl: './app.css'
})
export class App {
  protected readonly title = signal('frontend');
  private readonly diagnostico = inject(DiagnosticoReporter);

  @HostListener('window:offline')
  reportarDesconexion(): void {
    this.diagnostico.conexionPerdida();
  }

  @HostListener('window:tonito:reconnected')
  reportarReconexion(): void {
    this.diagnostico.conexionRestaurada();
  }
}
