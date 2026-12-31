using LibreHardwareMonitor.Hardware;

namespace PCMonitor.Sensors;

public interface IHardwareReader : IDisposable
{
    IReadOnlyList<HardwareReading> Read();
}

/// <summary>
/// Wraps LibreHardwareMonitorLib. Not thread safe: SensorService is the only caller.
/// </summary>
public sealed class HardwareReader : IHardwareReader
{
    // Disk health data changes slowly and is the most expensive source to read.
    private const int storageUpdateEvery = 5;

    private readonly Computer computer = new()
    {
        IsCpuEnabled = true,
        IsGpuEnabled = true,
        IsMemoryEnabled = true,
        IsMotherboardEnabled = true,
        IsControllerEnabled = true,
        IsStorageEnabled = true,
        IsPsuEnabled = true
    };

    private bool isOpen;
    private int readCount;
    // Counted per disk: one plugged in later starts its own measurement.
    private readonly Dictionary<IHardware, int> storageReadCounts = [];

    public IReadOnlyList<HardwareReading> Read()
    {
        if (!isOpen)
        {
            computer.Open();
            isOpen = true;
        }

        var readStorage = readCount++ % storageUpdateEvery == 0;
        var readings = new List<HardwareReading>();
        foreach (var hardware in computer.Hardware)
        {
            Collect(hardware, null, readStorage, readings);
        }

        return readings;
    }

    private void Collect(IHardware hardware, string? parentId, bool readStorage, List<HardwareReading> readings)
    {
        if (hardware.HardwareType != HardwareType.Storage || readStorage)
        {
            hardware.Update();
        }

        if (hardware.HardwareType == HardwareType.Storage && readStorage)
        {
            storageReadCounts[hardware] = storageReadCounts.GetValueOrDefault(hardware) + 1;
        }

        var hardwareId = hardware.Identifier.ToString();
        var sensors = hardware.Sensors
            .OrderBy(sensor => sensor.SensorType)
            .ThenBy(sensor => sensor.Index)
            .Select(sensor => new SensorReading(
                sensor.Identifier.ToString(),
                sensor.Name,
                sensor.SensorType.ToString(),
                IsPendingRate(hardware, sensor) ? null : ToFinite(sensor.Value)))
            .ToList();
        if (hardware.HardwareType == HardwareType.SuperIO)
        {
            sensors = BoardProbes.Complete(hardwareId, sensors, BoardProbes.Read(hardware));
        }
        else if (hardware.HardwareType == HardwareType.Cooler)
        {
            sensors = CoolerProbes.Complete(hardwareId, sensors, CoolerProbes.Read(hardware));
        }

        readings.Add(new HardwareReading(hardwareId, hardware.Name, hardware.HardwareType.ToString(), parentId, sensors));

        foreach (var subHardware in hardware.SubHardware)
        {
            Collect(subHardware, hardwareId, readStorage, readings);
        }
    }

    // Disk activity is measured between two reads: the first one always claims 100 %.
    private bool IsPendingRate(IHardware hardware, ISensor sensor) =>
        hardware.HardwareType == HardwareType.Storage
        && storageReadCounts.GetValueOrDefault(hardware) < 2
        && (sensor.SensorType == SensorType.Throughput || sensor.Name.EndsWith("Activity", StringComparison.Ordinal));

    // JSON cannot carry NaN or infinity, and some sensors report them while warming up.
    private static double? ToFinite(float? value) =>
        value is { } number && float.IsFinite(number) ? Math.Round(number, 2) : null;

    public void Dispose()
    {
        if (isOpen)
        {
            computer.Close();
            isOpen = false;
        }
    }
}
