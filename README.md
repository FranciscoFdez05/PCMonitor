<p align="center">
	<a href="README.md"><img src="https://img.shields.io/badge/Espa%C3%B1ol-238636?style=for-the-badge" alt="Español (idioma actual)" /></a>
	<a href="README.en.md"><img src="https://img.shields.io/badge/English-30363D?style=for-the-badge" alt="Read in English" /></a>
</p>

<p align="center">
	<img src="docs/images/logo.svg" alt="Logo de PCMonitor" width="140" />
</p>

<h1 align="center">PCMonitor</h1>

<p align="center">
	<a href="https://github.com/FranciscoFdez05/PCMonitor/releases/latest"><img src="https://img.shields.io/badge/versi%C3%B3n-1.1.0-3DDC97" alt="Versión 1.1.0" /></a>
	<a href="LICENSE"><img src="https://img.shields.io/badge/licencia-MIT-blue" alt="Licencia MIT" /></a>
</p>

<p align="center">
	<img src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078D4" alt="Windows 10 y 11" />
	<img src="https://img.shields.io/badge/arquitectura-x64-6E7681" alt="Arquitectura x64" />
	<img src="https://img.shields.io/badge/Rust-1.100-B7410E" alt="Rust 1.100" />
	<img src="https://img.shields.io/badge/.NET-10-512BD4" alt=".NET 10" />
	<img src="https://img.shields.io/badge/Safari%20en%20iOS-17.4%2B-006CFF" alt="Safari en iOS 17.4 o posterior" />
</p>

PCMonitor muestra en tiempo real la temperatura, el uso y el consumo de tu PC con Windows en el navegador del iPhone. Es para quien quiere vigilar su equipo desde el sofá o a través de su VPN, sin app nativa, sin nube y sin abrir puertos en el router. La interfaz y los mensajes del instalador están en español.

> [!NOTE]
> PCMonitor es un proyecto independiente. No es un producto oficial de Microsoft ni de Apple ni está respaldado por esas empresas.

<p align="center">
	<img src="assets/preview.png" alt="Ventana principal de PCMonitor" width="840" />
</p>

## ✨ Características ✨

- **Torre en 3D** que gira con el dedo, con la temperatura sobre cada componente y dos modos: **Luces** y **Calor**.
- **Datos en directo** cada segundo de CPU, GPU, chipset de la placa, refrigeración líquida, RAM, discos y ventiladores, con gráficas de los últimos 5 minutos.
- **Solo tu hardware:** los paneles se generan con lo que se detecta. Lo que no se puede leer no aparece o se indica.
- **Avisos en pantalla** de temperatura alta, bomba parada, memoria o disco casi llenos y poca vida útil del disco.
- **Suspender, apagar o cerrar la sesión de Windows** a distancia, siempre con confirmación.
- **Pantalla de inicio:** se añade al iPhone como una aplicación a pantalla completa.
- **Privado:** solo entra quien esté en las redes que elijas, como la de casa o la de tu VPN, y siempre con token.
- **Ligero:** el servicio ocupa unos 2,5 MB de memoria propia. El lector de sensores solo se abre mientras alguien está mirando.

## 🖥 Requisitos

**Para usarlo**

