using System.Runtime.InteropServices;

namespace PCMonitor.Sensors;

/// <summary>
/// Total time the PC has spent suspended since boot. When it grows, device handles
/// opened before the suspension may be stale and the sensors must be reopened.
/// </summary>
public static class SleepClock
{
    private const long ticksPerMillisecond = 10_000;

    public static TimeSpan Read()
    {
        QueryUnbiasedInterruptTime(out var awakeTicks);
        return TimeSpan.FromMilliseconds(Environment.TickCount64 - (long)awakeTicks / ticksPerMillisecond);
    }

    [DllImport("kernel32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool QueryUnbiasedInterruptTime(out ulong unbiasedTime);
}
