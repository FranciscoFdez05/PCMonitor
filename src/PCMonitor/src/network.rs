//! Which networks may connect, and the ones this PC belongs to.

use std::fmt;
use std::fs;
use std::io;
use std::net::{IpAddr, Ipv4Addr};
use std::path::{Path, PathBuf};
use std::sync::RwLock;

use windows::Win32::Foundation::{ERROR_BUFFER_OVERFLOW, NO_ERROR};
use windows::Win32::NetworkManagement::IpHelper::{
    GAA_FLAG_INCLUDE_GATEWAYS, GAA_FLAG_SKIP_ANYCAST, GAA_FLAG_SKIP_DNS_SERVER, GAA_FLAG_SKIP_MULTICAST, GetAdaptersAddresses,
    IF_TYPE_SOFTWARE_LOOPBACK, IP_ADAPTER_ADDRESSES_LH,
};
use windows::Win32::NetworkManagement::Ndis::IfOperStatusUp;
use windows::Win32::Networking::WinSock::{AF_INET, SOCKADDR_IN, SOCKET_ADDRESS};

use crate::{config, log};

/// A private IPv4 network such as 192.168.1.0/24.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct NetworkRange {
    address: u32,
    prefix_length: u8,
}

// An address without a prefix means its /24 network, the usual size at home.
const DEFAULT_PREFIX_LENGTH: u8 = 24;

/// Internet addresses can never be allowed, whatever the settings say.
pub const PRIVATE_RANGES: [NetworkRange; 4] = [
    NetworkRange::new(Ipv4Addr::new(10, 0, 0, 0), 8),
    NetworkRange::new(Ipv4Addr::new(172, 16, 0, 0), 12),
    NetworkRange::new(Ipv4Addr::new(192, 168, 0, 0), 16),
    NetworkRange::new(Ipv4Addr::new(100, 64, 0, 0), 10),
];

impl NetworkRange {
    pub const fn new(address: Ipv4Addr, prefix_length: u8) -> Self {
        Self { address: address.to_bits() & mask(prefix_length), prefix_length }
    }

    pub fn parse(text: &str) -> Option<Self> {
        let text = text.trim();
        let (address, prefix_length) = match text.split_once('/') {
            None => (text, DEFAULT_PREFIX_LENGTH),
            Some((address, prefix)) if !prefix.is_empty() && prefix.bytes().all(|byte| byte.is_ascii_digit()) => {
                (address, prefix.parse().ok()?)
            }
            Some(_) => return None,
        };
        (prefix_length <= 32).then_some(())?;
        Some(Self::new(address.parse().ok()?, prefix_length))
    }

    pub fn contains(&self, address: Ipv4Addr) -> bool {
        address.to_bits() & mask(self.prefix_length) == self.address
    }

    pub fn is_private(&self) -> bool {
        PRIVATE_RANGES.iter().any(|range| self.prefix_length >= range.prefix_length && range.contains(self.address()))
    }

    pub fn address(&self) -> Ipv4Addr {
        Ipv4Addr::from_bits(self.address)
    }

    pub fn mask(&self) -> Ipv4Addr {
        Ipv4Addr::from_bits(mask(self.prefix_length))
    }
}

const fn mask(prefix_length: u8) -> u32 {
    if prefix_length == 0 { 0 } else { u32::MAX << (32 - prefix_length) }
}

