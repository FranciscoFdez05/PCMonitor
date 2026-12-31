using System.Security.Principal;
using Microsoft.Win32;

namespace PCMonitor.Sensors;

public sealed record DriverStatus(bool IsAdministrator, bool IsPawnIoInstalled, string? PawnIoVersion)
{
    private const string uninstallKey = @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\PawnIO";

    public static DriverStatus Detect()
    {
        using var identity = WindowsIdentity.GetCurrent();
        var isAdministrator = new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator);
        var version = ReadVersion(RegistryView.Registry64) ?? ReadVersion(RegistryView.Registry32);
        return new DriverStatus(isAdministrator, version is not null, version);
    }

    private static string? ReadVersion(RegistryView view)
    {
        using var root = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, view);
        using var key = root.OpenSubKey(uninstallKey);
        return key?.GetValue("DisplayVersion") as string;
    }
}
