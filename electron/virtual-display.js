const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const GAMEVIEWER_ADAPTER_NAME = 'GameViewer Virtual Display Adapter';
const POWERSHELL_TIMEOUT_MS = 15000;
const WINDOWS_DISPLAY_SOURCE = String.raw`
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;

public sealed class VirtualDisplayResult
{
    public bool Ok { get; set; }
    public bool Connected { get; set; }
    public bool Changed { get; set; }
    public string Step { get; set; }
    public string Error { get; set; }
    public string AdapterName { get; set; }
    public string DeviceName { get; set; }
    public int Width { get; set; }
    public int Height { get; set; }
    public int PositionX { get; set; }
    public int PositionY { get; set; }
    public string MonitorKey { get; set; }
    public int[] ScaleOptions { get; set; }
    public int Scale { get; set; }
    public int Orientation { get; set; }
    public List<int[]> Resolutions { get; set; }
}

public static partial class VibeVirtualDisplay
{
    private const uint DISPLAY_DEVICE_ATTACHED_TO_DESKTOP = 0x1;
    private const uint DISPLAY_DEVICE_PRIMARY_DEVICE = 0x4;
    private const int ENUM_CURRENT_SETTINGS = -1;
    private const int DISP_CHANGE_SUCCESSFUL = 0;
    private const int CDS_TEST = 0x2;
    private const int DM_DISPLAYORIENTATION = 0x80;
    private const int DM_PELSWIDTH = 0x80000;
    private const int DM_PELSHEIGHT = 0x100000;
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct DISPLAY_DEVICE
    {
        public int cb;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceString;
        public uint StateFlags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceID;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceKey;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct DEVMODE
    {
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmDeviceName;
        public short dmSpecVersion;
        public short dmDriverVersion;
        public short dmSize;
        public short dmDriverExtra;
        public int dmFields;
        public int dmPositionX;
        public int dmPositionY;
        public int dmDisplayOrientation;
        public int dmDisplayFixedOutput;
        public short dmColor;
        public short dmDuplex;
        public short dmYResolution;
        public short dmTTOption;
        public short dmCollate;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmFormName;
        public short dmLogPixels;
        public int dmBitsPerPel;
        public int dmPelsWidth;
        public int dmPelsHeight;
        public int dmDisplayFlags;
        public int dmDisplayFrequency;
        public int dmICMMethod;
        public int dmICMIntent;
        public int dmMediaType;
        public int dmDitherType;
        public int dmReserved1;
        public int dmReserved2;
        public int dmPanningWidth;
        public int dmPanningHeight;
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern bool EnumDisplayDevices(string lpDevice, uint iDevNum, ref DISPLAY_DEVICE lpDisplayDevice, uint dwFlags);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern bool EnumDisplaySettings(string deviceName, int modeNum, ref DEVMODE devMode);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int ChangeDisplaySettingsEx(string deviceName, ref DEVMODE devMode, IntPtr hwnd, int flags, IntPtr lParam);

    private static IEnumerable<DISPLAY_DEVICE> AttachedDisplays()
    {
        for (uint index = 0; ; index++)
        {
            var display = new DISPLAY_DEVICE();
            display.cb = Marshal.SizeOf(typeof(DISPLAY_DEVICE));
            if (!EnumDisplayDevices(null, index, ref display, 0)) yield break;
            if ((display.StateFlags & DISPLAY_DEVICE_ATTACHED_TO_DESKTOP) != 0) yield return display;
        }
    }

    // DEVMODE rotation is relative to the panel's native orientation.
    private static int NativeOrientationOffset(string deviceName, DEVMODE mode)
    {
        for (int index = 0; mode.dmPelsWidth == mode.dmPelsHeight; index++)
        {
            mode = new DEVMODE();
            mode.dmSize = (short)Marshal.SizeOf(typeof(DEVMODE));
            if (!EnumDisplaySettings(deviceName, index, ref mode)) return 0;
        }
        bool rotated = (mode.dmDisplayOrientation % 2) != 0;
        return (mode.dmPelsWidth < mode.dmPelsHeight) != rotated ? 1 : 0;
    }

    private static VirtualDisplayResult ReadStatus(DISPLAY_DEVICE display)
    {
        DEVMODE mode;
        if (!TryGetCurrentMode(display.DeviceName, out mode))
            return NewResult(false, true, display.DeviceString, "display", "无法读取当前显示模式。");

        var result = NewResult(true, true, display.DeviceString, "status", "");
        result.DeviceName = display.DeviceName;
        result.Width = mode.dmPelsWidth;
        result.Height = mode.dmPelsHeight;
        result.PositionX = mode.dmPositionX;
        result.PositionY = mode.dmPositionY;
        result.Orientation = (mode.dmDisplayOrientation + NativeOrientationOffset(display.DeviceName, mode)) % 4;
        return result;
    }

    public static VirtualDisplayResult GetStatus(string adapterName, string deviceName)
    {
        VirtualDisplayResult selected = null;
        foreach (var display in AttachedDisplays())
        {
            if (!String.Equals(display.DeviceString, adapterName, StringComparison.OrdinalIgnoreCase)) continue;
            if (!String.IsNullOrEmpty(deviceName) && display.DeviceName != deviceName) continue;
            if (selected == null || (display.StateFlags & DISPLAY_DEVICE_PRIMARY_DEVICE) != 0)
                selected = ReadStatus(display);
        }
        return selected ?? NewResult(true, false, adapterName, "detect", "");
    }

    public static VirtualDisplayResult GetScreenAt(int x, int y)
    {
        foreach (var display in AttachedDisplays())
        {
            var status = ReadStatus(display);
            if (status.Ok && x >= status.PositionX && y >= status.PositionY &&
                x < status.PositionX + status.Width && y < status.PositionY + status.Height)
            {
                ReadScale(status);
                return status;
            }
        }
        return NewResult(false, false, "", "detect", "未找到悬浮栏所在的屏幕。");
    }

    public static VirtualDisplayResult GetModes(int x, int y)
    {
        VirtualDisplayResult status = GetScreenAt(x, y);
        if (!status.Ok || !status.Connected) return status;

        var modes = new List<int[]>();
        var seen = new HashSet<long>();
        AddResolution(modes, seen, status.Width, status.Height);
        for (int index = 0; ; index++)
        {
            DEVMODE mode = new DEVMODE();
            mode.dmSize = (short)Marshal.SizeOf(typeof(DEVMODE));
            if (!EnumDisplaySettings(status.DeviceName, index, ref mode)) break;
            AddResolution(modes, seen, mode.dmPelsWidth, mode.dmPelsHeight);
        }
        modes.Sort((a, b) => a[0] != b[0] ? b[0].CompareTo(a[0]) : b[1].CompareTo(a[1]));
        status.Resolutions = modes;
        LUID adapter;
        uint source;
        DISPLAYCONFIG_SOURCE_DPI_SCALE_GET limits;
        string error;
        ReadScaleOptions(status, out adapter, out source, out limits, out error);
        return status;
    }

    private static void AddResolution(List<int[]> modes, HashSet<long> seen, int width, int height)
    {
        if (width <= 0 || height <= 0) return;
        int longest = Math.Max(width, height);
        int shortest = Math.Min(width, height);
        if (seen.Add(((long)longest << 32) | (uint)shortest))
            modes.Add(new int[] { longest, shortest });
    }

    public static VirtualDisplayResult Apply(string adapterName, string deviceName, int baseWidth, int baseHeight, int orientation, string monitorKey, int originalScale, bool compact, int requestedScale)
    {
        var status = GetStatus(adapterName, deviceName);
        if (String.IsNullOrEmpty(deviceName) || !status.Connected)
            return NewResult(false, false, adapterName, "detect", "屏幕已断开，请刷新后重试。");
        if (!status.Ok) return status;

        if (baseWidth <= 0 || baseHeight <= 0 || orientation < 0 || orientation > 3)
        {
            return NewResult(false, true, adapterName, "validate", "屏幕分辨率或方向无效。");
        }

        if (originalScale != 0 && (String.IsNullOrEmpty(monitorKey) || MonitorKey(deviceName) != monitorKey ||
            Array.IndexOf(DpiValues, originalScale) < 0))
            return NewResult(false, true, adapterName, "scale-validate", "屏幕已改变或当前缩放不支持切换。");

        if (requestedScale != 0 && (originalScale == 0 || Array.IndexOf(DpiValues, requestedScale) < 0))
            return NewResult(false, true, adapterName, "scale-validate", "请选择有效的缩放百分比。");

        int previousScale = 0;
        string error = "";
        if (requestedScale != 0 && !TryGetEffectiveDpi(deviceName, out previousScale, out error))
            return NewResult(false, true, adapterName, "scale-validate", error);

        var result = ApplyGeometry(status, baseWidth, baseHeight, orientation);
        if (!result.Ok) return result;
        if (originalScale == 0)
        {
            ReadScale(result);
            return result;
        }
        bool geometryChanged = result.Changed;
        if (MonitorKey(deviceName) != monitorKey)
            return NewResult(false, false, adapterName, "detect", "屏幕已改变。");
        if (ApplyScale(result, originalScale, compact, requestedScale, out error)) return result;

        result.Ok = false;
        result.Step = "scale";
        result.Error = error;
        if (requestedScale != 0)
        {
            if (!result.Changed) result.Step = "scale-validate";
            else if (MonitorKey(deviceName) == monitorKey)
            {
                string restoreError = "";
                var restored = geometryChanged ? ApplyGeometry(result, Math.Max(status.Width, status.Height),
                    Math.Min(status.Width, status.Height), status.Orientation) : GetStatus(adapterName, deviceName);
                int effective;
                if (restored.Ok && restored.Connected && MonitorKey(deviceName) == monitorKey &&
                    TryGetEffectiveDpi(deviceName, out effective, out restoreError) &&
                    (effective == previousScale || ApplyScale(restored, previousScale, false, previousScale, out restoreError)))
                {
                    result.Step = "scale-validate";
                    result.Error += " 已恢复原设置。";
                }
                else result.Error += " 未能确认原设置已恢复，请刷新当前屏幕。";
            }
        }
        return result;
    }

    private static VirtualDisplayResult ApplyGeometry(VirtualDisplayResult status, int baseWidth, int baseHeight, int orientation)
    {
        string adapterName = status.AdapterName;
        string deviceName = status.DeviceName;
        int targetWidth = (orientation % 2 == 0) ? baseWidth : baseHeight;
        int targetHeight = (orientation % 2 == 0) ? baseHeight : baseWidth;
        DEVMODE mode;
        if (!TryGetCurrentMode(deviceName, out mode))
        {
            return NewResult(false, true, adapterName, "display", "无法读取屏幕当前显示模式。");
        }

        int nativeOrientation = (orientation - NativeOrientationOffset(deviceName, mode) + 4) % 4;
        bool changed = false;
        if (mode.dmPelsWidth != targetWidth || mode.dmPelsHeight != targetHeight || mode.dmDisplayOrientation != nativeOrientation)
        {
            mode.dmFields = DM_PELSWIDTH | DM_PELSHEIGHT | DM_DISPLAYORIENTATION;
            mode.dmPelsWidth = targetWidth;
            mode.dmPelsHeight = targetHeight;
            mode.dmDisplayOrientation = nativeOrientation;

            int testResult = ChangeDisplaySettingsEx(deviceName, ref mode, IntPtr.Zero, CDS_TEST, IntPtr.Zero);
            if (testResult != DISP_CHANGE_SUCCESSFUL)
            {
                return NewResult(false, true, adapterName, "display-test", "屏幕不支持所选分辨率或方向，测试返回 " + testResult + "。");
            }

            int applyResult = ChangeDisplaySettingsEx(deviceName, ref mode, IntPtr.Zero, 0, IntPtr.Zero);
            if (applyResult != DISP_CHANGE_SUCCESSFUL)
            {
                return NewResult(false, true, adapterName, "display", "应用屏幕显示模式失败，返回 " + applyResult + "。");
            }
            changed = true;
        }

        VirtualDisplayResult verified = WaitForExpected(adapterName, deviceName, targetWidth, targetHeight, orientation);
        verified.Changed = changed || verified.Changed;
        return verified;
    }

    private static VirtualDisplayResult WaitForExpected(string adapterName, string deviceName, int width, int height, int orientation)
    {
        VirtualDisplayResult latest = null;
        for (int attempt = 0; attempt < 6; attempt++)
        {
            Thread.Sleep(200);
            latest = GetStatus(adapterName, deviceName);
            if (latest.Ok && latest.Connected && latest.Width == width && latest.Height == height && latest.Orientation == orientation)
            {
                return latest;
            }
        }

        if (latest == null)
        {
            latest = NewResult(false, false, adapterName, "verify", "无法验证屏幕设置。");
        }
        else
        {
            latest.Ok = false;
            latest.Step = "verify";
            latest.Error = "屏幕设置未保持为目标值。";
        }
        return latest;
    }

    private static VirtualDisplayResult NewResult(bool ok, bool connected, string adapterName, string step, string error)
    {
        VirtualDisplayResult result = new VirtualDisplayResult();
        result.Ok = ok;
        result.Connected = connected;
        result.AdapterName = adapterName;
        result.Step = step;
        result.Error = error;
        result.DeviceName = "";
        return result;
    }

    private static bool TryGetCurrentMode(string deviceName, out DEVMODE mode)
    {
        mode = new DEVMODE();
        mode.dmSize = (short)Marshal.SizeOf(typeof(DEVMODE));
        return EnumDisplaySettings(deviceName, ENUM_CURRENT_SETTINGS, ref mode);
    }

}
`;

