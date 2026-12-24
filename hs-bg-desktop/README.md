# 酒馆战棋助手 · Windows 桌面宿主

完整解压 **BG-Desktop-Windows-x64.zip**，打开 `BG-Desktop` 中的 **酒馆战棋助手.exe**。已包含宿主、策略插件、Java 和公开招募搜索需要的 Node。无需另装宿主或管理员授权。请保留所有子目录。

**本包可以独立启动。对局数据和动作执行仍需由调用方提供。** 它不会自动连接炉石、打开磁盘日志、读取游戏进程、投递游戏输入或移动鼠标。不能仅靠此包自动完成线上对局。

## 运行

- **运行自检** 会用内置的少量脱敏协议样本检查内存分段读取、策略加载、强固的实体目标和动作回执。样本中 1056 指向我方第 1 位的 1053，商店同名随从的实体是 853。自检不会开始训练或游戏。
- **Core v5 / 公开招募搜索** 默认使用随包招募搜索与本地策略。当普通随从有多个合适的选项时，规划器比较买入、部署和升本路线。没有完整卡表或战斗模拟器时，不能预测全部卡牌效果或真实战斗胜率。
- **选择引擎目录** 可使用自己已有且获准使用的完整引擎。选择包含 `tools/node.exe` 和 `bg-engine` 的根目录，或其 `bg-engine` 子目录。程序会执行该目录中的程序及脚本，请仅选择可信的本地资源。再次自检时会要求 Core v5 返回目标绑定与动作反馈。此选择仅对当前进程有效。可用 `--engine "引擎根目录的绝对路径"` 启动窗口并指定目录。完整引擎需要另备[外部资料与规则](https://github.com/heyjunjie/hs-bg-script/blob/v0.4.0-desktop.1/bg-engine/external-files.txt)。
- **本地策略** 仅使用 Kotlin 战棋规则，无需 Node。
- **开启本机会话** 在 127.0.0.1 开放单次连接。点击「复制连接信息」会复制地址和一次性连接码。只交给自己信任的本机程序，不要公开或写入日志。连接断开、读取超时或关闭会话后失效。关闭窗口会结束会话并释放引擎。

## 数据接口

标准流模式可直接通过 `酒馆战棋助手.exe --stdio` 使用。可追加 `--tavern` 或 `--engine "本地引擎绝对路径"`，两者选一。输入输出均为 UTF-8，每条消息一个 JSON 对象，以换行结束，最大 1 MiB。诊断写入标准错误流。窗口通道使用同一协议，连接后须先发送含 `token` 字段的连接信息，读取等待上限 30 秒。标准流不需要连接码。

| 请求 | 宿主行为 |
| --- | --- |
| 连接建立 | 返回 `ready` 和所选策略 ID。每个连接独占一条内存流。 |
| `frame` | 用 `seq` 从 1 开始连续编号，`text` 包含按原顺序追加的 Power 文本和原有行尾。可以分块。序号重复或跳号会终止会话，重连需重新提供开局。 |
| `next` | 保持当前字节流，继续轮询。适用于等待策略或选项尾部稳定。 |
| `result` | 提交返回的动作 `id` 与 `status`，可附实测 `submittedTargetCount`。收到的 `receipt.accepted` 仅表示是否被当前会话采纳。 |
| `close` | 结束本次连接，释放内存与策略进程。 |

`frame` 和 `next` 均须当次明确给出布尔值 `allow` 和 `ready`。两者均为 true、身份已确定、数据追平且仍满足派发许可时才可能返回 `action`，否则返回 `state`。可用 `waitMs` 指定本次等待毫秒数，默认 800，上限 5000。更新数据时保留回执对应的原始动作 ID。调用方应在执行前检查自己的授权和最新状态，局面变化后不得使用旧动作。

返回的 `action` 只描述 SDK 动作及实体，附带状态的 `epoch` 和 `revision`。外部接收方应按实际结果回传 `EXECUTED`、`REJECTED`、`UNKNOWN` 或 `TIMED_OUT`。协议不接受自行声明的 `CONFIRMED`。已派发、已接收、调用方执行完成和游戏生效是不同的状态。

## 从源码构建

使用 Windows x64、PowerShell 7、JDK 25 和 .NET Framework 4 的 C# 编译器。准备 [Temurin 21 Windows x64 JRE ZIP](https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13.1%2B2/OpenJDK21U-jre_x64_windows_hotspot_21.0.13.1_2.zip) 和 [Node.js 24 Windows x64 ZIP](https://nodejs.org/dist/v24.18.0/node-v24.18.0-win-x64.zip)。在仓库根目录运行以下命令，替换为实际文件位置。

```powershell
.\hs-bg-desktop\package-windows.ps1 -JreZip "C:\packages\OpenJDK21U-jre_x64_windows_hotspot_21.0.13.1_2.zip" -NodeZip "C:\packages\node-v24.18.0-win-x64.zip"
```

构建脚本验证两个发行文件的摘要，调用 Gradle 生成依赖和插件，并通过 EXE 运行自检。输出为 `hs-bg-desktop/build/distributions/BG-Desktop-Windows-x64.zip`。需要完全离线构建时请准备好 Gradle 缓存并追加 `-Offline`。对应的 [公开源码](https://github.com/heyjunjie/hs-bg-script/tree/v0.4.0-desktop.1) 依照 GPL v3 提供。见包内 LICENSE 和 NOTICE.md。
