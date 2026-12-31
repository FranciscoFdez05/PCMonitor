using System.Buffers;
using System.Buffers.Binary;
using System.Text.Json;

namespace PCMonitor.Sensors;

/// <summary>
/// Writes the messages for PCMonitor.exe: one type byte, the length (32 bits, little endian) and the content.
/// The buffer is reused, so a reading leaves almost nothing for the garbage collector.
/// </summary>
public sealed class FrameWriter : IDisposable
{
    public const char history = 'H';
    public const char layout = 'L';
    public const char tick = 'T';
    public const char error = 'E';

    private readonly ArrayBufferWriter<byte> buffer = new(16 * 1024);
    private readonly Utf8JsonWriter json;

    public FrameWriter() => json = new Utf8JsonWriter(buffer);

    public void Write(Stream output, char type, Action<Utf8JsonWriter> writeContent)
    {
        buffer.ResetWrittenCount();
        json.Reset();
        writeContent(json);
        json.Flush();
        Span<byte> header = stackalloc byte[5];
        header[0] = (byte)type;
        BinaryPrimitives.WriteInt32LittleEndian(header[1..], buffer.WrittenCount);
        output.Write(header);
        output.Write(buffer.WrittenSpan);
    }

    public void Dispose() => json.Dispose();

    public static void WriteHistory(Utf8JsonWriter json, Dictionary<string, HistorySeries> history)
    {
        json.WriteStartObject();
        foreach (var (id, series) in history)
        {
            json.WriteStartObject(id);
            WriteValues(json, "load", series.Load);
            WriteValues(json, "power", series.Power);
            WriteValues(json, "temperature", series.Temperature);
            WriteValues(json, "rpm", series.Rpm);
            json.WriteEndObject();
        }

        json.WriteEndObject();
    }

    // Names travel once; each tick only carries numbers in the same order.
    public static void WriteLayout(Utf8JsonWriter json, Dashboard dashboard, SensorSessionOptions options)
    {
        json.WriteStartObject();
        json.WriteString("hostName", Environment.MachineName);
        json.WriteString("version", options.Version);
        json.WriteNumber("intervalMs", options.IntervalMs);
        json.WriteNumber("historySize", SensorHistory.capacity);
        json.WriteStartArray("components");
        foreach (var component in dashboard.Components)
        {
            json.WriteStartObject();
            json.WriteString("id", component.Id);
            json.WriteString("kind", component.Kind);
            json.WriteString("name", component.Name);
            WriteNumber(json, "warningTemperature", component.WarningTemperature);
            WriteNumber(json, "criticalTemperature", component.CriticalTemperature);
            json.WriteNumber("moduleCount", component.ModuleCount);
            json.WriteStartArray("sensors");
            foreach (var sensor in component.Sensors)
            {
                json.WriteStartObject();
                json.WriteString("name", sensor.Name);
                json.WriteString("type", sensor.Type);
                json.WriteEndObject();
            }

            json.WriteEndArray();
            json.WriteEndObject();
        }

        json.WriteEndArray();
        json.WriteEndObject();
    }

    public static void WriteTick(Utf8JsonWriter json, Dashboard dashboard, DriverStatus driver, DateTimeOffset now)
    {
        json.WriteStartObject();
        json.WriteNumber("time", now.ToUnixTimeMilliseconds());
        json.WriteNumber("uptimeSeconds", Environment.TickCount64 / 1000);
        json.WriteString("status", dashboard.Status);
        json.WriteStartArray("alerts");
        foreach (var alert in dashboard.Alerts)
        {
            json.WriteStartObject();
            json.WriteString("componentId", alert.ComponentId);
            json.WriteString("severity", alert.Severity);
            json.WriteString("code", alert.Code);
            json.WriteString("name", alert.Name);
            WriteNumber(json, "value", alert.Value);
            json.WriteEndObject();
        }

        json.WriteEndArray();
        json.WriteStartObject("driver");
        json.WriteBoolean("isAdministrator", driver.IsAdministrator);
        json.WriteBoolean("isPawnIoInstalled", driver.IsPawnIoInstalled);
        json.WriteString("pawnIoVersion", driver.PawnIoVersion);
        json.WriteEndObject();
        json.WriteStartArray("fans");
        foreach (var fan in dashboard.Fans)
        {
            json.WriteStartObject();
            json.WriteString("id", fan.Id);
            json.WriteString("name", fan.Name);
            json.WriteString("source", fan.Source);
            json.WriteString("sourceKind", fan.SourceKind);
            json.WriteNumber("rpm", fan.Rpm);
            WriteNumber(json, "control", fan.Control);
            json.WriteString("state", fan.State);
            json.WriteEndObject();
        }

        json.WriteEndArray();
        json.WriteStartArray("components");
        foreach (var component in dashboard.Components)
        {
            json.WriteStartObject();
            WriteNumber(json, "load", component.Load);
            WriteNumber(json, "power", component.Power);
            WriteNumber(json, "temperature", component.Temperature);
            WriteNumber(json, "rpm", component.Rpm);
            WriteNumber(json, "used", component.Used);
            WriteNumber(json, "total", component.Total);
            json.WriteStartArray("values");
            foreach (var sensor in component.Sensors)
            {
                WriteValue(json, sensor.Value);
            }

            json.WriteEndArray();
            json.WriteEndObject();
        }

        json.WriteEndArray();
        json.WriteEndObject();
    }

    private static void WriteValues(Utf8JsonWriter json, string name, IReadOnlyList<double?> values)
    {
        json.WriteStartArray(name);
        foreach (var value in values)
        {
            WriteValue(json, value);
        }

        json.WriteEndArray();
    }

    private static void WriteNumber(Utf8JsonWriter json, string name, double? value)
    {
        json.WritePropertyName(name);
        WriteValue(json, value);
    }

    private static void WriteValue(Utf8JsonWriter json, double? value)
    {
        if (value is { } number)
        {
            json.WriteNumberValue(number);
        }
        else
        {
            json.WriteNullValue();
        }
    }
}
