# Vibe Shortcut

**Windows 10 及以上版本（x64）** · Windows 10 or later (x64)

## About / 项目定位

Vibe Shortcut is a Windows floating shortcut panel built for AI-assisted workflows.

Vibe Shortcut 是一个为 AI 协作工作流设计的 Windows 悬浮快捷键工具。

It is for developers and creators who already use ChatGPT, Codex, Cursor, Claude, or similar AI tools heavily, and are moving from “typing everything” to “voice input + a few confirmation actions”. In touch-screen, tablet, remote desktop, standing desk, or commuting scenarios, keyboard and mouse are not always convenient, but actions like starting voice input, sending a prompt, inserting a line break, or deleting text are still very frequent.

它适合已经大量使用 ChatGPT、Codex、Cursor、Claude 等 AI 工具，并开始把工作方式从“长时间敲键盘”转向“语音输入 + 少量确认操作”的程序员和创作者。尤其是在触屏设备、平板、远程桌面、站立办公或通勤场景下，键盘鼠标不总是顺手，但唤起语音输入、发送指令、换行、删除修改这些动作又非常高频。

Vibe Shortcut solves this specific problem by turning the most common AI workflow shortcuts into large, thumb-friendly buttons fixed at the edge of your screen. It is not a voice recognition engine or a complex automation platform. It is a lightweight on-screen shortcut pad for voice input, sending, and deletion.

Vibe Shortcut 解决的就是这个问题：把 AI 协作中最常用的几个快捷键，变成固定在屏幕角落、拇指可以直接点到的悬浮按钮。它不是语音识别引擎，也不是复杂的自动化工具，而是一个轻量的“屏幕快捷键盘”。

## Features / 功能特性

- Frosted-glass floating panel that stays on top.
- Large round buttons designed for touch-screen use.
- Configurable shortcuts, built-in icons, and custom button images.
- Voice mode switcher for tools such as WeChat Input Method and 闪电说, plus custom Doubao shortcuts.
- Send button: short press sends `Enter`; long press or right click sends `Ctrl+Enter`.
- Delete button: short press sends `Backspace`; long press repeats deletion; right click deletes to the beginning of the current input.
- Touch keyboard with letter, number and full Windows layouts, including sticky `Shift`, `Ctrl`, `Alt` and `Win`.
- Punctuation bar for one-tap Chinese commas, periods, exclamation marks and quotes, plus a screenshot shortcut; every item is editable.
- Corner placement with insets that leave room for window title bars.
- Windows system tray menu with settings and startup options.
- Optional auto-start on Windows login.
- Windows installer and portable build support.

- 磨砂半透明玻璃悬浮面板，支持置顶显示。
- 大号圆形按钮，适合触屏和拇指点击。
- 每个按钮都可以配置快捷键、图标或图片。
- 支持微信输入法、闪电说等语音输入快捷键切换，也支持自定义豆包快捷键。
- 发送按钮：短按发送 `Enter`，长按或右键发送 `Ctrl+Enter`。
- 删除按钮：短按发送 `Backspace`，长按连续删除，右键删除到当前输入光标前。
- 触控键盘：字母、数字和完整 Windows 键盘三种布局，`Shift`、`Ctrl`、`Alt`、`Win` 可以点一下锁定。
- 标点栏：一键输入中文逗号、句号、感叹号、引号，另有截图快捷键，每一项都可以修改。
- 悬浮栏可以停在屏幕四角，并自动留出窗口标题栏的位置。
- 系统托盘菜单提供设置入口和开机自启动选项。
- 支持 Windows 安装包和便携版打包。

### Phone remote control with UU Remote / 配合 UU 远程用手机控制电脑

Vibe Shortcut works with the super screen of NetEase UU Remote (网易 UU 远程), so a phone, especially a foldable, can drive the PC comfortably.

- Detects UU Remote sessions and can move the panel back to its chosen corner on connect and disconnect.
- Display presets for foldable phones (cover or inner screen, portrait or landscape) set the resolution, orientation and scale of the screen the panel is on (the super screen during a remote session) in one click, from the settings window or by left-clicking the tray icon.
- Manual mode reads the modes Windows reports for the current screen and only offers the scales that mode allows.

Vibe Shortcut 配合网易 UU 远程的超级屏使用，让手机（尤其是折叠屏）也能顺手地操作电脑。

- 识别 UU 远程连接，连接或断开后可以自动把悬浮栏放回设定的角落。
- 折叠屏屏幕预设：外屏或内屏、纵向或横向，一键设置悬浮栏所在屏幕的分辨率、方向和缩放，远程时就是超级屏。可以在设置窗口里应用，也可以左键点击托盘图标应用。
- 手动模式会读取 Windows 为当前屏幕提供的显示模式，只列出该模式可用的缩放。

## 豆包语音输入

