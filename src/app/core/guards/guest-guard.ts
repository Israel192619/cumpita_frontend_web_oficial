import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { catchError, map, of } from 'rxjs';
import { AuthService } from '../services/auth-service';
import { homeForUser } from '../auth/role-access';
export const guestGuard: CanActivateFn = () => {
 const router=inject(Router), auth=inject(AuthService);
 if (localStorage.getItem('auth_token') && !auth.servicioCelularCerrado()) {
   return auth.me().pipe(map(user=>router.createUrlTree([homeForUser(user)])),catchError(()=>of(true)));
 }
 return true;
};
