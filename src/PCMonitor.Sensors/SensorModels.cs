namespace PCMonitor.Sensors;

public sealed record SensorReading(string Id, string Name, string Type, double? Value);

public sealed record HardwareReading(
    string Id,
    string Name,
    string Type,
    string? ParentId,
    IReadOnlyList<SensorReading> Sensors);
