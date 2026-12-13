// The normal input sender is the local pipe server. Only a single toggle opcode
// is accepted by the optional high-integrity toolbar client.
public static class DoubaoClient {
  static System.IO.Pipes.NamedPipeServerStream server;
  static System.IO.StreamReader reader;
  [DllImport("kernel32.dll")] static extern bool GetNamedPipeClientProcessId(
    Microsoft.Win32.SafeHandles.SafePipeHandle handle, out uint pid);

  static void Close() {
    if (server != null) server.Dispose();
    server = null;
    reader = null;
  }
  static string Response() {
    var task = reader.ReadLineAsync();
    if (!task.Wait(4800) || task.Result == null) throw new InvalidOperationException("豆包助手未响应，请确认当前语音状态。");
    return task.Result;
  }
  static void Connect(string program) {
    if (!System.IO.File.Exists(program)) throw new InvalidOperationException("未找到 VibeDoubao.exe，请重新打包语音助手。");
    var id = Guid.NewGuid().ToString("N");
    server = new System.IO.Pipes.NamedPipeServerStream("VibeVoice-" + id,
      System.IO.Pipes.PipeDirection.InOut, 1, System.IO.Pipes.PipeTransmissionMode.Byte,
      System.IO.Pipes.PipeOptions.Asynchronous);
    var wait = server.BeginWaitForConnection(null, null);
    var info = new System.Diagnostics.ProcessStartInfo(program, id + " " + System.Diagnostics.Process.GetCurrentProcess().Id) {
      Verb = "runas", UseShellExecute = true, WorkingDirectory = Environment.SystemDirectory,
      WindowStyle = System.Diagnostics.ProcessWindowStyle.Hidden
    };
    using (var child = System.Diagnostics.Process.Start(info)) {
      using (var handle = wait.AsyncWaitHandle) {
        if (!handle.WaitOne(6000)) throw new InvalidOperationException("豆包助手启动超时。");
        server.EndWaitForConnection(wait);
      }
      uint pid;
      if (!GetNamedPipeClientProcessId(server.SafePipeHandle, out pid) || child == null || pid != child.Id)
        throw new InvalidOperationException("豆包助手进程不匹配。");
    }
    reader = new System.IO.StreamReader(server, System.Text.Encoding.UTF8);
    if (Response() != "ready") throw new InvalidOperationException("豆包助手启动失败。");
    System.Threading.Thread.Sleep(400);
  }
  public static string Toggle(string directory, string program) {
    string result;
    try {
      if (server == null || !server.IsConnected) {
        Close();
        try { return DoubaoToolbar.Toggle(directory); }
        catch (UnauthorizedAccessException) {
          var delay = System.Diagnostics.Stopwatch.StartNew();
          Connect(program);
          if (delay.Elapsed.TotalSeconds > 12)
            return "ready";
        }
      }
      server.WriteByte(1);
      server.Flush();
      result = Response();
    } catch { Close(); throw; }
    if (result == "started" || result == "stopped") return result;
    throw new InvalidOperationException(result.StartsWith("error ") ? result.Substring(6) : "豆包助手返回未知结果。");
  }
}
