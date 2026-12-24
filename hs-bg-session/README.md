# 酒馆战棋助手 · 宿主策略插件

这个压缩包给已有策略宿主的 Windows x64 用户使用。它能根据对局观测选择动作，并接收执行结果。单独解压没有启动程序，也不会连接游戏、接管鼠标或开启磁盘日志。

## 安装与选择

1. 关闭宿主。把 ZIP 内的 `plugin` 和 `BG-Advisor` 两个目录一起解压到宿主工作目录。最终文件应为 `plugin/strategies/bg-advisor/plugin.jar`，旁边有 `BG-Advisor/planner/node.exe`。无需替换宿主的内置策略、Java、Node 或其他文件。
2. 重启宿主，在暂停时选择酒馆战棋，启用「酒馆战棋助手」，再选择「酒馆战棋 · Core v5」或「酒馆战棋 · 本地策略」。如果宿主有单独的任务策略，请同时检查该任务选中了哪一项。
3. 如未显示，检查是否多解压了一层目录，或保留了多个相同 ID 的插件。停用后关闭宿主，移出本包的 `plugin/strategies/bg-advisor` 和 `BG-Advisor` 即可卸载。不要删除其他插件或数据。

## 两个策略入口

| 入口 | 决策路径 |
| --- | --- |
| `bg-advisor/core-v5` | 有完整本地引擎时调用 Core v5。缺少入口资源时，使用压缩包里的公开招募搜索与本地策略。 |
| `bg-advisor/tavern` | 使用 Kotlin 战棋策略、宿主提供的卡池和规则服务。无需启动 Node。 |

两者均处理英雄选择、招募、抉择和动作反馈。招募只从当前可用选项中选出一步。对指向法术按实体区分手牌和目标，已进入指向流程且失败或结果不明时，本轮避免反复尝试同一张牌。

- 日志中的 `public-recruit 决策` 表示公开搜索参与了这一步。它比较随从身材、常见关键词、金币和升本路线。仅在有多个适合比较的普通招募动作时调用。不会单凭身材额外卖掉阵容成员，特殊指向、技能和抉择仍交给现有战棋策略。下一步等待新的选项和回执。
- `engine=core-v5` 表示完整引擎返回了决策。完整引擎使用宿主目录中已有的 `tools/node.exe`、`bg-engine/brain-bridge-daemon.cjs`、卡表、规则与第三方依赖。也可用 JVM 参数 `-Dhs.bg.engine.home=<可信的完整引擎根目录绝对路径>` 指定。该目录能执行代码，请仅使用自己信任且获准使用的资源。引擎请求失败时回到本地策略。完整资源和 Firestone 模拟器未随包提供。
- 标准上游保留默认历史设置。仅提供扩展 `GameHistory.clientBuild` 与 `lastCombat` 的自有宿主可显式启用 `-Dhs.bg.extendedHistory=true`。未提供这些字段时不要开启。
- `simulation=none` 表示该条回执没有确认战斗模拟。选中策略不代表已执行动作。实际输入、是否占用系统鼠标与回执证据均取决于宿主。

## 宿主开发

使用宿主原有的插件加载器即可发现策略。另附的 `BG-Advisor/sdk/hs-bg-host.jar` 面向自行开发 JVM 宿主的用户，配套依赖和接口见 [内存流接入说明](https://github.com/heyjunjie/hs-bg-script/tree/v0.3.0-host.1/hs-bg-host)。该库接收调用方提供的 Power 字节流，完成局面发布、身份检查、动作派发前复核和异步回执关联。它不提供游戏进程内的日志生产端、原生输入或反作弊规避功能。

## 从源码构建

使用 JDK 25，单独生成策略 JAR 可运行 `.\gradlew.bat :hs-bg-session:jar`。构建带公开规划器的 ZIP 还需要 Node 官方 Windows x64 压缩包。下列命令在仓库根目录执行。

```powershell
$nodeZip = Join-Path $env:TEMP 'node-v24.18.0-win-x64.zip'
Invoke-WebRequest 'https://nodejs.org/dist/v24.18.0/node-v24.18.0-win-x64.zip' -OutFile $nodeZip
.\gradlew.bat :hs-bg-session:hostZip "-PnodeZip=$nodeZip"
```

输出在 `hs-bg-session/build/distributions/BG-Advisor-Host-Plugin.zip`。构建只取 Node 可执行文件、许可证和公开计算模块。项目沿用 GPL v3，见包内 `LICENSE`、`NOTICE.md` 及 [对应源码](https://github.com/heyjunjie/hs-bg-script/tree/v0.3.0-host.1)。
