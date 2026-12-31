//! Web files kept inside the executable. Windows loads them from disk only while they are sent.

use crate::http::{Request, Response};

pub struct Asset {
    path: &'static str,
    mime: &'static str,
    tag: &'static str,
    plain: &'static [u8],
    brotli: Option<&'static [u8]>,
    gzip: Option<&'static [u8]>,
}

include!(concat!(env!("OUT_DIR"), "/assets.rs"));

pub fn serve(request: &Request) -> Option<Response> {
    let path = if request.path == "/" { "/index.html" } else { &request.path };
    let asset = ASSETS.iter().find(|asset| asset.path == path)?;
    let accepted = request.header("accept-encoding").unwrap_or("");
    let accepts = |name: &str| {
        accepted.split(',').any(|entry| {
            let mut parts = entry.split(';').map(str::trim);
            parts.next().is_some_and(|coding| coding.eq_ignore_ascii_case(name))
                && !parts.any(|weight| matches!(weight, "q=0" | "q=0.0" | "q=0.00" | "q=0.000"))
        })
    };
    let (body, encoding) = match (asset.brotli, asset.gzip) {
        (Some(brotli), _) if accepts("br") => (brotli, "br"),
        (_, Some(gzip)) if accepts("gzip") => (gzip, "gzip"),
        _ => (asset.plain, ""),
    };

    // Each encoding is a different set of bytes, so it needs its own tag.
    let tag = format!("\"{}{encoding}\"", asset.tag);
    let is_fresh = request
        .header("if-none-match")
        .is_some_and(|tags| tags.split(',').any(|known| known.trim().trim_start_matches("W/") == tag));
    let mut response = if is_fresh { Response::new(304) } else { Response::new(200).body(asset.mime, body) };
    if !is_fresh && !encoding.is_empty() {
        response = response.header("Content-Encoding", encoding);
    }

    // Vendor folders carry the version in their name; the rest is checked on every visit.
    let caching = if path.starts_with("/vendor/") { "public, max-age=31536000, immutable" } else { "no-cache" };
    Some(response.header("Cache-Control", caching).header("ETag", tag).header("Vary", "Accept-Encoding"))
}
