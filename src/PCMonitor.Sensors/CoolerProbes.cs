using System.Reflection;
using LibreHardwareMonitor.Hardware;

namespace PCMonitor.Sensors;

/// <summary>
/// Completes the fans of an MSI liquid cooler with the power its controller gives them.
/// LibreHardwareMonitorLib reads that power but does not publish it, and it is the only reading
/// left when the fans send no speed signal. It is only reachable through private members: if a new
/// version changes them, the sensors stay as the library publishes them.
/// </summary>
internal static class CoolerProbes
{
    private const BindingFlags anyInstance = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;

    // Name the library gives to each fan, and where it keeps its reading.
    private static readonly (string Name, string Member)[] channels = [("Radiator Fan", "Fan1"), ("Pump Fan", "Fan4"), ("Pump", "Fan5")];

    /// <summary>Power of each fan in percent. Empty when the cooler is another one; null values when it did not answer.</summary>
    public static IReadOnlyList<CoolerProbe> Read(IHardware hardware)
    {
        var method = hardware.HardwareType == HardwareType.Cooler ? hardware.GetType().GetMethod("GetCoolerStatus", anyInstance) : null;
        if (method?.GetParameters() is not [{ ParameterType: var statusType }] || method.ReturnType != typeof(bool))
        {
            return [];
        }

        try
        {
            var status = Activator.CreateInstance(statusType, true);
            var hasAnswered = method.Invoke(hardware, [status]) is true;
            return channels
                .Select(channel => new CoolerProbe(channel.Name, hasAnswered ? DutyOf(status, channel.Member) : null))
                .ToList();
        }
        catch (Exception error) when (error is TargetInvocationException or MissingMethodException or MemberAccessException)
        {
            // A busy USB device is normal. The same names keep the list of sensors stable.
            return channels.Select(channel => new CoolerProbe(channel.Name, null)).ToList();
        }
    }

    /// <summary>Adds the power of each fan that the library lists without it.</summary>
    public static List<SensorReading> Complete(string hardwareId, List<SensorReading> sensors, IReadOnlyList<CoolerProbe> probes)
    {
        var missing = probes
            .Where(probe => sensors.Any(sensor => sensor.Type == "Fan" && sensor.Name == probe.Name)
                && !sensors.Any(sensor => sensor.Type == "Control" && sensor.Name == probe.Name))
            .Select(probe => new SensorReading($"{hardwareId}/duty/{probe.Name.Replace(' ', '-').ToLowerInvariant()}", probe.Name, "Control", probe.Duty));
        return [.. sensors, .. missing];
    }

    private static double? DutyOf(object? status, string member)
    {
        var type = status?.GetType();
        var fan = type?.GetProperty(member, anyInstance)?.GetValue(status) ?? type?.GetField(member, anyInstance)?.GetValue(status);
        return fan?.GetType().GetProperty("Duty", anyInstance)?.GetValue(fan) is int duty and >= 0 and <= 100 ? duty : null;
    }
}

internal sealed record CoolerProbe(string Name, double? Duty);
