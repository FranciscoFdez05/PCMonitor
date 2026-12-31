using PCMonitor.Sensors;

namespace PCMonitor.Tests;

public class CoolerProbesTests
{
    private static readonly List<SensorReading> sensors =
    [
        new("/cooler/fan/10", "Radiator Fan", "Fan", 0),
        new("/cooler/fan/14", "Pump", "Fan", 2752)
    ];

    [Fact]
    public void AddsPowerOnlyToListedFans()
    {
        var result = CoolerProbes.Complete("/cooler", sensors, [new("Radiator Fan", 60), new("Pump Fan", 50), new("Pump", 100)]);
        Assert.Equal([("Radiator Fan", 60d), ("Pump", 100d)], result.Where(sensor => sensor.Type == "Control").Select(sensor => (sensor.Name, sensor.Value!.Value)));
    }

    [Fact]
    public void KeepsThePowerOfTheLibrary()
    {
        List<SensorReading> complete = [.. sensors, new("/cooler/control/50", "Radiator Fan", "Control", 40)];
        Assert.Equal(complete, CoolerProbes.Complete("/cooler", complete, [new("Radiator Fan", 60)]));
    }

    [Fact]
    public void SilentRadiatorFansStillShowTheirPower()
    {
        var cooler = new HardwareReading("/cooler", "MSI CoreLiquid S360", "Cooler", null, CoolerProbes.Complete("/cooler", sensors, [new("Radiator Fan", 60)]));
        var fan = new DashboardBuilder().Build([cooler], true).Fans.Single(candidate => candidate.Name == "Radiator Fan");
        Assert.Equal((FanState.noSignal, 60d), (fan.State, fan.Control));
    }
}
