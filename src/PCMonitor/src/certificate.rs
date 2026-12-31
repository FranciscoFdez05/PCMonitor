//! Issues the HTTPS certificate. The iPhone trusts a small authority created on this PC, which
//! can only vouch for private addresses and for this computer's name, never for other websites.

use std::error::Error;
use std::net::Ipv4Addr;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use std::{fmt, fs, io};

use rcgen::{
    BasicConstraints, CertificateParams, CustomExtension, DistinguishedName, DnType, ExtendedKeyUsagePurpose, IsCa, Issuer, KeyPair,
    KeyUsagePurpose, SanType,
};
use rustls::crypto::ring::sign::any_supported_type;
use rustls::pki_types::pem::PemObject;
use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};
use rustls::server::{ClientHello, ResolvesServerCert};
use rustls::sign::CertifiedKey;

use crate::network::{NetworkRange, PRIVATE_RANGES, detect_local_networks};
use crate::{log, machine_name};

const FILE_NAME: &str = "authority.pem";
const NAME_CONSTRAINTS: &[u64] = &[2, 5, 29, 30];
const AUTHORITY_DAYS: i64 = 3652;
// Apple rejects server certificates that last longer than 825 days.
const SERVER_DAYS: i64 = 397;
const RENEWAL_AGE: Duration = Duration::from_secs((SERVER_DAYS as u64 - 30) * 24 * 60 * 60);
const CHECK_INTERVAL: Duration = Duration::from_secs(60);

type AnyError = Box<dyn Error + Send + Sync>;

struct Issued {
    certificate: Arc<CertifiedKey>,
    addresses: Vec<Ipv4Addr>,
    // Wall clock: the time that the PC spends suspended also counts.
    issued_at: time::OffsetDateTime,
    checked_at: Instant,
}

pub struct CertificateProvider {
    pem: String,
    authority: CertificateDer<'static>,
    issued: Mutex<Option<Issued>>,
}

impl CertificateProvider {
    pub fn new(directory: &Path) -> Result<Self, AnyError> {
        let path = directory.join(FILE_NAME);
        let pem = match fs::read_to_string(&path) {
            Ok(pem) => pem,
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                let pem = create_authority()?;
                crate::config::write_file(directory, FILE_NAME, &pem)?;
                pem
            }
            Err(error) => return Err(error.into()),
        };
        let authority = CertificateDer::from_pem_slice(pem.as_bytes())?;
        Ok(Self { pem, authority, issued: Mutex::new(None) })
    }

    /// The public part, which is what the phone installs.
    pub fn authority_bytes(&self) -> &[u8] {
        &self.authority
    }

    fn server_certificate(&self) -> Result<Arc<CertifiedKey>, AnyError> {
        let mut issued = self.issued.lock().unwrap();
        if let Some(current) = issued.as_ref()
            && current.checked_at.elapsed() < CHECK_INTERVAL
        {
            return Ok(current.certificate.clone());
        }

        // The router can give this PC another address at any time.
        let mut addresses = vec![Ipv4Addr::LOCALHOST];
        for network in detect_local_networks() {
            if !addresses.contains(&network.address) {
                addresses.push(network.address);
            }
        }
        let now = time::OffsetDateTime::now_utc();
        if let Some(current) = issued.as_mut()
            && current.addresses == addresses
            && now - current.issued_at < RENEWAL_AGE
        {
            current.checked_at = Instant::now();
            return Ok(current.certificate.clone());
        }

        let certificate = Arc::new(self.issue(&addresses, now)?);
        *issued = Some(Issued { certificate: certificate.clone(), addresses, issued_at: now, checked_at: Instant::now() });
        Ok(certificate)
    }

    fn issue(&self, addresses: &[Ipv4Addr], now: time::OffsetDateTime) -> Result<CertifiedKey, AnyError> {
        let issuer = Issuer::from_ca_cert_der(&self.authority, KeyPair::try_from(&PrivatePkcs8KeyDer::from_pem_slice(self.pem.as_bytes())?)?)?;
        let key = KeyPair::generate()?;
        let mut parameters = CertificateParams::default();
        parameters.distinguished_name = common_name(machine_name());
        for name in host_names() {
            parameters.subject_alt_names.push(SanType::DnsName(name.try_into()?));
        }
        parameters.subject_alt_names.extend(addresses.iter().map(|address| SanType::IpAddress((*address).into())));
        parameters.is_ca = IsCa::ExplicitNoCa;
        parameters.key_usages = vec![KeyUsagePurpose::DigitalSignature];
        parameters.extended_key_usages = vec![ExtendedKeyUsagePurpose::ServerAuth];
        parameters.use_authority_key_identifier_extension = true;
        parameters.not_before = now - time::Duration::days(1);
        parameters.not_after = now + time::Duration::days(SERVER_DAYS);
        let certificate = parameters.signed_by(&key, &issuer)?;
        let key = PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(key.serialize_der()));
        Ok(CertifiedKey::new(vec![certificate.der().clone()], any_supported_type(&key)?))
    }
}

