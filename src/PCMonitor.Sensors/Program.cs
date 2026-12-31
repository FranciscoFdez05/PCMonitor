using PCMonitor.Sensors;

// Started by PCMonitor.exe while somebody is watching. With --list-sensors it only prints them.
if (args.Length > 0 && args[0] == "--list-sensors")
{
    return SensorListCommand.Run(args.Length > 1 ? args[1] : null);
}

using var session = new SensorSession(() => new HardwareReader(), new SensorSessionOptions());
using var input = Console.OpenStandardInput();
using var output = Console.OpenStandardOutput();
// Libraries that print must not break the binary protocol.
Console.SetOut(TextWriter.Null);
session.Run(input, output);
return 0;
