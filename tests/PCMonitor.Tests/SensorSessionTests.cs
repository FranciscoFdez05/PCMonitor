using System.Buffers.Binary;
using System.Text.Json;
using PCMonitor.Sensors;

namespace PCMonitor.Tests;

public class SensorSessionTests
{
    private readonly FakeHardwareReader reader = new();
    private TimeSpan sleptTime = TimeSpan.Zero;

    [Fact]
    public void SendsNamesOnceAndNumbersEveryTime()
    {
        using var session = CreateSession();
        var frames = Ask(session, "hrh");
        Assert.Equal("HLTTHT", string.Concat(frames.Select(frame => frame.Type)));

        Assert.Empty(frames[0].Content.EnumerateObject());
        var history = frames[4].Content.GetProperty("/intelcpu/0");
        Assert.Equal([68, 68], history.GetProperty("temperature").EnumerateArray().Select(value => value.GetDouble()));

        var layout = frames[1].Content.GetProperty("components");
        var tick = frames[2].Content.GetProperty("components");
        Assert.Equal(layout.GetArrayLength(), tick.GetArrayLength());
        foreach (var (names, numbers) in layout.EnumerateArray().Zip(tick.EnumerateArray()))
        {
            Assert.Equal(names.GetProperty("sensors").GetArrayLength(), numbers.GetProperty("values").GetArrayLength());
        }

        Assert.Equal("cpu", layout[0].GetProperty("kind").GetString());
        Assert.Equal(133.5, tick[0].GetProperty("power").GetDouble());
        Assert.Equal(JsonValueKind.Null, tick[0].GetProperty("rpm").ValueKind);
        Assert.Equal("ok", frames[2].Content.GetProperty("status").GetString());
        Assert.True(frames[2].Content.GetProperty("driver").GetProperty("isPawnIoInstalled").GetBoolean());
    }

    [Fact]
    public void ReopensSensorsAfterSleepAndAfterErrors()
    {
        using var session = CreateSession();
        Ask(session, "r");
        sleptTime = TimeSpan.FromHours(1);
        Assert.Equal('T', Ask(session, "r").Last().Type);
        Assert.Equal(1, reader.DisposeCount);

        reader.NextError = new InvalidOperationException("device lost");
        var error = Assert.Single(Ask(session, "r"));
        Assert.Equal('E', error.Type);
        Assert.Contains("device lost", error.Content.GetString());
        Assert.Equal(2, reader.DisposeCount);
        Assert.Equal('T', Ask(session, "r").Last().Type);
    }

    private SensorSession CreateSession() => new(() => reader, new SensorSessionOptions
    {
        DetectDriver = () => new DriverStatus(true, true, "2.2.0"),
        ReadSleptTime = () => sleptTime
    });

    private static List<(char Type, JsonElement Content)> Ask(SensorSession session, string requests)
    {
        using var output = new MemoryStream();
        session.Run(new MemoryStream([.. requests.Select(request => (byte)request)]), output);
        var frames = new List<(char, JsonElement)>();
        for (var bytes = output.ToArray().AsMemory(); bytes.Length > 0;)
        {
            var length = BinaryPrimitives.ReadInt32LittleEndian(bytes.Span[1..]);
            frames.Add(((char)bytes.Span[0], JsonDocument.Parse(bytes.Slice(5, length)).RootElement));
            bytes = bytes[(5 + length)..];
        }

        return frames;
    }
}
