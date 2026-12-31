using System.Reflection;
using LibreHardwareMonitor.Hardware;
using PCMonitor.Sensors;

namespace PCMonitor.Tests;

public class BoardProbesTests
{
    private const string chipId = "/lpc/nct6798d/0";

    // Values read from an ASUS TUF GAMING B560M-E.
    private static readonly List<SensorReading> published =
    [
        new($"{chipId}/voltage/0", "Vcore", "Voltage", 1.2),
        new($"{chipId}/temperature/0", "CPU Core", "Temperature", 58),
        new($"{chipId}/temperature/1", "Temperature #1", "Temperature", 43),
        new($"{chipId}/temperature/2", "Temperature #2", "Temperature", 25),
        new($"{chipId}/temperature/3", "Temperature #3", "Temperature", 27),
        new($"{chipId}/fan/0", "Fan #1", "Fan", 0)
    ];

    private static readonly List<BoardProbe> probes =
        [new("PECI_0", 58), new("CPUTIN", 43), new("SYSTIN", 25), new("AUXTIN0", 27), new("PCH_CHIP_TEMP", 41)];

    [Fact]
    public void NamesKnownProbesAndAddsChipset()
    {
        var sensors = BoardProbes.Complete(chipId, published, probes);
        Assert.Equal(["Vcore", "CPU Core", "CPU Socket", "Motherboard", "Temperature #3", "Chipset", "Fan #1"], sensors.Select(sensor => sensor.Name));
        Assert.Equal(new SensorReading($"{chipId}/temperature/4", "Chipset", "Temperature", 41), sensors[5]);
    }

    [Fact]
    public void KeepsWhatTheLibraryPublishes()
    {
        Assert.Equal(published, BoardProbes.Complete(chipId, published, []));
        Assert.Equal(published.Count, BoardProbes.Complete(chipId, published, [.. probes.SkipLast(1), new("PCH_CHIP_TEMP", null)]).Count);

        List<SensorReading> named = [new($"{chipId}/temperature/4", "PCH", "Temperature", 41)];
        Assert.Equal(named, BoardProbes.Complete(chipId, named, probes));
    }

    // Fails when an update of the library renames the private fields that BoardProbes needs.
    [Fact]
    public void LibraryStillHasTheFields()
    {
        const BindingFlags anyInstance = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;
        var library = typeof(Computer).Assembly;
        Assert.NotNull(library.GetType("LibreHardwareMonitor.Hardware.Motherboard.SuperIOHardware")?.GetField("_superIO", anyInstance));
        var chip = library.GetType("LibreHardwareMonitor.Hardware.Motherboard.Lpc.Nct677X");
        Assert.Equal(typeof(float?[]), chip?.GetProperty("Temperatures", anyInstance)?.PropertyType);
        Assert.NotNull(chip?.GetField("_temperaturesSource", anyInstance)?.FieldType.GetElementType()?.GetField("Source", anyInstance));
    }
}
