# 酒馆战棋助手

[下载 Windows x64 便携包](https://github.com/heyjunjie/hs-bg-script/releases/latest/download/BG-Advisor-Windows-x64.zip) · [查看发布记录](https://github.com/heyjunjie/hs-bg-script/releases) · [来源与许可](NOTICE.md)

在对局旁边查看回合、酒馆等级、金币、手牌、商店和场上随从。招募阶段，助手从当前可用选项中给出一步建议，并标明牌和目标的位置。操作由玩家完成。

## 第一次使用

1. 解压整个 Windows 压缩包，打开 `酒馆战棋助手.exe`。内含 Java 21，无需其他安装或管理员权限。
2. 点击「演示局面」。示例中手牌第 1 位是强固，我方与商店各有一名愤怒编织者。建议会明确写出我方第 1 位。
3. 有正在更新的 Power 记录时，点击「跟读已有文件」，选择包含本局选英雄阶段的 `Power.log`。更换文件后需要重新选择。也可以点击「粘贴记录」做一次分析。
4. 勾选「置顶」可在其他窗口旁查看。点击「停止」会断开当前输入并清除显示。

首次启动没有数据源。程序不会开启游戏日志、注入游戏进程、控制鼠标、登录账号或上传对局。请勿公开含真实玩家信息的记录。若本地没有生成记录，可使用演示或接入已有的 UTF-8 标准输入流。

## 数据和建议范围

- 支持单人酒馆战棋。需要同局的开局、身份和有效选项记录。中途截取的片段、观战或记录中断可能无法识别我方。
- 支持购买、出售、刷新、升级、冻结、移动和指向等招募建议。战斗和选英雄阶段只显示阶段信息。未收录的卡牌显示 ID。
- Windows 下载包使用内置基础战棋策略，可独立完成演示和建议计算。仓库同时公开 [Core v5 与 Firestone 适配源码](bg-engine/README.md)。完整搜索还需另备[外部数据与规则](bg-engine/external-files.txt)，安装 npm 依赖并不能补齐这些文件。
- 公开版不含原生游戏接入和自动操作组件。实战提示取决于可用的记录和客户端格式。演示使用合成局面，未做在线整局验证。

## 从源码构建

使用 JDK 25 和随仓库提供的 Gradle Wrapper。在仓库根目录打开 PowerShell 并运行以下命令。

```powershell
.\gradlew.bat :reader:installDist
.\reader\build\install\bg-advisor\bin\bg-advisor.bat --demo
.\reader\build\install\bg-advisor\bin\bg-advisor.bat
```

`--demo` 在终端打印合成局面，`--report <文件>` 分析一份 UTF-8 记录。用 `--stdin` 启动窗口可接收按行写入的 UTF-8 Power 记录。一次连接只使用一个来源。

在 Windows x64 上，使用 PowerShell 7 和 .NET Framework 4 的 C# 编译器生成便携包。脚本会下载指定的 Eclipse Temurin 运行时，核对 SHA-256 并用包内 Java 执行演示。已有该运行时压缩包时可以通过 `-JreZip` 指定。

```powershell
.\reader\package-windows.ps1
```

## 源码与验证

| 目录 | 内容 |
| --- | --- |
| [reader](reader) | 只读桌面窗口、标准输入、文件跟读、便携包构建 |
| [shared](shared) | 日志解析、对局状态、回放、合法选项、策略、模拟和插件 SDK |
| [windows/app](windows/app) | 对外部提供的画面做边框、目标、布局、换牌与回合判定的独立视觉库 |
| [bg-engine](bg-engine) | Core v5 招募搜索、局面投影、战斗模拟适配和独立示例 |

```powershell
.\gradlew.bat test
node .\bg-engine\examples\offline.cjs
```

本项目在 [Hearthstone-Script](https://github.com/xjw580/Hearthstone-Script) 基础上独立开发，由社区维护，与游戏官方无关。使用前请遵守适用的游戏规则和软件许可。
