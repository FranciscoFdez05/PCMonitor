<p align="center">
	<a href="README.md"><img src="https://img.shields.io/badge/Espa%C3%B1ol-30363D?style=for-the-badge" alt="Leer en español" /></a>
	<a href="README.en.md"><img src="https://img.shields.io/badge/English-238636?style=for-the-badge" alt="English (current language)" /></a>
</p>

<p align="center">
	<img src="docs/images/logo.svg" alt="PCMonitor logo" width="140" />
</p>

<h1 align="center">PCMonitor</h1>

<p align="center">
	<a href="https://github.com/FranciscoFdez05/PCMonitor/releases/latest"><img src="https://img.shields.io/badge/version-1.0.0-3DDC97" alt="Version 1.0.0" /></a>
	<a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license" /></a>
</p>

<p align="center">
	<img src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078D4" alt="Windows 10 and 11" />
	<img src="https://img.shields.io/badge/architecture-x64-6E7681" alt="x64 architecture" />
	<img src="https://img.shields.io/badge/Rust-1.100-B7410E" alt="Rust 1.100" />
	<img src="https://img.shields.io/badge/.NET-10-512BD4" alt=".NET 10" />
	<img src="https://img.shields.io/badge/Safari%20on%20iOS-17.4%2B-006CFF" alt="Safari on iOS 17.4 or later" />
</p>

PCMonitor shows your Windows PC's temperatures, load and power draw live in your iPhone's browser. It is for anyone who wants to keep an eye on their computer from the couch or through their VPN, with no native app, no cloud and no ports opened on the router. The interface and the installer messages are in Spanish.

> [!NOTE]
> PCMonitor is an independent project. It is not an official Microsoft or Apple product, nor is it endorsed by either company.

<p align="center">
	<img src="assets/preview.png" alt="PCMonitor main window" width="840" />
</p>

## ✨ Features ✨

- **3D tower** you rotate with a finger, with the temperature over each component and two modes: **Luces** (lights) and **Calor** (heat).
- **Live data** every second for the CPU, GPU, motherboard chipset, liquid cooling, RAM, drives and fans, with charts of the last 5 minutes.
- **Only your hardware:** the panels are built from what is detected. Anything that cannot be read is left out or labelled as such.
- **On-screen alerts** for high temperatures, a stopped pump, nearly full memory or drives, and drives close to the end of their life.
- **Sleep, shut down or sign out of Windows** remotely, always with a confirmation.
- **Home screen:** add it to your iPhone like a full-screen app.
- **Private:** only the networks you choose can connect, such as your home or your VPN, and a token is always required.
- **Light:** the service uses about 2.5 MB of private memory. The sensor reader only runs while somebody is watching.

## 🖥 Requirements

**To use it**

