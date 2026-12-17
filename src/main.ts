import { bootstrapApplication } from '@angular/platform-browser';
import { NavigationEnd, Router } from '@angular/router';
import { filter, take } from 'rxjs';
import { appConfig } from './app/app.config';
import { App } from './app/app';

function dismissStartup(): void {
  const startup = document.getElementById('tonito-startup');
  if (!startup) return;

  startup.inert = true;
  startup.setAttribute('aria-hidden', 'true');
  startup.style.pointerEvents = 'none';

  if (matchMedia('(prefers-reduced-motion: reduce)').matches || typeof startup.animate !== 'function') {
    startup.remove();
    return;
  }

  const fade = startup.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration: 180,
    easing: 'ease-out',
    fill: 'forwards',
  });
  fade.onfinish = () => startup.remove();
  fade.oncancel = () => startup.remove();
}

bootstrapApplication(App, appConfig)
  .then(app => {
    const router = app.injector.get(Router);
    if (router.lastSuccessfulNavigation()) dismissStartup();
    else router.events.pipe(filter(event => event instanceof NavigationEnd), take(1)).subscribe(dismissStartup);
  })
  .catch(err => console.error(err));
