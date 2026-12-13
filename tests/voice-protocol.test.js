const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { execFileSync } = require('node:child_process');

test('native voice protocol starts, shows hands-free UI, stops, and detects rejected requests',
  { skip: process.platform !== 'win32' }, () => {
    const filename = path.resolve(__dirname, '../electron/main.js');
    const localRequire = createRequire(filename);
    const main = vm.createContext({
      require: (name) => name === 'electron' ? {} : localRequire(name),
      process, Buffer, setTimeout, clearTimeout, __dirname: path.dirname(filename)
    });
    vm.runInContext(fs.readFileSync(filename, 'utf8').split('const gotSingleInstanceLock =')[0], main);
    const nativeCode = main.inputSenderScript().split("Add-Type -TypeDefinition @'\n")[1].split("\n'@ -ReferencedAssemblies")[0];
    // Use a local static window for discovery and a mock delegate for voice RPC.
    // No real Doubao window is contacted and no microphone is activated.
    const probe = `
public static class VoiceProtocolProbe {
  [DllImport("user32.dll", CharSet=CharSet.Unicode)]
  static extern IntPtr CreateWindowExW(int ex, string cls, string title, int style, int x, int y,
    int w, int h, IntPtr parent, IntPtr menu, IntPtr instance, IntPtr param);
  [DllImport("user32.dll")] static extern bool DestroyWindow(IntPtr hwnd);
  static void CheckHiddenToolbar() {
    int pid = System.Diagnostics.Process.GetCurrentProcess().Id;
    IntPtr first = IntPtr.Zero, second = IntPtr.Zero;
    try {
      first = CreateWindowExW(0, "Static", "", unchecked((int)0x80000000), 0, 0, 178, 45,
        IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
      if (first == IntPtr.Zero || DoubaoToolbar.Find(pid) != first)
        throw new Exception("Hidden toolbar must be discoverable");
      second = CreateWindowExW(0, "Static", "", unchecked((int)0x80000000), 0, 0, 178, 45,
        IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
      if (second == IntPtr.Zero || DoubaoToolbar.Find(pid) != IntPtr.Zero)
        throw new Exception("Ambiguous toolbar must fail closed");
    } finally {
      if (second != IntPtr.Zero) DestroyWindow(second);
      if (first != IntPtr.Zero) DestroyWindow(first);
    }
  }
  public static uint State;
  public static bool Reject;
  public static bool RefuseStart;
  public static System.Collections.Generic.List<string> Calls = new System.Collections.Generic.List<string>();
  public static uint Message(IntPtr context, uint message, uint param, uint unused) {
    Calls.Add(message.ToString("x") + ":" + param);
    if (Reject) return UInt32.MaxValue;
    if (message == 0x3ee) return State;
    if (message == 0x3ef && !RefuseStart) State = 1;
    if (message == 0x3f0) State = 0;
    return 0;
  }
  public static void Run() {
    CheckHiddenToolbar();
    if (!DoubaoToolbar.MatchesSize(178, 45) || !DoubaoToolbar.MatchesSize(267, 68) ||
        !DoubaoToolbar.MatchesSize(534, 135) || DoubaoToolbar.MatchesSize(144, 144) ||
        DoubaoToolbar.MatchesSize(0, 0)) throw new Exception("Incorrect toolbar bounds");
    var flags = System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static;
    var field = typeof(NativeInput).GetField("doubaoSimpleMessage", flags);
    field.SetValue(null, Delegate.CreateDelegate(field.FieldType, typeof(VoiceProtocolProbe).GetMethod("Message")));
    var toggle = typeof(NativeInput).GetMethod("ToggleCurrentDoubaoVoice", flags);
    toggle.Invoke(null, new object[] { "test" });
    if (State != 1 || String.Join(",", Calls) != "3ee:0,3ef:0,3ee:0,3f4:1,3ee:0") throw new Exception("Incorrect start protocol");
    Calls.Clear();
    toggle.Invoke(null, new object[] { "test" });
    if (State != 0 || String.Join(",", Calls) != "3ee:0,3f0:0,3ee:0") throw new Exception("Incorrect stop protocol");
    Reject = true;
    ExpectFailure(toggle, "did not accept");
    Reject = false;
    RefuseStart = true;
    Calls.Clear();
    ExpectFailure(toggle, "did not enter recording");
    if (Calls.Exists(x => x.StartsWith("3f4:"))) throw new Exception("Must not show wave after rejected start");
  }
  static void ExpectFailure(System.Reflection.MethodInfo method, string expected) {
    try { method.Invoke(null, new object[] { "test" }); }
    catch (System.Reflection.TargetInvocationException e) {
      if (e.InnerException.Message.Contains(expected)) return;
      throw;
    }
    throw new Exception("Expected protocol failure");
  }
}`;
    const script = `$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
${nativeCode.replace('"OimeDirectUIWindow"', '"Static"')}${probe}
'@ -ReferencedAssemblies System.Windows.Forms,System.Drawing
[VoiceProtocolProbe]::Run()
Write-Output 'voice-protocol-ok'
`;
    const output = execFileSync('powershell.exe', ['-NoProfile', '-EncodedCommand', Buffer.from(main.inputSenderBootstrap(), 'utf16le').toString('base64')],
      { input: Buffer.from(script, 'utf8').toString('base64') + '\n', encoding: 'utf8', windowsHide: true, timeout: 20000 });
    assert.match(output, /voice-protocol-ok/);
  });