impl fmt::Display for NetworkRange {
    fn fmt(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
        write!(formatter, "{}/{}", self.address(), self.prefix_length)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NetworkError {
    Invalid,
    NotPrivate,
    TooMany,
    CurrentNetwork,
    NotSaved,
}

const FILE_NAME: &str = "networks.json";
const MAXIMUM_NETWORKS: usize = 16;

/// Decides which addresses may reach the server. This PC itself is always allowed.
pub struct NetworkAccess {
    directory: PathBuf,
    networks: RwLock<Vec<NetworkRange>>,
}

impl NetworkAccess {
    pub fn new(directory: &Path) -> Self {
        let networks = load(directory).unwrap_or_else(|error| {
            // Nobody but this PC gets in until the file is fixed.
            log::error(&format!("Could not read the allowed networks: {error}"));
            Some(Vec::new())
        });
        Self { directory: directory.to_owned(), networks: RwLock::new(networks.unwrap_or_else(detect_defaults)) }
    }

    pub fn networks(&self) -> Vec<NetworkRange> {
        self.networks.read().unwrap().clone()
    }

    pub fn is_allowed(&self, address: IpAddr) -> bool {
        match address.to_canonical() {
            IpAddr::V4(address) => {
                address.is_loopback() || self.networks.read().unwrap().iter().any(|network| network.contains(address))
            }
            IpAddr::V6(address) => address.is_loopback(),
        }
    }

    pub fn replace<'a>(&self, values: impl Iterator<Item = Option<&'a str>>, client: Option<IpAddr>) -> Result<(), NetworkError> {
        let mut accepted = Vec::new();
        for value in values {
            let network = value.and_then(NetworkRange::parse).ok_or(NetworkError::Invalid)?;
            if !accepted.contains(&network) {
                accepted.push(network);
            }
        }
        if accepted.len() > MAXIMUM_NETWORKS {
            return Err(NetworkError::TooMany);
        }
        if !accepted.iter().all(NetworkRange::is_private) {
            return Err(NetworkError::NotPrivate);
        }

        // Removing the network in use would lock this device out with no way back from it.
        if let Some(IpAddr::V4(client)) = client.map(|client| client.to_canonical())
            && !client.is_loopback()
            && !accepted.iter().any(|network| network.contains(client))
        {
            return Err(NetworkError::CurrentNetwork);
        }

        let names: Vec<String> = accepted.iter().map(ToString::to_string).collect();
        let mut networks = self.networks.write().unwrap();
        config::write_file(&self.directory, FILE_NAME, &serde_json::json!(names).to_string()).map_err(|error| {
            log::error(&format!("Could not save the allowed networks: {error}"));
            NetworkError::NotSaved
        })?;
        *networks = accepted;
        Ok(())
    }
}

fn load(directory: &Path) -> io::Result<Option<Vec<NetworkRange>>> {
    let text = match fs::read_to_string(directory.join(FILE_NAME)) {
        Ok(text) => text,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error),
    };
    let values: Vec<String> = serde_json::from_str(&text)?;
    Ok(Some(values.iter().filter_map(|value| NetworkRange::parse(value)).filter(NetworkRange::is_private).collect()))
}

// Only networks with a router: virtual machine adapters are left out.
fn detect_defaults() -> Vec<NetworkRange> {
    let mut ranges = Vec::new();
    for network in detect_local_networks().into_iter().filter(|network| network.has_gateway) {
        if !ranges.contains(&network.range) {
            ranges.push(network.range);
        }
    }
    ranges
}

pub struct LocalNetwork {
    pub name: String,
    pub address: Ipv4Addr,
    pub range: NetworkRange,
    pub has_gateway: bool,
}

/// Private networks this PC is connected to right now, the ones with a router first.
pub fn detect_local_networks() -> Vec<LocalNetwork> {
    let mut networks = Vec::new();
    let flags = GAA_FLAG_INCLUDE_GATEWAYS | GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER;
    let mut size = 16 * 1024u32;
    // The list can grow between two calls.
    for _ in 0..4 {
        // 64-bit items keep the alignment that the structures need.
        let mut buffer = vec![0u64; size.div_ceil(8) as usize];
        let first = buffer.as_mut_ptr().cast::<IP_ADAPTER_ADDRESSES_LH>();
        // SAFETY: the buffer has the size given and outlives every pointer read below.
        let result = unsafe { GetAdaptersAddresses(AF_INET.0.into(), flags, None, Some(first), &mut size) };
        if result == ERROR_BUFFER_OVERFLOW.0 {
            continue;
        }
        if result == NO_ERROR.0 {
            // SAFETY: Windows filled the buffer with a linked list that ends in a null pointer.
            unsafe { collect_networks(first, &mut networks) };
        }
        break;
    }
    networks.sort_by_key(|network| !network.has_gateway);
    networks
}

