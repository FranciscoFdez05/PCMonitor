# PCMonitor documentation

[Back to the README](README.en.md) · [Leer en español](DOCUMENTACION.md)

- [Architecture](#architecture)
- [Folder structure](#folder-structure)
- [Sensors](#sensors)
- [Web interface](#web-interface)
- [3D tower](#3d-tower)
- [Configuration](#configuration)
- [Command line](#command-line)
- [API](#api)
- [Sensor reader protocol](#sensor-reader-protocol)
- [Security](#security)
- [Power actions](#power-actions)
- [Installer](#installer)
- [Portable program](#portable-program)
- [Building](#building)
- [Tests](#tests)
- [Publishing](#publishing)

## Architecture

```
iPhone (Safari or home screen) on an allowed network
   | HTTP 47800 or HTTPS 47443
Windows Firewall  (allowed networks only)
   |
PCMonitor.exe  (Windows service in Rust, LocalSystem account)
   | only while a page is open
PCMonitor.Sensors.exe  (.NET 10)
   | LibreHardwareMonitorLib + PawnIO driver
Sensors
```

There are two executables, so that what runs all the time is as small as possible:

- **PCMonitor.exe** serves the embedded web page, controls access and runs the power actions. With no visitors it waits without using the CPU, with about 2.5 MB of private memory.
- **PCMonitor.Sensors.exe** reads the sensors. The service starts it with the first page and closes it 30 seconds after the last one, which gives all its memory back. It uses .NET because LibreHardwareMonitorLib, which recognises hundreds of chips, is written for it.

They talk through standard input and output, without ports. There is no database.

A single reading per second serves every open page. A slow phone skips readings instead of piling them up.

## Folder structure

| Path | Contents |
|---|---|
| `src/PCMonitor.Sensors` | Reading, filtering, alerts and history (C#) |
| `src/PCMonitor/src` | Service (Rust) |
| `src/PCMonitor/src/main.rs`, `service.rs` | Command line and Windows service |
| `src/PCMonitor/src/server.rs`, `http.rs`, `api.rs` | Ports, connections and API |
| `src/PCMonitor/src/assets.rs`, `build.rs` | Web files, compressed at build time and embedded |
| `src/PCMonitor/src/config.rs`, `log.rs` | Saved settings and Event Viewer |
| `src/PCMonitor/src/security.rs`, `hardening.rs` | Token, sessions, access limits, log and process protections |
| `src/PCMonitor/src/network.rs`, `firewall.rs`, `certificate.rs` | Allowed networks, firewall rule and certificate |
| `src/PCMonitor/src/power.rs` | Sleep, shut down and sign out of Windows |
| `src/PCMonitor/src/sensors.rs` | Starts and closes the reader and shares each reading |
| `src/PCMonitor/wwwroot` | Web interface, with no frameworks or build step, using three.js r188 |
| `src/PCMonitor/src/tests.rs`, `tests/PCMonitor.Tests` | Tests for the service and the reader |
| `src/PCMonitor/src/portable.rs` | What only the portable program has |
| `tests/release` | Test of the final files in GitHub Actions |
| `installer` | Installation, removal, packaging and third-party licenses |
| `.github/workflows/release.yml` | Tests on every change and draft release when a tag is pushed |
| `.cargo/config.toml` | Compiler options: C++ runtime included and Control Flow Guard |

## Sensors

- **When it reads:** every second while a page is open. Hiding the page closes the connection, and with no connections nothing is read. Drives are updated every 5 readings.
- **History:** the last 300 seconds, in memory. It is cleared after more than 10 seconds without readings, so that a line never joins two separate moments.
- **After sleep:** the sensors are opened again, because the earlier handles may no longer work. They are also reopened when a reading fails.
- **Discarded values:** temperatures below 1 °C or above 125 °C (unconnected probes), CPU power readings of 0 W and RAM timings.
- **Motherboard chips:** the Super I/O chip provides the temperature of the chipset (PCH), the board and the CPU socket. LibreHardwareMonitorLib reads every probe of Nuvoton chips, but on boards it does not know it does not publish the chipset one, so `BoardProbes.cs` takes it from its private fields. After updating the library, check with `--list-sensors` that `Chipset` is still there. Numbered probes are hidden when the board or chipset one is known, because they tend to be duplicates or unconnected; `--list-sensors` shows them all.
- **MSI liquid cooler:** `CoolerProbes.cs` gets the power of each fan, which LibreHardwareMonitorLib reads but does not publish.
- **Fans at 0 RPM:** "Parado" (stopped) if it belongs to the graphics card or has spun before; "Sin señal" (no signal) otherwise.

### Alerts

| Component | Warning | Critical |
|---|---|---|
| CPU | 90 °C | 98 °C |
| GPU | 84 °C | 92 °C |
| Liquid | 50 °C | 60 °C |
| Pump | | 0 RPM |
| RAM | 75 °C or 95% in use | 85 °C |
| Chipset or board | 85 °C | 95 °C |
| Drive | The drive's own warning limit (70 °C if it has none), 95% full or 10% life left | The drive's own critical limit (80 °C if it has none) |

They are defined in `src/PCMonitor.Sensors/AlertRules.cs`. They are only evaluated while the page is open: there are no notifications.

## Web interface

- **Layout:** on a phone, the tower sits above a panel with three heights: status only, half the screen or almost all of it. From 900 pixels wide, or from 660 in landscape, the tower and the panel are side by side.
- **Sections:** **Resumen** (summary), **CPU**, **GPU**, **Ventil.** (fans) and **Más** (more). CPU and GPU only appear if they are detected.
- **Component detail:** tapping a part, its label or its row shows only that component in the panel, with all its sensors and the lowest and highest values since the page was opened.
- **Connection:** if no data arrives for 5 seconds, it checks whether the PC answers and retries every 3 seconds.
- **Browsers:** it uses `Map.groupBy`, available in Safari since iOS 17.4. The tower needs WebGL; without it the numbers still work.

| File in `wwwroot/js` | Purpose |
|---|---|
| `app.js` | Start-up, sign-in, sections and confirmations |
| `api.js`, `stream.js` | Requests and live connection |
| `state.js`, `format.js`, `dom.js` | Current data, texts and helpers |
| `views.js`, `charts.js`, `sheet.js`, `settings.js` | Sections, charts, sliding panel and settings |
| `tower.js`, `towerLayout.js`, `towerShapes.js`, `towerStickers.js`, `heatMap.js` | 3D tower and heat mode |

## 3D tower

It reproduces one particular build: a white Lian Li PC-O11 Dynamic with an MSI MEG CORELIQUID S360 and the radiator on the side, with three Corsair fans in front and the cooler's three MSI fans behind. There are also two fans at the top and two at the bottom. Windows cannot detect the case or where the parts are, so that arrangement is written by hand:

- `js/towerLayout.js`: case size, number of top and bottom fans, radiator fans with their sensor, graphics card texts and fans, and whether the stickers (`hasStickers`) and the cables plugged in at the rear (`hasRearCables`) are shown.
- `js/tower.js`: position, materials and lights of each part.
- `js/towerShapes.js`: geometries and textures (grilles, blades, frames, cables, board).
- `js/towerStickers.js`: the stickers on the real case, drawn by hand, with their position. They are hidden in heat mode so they do not cover the readings.

### What is real and what is decorative

- The CPU, RAM, graphics card, drives and liquid cooler are drawn only if they are detected. The position of the drives on the board is approximate.
- The screen on the block shows the liquid temperature.
- The connectors, power supply, cables, stickers and board details are decorative.
- Fans with a reading spin according to their RPM, on a slower scale than the real one, and stay still if they report 0. Those with no sensor or signal spin at a fixed speed that is only illustrative, and their label says so with "Sin sensor" (no sensor) or "Sin señal" (no signal).
- If the graphics card reports fewer fans than it has (`graphicsFans`), the remaining ones share the last reading.
- The radiator fans are read in groups. The three MSI ones share a channel of the cooler's controller: if their speed signal does not arrive, the power they receive is shown instead ("60 % · sin RPM"). The Corsair ones have no sensor. If you plug them into a board header that reports their RPM, just write its name in `radiatorFans.front.sensor`.
- The air streams are illustrative, not a measurement. Air comes in through the bottom fans (blue) and leaves through the top ones and the grille behind the radiator (orange). The radiator stream follows the speed of its fans and disappears if they stop. The graphics card stream enters from below, leaves through the edge facing the glass and is only visible while its fans spin.

### Modes and animation

- **Luces (lights):** the rings cycle through the rainbow. It is a visual effect that neither reads nor controls the real lighting.
- **Calor (heat):** the colour goes from cold (25 °C) to each component's warning limit; anything without a sensor stays grey. If a component has several sensors, each one is marked with a dot of its colour and the rest of the part is filled by blending their temperatures (`js/heatMap.js`): chipset, board and socket on the motherboard, core and hot spot on the graphics card, every core on the CPU, and the probes of drives that have several. The position of the dots is approximate.
- **Performance:** drawing is limited to 30 frames per second, or 15 when only the lights change. It stops when there is no room to see it and, with the animation paused, also when nothing changes.
- **Pause:** it is remembered on each device. If the system asks for reduced motion, the lights stay fixed and the fans keep spinning until you press pause; resuming moves the lights too.

## Configuration

The files are in `C:\ProgramData\PCMonitor`, which only SYSTEM and administrators can access. The `--data` option lets you use another folder.

| File | Contents |
|---|---|
| `config.json` | Ports, HTTPS, token hash and session key |
| `networks.json` | Allowed networks |
| `authority.pem` | The service's own certificate authority, with its private key |
| `actions.log`, `actions.log.old` | Log of sign-ins, actions and settings changes |

### config.json

| Field | Default | Description |
|---|---|---|
| `port` | `47800` | HTTP port |
| `httpsPort` | `47443` | HTTPS port |
| `httpsEnabled` | `true` | Turns HTTPS on |
| `tokenHash` | Generated | SHA-256 of the token, in Base64 |
| `sessionKey` | Generated | 32-byte key that signs the sessions, in Base64 |

The ports and HTTPS are best changed from the web page: they apply in one second, without restarting the service, and the firewall rule changes at the same time.

### networks.json

It is a list of networks in CIDR format, 16 at most:

```json
["192.168.1.0/24", "172.16.1.0/24"]
```

- If the file does not exist, the PC's private networks that have a router are allowed.
- If it is empty or damaged, only the PC itself can connect.
- An address without a prefix is taken as its /24 network.

## Command line

```
PCMonitor [--data <folder>] [--simulate-power]
PCMonitor --new-token [--data <folder>] [--port <number>] [--https-port <number>]
PCMonitor --set-networks <list> [--data <folder>]
PCMonitor --list-sensors [file]
PCMonitor --version
PCMonitor --help
PCMonitor --licenses
```

| Command | Purpose |
|---|---|
| No command | Starts the server. Started by hand, it only listens on the PC itself and leaves the firewall alone, except for the [portable program](#portable-program) |
| `--simulate-power` | Logs the power actions without running them |
| `--new-token` | Creates a token, shows it once and invalidates every session. If no ports are given, it keeps the existing ones |
| `--set-networks` | Replaces the allowed networks, separated by commas |
| `--list-sensors` | Lists every detected sensor, on screen or in a file |
| `--licenses` | Portable program only: shows the licenses of the components it includes |

`--new-token` and `--set-networks` write the files, but a running service does not read them again until it restarts.

## API

Every `/api/` route returns JSON or an empty response, except the live connection. Those that need a session answer 401 without one. POST requests also need an `Origin` that matches the address and, except for signing in, the `X-CSRF-Token` header; otherwise they answer 403.

| Method and route | Session | Purpose |
|---|---|---|
| `POST /api/login` | No | Exchanges the token for a session cookie |
| `GET /api/connection` | No | HTTPS port, or `null` if it is off |
| `GET /certificate` | No | Public certificate for the iPhone |
| `GET /api/session` | Yes | Checks the session and returns the CSRF token |
| `GET /api/stream` | Yes | Live data through Server-Sent Events |
| `GET /api/settings` | Yes | Allowed networks, detected networks, ports and addresses of the PC |
| `POST /api/settings/networks` | Yes | Replaces the list of allowed networks |
| `POST /api/settings/connection` | Yes | Changes the ports and turns HTTPS on or off |
| `POST /api/logout` | Yes | Deletes the cookie |
| `POST /api/power/sleep` | Yes | Puts the PC to sleep |
| `POST /api/power/shutdown` | Yes | Shuts the PC down |
| `POST /api/power/signout` | Yes | Signs out of Windows |

### Bodies and responses

| Route | Body | Response |
|---|---|---|
| `/api/login` | `{"token": "XXXX-..."}` | 200 with `csrfToken`, 401 if the token is wrong or 429 after too many failures |
| `/api/settings/networks` | `{"networks": ["192.168.1.0/24"]}` | 200 with the settings or 400 with `error` |
| `/api/settings/connection` | `{"port": 47800, "httpsPort": 47443, "httpsEnabled": true}` | 200 with the settings or 400 with `error` |
| `/api/power/...` | Empty | 202 if accepted or 409 if an action is already under way |

| Source | Values of `error` |
|---|---|
| Networks | `Invalid`, `NotPrivate`, `TooMany`, `CurrentNetwork`, `NotSaved` |
| Connection | `InvalidPort`, `SamePort`, `PortInUse`, `CurrentProtocol`, `NotSaved` |

### Live connection

| Event | When | Contents |
|---|---|---|
| `history` | On connecting | `load`, `power`, `temperature` and `rpm` series of each component |
| `layout` | On connecting and when the components or sensors change | Computer name, version, components, limits and sensor names |
| `tick` | Every second | Time, uptime, status, alerts, driver, fans and the numbers of each component |

The numbers in `tick` follow the same order as the components and sensors in `layout`, so the names are not repeated.

## Sensor reader protocol

The service writes one byte to the reader's input for each reading: `r`, or `h` to include the history. The reader answers with messages made of a type byte, the length in 32 bits (little endian) and a JSON document:

| Type | Contents |
|---|---|
| `H` | History |
| `L` | Names, only if they have changed |
| `T` | Numbers. Ends the answer |
| `E` | Reading error. Ends the answer |

If the reader does not answer within 30 seconds, it is closed and another one is started. It exits on its own when the service closes its input.

## Security

- **Allowed networks:** they are checked in a Windows Firewall rule, which the service keeps up to date, and again in the application before reading anything. The PC itself can always connect.
- **Private networks only:** 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16 and 100.64.0.0/10. An internet address cannot be allowed. IPv6 is not supported.
- **No accidental lockouts:** you cannot remove the network you are connected from, or turn HTTPS off while using it.
- **Ports:** those below 1024, those already in use and those blocked by browsers are rejected. HTTP is always on, because the certificate is downloaded through it.
- **Host name:** only IPv4 addresses, `localhost` and the computer's name, also with `.local`, are accepted, to prevent DNS rebinding attacks.
- **HTTP:** the traffic is not encrypted. Anyone able to listen on the network can copy the token or the session.
- **HTTPS:** the service creates its own certificate authority, valid for 10 years and only for private addresses and the PC's name, not for other websites. The server certificate lasts 397 days and renews itself, also when the IP changes.
- **Token:** 120 random bits. Only its hash is stored on the PC. After 5 failures, that address is blocked for 1 minute.
- **Session:** signed `HttpOnly` and `SameSite=Strict` cookie, valid for 90 days. Over HTTPS it is also `Secure`. Signing out deletes that device's cookie; to invalidate every session you have to generate a new token.
- **Connections:** 64 at once at most, and 24 per device. The HTTPS handshake and each request have 10 seconds to complete.
- **Sizes:** 16 KB of headers and 4 KB of body per request.
- **Process:** the service only loads Windows libraries from their own folder, rejects those coming from the network and stops other programs from using the old mechanisms to load code into it. It is built with Control Flow Guard.
- **Log:** `actions.log` records sign-ins, actions and settings changes, with date and address. Once it exceeds 1 MB it becomes `actions.log.old`. Service errors go to the Event Viewer, Application log, source PCMonitor.

The interface files are served without a token because the sign-in screen needs them. They contain no data about the PC.

The service uses LocalSystem because the sensors and the power functions need elevated permissions.

## Power actions

They call Windows functions, without starting processes or accepting commands. They run one at a time, one second after the response.

- **Shut down:** programs are not forced to close. If one has unsaved changes, Windows may stop the shutdown so they are not lost.
- **Sign out of Windows:** it signs out the user who is using the PC, also if they connected through remote desktop. Unsaved changes may be lost. The service keeps running and the page stays connected. If nobody is signed in, nothing is done and it is noted in the log.
- **Sleep:** the connection is cut. The PC has to be woken up from the computer itself.

## Installer

`PCMonitor-X.Y.Z-win-x64-setup.exe` is created with Inno Setup from `installer/PCMonitor.iss`. It stops the service, copies the files to `C:\Program Files\PCMonitor` and runs `install.ps1`, which does the rest. The folder cannot be chosen, because a service with full rights must be where only administrators can write. If there was an installation made with the script, it is reused with its token and settings.

- **Start menu entry:** opens `PCMonitor.url`. The service updates that file if the port changes.
- **Without windows:** with `/VERYSILENT` the token is not shown. Create another one with `install.ps1 -newToken`.
- **Uninstaller:** runs `uninstall.ps1`. With `/VERYSILENT` it keeps the data.

`install.ps1` also works on its own, from `artifacts\package` or from the installed folder. It asks for administrator rights, installs the driver, copies the programs to `C:\Program Files\PCMonitor`, protects the data folder, creates the token and registers the `PCMonitor` service with automatic start. If the service fails, Windows restarts it after 5, 30 and 60 seconds.

| `install.ps1` parameter | Default | Purpose |
|---|---|---|
| `-port` | `47800` | HTTP port, from 1024 to 65535 |
| `-httpsPort` | `47443` | HTTPS port, from 1024 to 65535 |
| `-networks` | The existing ones or, the first time, the PC's | Allowed networks, separated by commas |
| `-newToken` | No | Creates another token and signs every session out |
| `-skipPawnIo` | No | Does not install PawnIO. The CPU temperature and the motherboard sensors will be missing |

- `-port` and `-httpsPort` only apply on the first installation or together with `-newToken`. With `-newToken`, if they are not given, the ports go back to their defaults. To change them without touching the token, use the settings on the web page.
- PawnIO is downloaded from its official release only if it is missing or older than 2.2.0. Its SHA-256 hash and its signature are checked before running it.

`uninstall.ps1` removes the service, the firewall rule and the programs. It keeps the data and the driver unless `-removeData` or `-removePawnIo` is given. If PCMonitor was installed with the installer, it has to be removed from Windows.

## Portable program

It is the same service built with the `portable` Cargo feature, with the sensor reader compressed inside.

- **Rights:** it always asks for administrator rights, because the sensors and the firewall need them.
- **Data:** it uses `C:\ProgramData\PCMonitorPortable`, accessible only to SYSTEM and administrators. The reader is extracted there too, so that no other program can change it before it runs.
- **First start:** it creates the token and picks the first free ports from 47800 and 47443, so it can live alongside the installed service.
- **Firewall:** it creates the "PCMonitor Portable" rule, only for the allowed networks, and removes it when the window is closed. If the process is killed, the rule stays until the next normal close.

## Building

You need Rust, the Visual Studio C++ build tools, the .NET SDK 10 or later and Inno Setup 6. There is no fixed minimum Rust version; it has been tested with 1.100.

`installer\build.ps1` builds the programs and leaves the installer, the portable program and `SHA256SUMS` in `artifacts\release`. `artifacts\package` holds the files that go inside the installer. It deletes the previous contents of both folders. The reader includes .NET, so the target PC does not need it installed.

To try it without installing anything and without really sleeping, shutting down or signing out:

```powershell
powershell -ExecutionPolicy Bypass -File .\installer\build.ps1
.\artifacts\package\PCMonitor.exe --new-token --data .\artifacts\dev --port 47811 --https-port 47812
.\artifacts\package\PCMonitor.exe --data .\artifacts\dev --simulate-power
```

Open `http://localhost:47811` and type the token shown by the second command. Without administrator rights some sensors are missing. The web page is embedded in the executable: after changing anything in `wwwroot` you have to build again.

## Tests

```powershell
cargo test --locked --manifest-path src/PCMonitor/Cargo.toml
dotnet test tests/PCMonitor.Tests
```

- **Service:** sign-in, sessions, CSRF, networks, port changes, HTTPS, connection limits, malformed requests and closing the sensors. It uses free ports, temporary folders and simulated power actions.
- **Reader:** building the components, alerts, board and cooler probes, history and protocol, with sample readings. It needs no particular hardware.
- **Final files:** `tests/release/smoke.ps1` opens the portable program, installs, updates and uninstalls. It replaces any existing installation, so it only runs in GitHub Actions.

## Publishing

Versions follow the X.Y.Z format, with each number from 0 to 9. To publish one:

1. Change `version` in `src/PCMonitor/Cargo.toml` and run `cargo check` in that folder to update `Cargo.lock`. The reader takes the same version when packaging.
   If the dependencies have changed, update `THIRD-PARTY-NOTICES.md` and `installer/THIRD-PARTY-LICENSES.txt`.
2. Change the version badge in both READMEs and add the entry to `CHANGELOG.md`.
3. Create and push the `vX.Y.Z` tag.

GitHub Actions runs the tests and leaves the "PCMonitor X.Y.Z" release as a draft, with the description from `CHANGELOG.md` and `.github/release-install.md`. It has to be checked and published by hand. It fails if the tag and the project version do not match.