- 64-bit (x64) Windows 10 or 11, and administrator rights to install.
- An iPhone with iOS 17.4 or later, on the same network as the PC or connected to it through a VPN. You can also open it in the PC's own browser.
- The [PawnIO](https://pawnio.eu/) driver, version 2.2.0 or later, which is needed to read the CPU temperature and the motherboard sensors. The installer downloads it.

**To build it**

- Rust (tested with version 1.100) and the Visual Studio C++ build tools.
- .NET SDK 10 or later.

## 📦 Installation guide ⚙

Download one of the two programs from the [latest release](https://github.com/FranciscoFdez05/PCMonitor/releases/latest):

| Program | File | What for |
|---|---|---|
| Installer (recommended) | `…-win-x64-setup.exe` | Always running, from the moment the PC starts |
| Portable | `…-win-x64-portable.exe` | A single file. Works while its window is open |

They are not digitally signed, so Windows SmartScreen may show a warning. You can check them with the `SHA256SUMS` file on the same page.

### Installer

1. Open the installer, accept the Windows prompt and follow the steps.
2. Save the **access token**, which is shown only once, and the addresses listed at the end.

The network the PC is connected to is allowed. To include a VPN as well, add it later in the web page settings, or list every network in PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File "$env:ProgramFiles\PCMonitor\install.ps1" -networks "192.168.1.0/24,172.16.1.0/24"
```

### Portable

1. Open the program and accept the Windows prompt. It needs administrator rights to read the sensors and to open the firewall to your network.
2. Save the **access token** and the addresses shown in the window.

Closing the window removes the firewall rule. It does not include the PawnIO driver: if you do not have it, install it from [its website](https://pawnio.eu/). The token and the settings are kept in `C:\ProgramData\PCMonitorPortable`, apart from those of the installer. To leave nothing behind, delete that folder.

### Update

Run the installer of the new version. The token, the networks and the ports are kept. If you use the portable program, replace the file.

### Change the token

Every device is signed out:

```powershell
powershell -ExecutionPolicy Bypass -File "$env:ProgramFiles\PCMonitor\install.ps1" -newToken
```

The ports go back to `47800` and `47443`. If you use others, add `-port` and `-httpsPort` with yours. With the portable program, open it from a console with `--new-token`.

### Uninstall

In Windows **Settings**, **Apps**, **Installed apps**, find PCMonitor and choose **Uninstall**. It asks whether to delete the token, the settings, the certificate and the log as well.

The PawnIO driver is listed separately in the same place. Other monitoring programs may need it.

### Build from source

[Inno Setup 6](https://jrsoftware.org/isdl.php) is also required. In the project folder:

```powershell
powershell -ExecutionPolicy Bypass -File .\installer\build.ps1
```

The installer and the portable program are left in `artifacts\release`.

## 📋 User guide 🕹

### Getting started

1. With the iPhone on an allowed network, open `http://PC-IP:47800` in Safari.
2. Expand **Conexión HTTP sin cifrar** and follow the steps to install the certificate. You only do this once.
3. Open `https://PC-IP:47443`, tap **Share**, then **Add to Home Screen**.
4. Open PCMonitor from its icon and type the token. The session lasts 90 days.

Step 2 is optional: HTTP works too, but somebody on your network could see the token.

<p align="center">
	<img src="assets/phone-summary.png" alt="Summary with the tower in lights mode on a phone" width="270" />
	<img src="assets/phone-heat.png" alt="Tower in heat mode on a phone" width="270" />
	<img src="assets/phone-cpu.png" alt="CPU charts on a phone" width="270" />
</p>

### Actions

| I want to... | How |
|---|---|
| Rotate the tower | Drag with one finger; spread two fingers to zoom in |
| See what is getting hot | Tap **Calor** |
| Pause the animation | Pause button, at the top |
| Expand the panel | Swipe its header up |
| Open a component | Tap its row, its label or the bottom bar |
| Read a point on a chart | Hold your finger on it |
| Sleep, shut down or sign out of Windows | Buttons in **Resumen** |
| Sign out of PCMonitor on the phone | **Más**, **Cerrar sesión en este dispositivo** button |

### Settings

Open them with the gear at the top.

| Setting | Section | Default |
|---|---|---|
| Turn HTTPS on (**Activar HTTPS**) | **Puertos y HTTPS** | On |
| HTTP port (**Puerto HTTP**) | **Puertos y HTTPS** | `47800` |
| HTTPS port (**Puerto HTTPS**) | **Puertos y HTTPS** | `47443` |
| Download the certificate (**Descargar certificado**) | **Puertos y HTTPS** | Not applicable |
| Allowed networks | **Acceso desde la red** | The network the PC is connected to |

### Limitations

- **You cannot turn the PC on from the web page.** When it is off or asleep nothing can answer, and you will see "El PC no responde".
- **There are no notifications.** Alerts are only visible while the page is open.
- **The 3D case is fixed:** it reproduces one particular Lian Li PC-O11 Dynamic, because Windows cannot detect the case. The components do depend on your hardware. You can adapt it [in the code](DOCUMENTATION.en.md#3d-tower).
- **Private IPv4 networks only.** An internet address cannot be allowed.

### Common problems

| Symptom | Solution |
|---|---|
| "Falta el driver PawnIO" (the driver is missing) | Run the installer again. With the portable program, install it from [its website](https://pawnio.eu/) |
| The address does not open | Check that the iPhone is on an allowed network. If the PC's IP has changed, reserve it on the router |
| I removed my own network by mistake | Open `http://localhost:47800` on the PC itself and add it |
| Safari warns that the connection is not private | Install the certificate and trust it in the iPhone's Settings |
| I forgot the port | Run the installer again: it shows the addresses and keeps the settings |
| "Demasiados intentos" (too many attempts) | Wait one minute |
| I lost the token | [Create another one](#change-the-token) |
| The service does not start | Look in the Windows Event Viewer, Application log, source PCMonitor |
| The pump or the liquid does not appear | Close other programs that control the cooling, such as MSI Center |

### Documentation

- [Full documentation](DOCUMENTATION.en.md)
- [Changelog](CHANGELOG.md)

## 🤝 Contributing 🤝

Bug reports and ideas are welcome in [Issues](https://github.com/FranciscoFdez05/PCMonitor/issues). If a sensor is missing, attach the output of this command, run as administrator:

```powershell
& "$env:ProgramFiles\PCMonitor\PCMonitor.exe" --list-sensors
```

To send code, create a branch, check that both test suites pass and open a pull request:

```powershell
cargo test --locked --manifest-path src/PCMonitor/Cargo.toml
dotnet test tests/PCMonitor.Tests
```

To publish a version, push a `vX.Y.Z` tag: GitHub Actions runs the tests, builds the installer and the portable program, and leaves the release as a draft to be checked. The steps to take beforehand are in [Publishing](DOCUMENTATION.en.md#publishing).

## 📜 License

PCMonitor is distributed under the [MIT license](LICENSE). It includes third-party components under their own licenses, listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

---

<p align="center">Developed with ❤ by <a href="https://github.com/FranciscoFdez05">Francisco</a></p>
