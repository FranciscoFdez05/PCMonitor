# Third-party notices

PCMonitor includes the following components, unmodified. Each one keeps its own license.

| Component | Version | License | Source |
|---|---|---|---|
| LibreHardwareMonitorLib | 0.9.6 | MPL-2.0 | https://github.com/LibreHardwareMonitor/LibreHardwareMonitor |
| PawnIO modules (inside LibreHardwareMonitorLib) | 0.1.6 | LGPL-2.1 | https://github.com/namazso/PawnIO.Modules |
| BlackSharp.Core | 1.0.7 | MPL-2.0 | https://github.com/Blacktempel/BlackSharp |
| DiskInfoToolkit | 1.1.2 | MPL-2.0 | https://github.com/Blacktempel/DiskInfoToolkit |
| RAMSPDToolkit | 1.4.2 | MPL-2.0 | https://github.com/Blacktempel/RAMSPDToolkit |
| HidSharp | 2.6.4 | Apache-2.0, Copyright 2010-2025 James F. Bellinger | https://software.seekye.com/hidsharp |
| Mono.Posix.NETStandard | 1.0.0 | MIT | https://github.com/mono/mono |
| .NET | 10 | MIT, Copyright .NET Foundation and Contributors | https://github.com/dotnet |
| rustls, rustls-webpki, ring, untrusted | 0.23, 0.103, 0.17, 0.9 | Apache-2.0 and ISC | https://github.com/rustls, https://github.com/briansmith/ring |
| subtle | 2.6 | BSD-3-Clause, Copyright 2016-2017 Isis Agora Lovecruft and Henry de Valence | https://github.com/dalek-cryptography/subtle |
| Other Rust crates listed in `src/PCMonitor/Cargo.lock` (windows, serde, rcgen, time, x509-parser, base64, flate2...) | | MIT | https://crates.io |
| three.js | r188 | MIT, Copyright 2010-2026 three.js authors | https://github.com/mrdoob/three.js |

The full license texts are in `installer/THIRD-PARTY-LICENSES.txt`, and in the installed and portable programs.
References:

- MPL-2.0: https://www.mozilla.org/MPL/2.0/
- LGPL-2.1: https://www.gnu.org/licenses/old-licenses/lgpl-2.1.html
- Apache-2.0: https://www.apache.org/licenses/LICENSE-2.0
- MIT: https://opensource.org/license/mit
- ISC: https://opensource.org/license/isc-license-txt
- BSD-3-Clause: https://opensource.org/license/bsd-3-clause

The installer downloads the PawnIO driver (GPL-2.0, https://github.com/namazso/PawnIO) from its official
release. It is a separate program and is not part of this package.

OhmGraphite (MIT, https://github.com/nickbabcock/OhmGraphite) was used as a reference. None of its code is included.
