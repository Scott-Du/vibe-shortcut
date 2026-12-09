# UU 远程超级屏缩放问题：反馈材料

这是写给 UU 远程团队的问题反馈的技术附件，包含排查过程、原始日志和用到的脚本。

![超级屏 2504×2312 连接后的实际缩放](timeline.png)

## 环境

- 被控端：Windows 11（10.0.26300），UU 远程 PC 版 4.49.0.6162
- 实体屏：笔记本内屏 EDO1420 + 外接屏 XMI27A1（2560×1440），两块都是 175%；系统缩放 175%（LogPixels = 168）
- 主控端：vivo X Fold 6，UU 远程 4.50.0，内屏 2504×2312
- 超级屏在 Windows 里显示为 `GameViewer Virtual Display Adapter`，显示器 ID `DELD0E6`

## 问题一：缩放显示 300%，实际是 175%

观察：

- [logs/display-topology.txt](logs/display-topology.txt) 中 13:38 这次连接，当时没有任何脚本改缩放：
  - `13:38:47.851` 超级屏创建，缩放 175%
  - 一直停在 175%，直到在手机上手动切到 250%（`13:39:28`），再切回 300%（`13:39:31`）
- 以下几条见 [logs/dpi-calls.txt](logs/dpi-calls.txt)。超级屏以 2504×2312 创建时，Windows 报告：实际缩放 175%，推荐缩放 150%，可调范围为相对推荐值 −2 到 +5（即 100%～300%）。
  日志原文：`DELD0E6 virt eff=175% rec=150% range=[-2,5]`
- 新建的虚拟屏总是先用系统缩放（175%），不会用注册表里为它保存的缩放值（`PerMonitorSettings\...\DpiValue`）。另一款第三方虚拟屏驱动也是这样。
- 直接设成相对值 +5（300%）有时不生效。先设 +4（250%）再设 +5 才生效。日志里的 `kick rel 4->5 eff 175->250->300` 就是这样设好的，和在手机上“先 250% 再 300%”的手动绕法一致。
- 推测原因：UU 下发 300% 时，Windows 认为值没有变化，就忽略了；手机端显示的是保存的值，不是实际值。

建议：

1. 设置后用 `GetDpiForMonitor(MDT_EFFECTIVE_DPI)` 读回实际缩放（调用进程需按显示器感知 DPI）。不一致时，先设相邻值再设目标值。
2. 手机端显示读回的实际缩放。
3. 两个注意点：
   - 从另一个进程调用 `GetScaleFactorForMonitor` 可能读到过期的值。
   - 在这台机器上，`DisplayConfigGetDeviceInfo` 类型 −3 返回的“当前值”字段是无效数字（1234568），只有最小值和最大值可信。

## 问题二：2504×2312 时连接后闪两次

观察：

- [logs/display-topology.txt](logs/display-topology.txt) 每 0.3 秒记录一次。以 13:38 这次连接为例，当时没有任何脚本改缩放：
  - `13:38:47.851` 超级屏创建
  - `13:38:54.742`（约 +7 秒）拓扑变成 `DELD0E6 + EDO1420 + MTT1337` 三屏复制，都是 2504×2312，缩放 175%
  - `13:38:56.335` 恢复为只有超级屏
  - `13:39:06.442`（约 +19 秒）又复制一次，`13:39:07.965` 恢复
- 14:23、14:24、14:32 这几次连接也是同样的规律。
- [logs/dpi-calls.txt](logs/dpi-calls.txt) 里标着 `OBSERVE ONLY` 的 14:44 这次，脚本只记录不改动，同样在 +7 秒（`14:44:22`）和 +19 秒（`14:44:34`）各复制一次。
- EDO1420 是笔记本内屏，MTT1337 是当时安装的第三方虚拟屏，现已卸载。
- 把超级屏改为 1464×1352 后，没有再出现。

## 现在的绕法

修改设备配置 `config\server\<设备ID>.ini`：

```ini
[super_screen]
width=1464
height=1352
resolution_type=4
dpi_1464_1352=175
```

- 原理：界面大小 = 分辨率 ÷ 缩放。1464 ÷ 1.75 ≈ 837，2504 ÷ 3 ≈ 835，两者看起来几乎一样大。
- 超级屏本来就按系统缩放 175% 创建，所以整个过程不用改缩放，也就不会跳动。
- 手机端点分辨率菜单会把配置改回去，所以另外用一个计划任务在 UU 空闲时恢复（[scripts/uu_res_pin.py](scripts/uu_res_pin.py)）。

## 功能建议：按界面大小跟随手机

超级屏分辨率 = 手机分辨率 × 系统缩放 ÷ 用户想要的缩放（按 8 对齐），然后直接按系统缩放创建。

这样完全不需要改缩放，折叠屏的内屏、外屏和平板都能一步到位。最简单的做法是在手机端允许自定义分辨率。

## 文件清单

| 文件 | 内容 |
| --- | --- |
| [logs/display-topology.txt](logs/display-topology.txt) | 每 0.3 秒记录活动显示器、分辨率、缩放、UU 是否在串流（`uu=stream`）、超级屏开关 |
| [logs/dpi-calls.txt](logs/dpi-calls.txt) | 自动设置超级屏缩放的调用记录，含 Windows 报告的推荐缩放和可调范围 |
| [scripts/vdd_dpi_fix.py](scripts/vdd_dpi_fix.py) | 读写缩放：`DisplayConfigGetDeviceInfo` −3 / `DisplayConfigSetDeviceInfo` −4，以及 `GetDpiForMonitor` 读回 |
| [scripts/display_guard.py](scripts/display_guard.py) | 读取显示拓扑，用 GameViewerServer 的连接数判断是否在串流 |
| [scripts/uu_watch.py](scripts/uu_watch.py) | 生成拓扑记录的脚本 |
| [scripts/uu_res_pin.py](scripts/uu_res_pin.py) | 现在用的配置恢复脚本 |
| [config/device-config-before.ini](config/device-config-before.ini)、[config/device-config-now.ini](config/device-config-now.ini) | 修改前后的设备配置 |

脚本里的用户目录和设备 ID 已替换为占位符。
