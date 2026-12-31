namespace PCMonitor.Sensors;

public sealed record HistorySeries(IReadOnlyList<double?> Load, IReadOnlyList<double?> Power, IReadOnlyList<double?> Temperature, IReadOnlyList<double?> Rpm);

/// <summary>Last minutes of the headline numbers, in memory only.</summary>
public sealed class SensorHistory
{
    public const int capacity = 300;
    private static readonly TimeSpan maximumGap = TimeSpan.FromSeconds(10);

    private readonly Queue<IReadOnlyList<Component>> samples = new();
    private DateTimeOffset lastSample;

    public void Add(DateTimeOffset time, IReadOnlyList<Component> components)
    {
        // Nothing is measured without viewers. Joining both sides of a gap would draw a false line.
        if (time - lastSample > maximumGap)
        {
            samples.Clear();
        }

        lastSample = time;
        samples.Enqueue(components.Select(component => component with { Sensors = [] }).ToList());
        if (samples.Count > capacity)
        {
            samples.Dequeue();
        }
    }

    public void Clear() => samples.Clear();

    public Dictionary<string, HistorySeries> Export(DateTimeOffset now)
    {
        if (samples.Count == 0 || now - lastSample > maximumGap)
        {
            return [];
        }

        return samples.Last().ToDictionary(component => component.Id, component =>
        {
            var points = samples.Select(sample => sample.FirstOrDefault(candidate => candidate.Id == component.Id)).ToList();
            return new HistorySeries(
                points.Select(point => point?.Load).ToList(),
                points.Select(point => point?.Power).ToList(),
                points.Select(point => point?.Temperature).ToList(),
                points.Select(point => point?.Rpm).ToList());
        });
    }
}
