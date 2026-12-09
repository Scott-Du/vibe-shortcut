public static partial class VibeVirtualDisplay
{
    private const uint QDC_ONLY_ACTIVE_PATHS = 0x2;
    private const int DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME = 1;
    private const int DISPLAYCONFIG_DEVICE_INFO_GET_DPI_SCALE = -3;
    private const int DISPLAYCONFIG_DEVICE_INFO_SET_DPI_SCALE = -4;
    private const int MDT_EFFECTIVE_DPI = 0;

    private static readonly int[] DpiValues = new int[]
    {
        100, 125, 150, 175, 200, 225, 250, 300, 350, 400, 450, 500
    };

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT
    {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct MONITORINFOEX
    {
        public int cbSize;
        public RECT rcMonitor;
        public RECT rcWork;
        public uint dwFlags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string szDevice;
    }

    private delegate bool MonitorEnumProc(IntPtr monitor, IntPtr hdc, ref RECT rect, IntPtr data);

    [StructLayout(LayoutKind.Sequential)]
    private struct LUID
    {
        public uint LowPart;
        public int HighPart;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct DISPLAYCONFIG_PATH_SOURCE_INFO
    {
        public LUID adapterId;
        public uint id;
        public uint modeInfoIdx;
        public uint statusFlags;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct DISPLAYCONFIG_RATIONAL
    {
        public uint Numerator;
        public uint Denominator;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct DISPLAYCONFIG_PATH_TARGET_INFO
    {
        public LUID adapterId;
        public uint id;
        public uint modeInfoIdx;
        public uint outputTechnology;
        public uint rotation;
        public uint scaling;
        public DISPLAYCONFIG_RATIONAL refreshRate;
        public uint scanLineOrdering;
        public int targetAvailable;
        public uint statusFlags;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct DISPLAYCONFIG_PATH_INFO
    {
        public DISPLAYCONFIG_PATH_SOURCE_INFO sourceInfo;
        public DISPLAYCONFIG_PATH_TARGET_INFO targetInfo;
        public uint flags;
    }

    [StructLayout(LayoutKind.Explicit, Size = 48)]
    private struct DISPLAYCONFIG_MODE_INFO_UNION
    {
        [FieldOffset(0)] public long data0;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct DISPLAYCONFIG_MODE_INFO
    {
        public uint infoType;
        public uint id;
        public LUID adapterId;
        public DISPLAYCONFIG_MODE_INFO_UNION modeInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct DISPLAYCONFIG_DEVICE_INFO_HEADER
    {
        public int type;
        public uint size;
        public LUID adapterId;
        public uint id;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct DISPLAYCONFIG_SOURCE_DEVICE_NAME
    {
        public DISPLAYCONFIG_DEVICE_INFO_HEADER header;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string viewGdiDeviceName;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct DISPLAYCONFIG_SOURCE_DPI_SCALE_GET
    {
        public DISPLAYCONFIG_DEVICE_INFO_HEADER header;
        public int minScaleRel;
        public int curScaleRel;
        public int maxScaleRel;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct DISPLAYCONFIG_SOURCE_DPI_SCALE_SET
    {
        public DISPLAYCONFIG_DEVICE_INFO_HEADER header;
        public int scaleRel;
    }

    [DllImport("user32.dll")]
    private static extern int GetDisplayConfigBufferSizes(uint flags, out uint numPathArrayElements, out uint numModeInfoArrayElements);

    [DllImport("user32.dll")]
    private static extern int QueryDisplayConfig(
        uint flags,
        ref uint numPathArrayElements,
        [Out] DISPLAYCONFIG_PATH_INFO[] pathArray,
        ref uint numModeInfoArrayElements,
        [Out] DISPLAYCONFIG_MODE_INFO[] modeInfoArray,
        IntPtr currentTopologyId);

    [DllImport("user32.dll", EntryPoint = "DisplayConfigGetDeviceInfo")]
    private static extern int DisplayConfigGetSourceName(ref DISPLAYCONFIG_SOURCE_DEVICE_NAME requestPacket);

    [DllImport("user32.dll", EntryPoint = "DisplayConfigGetDeviceInfo")]
    private static extern int DisplayConfigGetDpi(ref DISPLAYCONFIG_SOURCE_DPI_SCALE_GET requestPacket);

    [DllImport("user32.dll", EntryPoint = "DisplayConfigSetDeviceInfo")]
    private static extern int DisplayConfigSetDpi(ref DISPLAYCONFIG_SOURCE_DPI_SCALE_SET setPacket);

    [DllImport("user32.dll")]
    private static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr clipRect, MonitorEnumProc callback, IntPtr data);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFOEX info);

    [DllImport("shcore.dll")]
    private static extern int GetDpiForMonitor(IntPtr monitor, int dpiType, out uint dpiX, out uint dpiY);

    [DllImport("user32.dll")]
    private static extern IntPtr SetThreadDpiAwarenessContext(IntPtr dpiContext);

    private static bool TryFindDisplaySource(string deviceName, out LUID adapterId, out uint sourceId, out string error)
    {
        adapterId = new LUID();
        sourceId = 0;
        error = "";
        for (int attempt = 0; attempt < 3; attempt++)
        {
            uint pathCount;
            uint modeCount;
            int sizeResult = GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, out pathCount, out modeCount);
            if (sizeResult != 0)
            {
                error = "读取活动显示路径失败，返回 " + sizeResult + "。";
                return false;
            }

            DISPLAYCONFIG_PATH_INFO[] paths = new DISPLAYCONFIG_PATH_INFO[Math.Max(pathCount, 1)];
            DISPLAYCONFIG_MODE_INFO[] modes = new DISPLAYCONFIG_MODE_INFO[Math.Max(modeCount, 1)];
            int queryResult = QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS, ref pathCount, paths, ref modeCount, modes, IntPtr.Zero);
            if (queryResult == 122)
            {
                continue;
            }
            if (queryResult != 0)
            {
                error = "查询活动显示路径失败，返回 " + queryResult + "。";
                return false;
            }

            for (int index = 0; index < pathCount; index++)
            {
                DISPLAYCONFIG_SOURCE_DEVICE_NAME sourceName = new DISPLAYCONFIG_SOURCE_DEVICE_NAME();
                sourceName.header.type = DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME;
                sourceName.header.size = (uint)Marshal.SizeOf(typeof(DISPLAYCONFIG_SOURCE_DEVICE_NAME));
                sourceName.header.adapterId = paths[index].sourceInfo.adapterId;
                sourceName.header.id = paths[index].sourceInfo.id;
                if (DisplayConfigGetSourceName(ref sourceName) != 0)
                {
                    continue;
                }
                if (!string.Equals(sourceName.viewGdiDeviceName, deviceName, StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }
                adapterId = paths[index].sourceInfo.adapterId;
                sourceId = paths[index].sourceInfo.id;
                return true;
            }

            error = "未找到屏幕对应的活动显示源。";
            return false;
        }

        error = "显示拓扑持续变化，暂时无法定位屏幕。";
        return false;
    }

    private static bool TryGetEffectiveDpi(string deviceName, out int effectiveScale, out string error)
    {
        effectiveScale = 0;
        error = "";
        IntPtr previousContext = SetThreadDpiAwarenessContext(new IntPtr(-4));
        try
        {
            bool found = false;
            string callbackError = "";
            int callbackScale = 0;
            MonitorEnumProc callback = delegate(IntPtr monitor, IntPtr hdc, ref RECT rect, IntPtr data)
            {
                MONITORINFOEX info = new MONITORINFOEX();
                info.cbSize = Marshal.SizeOf(typeof(MONITORINFOEX));
                if (!GetMonitorInfo(monitor, ref info))
                {
                    return true;
                }
                if (!string.Equals(info.szDevice, deviceName, StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }

                uint dpiX;
                uint dpiY;
                int dpiResult = GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, out dpiX, out dpiY);
                if (dpiResult != 0)
                {
                    callbackError = "读取屏幕有效 DPI 失败，返回 " + dpiResult + "。";
                    return false;
                }

                callbackScale = (int)Math.Round(dpiX * 100.0 / 96.0);
                found = true;
                return false;
            };

            EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, callback, IntPtr.Zero);
            if (!found)
            {
                error = callbackError.Length > 0 ? callbackError : "未找到屏幕对应的活动监视器。";
                return false;
            }

            effectiveScale = callbackScale;
            return true;
        }
        finally
        {
            if (previousContext != IntPtr.Zero)
            {
                SetThreadDpiAwarenessContext(previousContext);
            }
        }
    }

    private static bool TryGetDpiPacket(LUID adapterId, uint sourceId, out DISPLAYCONFIG_SOURCE_DPI_SCALE_GET packet, out string error)
    {
        packet = new DISPLAYCONFIG_SOURCE_DPI_SCALE_GET();
        packet.header.type = DISPLAYCONFIG_DEVICE_INFO_GET_DPI_SCALE;
        packet.header.size = (uint)Marshal.SizeOf(typeof(DISPLAYCONFIG_SOURCE_DPI_SCALE_GET));
        packet.header.adapterId = adapterId;
        packet.header.id = sourceId;
        error = "";
        if (packet.header.size != 32)
        {
            error = "当前 Windows 的 DPI 数据结构与预期不一致。";
            return false;
        }

        int getResult = DisplayConfigGetDpi(ref packet);
        if (getResult != 0)
        {
            error = "读取屏幕缩放失败，返回 " + getResult + "。";
            return false;
        }
        return true;
    }

    private static string MonitorKey(string deviceName)
    {
        var monitor = new DISPLAY_DEVICE();
        monitor.cb = Marshal.SizeOf(typeof(DISPLAY_DEVICE));
        return EnumDisplayDevices(deviceName, 0, ref monitor, 1) ? monitor.DeviceID : "";
    }

    private static void ReadScale(VirtualDisplayResult status)
    {
        status.MonitorKey = MonitorKey(status.DeviceName);
        string error;
        int scale;
        if (TryGetEffectiveDpi(status.DeviceName, out scale, out error)) status.Scale = scale;
    }

    private static bool ReadScaleOptions(VirtualDisplayResult status, out LUID adapter, out uint source,
        out DISPLAYCONFIG_SOURCE_DPI_SCALE_GET limits, out string error)
    {
        limits = new DISPLAYCONFIG_SOURCE_DPI_SCALE_GET();
        if (!TryFindDisplaySource(status.DeviceName, out adapter, out source, out error) ||
            !TryGetDpiPacket(adapter, source, out limits, out error)) return false;

        int recommended = -limits.minScaleRel;
        int max = Math.Min(DpiValues.Length - 1, recommended + limits.maxScaleRel);
        if (recommended < 0 || max < 0) { error = "Windows 返回的缩放范围无效。"; return false; }
        status.ScaleOptions = new int[max + 1];
        Array.Copy(DpiValues, status.ScaleOptions, max + 1);
        return true;
    }

    private static bool ApplyScale(VirtualDisplayResult status, int originalScale, bool compact, int requestedScale, out string error)
    {
        LUID adapter;
        uint source;
        DISPLAYCONFIG_SOURCE_DPI_SCALE_GET limits;
        if (!ReadScaleOptions(status, out adapter, out source, out limits, out error)) return false;
        int recommended = -limits.minScaleRel;
        int max = status.ScaleOptions.Length - 1;
        int index = Array.IndexOf(status.ScaleOptions, requestedScale);
        if (requestedScale == 0)
        {
            int origin = Array.IndexOf(DpiValues, originalScale);
            if (origin < 0) { error = "无法为当前自定义缩放选择标准档位。"; return false; }
            index = Math.Min(max, Math.Max(0, origin - (compact ? 1 : 0)));
        }
        else if (index < 0)
        {
            error = "此模式的 Windows 缩放范围为 100%–" + status.ScaleOptions[max] + "%，无法应用 " + requestedScale + "%。";
            return false;
        }
        int target = DpiValues[index];
        int effective;
        if (!TryGetEffectiveDpi(status.DeviceName, out effective, out error)) return false;
        status.Scale = effective;
        int configuredIndex = Math.Max(0, Math.Min(max, recommended + limits.curScaleRel));
        if (effective == target && configuredIndex == index) return true;
        var packet = new DISPLAYCONFIG_SOURCE_DPI_SCALE_SET();
        packet.header.type = DISPLAYCONFIG_DEVICE_INFO_SET_DPI_SCALE;
        packet.header.size = (uint)Marshal.SizeOf(typeof(DISPLAYCONFIG_SOURCE_DPI_SCALE_SET));
        packet.header.adapterId = adapter;
        packet.header.id = source;
        packet.scaleRel = index - recommended;
        int result = DisplayConfigSetDpi(ref packet);
        if (result != 0) { error = "Windows 未能切换缩放，返回 " + result + "。"; return false; }
        status.Changed = true;
        for (int i = 0; i < 10; i++)
        {
            if (TryGetEffectiveDpi(status.DeviceName, out effective, out error) && effective == target)
            {
                status.Scale = effective;
                return true;
            }
            Thread.Sleep(100);
        }
        error = "Windows 尚未确认目标缩放 " + target + "%。";
        return false;
    }
}
