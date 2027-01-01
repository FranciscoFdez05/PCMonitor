# Historial de cambios

Las versiones siguen el formato X.Y.Z. La más reciente va primero.

## 1.1.0 - 2027-01-01

### Cambiado

- La parte trasera de la torre en 3D se ha rehecho a partir de una foto de la caja real. Los conectores de la placa, las ranuras de expansión, la rejilla, las salidas de vídeo de la gráfica y la fuente de alimentación tienen ahora su forma y su posición, con los tornillos y la tapa de ventilación de la segunda cámara. Antes era una versión muy simplificada.
- Las tapas de las ranuras de expansión que ocupa la gráfica ya no se dibujan: en su lugar se ve la chapa de la tarjeta.

### Añadido

- Cables conectados detrás de la torre: USB, red, pantallas y corriente, que bajan juntos hasta el suelo. Son decorativos. Los de las pantallas solo aparecen si se detecta una gráfica. Quien compile el programa puede quitarlos con `hasRearCables` en `towerLayout.js`.

## 1.0.0 - 2026-12-31

Primera versión.

### Añadido

- Web para el iPhone con los datos en directo de CPU, GPU, chipset, refrigeración líquida, RAM, discos y ventiladores, y gráficas de los últimos 5 minutos.
- Torre en 3D con los modos Luces y Calor.
- Avisos en pantalla de temperatura, bomba parada, memoria y disco casi llenos y vida útil del disco.
- Suspender, apagar y cerrar la sesión de Windows a distancia, con confirmación.
- Acceso con token, limitado a las redes privadas permitidas, por HTTP o por HTTPS con certificado propio.
- Ajustes de redes, puertos y HTTPS desde la web, sin reiniciar el servicio.
- Instalador `PCMonitor-1.0.0-win-x64-setup.exe`: deja PCMonitor funcionando como servicio de Windows desde que se enciende el PC, descarga el driver PawnIO si falta y muestra al final el token y las direcciones para el iPhone. Añade un acceso en el menú Inicio, un icono de escritorio opcional y un desinstalador que pregunta si también se borran los datos.
- Portable `PCMonitor-1.0.0-win-x64-portable.exe`: un solo archivo que se ve desde el iPhone mientras su ventana está abierta. Abre el firewall solo a tu red y quita la regla al cerrarse.
