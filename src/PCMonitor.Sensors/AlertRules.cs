namespace PCMonitor.Sensors;

/// <summary>Limits that turn a reading into a warning. Degrees Celsius unless stated otherwise.</summary>
public static class AlertRules
{
    public const double cpuWarning = 90;
    public const double cpuCritical = 98;
    public const double gpuWarning = 84;
    public const double gpuCritical = 92;
    public const double liquidWarning = 50;
    public const double liquidCritical = 60;
    public const double memoryWarning = 75;
    public const double memoryCritical = 85;
    public const double diskWarning = 70;
    public const double diskCritical = 80;
    public const double boardWarning = 85;
    public const double boardCritical = 95;
    private const double memoryLoadWarning = 95;
    private const double diskUsageWarning = 95;
    private const double diskLifeWarning = 10;

    public static List<Alert> Evaluate(IReadOnlyList<Component> components)
    {
        var alerts = new List<Alert>();
        foreach (var component in components)
        {
            if (component.Temperature is { } temperature)
            {
                if (temperature >= component.CriticalTemperature)
                {
                    alerts.Add(new Alert(component.Id, HealthStatus.critical, "temperature", component.Name, temperature));
                }
                else if (temperature >= component.WarningTemperature)
                {
                    alerts.Add(new Alert(component.Id, HealthStatus.warning, "temperature", component.Name, temperature));
                }
            }

            if (component is { Kind: ComponentKind.cooling, Rpm: 0 })
            {
                alerts.Add(new Alert(component.Id, HealthStatus.critical, "pumpStopped", component.Name, 0));
            }

            if (component.Kind == ComponentKind.memory && component.Load >= memoryLoadWarning)
            {
                alerts.Add(new Alert(component.Id, HealthStatus.warning, "memoryFull", component.Name, component.Load));
            }

            if (component.Kind == ComponentKind.disk)
            {
                AddDiskAlerts(component, alerts);
            }
        }

        return alerts;
    }

    private static void AddDiskAlerts(Component disk, List<Alert> alerts)
    {
        var usage = disk.Used / disk.Total * 100;
        if (usage >= diskUsageWarning)
        {
            alerts.Add(new Alert(disk.Id, HealthStatus.warning, "diskFull", disk.Name, Math.Round(usage.Value, 1)));
        }

        var life = disk.Sensors.FirstOrDefault(sensor => sensor is { Type: "Level", Name: "Life" })?.Value;
        if (life <= diskLifeWarning)
        {
            alerts.Add(new Alert(disk.Id, HealthStatus.warning, "diskLife", disk.Name, life));
        }
    }

    public static string Worst(IReadOnlyList<Alert> alerts) =>
        alerts.Any(alert => alert.Severity == HealthStatus.critical) ? HealthStatus.critical
        : alerts.Count > 0 ? HealthStatus.warning
        : HealthStatus.ok;
}