const encodedWindowsDisplaySource = Buffer.from(WINDOWS_DISPLAY_SOURCE + fs.readFileSync(path.join(__dirname, 'display-scale.cs'), 'utf8'), 'utf16le').toString('base64');

function powershellString(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function normalizeResult(value) {
  const result = value && typeof value === 'object' ? value : {};
  return {
    ok: Boolean(result.Ok),
    connected: Boolean(result.Connected),
    changed: Boolean(result.Changed),
    step: result.Step || '',
    error: result.Error || '',
    adapterName: result.AdapterName || '',
    deviceName: result.DeviceName || '',
    monitorKey: result.MonitorKey || '',
    scale: Number(result.Scale) || 0,
    scaleOptions: Array.isArray(result.ScaleOptions) ? result.ScaleOptions : [],
    width: Number(result.Width) || 0,
    height: Number(result.Height) || 0,
    positionX: Number(result.PositionX) || 0,
    positionY: Number(result.PositionY) || 0,
    orientation: Number.isFinite(Number(result.Orientation)) ? Number(result.Orientation) : 0,
    resolutions: (result.Resolutions || []).map(([width, height]) => ({ width, height }))
  };
}

function invokeDisplayMethod(method, args) {
  const serializedArgs = args.map((value) => (
    typeof value === 'number'
      ? String(Math.trunc(value))
      : (typeof value === 'boolean' ? `$${value}` : powershellString(value))
  ));
  const command = [
    '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)',
    `$source = [Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${encodedWindowsDisplaySource}'))`,
    'Add-Type -TypeDefinition $source',
    `$result = [VibeVirtualDisplay]::${method}(${serializedArgs.join(', ')})`,
    '$result | ConvertTo-Json -Depth 4 -Compress'
  ].join('; ');

  return new Promise((resolve) => {
    let child;
    try {
      child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '-'], {
        windowsHide: true
      });
    } catch (error) {
      resolve({ ok: false, connected: false, step: 'powershell', error: error.message });
      return;
    }
    let settled = false;
    let stdout = '';
    let stderr = '';
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve(result);
    };
    const timeout = setTimeout(() => {
      child.kill();
      finish({ ok: false, connected: false, step: 'timeout', error: '读取或设置屏幕超时。' });
    }, POWERSHELL_TIMEOUT_MS);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (error) => {
      finish({ ok: false, connected: false, step: 'powershell', error: error.message });
    });
    child.on('close', (code) => {
      const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
      const jsonLine = [...lines].reverse().find((line) => line.trim().startsWith('{'));
      if (code !== 0 || !jsonLine) {
        finish({
          ok: false,
          connected: false,
          step: 'powershell',
          error: stderr.trim() || stdout.trim() || `PowerShell exited with code ${code}`
        });
        return;
      }
      try {
        finish(normalizeResult(JSON.parse(jsonLine)));
      } catch (error) {
        finish({ ok: false, connected: false, step: 'parse', error: error.message });
      }
    });
    child.stdin.end(command);
  });
}