unsafe fn collect_networks(first: *const IP_ADAPTER_ADDRESSES_LH, networks: &mut Vec<LocalNetwork>) {
    unsafe {
        let mut next = first;
        while let Some(adapter) = next.as_ref() {
            next = adapter.Next;
            if adapter.OperStatus != IfOperStatusUp || adapter.IfType == IF_TYPE_SOFTWARE_LOOPBACK {
                continue;
            }

            let mut has_gateway = false;
            let mut gateway = adapter.FirstGatewayAddress;
            while let Some(entry) = gateway.as_ref() {
                has_gateway |= read_address(&entry.Address).is_some_and(|address| !address.is_unspecified());
                gateway = entry.Next;
            }

            let mut unicast = adapter.FirstUnicastAddress;
            while let Some(entry) = unicast.as_ref() {
                unicast = entry.Next;
                let Some(address) = read_address(&entry.Address) else { continue };
                let range = NetworkRange::new(address, entry.OnLinkPrefixLength.min(32));
                if range.is_private() {
                    let name = adapter.FriendlyName.to_string().unwrap_or_default();
                    networks.push(LocalNetwork { name, address, range, has_gateway });
                }
            }
        }
    }
}

unsafe fn read_address(address: &SOCKET_ADDRESS) -> Option<Ipv4Addr> {
    unsafe {
        let socket_address = address.lpSockaddr.as_ref()?;
        (socket_address.sa_family == AF_INET).then(|| {
            let address = address.lpSockaddr.cast::<SOCKADDR_IN>().read_unaligned();
            Ipv4Addr::from_bits(u32::from_be(address.sin_addr.S_un.S_addr))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_networks() {
        for (text, expected) in [
            ("192.168.1.0/24", Some("192.168.1.0/24")),
            (" 172.16.1.1 ", Some("172.16.1.0/24")),
            ("10.8.0.7/16", Some("10.8.0.0/16")),
            ("192.168.1.0/33", None),
            ("192.168.1.0/+4", None),
            ("192.168.1.0/24/1", None),
            ("192.168.1", None),
            ("::1/64", None),
            ("casa", None),
            ("", None),
        ] {
            assert_eq!(expected.map(String::from), NetworkRange::parse(text).map(|range| range.to_string()), "{text}");
        }
    }

    #[test]
    fn recognises_private_networks() {
        for (text, expected) in [
            ("8.8.8.0/24", false),
            ("0.0.0.0/0", false),
            ("172.0.0.0/8", false),
            ("172.32.0.0/16", false),
            ("172.16.1.0/24", true),
            ("192.168.0.0/16", true),
        ] {
            assert_eq!(expected, NetworkRange::parse(text).unwrap().is_private(), "{text}");
        }
    }

    #[test]
    fn allows_only_chosen_networks_and_remembers_them() {
        let directory = crate::tests::TestDirectory::new();
        let access = NetworkAccess::new(&directory.path);
        access.replace(["192.168.1.0/24", "172.16.1.1"].map(Some).into_iter(), None).unwrap();
        for current in [&access, &NetworkAccess::new(&directory.path)] {
            for (address, expected) in [
                ("192.168.1.40", true),
                ("::ffff:172.16.1.5", true),
                ("127.0.0.1", true),
                ("192.168.2.40", false),
                ("8.8.8.8", false),
                ("2001:db8::1", false),
            ] {
                assert_eq!(expected, current.is_allowed(address.parse().unwrap()), "{address}");
            }
        }

        let phone = Some("172.16.1.5".parse().unwrap());
        assert_eq!(Err(NetworkError::CurrentNetwork), access.replace([Some("192.168.1.0/24")].into_iter(), phone));
        assert_eq!(Err(NetworkError::NotPrivate), access.replace([Some("0.0.0.0/0")].into_iter(), phone));
        assert_eq!(Err(NetworkError::Invalid), access.replace([None].into_iter(), phone));
        assert_eq!(2, access.networks().len());
    }

    #[test]
    fn a_damaged_file_lets_nobody_in() {
        let directory = crate::tests::TestDirectory::new();
        fs::write(directory.path.join(FILE_NAME), "[\"192.168.").unwrap();
        assert!(NetworkAccess::new(&directory.path).networks().is_empty());
    }
}
