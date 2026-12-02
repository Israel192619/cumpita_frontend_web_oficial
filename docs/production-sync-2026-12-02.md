# Sincronización con producción · 2026-12-02

Producción: main-4884B96195DB.js. El build original local compila, pero no es idéntico: 130 archivos del manifiesto coinciden y 20 difieren o sobran, incluidos cuatro gráficos antiguos sin publicar. No se copiaron binarios compilados al repositorio ni se modificó el servidor.

Se verificaron módulos con hashes, referencias de importación y el mapa stats de Angular. El arranque es equivalente al normalizar nombres de variables, referencias de módulos y la declaración pura del interceptor TV, insertada antes en una publicación parcial. Se comprobó la reexportación del servicio de autenticación para preservar su identidad.

Dos diferencias de código identificadas: Cocina tenía el sonido Jyecell preparado localmente, mientras producción conserva tonos; el panel administrativo local evita duplicar material y nombre, mientras producción lo muestra si existe. Se verificaron las variantes de producción recompilando y comparando su código; este commit usa esas variantes. Los dos archivos locales originales siguen en el directorio de trabajo como cambios sin commit.

El build de las variantes de producción compila. La comparación normalizada confirma Cocina y arranque; los demás módulos coinciden directamente o tras renombrar importaciones verificadas. Los archivos de desarrollo y fuentes no observables en el build se conservan fuera del commit.

Pruebas del directorio local: 266 aprobadas y una fallida (asset-url.spec.ts espera una IP LAN, environment.ts local usa localhost). No se alteró configuración privada ni se ajustaron pruebas para forzar su resultado.

Pendientes conservados:

- src/app/features/cocina/pages/cocina-home/cocina-home.ts
- src/app/features/servicio-logros-admin/servicio-logros-admin.html
- proxy.conf.json
- .codex-tmp/frontend-22d2a3c.tgz
- .codex-tmp/frontend-62e0d6b.tar.gz
- .codex-tmp/frontend-cancelaciones-kds.tgz
- .codex-tmp/frontend-cocina-sin-duplicados.tgz
- .codex-tmp/frontend-dashboard-ac1a666.tgz
- .codex-tmp/frontend-dashboard-contraste.tgz
- .codex-tmp/frontend-dividir-destino.tgz
- .codex-tmp/frontend-tipo-destino-pos.tgz
- public/audio/nuevo-pedido-jyecell.mp3
- public/images/logros/brujula-jack-sparrow.png
- public/images/logros/doom-banner.jpg
- public/images/logros/doom.png
- public/images/logros/tempad.png

La interfaz de descuentos de Cliente se contrastó con las reglas del controlador Laravel desplegado (producto_id, tipo, valor, activo). environment.ts y proxy.conf.json son configuraciones de desarrollo y no se sincronizaron como si fueran producción. El HTML publicado conserva una precarga del servicio antiguo de autenticación; el nuevo build precarga el servicio actual, sin cambiar el código ejecutado.

Validación del contenido exacto de este commit (directorio separado del trabajo local): 267 pruebas aprobadas en 34 archivos. Los archivos de trabajo del usuario se comprobaron contra el respaldo y permanecen idénticos byte a byte.
