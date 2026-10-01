import { HttpInterceptorFn } from '@angular/common/http';

export const jwtInterceptor: HttpInterceptorFn = (req, next) => {
  let serviceEditToken: string | null = null;
  try {
    if (globalThis.location?.pathname.startsWith('/servicio/editar-pedido')) {
      serviceEditToken = sessionStorage.getItem('servicio_edicion_token');
    }
  } catch {
    serviceEditToken = null;
  }
  const token = serviceEditToken || localStorage.getItem('auth_token');
  if (token && !req.headers.has('Authorization')) {
    req = req.clone({
      setHeaders: {
        Authorization: `Bearer ${token}`,
        ...(serviceEditToken ? { 'X-Service-Session': '1', 'X-Service-Request': '1' } : {}),
      }
    });
  }


  return next(req);
};
