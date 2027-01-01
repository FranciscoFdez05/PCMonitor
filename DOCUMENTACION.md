# Documentación de PCMonitor

[Volver al README](README.md) · [Read in English](DOCUMENTATION.en.md)

- [Arquitectura](#arquitectura)
- [Estructura de carpetas](#estructura-de-carpetas)
- [Sensores](#sensores)
- [Interfaz web](#interfaz-web)
- [Torre 3D](#torre-3d)
- [Configuración](#configuración)
- [Línea de comandos](#línea-de-comandos)
- [API](#api)
- [Protocolo del lector de sensores](#protocolo-del-lector-de-sensores)
- [Seguridad](#seguridad)
- [Acciones de energía](#acciones-de-energía)
- [Instalador](#instalador)
- [Portable](#portable)
- [Compilación](#compilación)
- [Pruebas](#pruebas)
- [Publicación](#publicación)

## Arquitectura

```
iPhone (Safari o pantalla de inicio) en una red permitida
   | HTTP 47800 o HTTPS 47443
Firewall de Windows  (solo las redes permitidas)
   |
PCMonitor.exe  (servicio de Windows en Rust, cuenta LocalSystem)
   | solo mientras hay una página abierta
PCMonitor.Sensors.exe  (.NET 10)
   | LibreHardwareMonitorLib + driver PawnIO
Sensores
```

Son dos ejecutables, para que lo que está siempre en marcha sea lo mínimo:

- **PCMonitor.exe** sirve la web incrustada, controla el acceso y ejecuta las acciones de energía. Sin visitas espera sin usar CPU, con unos 2,5 MB de memoria propia.
- **PCMonitor.Sensors.exe** lee los sensores. El servicio lo abre con la primera página y lo cierra 30 segundos después de la última, y entonces devuelve toda su memoria. Usa .NET porque LibreHardwareMonitorLib, que reconoce cientos de chips, está escrita para él.

Se comunican por la entrada y la salida estándar, sin puertos. No hay base de datos.

Una sola lectura por segundo sirve a todas las páginas abiertas. Si un móvil va lento, se salta lecturas en lugar de acumularlas.

## Estructura de carpetas

| Ruta | Contenido |
|---|---|
| `src/PCMonitor.Sensors` | Lectura, filtrado, alertas e historial (C#) |
| `src/PCMonitor/src` | Servicio (Rust) |
| `src/PCMonitor/src/main.rs`, `service.rs` | Línea de comandos y servicio de Windows |
| `src/PCMonitor/src/server.rs`, `http.rs`, `api.rs` | Puertos, conexiones y API |
| `src/PCMonitor/src/assets.rs`, `build.rs` | Archivos de la web, comprimidos al compilar e incrustados |
| `src/PCMonitor/src/config.rs`, `log.rs` | Ajustes guardados y Visor de eventos |
| `src/PCMonitor/src/security.rs`, `hardening.rs` | Token, sesiones, límites de acceso, registro y protecciones del proceso |
| `src/PCMonitor/src/network.rs`, `firewall.rs`, `certificate.rs` | Redes permitidas, regla del firewall y certificado |
| `src/PCMonitor/src/power.rs` | Suspender, apagar y cerrar la sesión de Windows |
| `src/PCMonitor/src/sensors.rs` | Abre y cierra el lector y reparte cada lectura |
| `src/PCMonitor/wwwroot` | Interfaz web, sin frameworks ni compilación, con three.js r188 |
| `src/PCMonitor/src/tests.rs`, `tests/PCMonitor.Tests` | Pruebas del servicio y del lector |
| `src/PCMonitor/src/portable.rs` | Lo que solo tiene el portable |
| `tests/release` | Prueba de los archivos finales en GitHub Actions |
| `installer` | Instalación, desinstalación, empaquetado y licencias de terceros |
| `.github/workflows/release.yml` | Pruebas en cada cambio y borrador de la release al subir una etiqueta |
| `.cargo/config.toml` | Opciones del compilador: runtime de C++ incluido y Control Flow Guard |

## Sensores

- **Cuándo se lee:** cada segundo mientras haya una página abierta. Al ocultar la página se cierra la conexión, y sin conexiones no se lee nada. Los discos se actualizan cada 5 lecturas.
- **Historial:** los últimos 300 segundos, en memoria. Si pasan más de 10 segundos sin lecturas se vacía, para no unir con una línea dos momentos distintos.
- **Tras una suspensión:** se vuelven a abrir los sensores, porque los accesos anteriores pueden quedar inservibles. También se reabren si una lectura falla.
- **Valores descartados:** temperaturas por debajo de 1 °C o por encima de 125 °C (sondas sin conectar), consumos de CPU a 0 W y tiempos de la RAM.
- **Chips de la placa:** el chip Super I/O da la temperatura del chipset (PCH), de la placa y del zócalo de la CPU. LibreHardwareMonitorLib lee todas las sondas de los chips Nuvoton, pero en las placas que no conoce no publica la del chipset, así que `BoardProbes.cs` la toma de sus campos privados. Al actualizar la biblioteca hay que comprobar con `--list-sensors` que sigue apareciendo `Chipset`. Las sondas numeradas no se muestran si se conoce la de la placa o la del chipset, porque suelen estar repetidas o sin conectar; `--list-sensors` las enseña todas.
- **Líquida de MSI:** `CoolerProbes.cs` obtiene la potencia de cada ventilador, que LibreHardwareMonitorLib lee pero no publica.
- **Ventiladores a 0 RPM:** "Parado" si es de la gráfica o si ha girado antes; "Sin señal" en los demás casos.

### Alertas

| Componente | Aviso | Alerta |
|---|---|---|
| CPU | 90 °C | 98 °C |
| GPU | 84 °C | 92 °C |
| Líquido | 50 °C | 60 °C |
| Bomba | | 0 RPM |
| RAM | 75 °C o 95 % de uso | 85 °C |
| Chipset o placa | 85 °C | 95 °C |
| Disco | Límite de aviso del propio disco (70 °C si no lo publica), 95 % ocupado o 10 % de vida útil | Límite crítico del propio disco (80 °C si no lo publica) |

Se definen en `src/PCMonitor.Sensors/AlertRules.cs`. Solo se evalúan con la web abierta: no hay notificaciones.

## Interfaz web

- **Diseño:** en el móvil, la torre arriba y un panel con tres alturas: solo el estado, media pantalla o casi completa. A partir de 900 píxeles de ancho, o en horizontal desde 660, la torre y el panel van uno al lado del otro.
- **Secciones:** **Resumen**, **CPU**, **GPU**, **Ventil.** y **Más**. CPU y GPU solo aparecen si se detectan.
- **Detalle de un componente:** al pulsar una pieza, su etiqueta o su fila, el panel muestra solo ese componente, con todos sus sensores y los mínimos y máximos desde que se abrió la página.
- **Conexión:** si no llegan datos en 5 segundos, comprueba si el PC responde y reintenta cada 3 segundos.
- **Navegadores:** usa `Map.groupBy`, disponible en Safari desde iOS 17.4. La torre necesita WebGL; sin él, los números siguen funcionando.

| Archivo de `wwwroot/js` | Función |
|---|---|
| `app.js` | Arranque, acceso, secciones y confirmaciones |
| `api.js`, `stream.js` | Peticiones y conexión en vivo |
| `state.js`, `format.js`, `dom.js` | Datos actuales, textos y utilidades |
| `views.js`, `charts.js`, `sheet.js`, `settings.js` | Secciones, gráficas, panel deslizante y ajustes |
| `tower.js`, `towerLayout.js`, `towerShapes.js`, `towerStickers.js`, `heatMap.js` | Torre 3D y modo Calor |

## Torre 3D

Reproduce un montaje concreto: una Lian Li PC-O11 Dynamic blanca con una MSI MEG CORELIQUID S360 y el radiador en el lateral, con tres ventiladores Corsair delante y los tres MSI de la líquida detrás. Hay además dos ventiladores arriba y dos abajo. Windows no puede detectar la caja ni la posición de las piezas, así que esa disposición está escrita a mano:

- `js/towerLayout.js`: medidas de la caja, número de ventiladores arriba y abajo, ventiladores del radiador con su sensor, textos y ventiladores de la gráfica, y si se muestran las pegatinas (`hasStickers`) y los cables conectados detrás (`hasRearCables`).
- `js/tower.js`: posición, materiales y luces de cada pieza.
- `js/towerShapes.js`: geometrías y texturas (rejillas, aspas, marcos, cables, placa).
- `js/towerStickers.js`: pegatinas de la caja real, dibujadas a mano, con su posición. Se ocultan en modo Calor para no tapar las lecturas.

### Qué es real y qué es decorativo

- La CPU, la RAM, la gráfica, los discos y la refrigeración líquida se dibujan solo si se detectan. La posición de los discos en la placa es aproximada.
- La pantalla del bloque muestra la temperatura del líquido.
- Los conectores, la fuente, los cables, las pegatinas y los detalles de la placa son decorativos.
- Los ventiladores con lectura giran según sus RPM, a una escala más lenta que la real, y se quedan quietos si informan de 0. Los que no tienen sensor o señal giran a una velocidad fija solo ilustrativa, y su etiqueta lo indica con "Sin sensor" o "Sin señal".
- Si la gráfica informa de menos ventiladores de los que tiene (`graphicsFans`), los que sobran comparten la última lectura.
- Los ventiladores del radiador se leen por grupos. Los tres MSI comparten un canal de la controladora de la líquida: si no llega su señal de giro, se muestra la potencia que reciben ("60 % · sin RPM"). Los Corsair no tienen sensor. Si se conectan a un conector de la placa que informe de sus RPM, basta con indicar su nombre en `radiatorFans.front.sensor`.
- Los hilos de aire son ilustrativos, no una medida. El aire entra por los ventiladores de abajo (azul) y sale por los de arriba y por la rejilla que hay detrás del radiador (naranja). El del radiador sigue la velocidad de sus ventiladores y desaparece si se paran. El de la gráfica entra por debajo, sale por el borde que da al cristal y solo se ve cuando giran sus ventiladores.

### Modos y animación

- **Luces:** los aros recorren el arcoíris. Es un efecto visual que no lee ni controla la iluminación real.
- **Calor:** el color va de frío (25 °C) al límite de aviso de cada componente; lo que no tiene sensor queda en gris. Si un componente tiene varios sensores, cada uno se marca con un punto de su color y el resto de la pieza se rellena mezclando sus temperaturas (`js/heatMap.js`): chipset, placa y zócalo en la placa base, núcleo y punto caliente en la gráfica, cada núcleo en la CPU y las sondas de los discos que tengan varias. La posición de los puntos es aproximada.
- **Rendimiento:** el dibujo se limita a 30 imágenes por segundo, o a 15 cuando solo cambian las luces. Se detiene si no hay espacio para verlo y, con la animación en pausa, también cuando nada cambia.
- **Pausa:** se recuerda en cada dispositivo. Si el sistema pide reducir el movimiento, las luces quedan fijas y los ventiladores siguen girando hasta que se pulsa la pausa; al reanudar se mueven también las luces.

## Configuración

Los archivos están en `C:\ProgramData\PCMonitor`, accesible solo para SYSTEM y administradores. La opción `--data` permite usar otra carpeta.

| Archivo | Contenido |
|---|---|
| `config.json` | Puertos, HTTPS, hash del token y clave de las sesiones |
| `networks.json` | Redes permitidas |
| `authority.pem` | Autoridad de certificación propia, con su clave privada |
| `actions.log`, `actions.log.old` | Registro de accesos, acciones y cambios de ajustes |

### config.json

| Campo | Valor por defecto | Descripción |
|---|---|---|
| `port` | `47800` | Puerto HTTP |
| `httpsPort` | `47443` | Puerto HTTPS |
| `httpsEnabled` | `true` | Activa HTTPS |
| `tokenHash` | Se genera | SHA-256 del token, en Base64 |
| `sessionKey` | Se genera | Clave de 32 bytes que firma las sesiones, en Base64 |

Los puertos y HTTPS se cambian mejor desde la web: se aplican en un segundo, sin reiniciar el servicio, y la regla del firewall cambia a la vez.

### networks.json

Es una lista de redes en formato CIDR, con 16 como máximo:

```json
["192.168.1.0/24", "172.16.1.0/24"]
```

- Si el archivo no existe, se permiten las redes privadas del PC que tienen router.
- Si está vacío o dañado, solo se puede entrar desde el propio PC.
- Una dirección sin prefijo se toma como su red /24.

## Línea de comandos

```
PCMonitor [--data <carpeta>] [--simulate-power]
PCMonitor --new-token [--data <carpeta>] [--port <número>] [--https-port <número>]
PCMonitor --set-networks <lista> [--data <carpeta>]
PCMonitor --list-sensors [archivo]
PCMonitor --version
PCMonitor --help
PCMonitor --licenses
```

| Orden | Función |
|---|---|
| Sin orden | Inicia el servidor. Iniciado a mano solo escucha en el propio PC y no toca el firewall, salvo en el [portable](#portable) |
| `--simulate-power` | Anota las acciones de energía sin ejecutarlas |
| `--new-token` | Crea un token, lo muestra una vez e invalida todas las sesiones. Sin puertos indicados, conserva los que había |
| `--set-networks` | Sustituye las redes permitidas, separadas por comas |
| `--list-sensors` | Lista todos los sensores detectados, en pantalla o en un archivo |
| `--licenses` | Solo en el portable: muestra las licencias de los componentes que incluye |

`--new-token` y `--set-networks` escriben los archivos, pero un servicio en marcha no los relee hasta que se reinicia.

## API

Todas las rutas de `/api/` devuelven JSON o una respuesta vacía, salvo la conexión en vivo. Las que necesitan sesión responden 401 sin ella. Las peticiones POST exigen además un `Origin` que coincida con la dirección y, excepto el acceso, la cabecera `X-CSRF-Token`; si no, responden 403.

| Método y ruta | Sesión | Función |
|---|---|---|
| `POST /api/login` | No | Cambia el token por una cookie de sesión |
| `GET /api/connection` | No | Puerto HTTPS, o `null` si está desactivado |
| `GET /certificate` | No | Certificado público para el iPhone |
| `GET /api/session` | Sí | Comprueba la sesión y devuelve el token CSRF |
| `GET /api/stream` | Sí | Datos en vivo por Server-Sent Events |
| `GET /api/settings` | Sí | Redes permitidas, redes detectadas, puertos y direcciones del PC |
| `POST /api/settings/networks` | Sí | Sustituye la lista de redes permitidas |
| `POST /api/settings/connection` | Sí | Cambia los puertos y activa o desactiva HTTPS |
| `POST /api/logout` | Sí | Borra la cookie |
| `POST /api/power/sleep` | Sí | Suspende el PC |
| `POST /api/power/shutdown` | Sí | Apaga el PC |
| `POST /api/power/signout` | Sí | Cierra la sesión de Windows |

### Cuerpos y respuestas

| Ruta | Cuerpo | Respuesta |
|---|---|---|
| `/api/login` | `{"token": "XXXX-..."}` | 200 con `csrfToken`, 401 si el token es incorrecto o 429 si hay demasiados fallos |
| `/api/settings/networks` | `{"networks": ["192.168.1.0/24"]}` | 200 con los ajustes o 400 con `error` |
| `/api/settings/connection` | `{"port": 47800, "httpsPort": 47443, "httpsEnabled": true}` | 200 con los ajustes o 400 con `error` |
| `/api/power/...` | Vacío | 202 si se acepta o 409 si ya hay una acción en marcha |

| Origen | Valores de `error` |
|---|---|
| Redes | `Invalid`, `NotPrivate`, `TooMany`, `CurrentNetwork`, `NotSaved` |
| Conexión | `InvalidPort`, `SamePort`, `PortInUse`, `CurrentProtocol`, `NotSaved` |

### Conexión en vivo

| Evento | Cuándo | Contenido |
|---|---|---|
| `history` | Al conectar | Series de `load`, `power`, `temperature` y `rpm` de cada componente |
| `layout` | Al conectar y cuando cambian los componentes o sensores | Nombre del equipo, versión, componentes, límites y nombres de los sensores |
| `tick` | Cada segundo | Hora, tiempo encendido, estado, alertas, driver, ventiladores y números de cada componente |

Los números de `tick` van en el mismo orden que los componentes y sensores de `layout`, para no repetir los nombres.

## Protocolo del lector de sensores

El servicio escribe un byte en la entrada del lector por cada lectura: `r`, o `h` para incluir el historial. El lector responde con mensajes formados por un byte de tipo, la longitud en 32 bits (little endian) y un JSON:

| Tipo | Contenido |
|---|---|
| `H` | Historial |
| `L` | Nombres, solo si han cambiado |
| `T` | Números. Cierra la respuesta |
| `E` | Error de lectura. Cierra la respuesta |

Si el lector no responde en 30 segundos, se cierra y se abre otro. Termina solo cuando el servicio cierra su entrada.

## Seguridad

- **Redes permitidas:** se comprueban en una regla del firewall de Windows, que el servicio mantiene al día, y otra vez en la aplicación antes de leer nada. El propio PC siempre puede entrar.
- **Solo redes privadas:** 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16 y 100.64.0.0/10. No se puede permitir una dirección de internet. No hay soporte de IPv6.
- **Sin bloqueos por error:** no se puede quitar la red desde la que se está conectado ni desactivar HTTPS mientras se usa.
- **Puertos:** se rechazan los que están por debajo de 1024, los que ya están en uso y los que bloquean los navegadores. HTTP siempre está activo, porque desde él se descarga el certificado.
- **Nombre de host:** solo se aceptan direcciones IPv4, `localhost` y el nombre del equipo, también con `.local`, para evitar ataques de DNS rebinding.
- **HTTP:** el tráfico no va cifrado. Quien pueda escuchar la red puede copiar el token o la sesión.
- **HTTPS:** el servicio crea su propia autoridad de certificación, válida 10 años y solo para direcciones privadas y el nombre del PC, no para otras webs. El certificado del servidor dura 397 días y se renueva solo, también si cambia la IP.
- **Token:** 120 bits aleatorios. En el PC solo se guarda su hash. Tras 5 fallos, esa dirección queda bloqueada 1 minuto.
- **Sesión:** cookie firmada `HttpOnly` y `SameSite=Strict`, válida 90 días. Por HTTPS es además `Secure`. Cerrar sesión borra la cookie de ese dispositivo; para invalidar todas las sesiones hay que generar un token nuevo.
- **Conexiones:** 64 a la vez como máximo, y 24 por dispositivo. El saludo HTTPS y cada petición tienen 10 segundos para completarse.
- **Tamaños:** 16 KB de cabeceras y 4 KB de cuerpo por petición.
- **Proceso:** el servicio solo carga las bibliotecas de Windows desde su carpeta, rechaza las que vienen de la red e impide que otros programas usen los mecanismos antiguos para cargar código en él. Se compila con Control Flow Guard.
- **Registro:** `actions.log` guarda los accesos, las acciones y los cambios de ajustes, con fecha y dirección. Al superar 1 MB pasa a `actions.log.old`. Los errores del servicio van al Visor de eventos, registro Aplicación, origen PCMonitor.

Los archivos de la interfaz se sirven sin token porque la pantalla de acceso los necesita. No contienen datos del PC.

El servicio usa LocalSystem porque los sensores y las funciones de energía necesitan permisos elevados.

## Acciones de energía

Llaman a funciones de Windows, sin iniciar procesos ni aceptar comandos. Se ejecutan de una en una, un segundo después de responder.

- **Apagar:** no se fuerza el cierre de los programas. Si alguno tiene cambios sin guardar, Windows puede detener el apagado para no perderlos.
- **Cerrar la sesión de Windows:** se cierra la sesión del usuario que está usando el PC, también si entró por escritorio remoto. Los cambios sin guardar pueden perderse. El servicio sigue en marcha y la web no se desconecta. Si no hay nadie con la sesión iniciada, no se hace nada y queda anotado en el registro.
- **Suspender:** la conexión se corta. Hay que despertar el PC desde el propio equipo.

## Instalador

`PCMonitor-X.Y.Z-win-x64-setup.exe` se crea con Inno Setup a partir de `installer/PCMonitor.iss`. Detiene el servicio, copia los archivos a `C:\Program Files\PCMonitor` y ejecuta `install.ps1`, que hace el resto. La carpeta no se puede elegir, porque un servicio con todos los permisos debe estar donde solo puedan escribir los administradores. Si ya había una instalación hecha con el script, la aprovecha con su token y sus ajustes.

- **Acceso del menú Inicio:** abre `PCMonitor.url`. El servicio actualiza ese archivo si cambia el puerto.
- **Sin ventanas:** con `/VERYSILENT` el token no se muestra. Se crea otro con `install.ps1 -newToken`.
- **Desinstalador:** ejecuta `uninstall.ps1`. Con `/VERYSILENT` conserva los datos.

`install.ps1` también funciona solo, desde `artifacts\package` o desde la carpeta instalada. Pide permisos de administrador, instala el driver, copia los programas a `C:\Program Files\PCMonitor`, protege la carpeta de datos, crea el token y registra el servicio `PCMonitor` con inicio automático. Si el servicio falla, Windows lo reinicia a los 5, 30 y 60 segundos.

| Parámetro de `install.ps1` | Por defecto | Función |
|---|---|---|
| `-port` | `47800` | Puerto HTTP, de 1024 a 65535 |
| `-httpsPort` | `47443` | Puerto HTTPS, de 1024 a 65535 |
| `-networks` | Las que haya o, la primera vez, la del PC | Redes permitidas, separadas por comas |
| `-newToken` | No | Crea otro token y cierra todas las sesiones |
| `-skipPawnIo` | No | No instala PawnIO. Faltarán la temperatura de la CPU y los sensores de la placa |

- `-port` y `-httpsPort` solo se aplican en la primera instalación o junto con `-newToken`. Con `-newToken`, si no se indican, los puertos vuelven a los valores por defecto. Para cambiarlos sin tocar el token, usa los ajustes de la web.
- PawnIO se descarga de su release oficial solo si falta o es anterior a la 2.2.0. Antes de ejecutarlo se comprueban su hash SHA-256 y su firma.

`uninstall.ps1` elimina el servicio, la regla del firewall y los programas. Conserva los datos y el driver salvo que se indique `-removeData` o `-removePawnIo`. Si PCMonitor se instaló con el instalador, hay que quitarlo desde Windows.

## Portable

Es el mismo servicio compilado con la opción `portable` de Cargo, con el lector de sensores comprimido dentro.

- **Permisos:** los pide siempre, porque los sensores y el firewall los necesitan.
- **Datos:** usa `C:\ProgramData\PCMonitorPortable`, accesible solo para SYSTEM y administradores. Ahí extrae también el lector, para que ningún otro programa pueda cambiarlo antes de ejecutarlo.
- **Primer inicio:** crea el token y elige los primeros puertos libres desde el 47800 y el 47443, así que puede convivir con el servicio instalado.
- **Firewall:** crea la regla "PCMonitor Portable", solo para las redes permitidas, y la quita al cerrar la ventana. Si el proceso se termina a la fuerza, la regla se queda hasta el siguiente cierre normal.

## Compilación

Hacen falta Rust, las herramientas de C++ de Visual Studio, el SDK de .NET 10 o posterior e Inno Setup 6. Rust no tiene una versión mínima fijada; se ha comprobado con la 1.100.

`installer\build.ps1` compila los programas y deja en `artifacts\release` el instalador, el portable y `SHA256SUMS`. En `artifacts\package` quedan los archivos que incluye el instalador. Borra el contenido anterior de las dos carpetas. El lector incluye .NET, así que el PC de destino no necesita instalarlo.

Para probar sin instalar nada y sin suspender, apagar ni cerrar la sesión de verdad:

```powershell
powershell -ExecutionPolicy Bypass -File .\installer\build.ps1
.\artifacts\package\PCMonitor.exe --new-token --data .\artifacts\dev --port 47811 --https-port 47812
.\artifacts\package\PCMonitor.exe --data .\artifacts\dev --simulate-power
```

Abre `http://localhost:47811` y escribe el token que ha mostrado la segunda orden. Sin permisos de administrador faltan algunos sensores. La web va incrustada en el ejecutable: tras cambiar algo en `wwwroot` hay que volver a compilar.

## Pruebas

```powershell
cargo test --locked --manifest-path src/PCMonitor/Cargo.toml
dotnet test tests/PCMonitor.Tests
```

- **Servicio:** acceso, sesiones, CSRF, redes, cambio de puertos, HTTPS, límites de conexión, peticiones mal formadas y cierre de los sensores. Usa puertos libres, carpetas temporales y acciones de energía simuladas.
- **Lector:** creación de los componentes, alertas, sondas de la placa y de la líquida, historial y protocolo, con lecturas de ejemplo. No necesita hardware concreto.
- **Archivos finales:** `tests/release/smoke.ps1` abre el portable, instala, actualiza y desinstala. Sustituye la instalación que haya, así que solo se ejecuta en GitHub Actions.

## Publicación

Las versiones siguen el formato X.Y.Z, con cada número del 0 al 9. Para publicar una:

1. Cambia `version` en `src/PCMonitor/Cargo.toml` y ejecuta `cargo check` en esa carpeta para actualizar `Cargo.lock`. El lector toma la misma versión al empaquetar.
   Si han cambiado las dependencias, actualiza `THIRD-PARTY-NOTICES.md` e `installer/THIRD-PARTY-LICENSES.txt`.
2. Cambia la insignia de versión de los dos README y añade la entrada a `CHANGELOG.md`.
3. Crea y sube la etiqueta `vX.Y.Z`.

GitHub Actions ejecuta las pruebas y deja en borrador la release "PCMonitor X.Y.Z", con la descripción de `CHANGELOG.md` y `.github/release-install.md`. Hay que revisarla y publicarla a mano. Falla si la etiqueta y la versión del proyecto no coinciden.
