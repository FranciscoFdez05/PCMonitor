using System.Reflection;

namespace PCMonitor.Sensors;

/// <summary>
/// Answers the requests of PCMonitor.exe. Each byte received asks for one reading; between
/// requests the process is blocked and uses no CPU. It ends when the other side closes the pipe.
/// </summary>
public sealed class SensorSession(Func<IHardwareReader> readerFactory, SensorSessionOptions options) : IDisposable
{
    public const byte readRequest = (byte)'r';
    public const byte readWithHistoryRequest = (byte)'h';
    private static readonly TimeSpan sleepTolerance = TimeSpan.FromSeconds(5);

    private readonly FrameWriter frames = new();
    private readonly SensorHistory history = new();
    private DashboardBuilder builder = new();
    private IHardwareReader? reader;
    private DriverStatus? driver;
    private int layoutSignature;
    private bool hasLayout;
    private TimeSpan sleptTime;

    public void Run(Stream input, Stream output)
    {
        using var buffer = new BufferedStream(output, 64 * 1024);
        while (input.ReadByte() is var request and >= 0)
        {
            Answer(request == readWithHistoryRequest, buffer);
            buffer.Flush();
        }
    }

    private void Answer(bool withHistory, Stream output)
    {
        Dashboard dashboard;
        try
        {
            ReopenAfterSleep();
            reader ??= readerFactory();
            // Checked when the sensors open: they would not notice a driver installed later either.
            driver ??= options.DetectDriver();
            dashboard = builder.Build(reader.Read(), driver is { IsAdministrator: true, IsPawnIoInstalled: true });
        }
        catch (Exception exception) when (exception is not OutOfMemoryException)
        {
            // A driver update or a removed device can break any handle. Start over on the next request.
            CloseReader();
            frames.Write(output, FrameWriter.error, json => json.WriteStringValue(exception.ToString()));
            return;
        }

        var now = options.TimeProvider.GetUtcNow();
        if (withHistory)
        {
            frames.Write(output, FrameWriter.history, json => FrameWriter.WriteHistory(json, history.Export(now)));
        }

        history.Add(now, dashboard.Components);
        var signature = Sign(dashboard);
        if (!hasLayout || signature != layoutSignature)
        {
            hasLayout = true;
            layoutSignature = signature;
            frames.Write(output, FrameWriter.layout, json => FrameWriter.WriteLayout(json, dashboard, options));
        }

        // The tick goes last: it tells the other side that the answer is complete.
        frames.Write(output, FrameWriter.tick, json => FrameWriter.WriteTick(json, dashboard, driver, now));
    }

    private static int Sign(Dashboard dashboard)
    {
        var hash = new HashCode();
        foreach (var component in dashboard.Components)
        {
            hash.Add(component.Id);
            hash.Add(component.Sensors.Count);
            foreach (var sensor in component.Sensors)
            {
                hash.Add(sensor.Id);
                hash.Add(sensor.Name);
            }
        }

        return hash.ToHashCode();
    }

    private void ReopenAfterSleep()
    {
        var currentSleptTime = options.ReadSleptTime();
        if (reader is not null && currentSleptTime - sleptTime > sleepTolerance)
        {
            CloseReader();
        }

        sleptTime = currentSleptTime;
    }

    private void CloseReader()
    {
        try
        {
            reader?.Dispose();
        }
        catch (Exception)
        {
            // The handles were already broken, which is why they are being closed.
        }

        reader = null;
        driver = null;
        builder = new DashboardBuilder();
    }

    public void Dispose()
    {
        CloseReader();
        frames.Dispose();
    }
}

public sealed class SensorSessionOptions
{
    // PCMonitor.exe sets the pace; the page only needs to know it.
    public int IntervalMs { get; init; } = 1000;

    public string Version { get; init; } =
        typeof(SensorSession).Assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion ?? "";

    public TimeProvider TimeProvider { get; init; } = TimeProvider.System;

    public Func<DriverStatus> DetectDriver { get; init; } = DriverStatus.Detect;

    public Func<TimeSpan> ReadSleptTime { get; init; } = SleepClock.Read;
}
