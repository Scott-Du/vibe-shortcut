using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;

// Short-lived click target: only Doubao's verified microphone button.
// No general input API, user-supplied paths, scripts, or desktop coordinates.
internal static class VoiceHelper {
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("kernel32.dll")] static extern bool GetNamedPipeServerProcessId(
    Microsoft.Win32.SafeHandles.SafePipeHandle handle, out uint pid);

  [STAThread] static int Main(string[] args) {
    try {
      Guid id;
      int parentId;
      if (args.Length != 2 || !Guid.TryParseExact(args[0], "N", out id) ||
          !int.TryParse(args[1], out parentId)) return 1;
      string folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
        "DoubaoIME", "versions", "v1.1.3.7");
      if (SetThreadDpiAwarenessContext(new IntPtr(-4)) == IntPtr.Zero) return 2;
      using (var pipe = new NamedPipeClientStream(".", "VibeVoice-" + id.ToString("N"),
          PipeDirection.InOut, PipeOptions.None, TokenImpersonationLevel.Anonymous)) {
        pipe.Connect(4000);
        uint pid;
        if (!GetNamedPipeServerProcessId(pipe.SafePipeHandle, out pid) || pid != parentId) return 3;
        using (var parent = Process.GetProcessById(parentId)) {
          if (parent.SessionId != Process.GetCurrentProcess().SessionId) return 4;
        }
        using (var output = new StreamWriter(pipe, new UTF8Encoding(false))) {
          output.AutoFlush = true;
          output.WriteLine("ready");
          while (pipe.ReadByte() == 1) {
            try { output.WriteLine(DoubaoToolbar.Toggle(folder)); }
            catch (Exception error) { output.WriteLine("error " + error.Message.Replace('\r',' ').Replace('\n',' ')); }
          }
        }
      }
      return 0;
    } catch { return 5; }
  }
}