test('native helper replies before stdin closes, without sending any input',
  { skip: process.platform !== 'win32' }, async () => {
    const filename = path.resolve(__dirname, '../electron/main.js');
    const localRequire = createRequire(filename);
    const main = vm.createContext({
      require: (name) => name === 'electron' ? {} : localRequire(name),
      process, Buffer, setTimeout, clearTimeout, __dirname: path.dirname(filename)
    });
    vm.runInContext(fs.readFileSync(filename, 'utf8').split('const gotSingleInstanceLock =')[0], main);
    try {
      for (let index = 0; index < 2; index++) {
        const result = await main.sendInputActions([{ type: 'sleep', ms: 1 }]);
        assert.equal(result.ok, true, result.error);
      }
    } finally { main.stopInputSender(); }
  });

test('toolbar IPC survives two presses and a Chinese helper path without requesting elevation or recording',
  { skip: process.platform !== 'win32' }, async () => {
    const os = require('node:os');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'Vibe-语音-'));
    const root = path.resolve(__dirname, '../electron');
    const helper = path.join(dir, 'MockVoice.exe');
    const source = path.join(dir, 'stub.cs');
    const filename = path.join(root, 'main.js');
    const localRequire = createRequire(filename);
    const main = vm.createContext({
      require: name => name === 'electron' ? {} : localRequire(name),
      process, Buffer, setTimeout, clearTimeout, __dirname: root
    });
    vm.runInContext(fs.readFileSync(filename, 'utf8').split('const gotSingleInstanceLock =')[0], main);
    try {
      fs.writeFileSync(source, `static class DoubaoToolbar {
        static bool active;
        public static string Toggle(string directory) {
          active = !active;
          return active ? "started" : "stopped";
        }
      }`);
      execFileSync(path.join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
        ['/nologo', '/target:winexe', '/platform:x64', '/out:' + helper, source, path.join(root, 'doubao-helper.cs')],
        { windowsHide: true });
      const script = main.inputSenderScript()
        .replace('Verb = "runas"', 'Verb = "open"')
        .replace('try { return DoubaoToolbar.Toggle(directory); }', 'try { throw new UnauthorizedAccessException(); }');
      assert.doesNotMatch(script, /"runas"|return DoubaoToolbar\.Toggle\(directory\)/);
      main.inputSenderScript = () => script;
      for (const expected of ['started', 'stopped']) {
        const reply = await main.sendInputActions([{ type: 'doubaoToolbar', directory: dir, helper }]);
        assert.equal(reply.ok, true, reply.error);
        assert.equal(reply.voiceState, expected);
      }
    } finally {
      main.stopInputSender();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  });
