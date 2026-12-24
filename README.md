# 酒馆战棋助手

[**下载 Windows x64 桌面宿主**](https://github.com/heyjunjie/hs-bg-script/releases/download/v0.4.0-desktop.1/BG-Desktop-Windows-x64.zip) · [使用与构建](hs-bg-desktop) · [只下载策略插件](https://github.com/heyjunjie/hs-bg-script/releases/tag/v0.3.0-host.1)

解压后双击 `BG-Desktop/酒馆战棋助手.exe`。桌面包已带宿主、战棋插件、Java 运行时和公开招募搜索，无需另外安装宿主。打开后点「运行自检」，可验证分段内存流、强固目标与回执。已有获准使用的完整策略引擎时，点「选择引擎目录」可使用自己的引擎。

**数据输入与执行范围**　程序通过本机连接或标准输入接收调用方提供的 Power 字节，返回英雄、招募和抉择动作并处理回执。它没有游戏进程内的日志生产端和后台鼠标执行器，不开启磁盘日志，单独解压不能接管炉石或自动打完在线对局。完整第三方卡表和战斗模拟器未随包分发。

![桌面宿主自检窗口](static/desktop-host.png)

开发者可查看 [内存流库](hs-bg-host)、[插件源码](hs-bg-session) 与[桌面通道协议](hs-bg-desktop#数据接口)。独立训练和建议工具保留各自的下载入口。

## 其他独立下载

| Windows x64 下载 | 用途 | 启动文件 |
| --- | --- | --- |
| [自动招募模拟 · 预览版](https://github.com/heyjunjie/hs-bg-script/releases/download/v0.2.0-preview.1/BG-Training-Windows-x64.zip) | 八人离线训练，自动完成四轮招募、配对和战斗 | 战棋自动招募模拟.exe |
| [战棋建议 · 稳定版](https://github.com/heyjunjie/hs-bg-script/releases/download/v0.1.0/BG-Advisor-Windows-x64.zip) | 分析用户提供的记录，显示局面和建议 | 酒馆战棋助手.exe |

两个压缩包均可独立解压运行，无需安装 Java、Node.js 或管理员授权。[发布记录](https://github.com/heyjunjie/hs-bg-script/releases) · [来源与许可](NOTICE.md)

## 自动招募模拟

解压预览包，双击「战棋自动招募模拟.exe」。默认由 1 号位执行多步搜索，另外 7 席使用内置策略。全程在本机模拟器中运行，不读取游戏进程、不发送游戏输入，不需要任何对局日志。

- 窗口按顺序显示每次结算后的金币、阵容、酒馆星级和生命。下方记录注明决策来源。点击「暂停」后可以逐步推进。
- 使用相同种子切换两种策略，点击「重新开局」即可在相同初始条件下对照。调整种子可更换初始卡池顺序与配对。
- 招募规划器复用 Core v5 的候选筛选、升本策略和战力评估。每次搜索后只结算当前可用的第一步，随后按新局面重算。没有匹配计划时交由内置策略决定。搜索异常时会注明「搜索不可用」。
- 使用共享模拟引擎的八人大厅、卡池和战斗结算，每轮四场战斗。训练卡池为 64 种无技能随从，每种两份，使用固定训练费用。结果仅用于观察招募流程，不代表真实赛季强度或在线战绩。

![八人训练赛结算示例](https://raw.githubusercontent.com/heyjunjie/hs-bg-script/v0.2.0-preview.1/static/auto-training.png)

## 战棋建议

在对局旁边查看回合、酒馆等级、金币、手牌、商店和场上随从。招募阶段，助手从当前可用选项中给出一步建议，并标明牌和目标的位置。操作由玩家完成。

### 第一次使用

1. 解压整个 Windows 压缩包，打开 `酒馆战棋助手.exe`。内含 Java 21，无需其他安装或管理员权限。
2. 点击「演示局面」。示例中手牌第 1 位是强固，我方与商店各有一名愤怒编织者。建议会明确写出我方第 1 位。
3. 有正在更新的 Power 记录时，点击「跟读已有文件」，选择包含本局选英雄阶段的 `Power.log`。更换文件后需要重新选择。也可以点击「粘贴记录」做一次分析。
4. 勾选「置顶」可在其他窗口旁查看。点击「停止」会断开当前输入并清除显示。

首次启动没有数据源。程序不会开启游戏日志、注入游戏进程、控制鼠标、登录账号或上传对局。请勿公开含真实玩家信息的记录。若本地没有生成记录，可使用演示或接入已有的 UTF-8 标准输入流。

### 数据和建议范围

- 支持单人酒馆战棋。需要同局的开局、身份和有效选项记录。中途截取的片段、观战或记录中断可能无法识别我方。
- 支持购买、出售、刷新、升级、冻结、移动和指向等招募建议。战斗和选英雄阶段只显示阶段信息。未收录的卡牌显示 ID。
- 建议稳定版使用内置基础战棋策略，可独立完成演示和建议计算。仓库同时公开 [Core v5 与 Firestone 适配源码](bg-engine/README.md)。完整搜索还需另备[外部数据与规则](bg-engine/external-files.txt)，安装 npm 依赖并不能补齐这些文件。
- 建议稳定版不含原生游戏接入和自动操作组件。实战提示取决于可用的记录和客户端格式。演示使用合成局面，未做在线整局验证。

## 从源码构建

使用 JDK 25 和随仓库提供的 Gradle Wrapper。在仓库根目录打开 PowerShell 并运行以下命令。

```powershell
.\gradlew.bat :reader:installDist
.\reader\build\install\bg-advisor\bin\bg-advisor.bat --demo
.\reader\build\install\bg-advisor\bin\bg-advisor.bat
```

`--demo` 在终端打印合成局面，`--report <文件>` 分析一份 UTF-8 记录。用 `--stdin` 启动窗口可接收按行写入的 UTF-8 Power 记录。一次连接只使用一个来源。

当前源码的标准输入通过共享的 `MemoryPowerLogReader` 读取内存字节流，处理拆行、选项稳定和断流。数据由调用方提供，不会自行取得炉石进程内的日志。

要从源码启动模拟器，在仓库根目录执行下面的命令。需要 Node.js 可用，无需 npm 安装。去掉 `--simulate 42` 可直接打开训练窗口。

```powershell
java -cp ".\reader\build\install\bg-advisor\lib\*" org.bgadvisor.reader.TrainingWindow --simulate 42
```

在 Windows x64 上，使用 PowerShell 7 和 .NET Framework 4 的 C# 编译器生成便携包。脚本会下载指定的 Eclipse Temurin 运行时，核对 SHA-256 并用包内 Java 执行演示。已有该运行时压缩包时可以通过 `-JreZip` 指定。

```powershell
.\reader\package-windows.ps1
.\reader\package-windows.ps1 -Training
```

训练包额外使用 Node.js 24.18.0 的 Windows x64 发行压缩包，可通过 `-NodeZip` 传入。脚本核对发行摘要后仅取出 Node.js 与许可证，并在生成压缩包前用独立启动器运行一局无窗口训练。

## 源码与验证

| 目录 | 内容 |
| --- | --- |
| [hs-bg-desktop](hs-bg-desktop) | 桌面窗口、内存流会话、动作回执、Windows 自包含打包 |
| [hs-bg-session](hs-bg-session) | 宿主策略插件、完整引擎接入和公开招募搜索 |
| [hs-bg-host](hs-bg-host) | 共享内存流、对局发布、派发许可和回执 |
| [reader](reader) | 桌面建议、自动招募训练、内存流、文件跟读、便携包构建 |
| [shared](shared) | 日志解析、对局状态、回放、合法选项、策略、模拟和插件 SDK |
| [windows/app](windows/app) | 对外部提供的画面做边框、目标、布局、换牌与回合判定的独立视觉库 |
| [bg-engine](bg-engine) | Core v5 招募搜索、局面投影、战斗模拟适配和独立示例 |

```powershell
.\gradlew.bat test
node .\bg-engine\examples\offline.cjs
```

本项目在 [Hearthstone-Script](https://github.com/xjw580/Hearthstone-Script) 基础上独立开发，由社区维护，与游戏官方无关。使用前请遵守适用的游戏规则和软件许可。
