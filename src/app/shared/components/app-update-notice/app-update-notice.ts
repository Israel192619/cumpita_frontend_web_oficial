import { Component, effect, inject, signal } from '@angular/core';
import { AppUpdateService } from '../../../core/services/app-update.service';

@Component({
  selector: 'app-update-notice',
  templateUrl: './app-update-notice.html',
  styleUrl: './app-update-notice.css',
})
export class AppUpdateNotice {
  readonly update = inject(AppUpdateService);
  readonly minimized = signal(false);
  readonly confirming = signal(false);
  constructor() {
    effect(() => {
      this.update.revision();
      this.minimized.set(false);
      this.confirming.set(false);
    });
  }
  later(): void { this.confirming.set(false); this.minimized.set(true); }
}