impl fmt::Debug for CertificateProvider {
    fn fmt(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
        formatter.write_str("CertificateProvider")
    }
}

impl ResolvesServerCert for CertificateProvider {
    fn resolve(&self, _: ClientHello) -> Option<Arc<CertifiedKey>> {
        self.server_certificate().inspect_err(|error| log::error(&format!("Could not issue the certificate: {error}"))).ok()
    }
}

fn host_names() -> [String; 3] {
    let name = machine_name();
    ["localhost".into(), name.into(), format!("{name}.local")]
}

fn common_name(name: &str) -> DistinguishedName {
    let mut distinguished_name = DistinguishedName::new();
    distinguished_name.push(DnType::CommonName, name);
    distinguished_name
}

fn create_authority() -> Result<String, AnyError> {
    let key = KeyPair::generate()?;
    let mut parameters = CertificateParams::default();
    parameters.distinguished_name = common_name(&format!("PCMonitor ({})", machine_name()));
    parameters.is_ca = IsCa::Ca(BasicConstraints::Constrained(0));
    parameters.key_usages = vec![KeyUsagePurpose::KeyCertSign];
    parameters.custom_extensions = vec![CustomExtension::from_oid_content(NAME_CONSTRAINTS, encode_name_constraints())];
    let now = time::OffsetDateTime::now_utc();
    parameters.not_before = now - time::Duration::days(1);
    parameters.not_after = now + time::Duration::days(AUTHORITY_DAYS);
    let certificate = parameters.self_signed(&key)?;
    Ok(format!("{}\n{}\n", certificate.pem().trim_end(), key.serialize_pem().trim_end()))
}

// RFC 5280, 4.2.1.10: the only addresses and names this authority may sign.
fn encode_name_constraints() -> Vec<u8> {
    const SEQUENCE: u8 = 0x30;
    const PERMITTED: u8 = 0xa0;
    const DNS_NAME: u8 = 0x82;
    const IP_ADDRESS: u8 = 0x87;
    let mut subtrees = Vec::new();
    for name in host_names() {
        subtrees.extend(encode(SEQUENCE, &encode(DNS_NAME, name.as_bytes())));
    }
    for range in PRIVATE_RANGES.into_iter().chain([NetworkRange::new(Ipv4Addr::LOCALHOST, 8)]) {
        let address_and_mask = [range.address().octets(), range.mask().octets()].concat();
        subtrees.extend(encode(SEQUENCE, &encode(IP_ADDRESS, &address_and_mask)));
    }
    encode(SEQUENCE, &encode(PERMITTED, &subtrees))
}

/// One DER element.
fn encode(tag: u8, content: &[u8]) -> Vec<u8> {
    let mut element = vec![tag];
    match content.len() {
        length @ 0..=0x7f => element.push(length as u8),
        length @ 0x80..=0xff => element.extend([0x81, length as u8]),
        length => element.extend([0x82, (length >> 8) as u8, length as u8]),
    }
    element.extend_from_slice(content);
    element
}