function getVirtualDisplayStatus(adapterName = GAMEVIEWER_ADAPTER_NAME) {
  return invokeDisplayMethod('GetStatus', [adapterName, '']);
}

function getCurrentScreenStatus(point) {
  return invokeDisplayMethod('GetScreenAt', [point.x, point.y]);
}

function getCurrentScreenModes(point) {
  return invokeDisplayMethod('GetModes', [point.x, point.y]);
}

const displayOrientations = ['landscape', 'portrait', 'landscape-flipped', 'portrait-flipped'];

function normalizeResolution(width, height) {
  const w = Number(width);
  const h = Number(height);
  if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w <= 0 || h <= 0 || Math.max(w, h) > 65535) return null;
  return { width: Math.max(w, h), height: Math.min(w, h) };
}

function createOrientationDisplayProfile(preset, status) {
  const hasSize = preset.width != null || preset.height != null;
  const size = hasSize ? normalizeResolution(preset.width, preset.height) : normalizeResolution(status?.width, status?.height);
  const orientation = preset.orientation === 'current' ? displayOrientations[status?.orientation] : preset.orientation;
  return size && displayOrientations.includes(orientation) ? { ...preset, ...size, orientation } : null;
}

function applyDisplayProfile(profile, status, originalScale = 0) {
  return invokeDisplayMethod('Apply', [status.adapterName, status.deviceName,
    profile.width, profile.height, displayOrientations.indexOf(profile.orientation),
    status.monitorKey || '', originalScale, profile.compactScale === true, profile.scalePercent ?? 0]);
}

function createLatestIntentQueue() {
  let revision = 0;
  let queue = Promise.resolve();

  return {
    begin() {
      revision += 1;
      return revision;
    },
    current() {
      return revision;
    },
    isCurrent(candidate) {
      return candidate === revision;
    },
    enqueue(candidate, task) {
      const operation = queue
        .catch(() => undefined)
        .then(() => {
          if (candidate !== revision) {
            return { ok: false, stale: true, results: [] };
          }
          return task();
        });
      queue = operation.catch(() => undefined);
      return operation;
    }
  };
}

module.exports = {
  GAMEVIEWER_ADAPTER_NAME,
  applyDisplayProfile,
  displayOrientations,
  createOrientationDisplayProfile,
  createLatestIntentQueue,
  normalizeResolution,
  getCurrentScreenModes,
  getCurrentScreenStatus,
  getVirtualDisplayStatus
};
