using System;
using System.Runtime.InteropServices;

// Doubao IME 1.1.3.7: use the microphone on the IME's own toolbar.
// Never move the desktop pointer or send input to an arbitrary screen location.
public static class DoubaoToolbar {
  const string LayoutHash = "E2FCBFFE2C1E6DDBBACCF9F6F5D801FB7E400153FF5293C7B721685DBD8331BF";
  // Check the actual IME capture session; visible wave windows can be error tips.
  [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface DeviceEnumerator { void EnumAudioEndpoints(int flow, int state, out Devices devices); }
  [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface Devices { void GetCount(out int count); void Item(int index, out Device device); }
  [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface Device {
    void Activate(ref Guid iid, uint context, IntPtr param, [MarshalAs(UnmanagedType.IUnknown)] out object obj);
  }
  [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface SessionManager {
    void GetAudioSessionControl(); void GetSimpleAudioVolume();
    void GetSessionEnumerator(out Sessions sessions);
  }
  [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface Sessions { void GetCount(out int count); void GetSession(int index, out Session session); }
  [ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface Session {
    void GetState(out int state);
    // Preserve vtable order. Only GetState and GetProcessId are invoked.
    void GetDisplayName(); void SetDisplayName(); void GetIconPath(); void SetIconPath();
    void GetGroupingParam(); void SetGroupingParam(); void RegisterAudioSessionNotification();
    void UnregisterAudioSessionNotification(); void GetSessionIdentifier(); void GetSessionInstanceIdentifier();
    void GetProcessId(out int pid);
  }
  static void Release(object obj) { if (obj != null) Marshal.ReleaseComObject(obj); }
  static bool Capturing(Device device, int pid) {
    object manager = null;
    Sessions list = null;
    try {
      Guid iid = typeof(SessionManager).GUID;
      device.Activate(ref iid, 23, IntPtr.Zero, out manager);
      ((SessionManager)manager).GetSessionEnumerator(out list);
      int n;
      list.GetCount(out n);
      for (int i = 0; i < n; i++) {
        Session session = null;
        try {
          list.GetSession(i, out session);
          int state, owner;
          session.GetState(out state);
          if (state != 1) continue;
          session.GetProcessId(out owner);
          if (owner == pid) return true;
        } finally { Release(session); }
      }
      return false;
    } finally { Release(list); Release(manager); }
  }
  public static bool Recording(int pid) {
    var enumerator = (DeviceEnumerator)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")));
    Devices devices = null;
    try {
      enumerator.EnumAudioEndpoints(1, 1, out devices);
      int count;
      devices.GetCount(out count);
      if (count == 0) throw new InvalidOperationException("Windows 没有可用的麦克风。");
      for (int i = 0; i < count; i++) {
        Device device = null;
        try {
          devices.Item(i, out device);
          if (Capturing(device, pid)) return true;
        } finally { Release(device); }
      }
      return false;
    } finally { Release(devices); Release(enumerator); }
  }
  public static string Toggle(string directory) {
    IntPtr oldDpi = SetThreadDpiAwarenessContext(new IntPtr(-4));
    try { return ToggleAtNativeScale(directory); }
    finally { if (oldDpi != IntPtr.Zero) SetThreadDpiAwarenessContext(oldDpi); }
  }
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  static string ToggleAtNativeScale(string directory) {
    int pid = 0;
    foreach (var process in System.Diagnostics.Process.GetProcessesByName("ImeService")) {
      using (process) {
        if (MatchesService(process.Id, directory) && Find(process.Id) != IntPtr.Zero) {
          pid = process.Id;
          break;
        }
      }
    }
    if (pid == 0) throw new InvalidOperationException("请切到豆包输入法，在外观设置中开启桌面工具栏，再点选输入框。");
    bool before = Recording(pid);
    Press(pid, directory);
    // A single toggle only. Retrying a delayed response can reverse the user's action.
    int confirmations = 0;
    for (int i = 0; i < 25; i++) {
      System.Threading.Thread.Sleep(80);
      confirmations = Recording(pid) != before ? confirmations + 1 : 0;
      if (confirmations == 2) return before ? "stopped" : "started";
    }
    throw new InvalidOperationException(before ? "未确认豆包停止录音，请检查语音条。" : "未检测到豆包启动录音，请检查豆包工具栏和麦克风。");
  }
  delegate bool WindowCallback(IntPtr window, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumWindows(WindowCallback callback, IntPtr data);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out int pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr window, System.Text.StringBuilder name, int size);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr window, out Bounds bounds);
  [DllImport("user32.dll", SetLastError=true)] static extern IntPtr SendMessageTimeoutW(IntPtr window, uint message, IntPtr key, IntPtr point, uint flags, uint timeout, out IntPtr result);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, int id);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr process, uint flags, System.Text.StringBuilder name, ref int length);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [StructLayout(LayoutKind.Sequential)] struct Bounds { public int left, top, right, bottom; }
  static bool MatchesService(int id, string directory) {
    IntPtr process = OpenProcess(0x1000, false, id);
    if (process == IntPtr.Zero) return false;
    try {
      int n = 1024;
      var name = new System.Text.StringBuilder(n);
      return QueryFullProcessImageName(process, 0, name, ref n)
        && String.Equals(name.ToString(), System.IO.Path.Combine(directory, "ImeService.exe"), StringComparison.OrdinalIgnoreCase);
    } finally { CloseHandle(process); }
  }
  public static bool KnownLayout(string directory) {
    string file = System.IO.Path.Combine(directory, @"files\data\skin\default\status_bar_window.xml");
    if (!System.IO.File.Exists(file)) return false;
    using (var sha = System.Security.Cryptography.SHA256.Create()) {
      return BitConverter.ToString(sha.ComputeHash(System.IO.File.ReadAllBytes(file))).Replace("-", "") == LayoutHash;
    }
  }
  public static bool MatchesSize(int width, int height) {
    return width >= 133 && width <= 1068 && Math.Abs(height - width * 45.0 / 178) <= 1.5;
  }
  static string ClassName(IntPtr window) {
    var name = new System.Text.StringBuilder(128);
    GetClassName(window, name, name.Capacity);
    return name.ToString();
  }
  static bool IsToolbar(IntPtr window, int pid, out Bounds bounds) {
    int owner;
    GetWindowThreadProcessId(window, out owner);
    return GetClientRect(window, out bounds) && owner == pid && IsWindowVisible(window)
      && ClassName(window) == "OimeDirectUIWindow" && MatchesSize(bounds.right, bounds.bottom);
  }
  public static IntPtr Find(int pid) {
    IntPtr found = IntPtr.Zero;
    EnumWindows(delegate(IntPtr window, IntPtr unused) {
      Bounds bounds;
      if (IsToolbar(window, pid, out bounds)) {
        if (found != IntPtr.Zero) { found = IntPtr.Zero; return false; }
        found = window;
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  static void Send(IntPtr window, uint message, int keys, IntPtr point) {
    IntPtr result;
    if (SendMessageTimeoutW(window, message, (IntPtr)keys, point, 0x22, 350, out result) == IntPtr.Zero) {
      int error = Marshal.GetLastWin32Error();
      // Only request elevation when Windows rejects the initial hover, before any click.
      if (message == 0x200 && error == 5) throw new UnauthorizedAccessException();
      throw new InvalidOperationException("Doubao toolbar did not accept input. Windows error " + error);
    }
  }
  public static void Press(int pid, string directory) {
    if (!MatchesService(pid, directory) || !KnownLayout(directory))
      throw new InvalidOperationException("Unknown Doubao service or toolbar layout.");
    IntPtr window = Find(pid);
    Bounds bounds;
    if (window == IntPtr.Zero || !IsToolbar(window, pid, out bounds))
      throw new InvalidOperationException("Doubao toolbar is not visible. Select Doubao IME in an editable field and enable its desktop toolbar.");
    // Center of btn_voice within the 178 x 45 layout, in client coordinates.
    int x = (int)Math.Round(bounds.right * 51.0 / 178);
    int y = (int)Math.Round(bounds.bottom * 20.0 / 45);
    var point = (IntPtr)((y << 16) | x);
    Send(window, 0x0200, 0, point);
    Send(window, 0x0201, 1, point);
    Send(window, 0x0202, 0, point);
  }
}
