using System.Reflection;
using LibreHardwareMonitor.Hardware;

namespace PCMonitor.Sensors;

/// <summary>
/// Completes the temperatures of the motherboard chip. LibreHardwareMonitorLib reads every probe
/// of a Nuvoton chip, but on boards it does not know it publishes only the first ones, numbered
/// and without the chipset. The rest is only reachable through its private fields: if a new
/// version changes them, the sensors stay as the library publishes them.
/// </summary>
internal static class BoardProbes
{
    public const string chipsetName = "Chipset";
    public const string motherboardName = "Motherboard";
    public const string socketName = "CPU Socket";
    private const string chipsetSource = "PCH_CHIP_TEMP";
    private const BindingFlags anyInstance = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;

    /// <summary>Every probe the chip has, by position. Empty when it cannot be known.</summary>
    public static IReadOnlyList<BoardProbe> Read(IHardware hardware)
    {
        if (hardware.HardwareType != HardwareType.SuperIO)
        {
            return [];
        }

        var chip = hardware.GetType().GetField("_superIO", anyInstance)?.GetValue(hardware);
        if (chip?.GetType().GetProperty("Temperatures", anyInstance)?.GetValue(chip) is not float?[] temperatures
            || chip.GetType().GetField("_temperaturesSource", anyInstance)?.GetValue(chip) is not Array sources
            || sources.Length != temperatures.Length)
        {
            return [];
        }

        var sourceField = sources.GetType().GetElementType()?.GetField("Source", anyInstance);
        return temperatures
            .Select((value, index) => new BoardProbe(sourceField?.GetValue(sources.GetValue(index))?.ToString(), value))
            .ToList();
    }

    /// <summary>Names the numbered probes whose origin is known and adds the chipset if it is missing.</summary>
    public static List<SensorReading> Complete(string hardwareId, List<SensorReading> sensors, IReadOnlyList<BoardProbe> probes)
    {
        var result = new List<SensorReading>(sensors.Count + 1);
        var lastTemperature = -1;
        foreach (var sensor in sensors)
        {
            var isTemperature = sensor.Type == "Temperature";
            result.Add(isTemperature ? sensor with { Name = NameOf(hardwareId, sensor, probes) } : sensor);
            if (isTemperature)
            {
                lastTemperature = result.Count - 1;
            }
        }

        var chipsetIndex = probes.ToList().FindIndex(probe => probe.Source == chipsetSource);
        if (chipsetIndex >= 0 && probes[chipsetIndex].Value is { } value && float.IsFinite(value)
            && !result.Any(sensor => sensor.Type == "Temperature" && IsChipset(sensor.Name)))
        {
            result.Insert(lastTemperature + 1, new SensorReading(
                $"{hardwareId}/temperature/{chipsetIndex}", chipsetName, "Temperature", Math.Round(value, 2)));
        }

        return result;
    }

    public static bool IsChipset(string name) => name is chipsetName or "PCH";

    // The names the library gives to known boards are better than the generic ones of the chip.
    private static string NameOf(string hardwareId, SensorReading sensor, IReadOnlyList<BoardProbe> probes)
    {
        if (!sensor.Name.StartsWith("Temperature #", StringComparison.Ordinal))
        {
            return sensor.Name;
        }

        for (var index = 0; index < probes.Count; index++)
        {
            if (sensor.Id == $"{hardwareId}/temperature/{index}")
            {
                return probes[index].Source switch
                {
                    "SYSTIN" => motherboardName,
                    "CPUTIN" => socketName,
                    _ => sensor.Name
                };
            }
        }

        return sensor.Name;
    }
}

internal sealed record BoardProbe(string? Source, float? Value);
