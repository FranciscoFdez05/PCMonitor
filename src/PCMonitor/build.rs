//! Compresses the web files once, here, so the service never spends CPU or memory on it.
//! It also adds the icon and the details that Windows shows about the program.

use std::fmt::Write as _;
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::{env, fs};

fn main() {
    println!("cargo:rerun-if-changed=wwwroot");
    let root = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap()).join("wwwroot");
    let output = PathBuf::from(env::var("OUT_DIR").unwrap());
    let mut files = Vec::new();
    collect(&root, &mut files);
    files.sort();

    let mut code = String::from("pub static ASSETS: &[Asset] = &[\n");
    for (index, file) in files.iter().enumerate() {
        let path = file.strip_prefix(&root).unwrap().to_str().unwrap().replace('\\', "/");
        let (mime, is_text) = describe(file);
        let content = fs::read(file).unwrap();
        let digest = ring::digest::digest(&ring::digest::SHA256, &content);
        let tag: String = digest.as_ref()[..8].iter().map(|byte| format!("{byte:02x}")).collect();
        let (brotli, gzip) = if is_text {
            let brotli = output.join(format!("{index}.br"));
            let gzip = output.join(format!("{index}.gz"));
            fs::write(&brotli, compress_brotli(&content)).unwrap();
            fs::write(&gzip, compress_gzip(&content)).unwrap();
            (format!("Some(include_bytes!({brotli:?}))"), format!("Some(include_bytes!({gzip:?}))"))
        } else {
            ("None".into(), "None".into())
        };
        writeln!(
            code,
            "Asset {{ path: \"/{path}\", mime: {mime:?}, tag: \"{tag}\", plain: include_bytes!({file:?}), brotli: {brotli}, gzip: {gzip} }},"
        )
        .unwrap();
    }
    code.push_str("];\n");
    fs::write(output.join("assets.rs"), code).unwrap();

    let is_portable = env::var_os("CARGO_FEATURE_PORTABLE").is_some();
    if is_portable {
        embed_sensors(&output);
    }
    add_resources(is_portable);
}

fn embed_sensors(output: &Path) {
    println!("cargo:rerun-if-env-changed=PCMONITOR_SENSORS");
    let path = env::var("PCMONITOR_SENSORS").expect("PCMONITOR_SENSORS must be the path of PCMonitor.Sensors.exe");
    println!("cargo:rerun-if-changed={path}");
    let content = fs::read(path).unwrap();
    let digest = ring::digest::digest(&ring::digest::SHA256, &content);
    let hash: String = digest.as_ref().iter().map(|byte| format!("{byte:02x}")).collect();
    println!("cargo:rustc-env=PCMONITOR_SENSORS_HASH={hash}");
    fs::write(output.join("sensors.gz"), compress_gzip(&content)).unwrap();
}

fn add_resources(is_portable: bool) {
    println!("cargo:rerun-if-changed=../../installer/PCMonitor.ico");
    let mut resource = winresource::WindowsResource::new();
    resource
        .set_icon("../../installer/PCMonitor.ico")
        .set("ProductName", "PCMonitor")
        .set("FileDescription", "PCMonitor")
        .set("Comments", &env::var("CARGO_PKG_DESCRIPTION").unwrap())
        .set("CompanyName", "FranciscoFdez05")
        .set("LegalCopyright", "© 2026 FranciscoFdez05")
        .set("InternalName", "PCMonitor")
        .set("OriginalFilename", "PCMonitor.exe");
    if is_portable {
        // The sensors and the firewall need it. The tests do not.
        resource.set_manifest(MANIFEST);
    }
    resource.compile().unwrap();
}

const MANIFEST: &str = r#"<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3">
    <security><requestedPrivileges><requestedExecutionLevel level="requireAdministrator" uiAccess="false"/></requestedPrivileges></security>
  </trustInfo>
</assembly>"#;

fn collect(directory: &Path, files: &mut Vec<PathBuf>) {
    for entry in fs::read_dir(directory).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            collect(&path, files);
        } else {
            files.push(path);
        }
    }
}

fn describe(file: &Path) -> (&'static str, bool) {
    match file.extension().and_then(|extension| extension.to_str()) {
        Some("html") => ("text/html", true),
        Some("css") => ("text/css", true),
        Some("js") => ("text/javascript", true),
        Some("svg") => ("image/svg+xml", true),
        Some("webmanifest") => ("application/manifest+json", true),
        Some("png") => ("image/png", false),
        _ => ("text/plain", true),
    }
}

fn compress_brotli(content: &[u8]) -> Vec<u8> {
    let mut compressed = Vec::new();
    let parameters = brotli::enc::BrotliEncoderParams { quality: 11, lgwin: 22, ..Default::default() };
    brotli::BrotliCompress(&mut &content[..], &mut compressed, &parameters).unwrap();
    compressed
}

fn compress_gzip(content: &[u8]) -> Vec<u8> {
    let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::best());
    encoder.write_all(content).unwrap();
    encoder.finish().unwrap()
}
