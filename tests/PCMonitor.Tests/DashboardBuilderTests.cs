using PCMonitor.Sensors;

namespace PCMonitor.Tests;

public class DashboardBuilderTests
{
    [Fact]
    public void BuildsOnlyDetectedComponents()
    {
        var dashboard = new DashboardBuilder().Build(SampleHardware.Create(), true);
        Assert.Equal(["cpu", "gpu", "cooling", "memory", "disk", "board"], dashboard.Components.Select(component => component.Kind));

        var withoutGpu = SampleHardware.Create().Where(hardware => hardware.Type != "GpuNvidia").ToList();
        Assert.DoesNotContain(new DashboardBuilder().Build(withoutGpu, true).Components, component => component.Kind == "gpu");
    }

    [Fact]
    public void ReadsHeadlineNumbers()
    {
        var components = new DashboardBuilder().Build(SampleHardware.Create(), true).Components.ToDictionary(component => component.Kind);
        Assert.Equal((100, 133.5, 68), (components["cpu"].Load, components["cpu"].Power, components["cpu"].Temperature));
        Assert.Equal((34, 2803), (components["cooling"].Temperature, components["cooling"].Rpm));
        Assert.Equal((13, 16, 2), (components["memory"].Used, components["memory"].Total, components["memory"].ModuleCount));
        Assert.Equal((693, 79, 84), (components["disk"].Used, components["disk"].WarningTemperature, components["disk"].CriticalTemperature));
    }

    [Fact]
    public void ShowsEveryDisk()
    {
        var readings = SampleHardware.Create();
        var first = readings.Single(hardware => hardware.Type == "Storage");
        // Same model twice, plus a USB drive that reports neither temperature nor free space.
        readings.Add(first with { Id = "/nvme/1" });
        readings.Add(new HardwareReading("/hdd/2", "USB Drive", "Storage", null, [new SensorReading("/hdd/2/data/32", "Total Space", "Data", 500)]));

        var disks = new DashboardBuilder().Build(readings, true).Components.Where(component => component.Kind == "disk").ToList();
        Assert.Equal(["/nvme/0", "/nvme/1", "/hdd/2"], disks.Select(disk => disk.Id));
        Assert.Equal([693, 693, null], disks.Select(disk => disk.Used));
        Assert.Equal([43, 43, null], disks.Select(disk => disk.Temperature));
    }

    [Fact]
    public void DropsPlaceholderSensors()
    {
        var components = new DashboardBuilder().Build(SampleHardware.Create(), true).Components;
        var names = components.SelectMany(component => component.Sensors).Select(sensor => sensor.Name).ToList();
        Assert.DoesNotContain("Temperature Sensor 1", names);
        Assert.DoesNotContain("Inlet Temperature", names);
        Assert.DoesNotContain("CPU Platform", names);
        Assert.DoesNotContain(names, name => name.Contains("tAA"));
    }

    [Fact]
    public void DistinguishesStoppedFansFromSilentHeaders()
    {
        var builder = new DashboardBuilder();
        var fans = builder.Build(SampleHardware.Create(), true).Fans.ToDictionary(fan => fan.Name);
        Assert.Equal(FanState.noSignal, fans["Fan #1"].State);
        Assert.Equal(FanState.stopped, fans["GPU Fan 1"].State);
        Assert.Equal(FanState.spinning, fans["Pump"].State);

        builder.Build(SampleHardware.Create(boardFanRpm: 900), true);
        var stopped = builder.Build(SampleHardware.Create(), true).Fans.Single(fan => fan.Name == "Fan #1");
        Assert.Equal(FanState.stopped, stopped.State);
    }

    [Theory]
    [InlineData(68, 2803, "ok", 0)]
    [InlineData(91, 2803, "warning", 1)]
    [InlineData(99, 2803, "critical", 1)]
    [InlineData(68, 0, "critical", 1)]
    public void RaisesAlerts(double cpuTemperature, double pumpRpm, string status, int alertCount)
    {
        var dashboard = new DashboardBuilder().Build(SampleHardware.Create(cpuTemperature, pumpRpm), true);
        Assert.Equal(status, dashboard.Status);
        Assert.Equal(alertCount, dashboard.Alerts.Count);
    }

    [Theory]
    [InlineData(41, 41, "ok")]
    [InlineData(86, 86, "warning")]
    [InlineData(96, 96, "critical")]
    // Without a chipset reading the board itself is the headline.
    [InlineData(0, 25, "ok")]
    public void ShowsBoardTemperature(double chipsetTemperature, double expected, string status)
    {
        var dashboard = new DashboardBuilder().Build(SampleHardware.Create(chipsetTemperature: chipsetTemperature), true);
        var board = dashboard.Components.Single(component => component.Kind == "board");
        Assert.Equal(expected, board.Temperature);
        Assert.DoesNotContain(board.Sensors, sensor => sensor.Name == "Temperature #4");
        Assert.Equal(status, dashboard.Status);
    }

    [Fact]
    public void HistoryForgetsAcrossGaps()
    {
        var history = new SensorHistory();
        var components = new DashboardBuilder().Build(SampleHardware.Create(), true).Components;
        var start = DateTimeOffset.UnixEpoch.AddDays(1);
        for (var second = 0; second < SensorHistory.capacity + 20; second++)
        {
            history.Add(start.AddSeconds(second), components);
        }

        var last = start.AddSeconds(SensorHistory.capacity + 19);
        Assert.Equal(SensorHistory.capacity, history.Export(last)["/intelcpu/0"].Load.Count);
        Assert.Empty(history.Export(last.AddMinutes(1)));
        history.Add(last.AddMinutes(1), components);
        Assert.Single(history.Export(last.AddMinutes(1))["/intelcpu/0"].Load);
    }
}