本次在 Windows 11 x64、豆包输入法 1.1.3.7 上验证了录音、停止和文字回填。新版工具栏助手使用 Windows 10 1703 引入的每显示器 DPI 感知功能。Windows 10 未做真机测试。

1. 在 Vibe 设置的「语音」中选择豆包。如果还没有豆包模式，点「使用豆包预设」可将第二个模式替换为豆包输入法。自定义名称时请保留“豆包”或“Doubao”。
2. 切换到豆包输入法后将光标放在输入框里。使用豆包 1.1.3.7 时，可以在「外观」中关闭「在桌面展示工具栏」。Vibe 会保留你的显示偏好。通过 UU 远程使用时，确认声音已传到电脑的麦克风。
3. 短按 Vibe 语音按钮开始，再按一次结束。若 Windows 拒绝普通权限的工具栏点击，Vibe 会请求运行随附的 `VibeDoubao.exe`。确认用时超过 12 秒时，助手会先进入就绪状态，回到输入框再按一次即可开始。助手随 Vibe 的语音进程退出。无需把整个 Vibe 设置为始终以管理员身份运行。

1.1.3.7 的适配器会核对进程路径、工具栏布局和尺寸，仅操作豆包的麦克风按钮。它通过 Windows 音频会话判断开始和停止，不能判断文字是否已回填。1.1.1.13 等其他版本保留原有的语音 RPC 调用。`%APPDATA%\vibe-shortcut\voice-input.log` 中的 `route` 可区分 `doubao-toolbar` 和 `doubao-rpc`。

在 Windows x64 本地开发前运行 `node scripts/build-voice-helper.js`。打包流程通过 `beforePack` 自动使用 .NET Framework 4 的 C# 编译器构建助手并将其放入 `resources`。

## Who Is It For? / 适合谁

- AI-assisted programmers who use voice input while coding or prompting.
- Creators who write with AI and frequently switch between speaking, sending, and editing.
- Touch-screen, tablet, or remote desktop users who want fewer keyboard and mouse interruptions.
- People who control their PC from a phone, especially a foldable, through UU Remote.
- Developers in mainland China who use AI tools together with local voice input tools.

- 重度使用 AI 编程、AI 写作、AI 对话工具的人。
- 想用语音输入提高效率，但又不想频繁切回键盘鼠标的人。
- 使用触屏、平板、远程桌面、站立办公或移动办公场景的人。
- 用手机（尤其是折叠屏）通过 UU 远程控制电脑的人。
- 把 ChatGPT/Codex/各类 AI 工具与微信输入法、闪电说等语音输入工具组合使用的中国大陆用户。

## Requirements / 环境要求

- Windows 10/11
- Node.js 20+ recommended
- npm

## Development / 本地开发

```bash
npm install
npm run dev
```

## Build / 构建

Build the renderer and run the packaged preview:

```bash
npm run build
npm start
```

Build a Windows portable executable:

```bash
npm run package:win
```

Build a Windows installer:

```bash
npm run package:installer
```

Artifacts are written to `release/`.

构建产物会输出到 `release/` 目录。

## Default Shortcuts / 默认快捷键

| Button / 按钮 | Action / 动作 | Default / 默认 |
| --- | --- | --- |
| Voice / 语音 | Active voice input mode / 当前语音模式 | 闪电说: `Ctrl+I`; 微信输入法: `Ctrl+Win+Shift` |
| Send / 发送 | Send or line break / 发送或换行 | `Enter`; long press/right click: `Ctrl+Enter` |
| Delete / 删除 | Delete text / 删除文本 | `Backspace`; long press repeats; right click deletes to cursor start |

All shortcuts can be changed from the settings window.

所有快捷键都可以在设置窗口中修改。

## Notes / 说明

- The app sends keyboard shortcuts to the current focused window. Keep the target editor or chat box focused before pressing a floating button.
- `Win` key combinations are supported through the native Windows input path.
- Third-party product names and icons are used only to identify user-configurable shortcut presets. Trademarks belong to their respective owners.
- Current implementation focuses on Windows. macOS/Linux support is not planned for the initial version.
- UU Remote session detection relies on its super screen (`GameViewer Virtual Display Adapter`) and its client logs. Notes on the super screen's scaling behavior are in [docs/uu-remote-feedback](docs/uu-remote-feedback/README.md).

- 本工具会把快捷键发送到当前焦点窗口。使用前请确保目标编辑器或聊天输入框处于焦点状态。
- `Win` 组合键通过 Windows 原生输入路径发送。
- 第三方产品名称和图标仅用于标识可配置的快捷键预设，相关商标归各自权利人所有。
- 当前版本聚焦 Windows，首版暂不计划支持 macOS/Linux。
- 识别 UU 远程连接依靠它的超级屏（`GameViewer Virtual Display Adapter`）和客户端日志。关于超级屏的缩放问题，见 [docs/uu-remote-feedback](docs/uu-remote-feedback/README.md)。

## License / 开源协议

MIT License.

