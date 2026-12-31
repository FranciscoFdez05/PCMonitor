namespace PCMonitor.Sensors;

public static class ComponentKind
{
    public const string cpu = "cpu";
    public const string gpu = "gpu";
    public const string cooling = "cooling";
    public const string memory = "memory";
    public const string disk = "disk";
    public const string board = "board";
    public const string other = "other";
}

public static class HealthStatus
{
    public const string ok = "ok";
    public const string warning = "warning";
    public const string critical = "critical";
}

public static class FanState
{
    public const string spinning = "spinning";
    public const string stopped = "stopped";
    public const string noSignal = "noSignal";
}

/// <summary>One physical part of the PC with its headline numbers and every sensor behind them.</summary>
public sealed record Component(
    string Id,
    string Kind,
    string Name,
    double? Load,
    double? Power,
    double? Temperature,
    double? Rpm,
    double? WarningTemperature,
    double? CriticalTemperature,
    double? Used,
    double? Total,
    int ModuleCount,
    IReadOnlyList<SensorReading> Sensors);

public sealed record Fan(string Id, string Name, string Source, string SourceKind, double Rpm, double? Control, string State);

public sealed record Alert(string ComponentId, string Severity, string Code, string Name, double? Value);

public sealed record Dashboard(
    IReadOnlyList<Component> Components,
    IReadOnlyList<Fan> Fans,
    IReadOnlyList<Alert> Alerts,
    string Status);
