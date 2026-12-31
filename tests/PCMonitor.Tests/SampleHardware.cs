using PCMonitor.Sensors;

namespace PCMonitor.Tests;

/// <summary>Trimmed copy of a real reading: i5-11600K, RTX 3060, MSI liquid cooler and NVMe drives.</summary>
internal static class SampleHardware
{
    public static List<HardwareReading> Create(double cpuTemperature = 68, double pumpRpm = 2803, double boardFanRpm = 0, double chipsetTemperature = 41) =>
    [
        new("/motherboard", "ASUS TUF GAMING B560M-E", "Motherboard", null, []),
        new("/lpc/nct6798d/0", "Nuvoton NCT6798D", "SuperIO", "/motherboard",
        [
            Sensor("Voltage", "Vcore", 1.2),
            Sensor("Temperature", "Motherboard", 25),
            Sensor("Temperature", "Temperature #4", 15),
            Sensor("Temperature", "Chipset", chipsetTemperature),
            Sensor("Fan", "Fan #1", boardFanRpm),
            Sensor("Control", "Fan #1", 86.67)
        ]),
        new("/intelcpu/0", "Intel Core i5-11600K", "Cpu", null,
        [
            Sensor("Power", "CPU Package", 133.5),
            Sensor("Power", "CPU Platform", 0),
            Sensor("Temperature", "CPU Package", cpuTemperature),
            Sensor("Load", "CPU Total", 100)
        ]),
        new("/ram", "Total Memory", "Memory", null,
        [
            Sensor("Load", "Memory", 82.4),
            Sensor("Data", "Memory Used", 13),
            Sensor("Data", "Memory Available", 3)
        ]),
        new("/memory/dimm/1", "Kingston - KF2666C16D4/8G (#1)", "Memory", null, [Sensor("Data", "Capacity", 8), Sensor("Timing", "tAA", 12)]),
        new("/memory/dimm/3", "Kingston - KF2666C16D4/8G (#3)", "Memory", null, [Sensor("Data", "Capacity", 8)]),
        new("/gpu-nvidia/0", "NVIDIA GeForce RTX 3060", "GpuNvidia", null,
        [
            Sensor("Power", "GPU Package", 45.1),
            Sensor("Temperature", "GPU Core", 48),
            Sensor("Load", "GPU Core", 14),
            Sensor("Fan", "GPU Fan 1", 0)
        ]),
        new("/usbhid/cooler", "MSI CoreLiquid S360", "Cooler", null,
        [
            Sensor("Temperature", "Inlet Temperature", 0),
            Sensor("Temperature", "Liquid Temperature", 34),
            Sensor("Temperature", "Temperature Sensor 1", -100),
            Sensor("Fan", "Pump Fan", 2564),
            Sensor("Fan", "Pump", pumpRpm)
        ]),
        new("/nvme/0", "WDC WDS100T2B0C", "Storage", null,
        [
            Sensor("Temperature", "Composite Temperature", 43),
            Sensor("Temperature", "Warning Temperature", 79),
            Sensor("Temperature", "Critical Temperature", 84),
            Sensor("Load", "Total Activity", 5),
            Sensor("Data", "Free Space", 307),
            Sensor("Data", "Total Space", 1000),
            Sensor("Level", "Life", 93)
        ])
    ];

    private static SensorReading Sensor(string type, string name, double? value) => new($"/{type}/{name}", name, type, value);
}

internal sealed class FakeHardwareReader : IHardwareReader
{
    public int DisposeCount { get; private set; }

    public Exception? NextError { get; set; }

    public IReadOnlyList<HardwareReading> Read()
    {
        if (NextError is { } error)
        {
            NextError = null;
            throw error;
        }

        return SampleHardware.Create();
    }

    public void Dispose() => DisposeCount++;
}
