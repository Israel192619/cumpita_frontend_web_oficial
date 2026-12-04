import { ApplicationConfig, ErrorHandler, importProvidersFrom, LOCALE_ID, provideBrowserGlobalErrorListeners, isDevMode } from '@angular/core';
import { registerLocaleData } from '@angular/common';
import localeEsBo from '@angular/common/locales/es-BO';
import { provideRouter } from '@angular/router';

import { routes } from './app.routes';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { jwtInterceptor } from './core/interceptors/jwt-interceptor';
import { authInterceptor } from './core/interceptors/auth-interceptor';
import { provideAnimations } from '@angular/platform-browser/animations';
import { provideToastr } from 'ngx-toastr';
import { MatDialogModule } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { continuityInterceptor } from './core/interceptors/continuity-interceptor';
import { errorInterceptor } from './core/interceptors/error-interceptor';
import { tvSessionInterceptor } from './core/interceptors/tv-session-interceptor';
import { provideServiceWorker } from '@angular/service-worker';
import { DiagnosticoErrorHandler } from './core/services/diagnostico-reporter';

registerLocaleData(localeEsBo);

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    { provide: ErrorHandler, useClass: DiagnosticoErrorHandler },
    { provide: LOCALE_ID, useValue: 'es-BO' },
    provideRouter(routes),
    provideHttpClient(
      withInterceptors([jwtInterceptor, authInterceptor, errorInterceptor, tvSessionInterceptor, continuityInterceptor])
    ),
    provideAnimations(),
    provideToastr({ preventDuplicates: true, maxOpened: 3, autoDismiss: true, closeButton: true, easeTime: 180 }),
    importProvidersFrom(
      MatDialogModule,
      MatButtonModule
    ),
    provideServiceWorker('tonito-sw.js', {
      enabled: !isDevMode(),
      registrationStrategy: 'registerImmediately'
    })
  ]
};
