//! Protections that Windows applies to this process. They cost no memory and no CPU.

use windows::Win32::System::SystemServices::{
    PROCESS_MITIGATION_EXTENSION_POINT_DISABLE_POLICY, PROCESS_MITIGATION_IMAGE_LOAD_POLICY,
};
use windows::Win32::System::Threading::{
    PROCESS_MITIGATION_POLICY, ProcessExtensionPointDisablePolicy, ProcessImageLoadPolicy, SetProcessMitigationPolicy,
};

use crate::log;

pub fn apply() {
    let mut extensions = PROCESS_MITIGATION_EXTENSION_POINT_DISABLE_POLICY::default();
    // Bit 0: old mechanisms that let other programs load their code here.
    extensions.Anonymous.Flags = 1;
    set(ProcessExtensionPointDisablePolicy, &extensions);

    let mut images = PROCESS_MITIGATION_IMAGE_LOAD_POLICY::default();
    // Bits 0, 1 and 2: no libraries from the network nor from untrusted downloads, and those of Windows first.
    images.Anonymous.Flags = 0b111;
    set(ProcessImageLoadPolicy, &images);
}

fn set<T>(policy: PROCESS_MITIGATION_POLICY, value: &T) {
    // SAFETY: the pointer and the size describe the same structure, which matches the policy.
    if let Err(error) = unsafe { SetProcessMitigationPolicy(policy, (&raw const *value).cast(), size_of::<T>()) } {
        log::error(&format!("Windows did not apply a protection: {error}"));
    }
}
