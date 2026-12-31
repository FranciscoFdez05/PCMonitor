namespace PCMonitor.Sensors;

/// <summary>
/// Turns raw hardware readings into the components the web shows.
/// Only detected hardware produces a component; missing values stay null.
/// </summary>
public sealed class DashboardBuilder
{
    private const double minimumRealTemperature = 1;
    private const double maximumRealTemperature = 125;

    // Fans that have reported movement since the service started. A fan at 0 RPM that
    // has never moved cannot be told apart from an empty header.
    private readonly HashSet<string> fansSeenSpinning = [];

    public Dashboard Build(IReadOnlyList<HardwareReading> readings, bool hasDriver)
    {
        var cleanReadings = readings
            .Select(hardware => hardware with { Sensors = Clean(hardware, hasDriver) })
            .ToList();
        var components = new List<Component>();
        AddProcessors(cleanReadings, components);
        AddGraphics(cleanReadings, components);
        AddCoolers(cleanReadings, components);
        AddMemory(cleanReadings, components);
        AddDisks(cleanReadings, components);
        AddBoard(cleanReadings, components);
        AddOthers(cleanReadings, components);

        var fans = BuildFans(cleanReadings);
        var alerts = AlertRules.Evaluate(components);
        return new Dashboard(components, fans, alerts, AlertRules.Worst(alerts));
    }

    private static List<SensorReading> Clean(HardwareReading hardware, bool hasDriver)
    {
        var sensors = new List<SensorReading>(hardware.Sensors.Count);
        foreach (var sensor in hardware.Sensors)
        {
            // SPD timings never change and mean nothing on a dashboard.
            if (sensor.Type == "Timing")
            {
                continue;
            }

            var value = sensor.Value;
            // Unconnected probes report fixed values such as -100 or 0 degrees.
            if (sensor.Type == "Temperature" && value is (< minimumRealTemperature or > maximumRealTemperature))
            {
                continue;
            }

            // Without the driver the CPU power counters read as a constant 0.
            if (hardware.Type == "Cpu" && sensor.Type == "Power" && value is (0 or null))
            {
                continue;
            }

            if (hardware.Type == "Cpu" && !hasDriver && value is null)
            {
                continue;
            }

            sensors.Add(sensor);
        }

        return sensors;
    }

    private static void AddProcessors(List<HardwareReading> readings, List<Component> components)
    {
        foreach (var cpu in readings.Where(hardware => hardware.Type == "Cpu"))
        {
            components.Add(Create(cpu, ComponentKind.cpu,
                load: Find(cpu, "Load", "CPU Total"),
                power: Find(cpu, "Power", "CPU Package", "Package"),
                temperature: Find(cpu, "Temperature", "CPU Package", "Core (Tctl/Tdie)", "Core (Tdie)", "Core (Tctl)", "Core Max", "Core Average"),
                warning: AlertRules.cpuWarning,
                critical: AlertRules.cpuCritical));
        }
    }

    private static void AddGraphics(List<HardwareReading> readings, List<Component> components)
    {
        foreach (var gpu in readings.Where(hardware => hardware.Type.StartsWith("Gpu", StringComparison.Ordinal)))
        {
            components.Add(Create(gpu, ComponentKind.gpu,
                load: Find(gpu, "Load", "GPU Core", "D3D 3D"),
                power: Find(gpu, "Power", "GPU Package", "GPU Core", "GPU Power"),
                temperature: Find(gpu, "Temperature", "GPU Core", "GPU Hot Spot"),
                warning: AlertRules.gpuWarning,
                critical: AlertRules.gpuCritical) with
            {
                Used = Find(gpu, "SmallData", "GPU Memory Used", "D3D Dedicated Memory Used"),
                Total = Find(gpu, "SmallData", "GPU Memory Total", "D3D Dedicated Memory Total")
            });
        }
    }

    private static void AddCoolers(List<HardwareReading> readings, List<Component> components)
    {
        foreach (var cooler in readings.Where(hardware => hardware.Type == "Cooler"))
        {
            var pump = cooler.Sensors.FirstOrDefault(sensor => sensor.Type == "Fan" && sensor.Name == "Pump")
                ?? cooler.Sensors.FirstOrDefault(sensor => sensor.Type == "Fan" && sensor.Name.StartsWith("Pump", StringComparison.Ordinal));
            components.Add(Create(cooler, ComponentKind.cooling,
                load: null,
                power: cooler.Sensors.FirstOrDefault(sensor => sensor.Type == "Power")?.Value,
                temperature: cooler.Sensors.FirstOrDefault(sensor => sensor.Type == "Temperature"
                    && (sensor.Name.Contains("Liquid", StringComparison.Ordinal) || sensor.Name.Contains("Water", StringComparison.Ordinal)
                        || sensor.Name.Contains("Coolant", StringComparison.Ordinal)))?.Value,
                warning: AlertRules.liquidWarning,
                critical: AlertRules.liquidCritical) with
            {
                Rpm = pump?.Value
            });
        }
    }

