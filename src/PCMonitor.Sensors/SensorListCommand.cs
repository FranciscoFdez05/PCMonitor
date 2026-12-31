using System.Globalization;
using System.Text;

namespace PCMonitor.Sensors;

/// <summary>
/// Prints every detected sensor, for diagnosing what the machine really exposes.
/// </summary>
public static class SensorListCommand
{
    public static int Run(string? outputPath)
    {
        var status = DriverStatus.Detect();
        var text = new StringBuilder();
        text.AppendLine($"Administrator: {status.IsAdministrator}");
        text.AppendLine($"PawnIO: {status.PawnIoVersion ?? "not installed"}");

        using var reader = new HardwareReader();
        // Load and power are measured between two reads.
        reader.Read();
        Thread.Sleep(1000);
        foreach (var hardware in reader.Read())
        {
            text.AppendLine();
            text.AppendLine($"[{hardware.Type}] {hardware.Name} ({hardware.Id})");
            foreach (var sensor in hardware.Sensors)
            {
                var value = sensor.Value?.ToString(CultureInfo.InvariantCulture) ?? "-";
                text.AppendLine($"  {sensor.Type,-12} {sensor.Name,-32} {value,12}  {sensor.Id}");
            }
        }

        if (outputPath is null)
        {
            Console.Write(text);
        }
        else
        {
            File.WriteAllText(outputPath, text.ToString());
        }

        return 0;
    }
}
