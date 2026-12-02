import { Component, signal } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ConnectionNotice } from './shared/components/connection-notice/connection-notice';
import { AppUpdateNotice } from './shared/components/app-update-notice/app-update-notice';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, AppUpdateNotice, ConnectionNotice],
  templateUrl: './app.html',
  styleUrl: './app.css'
})
export class App {
  protected readonly title = signal('frontend');
}