    private static void AddMemory(List<HardwareReading> readings, List<Component> components)
    {
        var memory = readings.Where(hardware => hardware.Type == "Memory").ToList();
        var physical = memory.FirstOrDefault(hardware => hardware.Id == "/ram")
            ?? memory.FirstOrDefault(hardware => hardware.Name.Contains("Total", StringComparison.Ordinal));
        if (physical is null)
        {
            return;
        }

        var modules = memory.Where(hardware => hardware.Id.Contains("/dimm/", StringComparison.Ordinal)).ToList();
        var used = Find(physical, "Data", "Memory Used");
        var available = Find(physical, "Data", "Memory Available");
        var sensors = memory
            .Where(hardware => hardware != physical)
            .SelectMany(hardware => hardware.Sensors.Select(sensor => sensor with { Name = $"{hardware.Name}: {sensor.Name}" }));
        var temperatures = modules
            .SelectMany(module => module.Sensors)
            .Where(sensor => sensor.Type == "Temperature" && sensor.Value is not null
                && !sensor.Name.Contains("Limit", StringComparison.Ordinal) && !sensor.Name.Contains("Resolution", StringComparison.Ordinal))
            .Select(sensor => sensor.Value)
            .ToList();
        components.Add(new Component(
            physical.Id,
            ComponentKind.memory,
            modules.Select(module => module.Name.Split(" (#")[0]).Distinct().FirstOrDefault() ?? "",
            Find(physical, "Load", "Memory"),
            null,
            temperatures.Count > 0 ? temperatures.Max() : null,
            null,
            AlertRules.memoryWarning,
            AlertRules.memoryCritical,
            used,
            used + available,
            modules.Count,
            [.. physical.Sensors, .. sensors]));
    }

    private static void AddDisks(List<HardwareReading> readings, List<Component> components)
    {
        foreach (var disk in readings.Where(hardware => hardware.Type == "Storage"))
        {
            var total = Find(disk, "Data", "Total Space");
            components.Add(Create(disk, ComponentKind.disk,
                load: Find(disk, "Load", "Total Activity"),
                power: null,
                temperature: Find(disk, "Temperature", "Composite Temperature", "Temperature", "Temperature #1"),
                // Drives publish their own limits; the defaults only cover those that do not.
                warning: Find(disk, "Temperature", "Warning Temperature") ?? AlertRules.diskWarning,
                critical: Find(disk, "Temperature", "Critical Temperature") ?? AlertRules.diskCritical) with
            {
                Used = total - Find(disk, "Data", "Free Space"),
                Total = total
            });
        }
    }

    private static void AddBoard(List<HardwareReading> readings, List<Component> components)
    {
        foreach (var board in readings.Where(hardware => hardware.Type == "Motherboard"))
        {
            var sensors = board.Sensors
                .Concat(readings.Where(hardware => hardware.ParentId == board.Id).SelectMany(hardware => hardware.Sensors))
                .ToList();
            // Once the real probes are known, the numbered ones are repeated or not connected.
            if (sensors.Any(sensor => sensor.Type == "Temperature" && (BoardProbes.IsChipset(sensor.Name) || sensor.Name == BoardProbes.motherboardName)))
            {
                sensors.RemoveAll(sensor => sensor.Type == "Temperature" && sensor.Name.StartsWith("Temperature #", StringComparison.Ordinal));
            }

            var complete = board with { Sensors = sensors };
            components.Add(Create(complete, ComponentKind.board,
                load: null,
                power: null,
                temperature: Find(complete, "Temperature", BoardProbes.chipsetName, "PCH", BoardProbes.motherboardName, "System"),
                warning: AlertRules.boardWarning,
                critical: AlertRules.boardCritical));
        }
    }

    private static void AddOthers(List<HardwareReading> readings, List<Component> components)
    {
        var knownTypes = new HashSet<string> { "Cpu", "Cooler", "Memory", "Storage", "Motherboard", "SuperIO" };
        foreach (var hardware in readings)
        {
            var isKnown = knownTypes.Contains(hardware.Type) || hardware.Type.StartsWith("Gpu", StringComparison.Ordinal);
            if (!isKnown && hardware.ParentId is null && hardware.Sensors.Count > 0)
            {
                components.Add(Create(hardware, ComponentKind.other,
                    null, hardware.Sensors.FirstOrDefault(sensor => sensor.Type == "Power")?.Value, null, null, null));
            }
        }
    }

    private List<Fan> BuildFans(List<HardwareReading> readings)
    {
        var fans = new List<Fan>();
        foreach (var hardware in readings)
        {
            var isGpu = hardware.Type.StartsWith("Gpu", StringComparison.Ordinal);
            var kind = isGpu ? ComponentKind.gpu : hardware.Type == "Cooler" ? ComponentKind.cooling : ComponentKind.board;
            foreach (var sensor in hardware.Sensors.Where(sensor => sensor.Type == "Fan"))
            {
                var rpm = sensor.Value ?? 0;
                if (rpm > 0)
                {
                    fansSeenSpinning.Add(sensor.Id);
                }

                // Graphics cards stop their fans on purpose when cool, so 0 is a real reading there.
                var state = rpm > 0 ? FanState.spinning
                    : isGpu || fansSeenSpinning.Contains(sensor.Id) ? FanState.stopped
                    : FanState.noSignal;
                var control = hardware.Sensors.FirstOrDefault(candidate => candidate.Type == "Control" && candidate.Name == sensor.Name)?.Value;
                fans.Add(new Fan(sensor.Id, sensor.Name, hardware.Name, kind, rpm, control, state));
            }
        }

        return fans;
    }

    private static Component Create(HardwareReading hardware, string kind, double? load, double? power, double? temperature, double? warning, double? critical) =>
        new(hardware.Id, kind, hardware.Name, load, power, temperature, null, warning, critical, null, null, 0, hardware.Sensors);

    private static double? Find(HardwareReading hardware, string type, params string[] names)
    {
        foreach (var name in names)
        {
            var match = hardware.Sensors.FirstOrDefault(sensor => sensor.Type == type && sensor.Name == name && sensor.Value is not null);
            if (match is not null)
            {
                return match.Value;
            }
        }

        return null;
    }
}