- Windows 10 u 11 de 64 bits (x64) y permisos de administrador para instalar.
- iPhone con iOS 17.4 o posterior, en la misma red que el PC o conectado a ella por VPN. También se puede abrir en el navegador del propio PC.
- El driver [PawnIO](https://pawnio.eu/) 2.2.0 o posterior, necesario para leer la temperatura de la CPU y los sensores de la placa. Lo descarga el instalador.

**Para compilarlo**

- Rust (comprobado con la versión 1.100) y las herramientas de C++ de Visual Studio.
- SDK de .NET 10 o posterior.

## 📦 Guía de instalación ⚙

Descarga uno de los dos programas de la [última versión](https://github.com/FranciscoFdez05/PCMonitor/releases/latest):

| Programa | Archivo | Para qué |
|---|---|---|
| Instalador (recomendado) | `…-win-x64-setup.exe` | Funciona siempre, desde que se enciende el PC |
| Portable | `…-win-x64-portable.exe` | Un solo archivo. Funciona mientras su ventana está abierta |

No llevan firma digital, así que Windows SmartScreen puede mostrar una advertencia. Se pueden comprobar con el archivo `SHA256SUMS` de la misma página.

### Instalador

1. Abre el instalador, acepta el aviso de Windows y sigue los pasos.
2. Guarda el **token de acceso**, que solo se muestra una vez, y las direcciones que aparecen al final.

Se permite la red a la que está conectado el PC. Para incluir también una VPN, añádela después desde los ajustes de la web, o indica todas las redes en PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File "$env:ProgramFiles\PCMonitor\install.ps1" -networks "192.168.1.0/24,172.16.1.0/24"
```

### Portable

1. Abre el programa y acepta el aviso de Windows. Necesita permisos de administrador para leer los sensores y abrir el firewall a tu red.
2. Guarda el **token de acceso** y las direcciones que aparecen en la ventana.

Al cerrar la ventana se quita la regla del firewall. No incluye el driver PawnIO: si no lo tienes, instálalo desde [su web](https://pawnio.eu/). El token y los ajustes se guardan en `C:\ProgramData\PCMonitorPortable`, aparte de los del instalador. Para no dejar nada, borra esa carpeta.

### Actualizar

Ejecuta el instalador de la versión nueva. Se conservan el token, las redes y los puertos. Si usas el portable, sustituye el archivo.

### Cambiar el token

Se cierra la sesión en todos los dispositivos:

```powershell
powershell -ExecutionPolicy Bypass -File "$env:ProgramFiles\PCMonitor\install.ps1" -newToken
```

Los puertos vuelven a `47800` y `47443`. Si usas otros, añade `-port` y `-httpsPort` con los tuyos. En el portable, ábrelo desde una consola con `--new-token`.

### Desinstalar

En **Configuración** de Windows, **Aplicaciones**, **Aplicaciones instaladas**, busca PCMonitor y pulsa **Desinstalar**. Se pregunta si quieres borrar también el token, los ajustes, el certificado y el registro.

El driver PawnIO aparece aparte en la misma lista. Otros programas de monitorización pueden necesitarlo.

### Compilar desde el código

Hace falta además [Inno Setup 6](https://jrsoftware.org/isdl.php). En la carpeta del proyecto:

```powershell
powershell -ExecutionPolicy Bypass -File .\installer\build.ps1
```

El instalador y el portable quedan en `artifacts\release`.

## 📋 Guía de uso 🕹

### Primeros pasos

1. Con el iPhone en una red permitida, abre en Safari `http://IP-DEL-PC:47800`.
2. Despliega **Conexión HTTP sin cifrar** y sigue los pasos para instalar el certificado. Solo se hace una vez.
3. Abre `https://IP-DEL-PC:47443`, pulsa **Compartir** y **Añadir a pantalla de inicio**.
4. Abre PCMonitor desde el icono y escribe el token. La sesión dura 90 días.

El paso 2 es opcional: por HTTP también funciona, pero alguien en tu misma red podría ver el token.

<p align="center">
	<img src="assets/phone-summary.png" alt="Resumen con la torre en modo Luces en un móvil" width="270" />
	<img src="assets/phone-heat.png" alt="Torre en modo Calor en un móvil" width="270" />
	<img src="assets/phone-cpu.png" alt="Gráficas de la CPU en un móvil" width="270" />
</p>

### Acciones

| Quiero... | Cómo |
|---|---|
| Girar la torre | Arrastra con un dedo; separa dos dedos para acercarla |
| Ver qué se calienta | Pulsa **Calor** |
| Pausar la animación | Botón de pausa, arriba |
| Ampliar el panel | Desliza su cabecera hacia arriba |
| Ver un componente | Toca su fila, su etiqueta o la barra inferior |
| Leer un punto de una gráfica | Mantén el dedo sobre ella |
| Suspender, apagar o cerrar la sesión de Windows | Botones del **Resumen** |
| Salir de PCMonitor en el móvil | **Más**, botón **Cerrar sesión en este dispositivo** |

### Ajustes

Se abren con la rueda de arriba.

| Ajuste | Apartado | Por defecto |
|---|---|---|
| Activar HTTPS | **Puertos y HTTPS** | Activado |
| Puerto HTTP | **Puertos y HTTPS** | `47800` |
| Puerto HTTPS | **Puertos y HTTPS** | `47443` |
| Descargar certificado | **Puertos y HTTPS** | No aplica |
| Redes permitidas | **Acceso desde la red** | La red a la que está conectado el PC |

### Limitaciones

- **No se puede encender el PC desde la web.** Si está apagado o suspendido, no hay nada que responda y verás "El PC no responde".
- **No hay notificaciones.** Los avisos solo se ven con la web abierta.
- **La caja en 3D es fija:** reproduce una Lian Li PC-O11 Dynamic concreta, porque Windows no puede detectar la caja. Los componentes sí dependen de tu hardware. Se adapta [en el código](DOCUMENTACION.md#torre-3d).
- **Solo redes privadas IPv4.** No se puede permitir una dirección de internet.

### Problemas frecuentes

| Síntoma | Solución |
|---|---|
| "Falta el driver PawnIO" | Ejecuta de nuevo el instalador. Con el portable, instálalo desde [su web](https://pawnio.eu/) |
| La dirección no abre | Comprueba que el iPhone está en una red permitida. Si la IP del PC ha cambiado, resérvala en el router |
| He quitado mi red por error | Entra desde el propio PC en `http://localhost:47800` y añádela |
| Safari avisa de que la conexión no es privada | Instala el certificado y activa su confianza en los Ajustes del iPhone |
| He olvidado el puerto | Ejecuta de nuevo el instalador: muestra las direcciones y conserva los ajustes |
| "Demasiados intentos" | Espera un minuto |
| He perdido el token | [Crea otro](#cambiar-el-token) |
| El servicio no arranca | Mira el Visor de eventos de Windows, registro Aplicación, origen PCMonitor |
| La bomba o el líquido no aparecen | Cierra otros programas que controlen la refrigeración, como MSI Center |

### Documentación

- [Documentación completa](DOCUMENTACION.md)
- [Historial de cambios](CHANGELOG.md)

## 🤝 Contribuciones 🤝

Los errores y las propuestas son bienvenidos en [Issues](https://github.com/FranciscoFdez05/PCMonitor/issues). Si falta un sensor, adjunta la salida de este comando, ejecutado como administrador:

```powershell
& "$env:ProgramFiles\PCMonitor\PCMonitor.exe" --list-sensors
```

Para enviar código, crea una rama, comprueba que pasan las dos baterías de pruebas y abre un pull request:

```powershell
cargo test --locked --manifest-path src/PCMonitor/Cargo.toml
dotnet test tests/PCMonitor.Tests
```

Para publicar una versión se sube una etiqueta `vX.Y.Z`: GitHub Actions ejecuta las pruebas, crea el instalador y el portable, y deja la release en borrador para revisarla. Los pasos previos están en [Publicación](DOCUMENTACION.md#publicación).

## 📜 Licencia

PCMonitor se distribuye bajo la [licencia MIT](LICENSE). Incluye componentes de terceros con sus propias licencias, detalladas en [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

---

<p align="center">Developed with ❤ by <a href="https://github.com/FranciscoFdez05">Francisco</a></p>
