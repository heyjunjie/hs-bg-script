# JVM 内存策略宿主

`org.bgadvisor.host.MemoryStrategyHost` 将调用方提供的 Power 字节流交给共享读取器，使用已核实的玩家身份和选项创建策略会话。动作由调用方的 `ActionExecutor` 处理。本库不连接游戏、读取进程或提供输入实现。它和模拟器、只读建议窗口相互独立。

在项目根目录运行 `./gradlew :hs-bg-host:build`。项目内可通过 `implementation(project(":hs-bg-host"))` 引用。独立使用时需连同共享模块和运行依赖一起提供，单个 JAR 不包含依赖。

## 调用约定

- 用 `MemoryStrategyHost(source, factory, config, executor)` 创建会话。四个参数分别是独占的 `ChannelSource`、`StrategyFactory`、`PluginContext` 和 `ActionExecutor`。每个通道使用一个实例。
- 宿主定期调用 `poll(inputAllowed, presentationReady)`，明确提供当下的执行许可和展示就绪状态。返回的 `PollResult` 表示读取进度，策略运行是异步的。无权限、身份未确认、未追平、缺少开局或记录不完整时不派发新动作。发生断流时撤销旧观测，原通道恢复后等待新数据。宿主停止轮询时应关闭会话。
- 执行器应立即返回异步结果。排队或等待后，在提交前再次调用该实例的 `validateBeforeSend(context)`。若返回拒绝原因，停止提交。通道须按契约支持零字节探测。宿主仍需复核其自身的即时权限。
- 回执沿用 `context.actionId()`。仅记录完成且未要求确认时可返回 `EXECUTED`。返回 `SENT` 后，使用同一实例的 `observeResolution(outcome)` 回传后续结果。只有实际取得要求的证据才能报告 `CONFIRMED`，结果不明或超时时如实反馈，避免重发原动作。
- `status()` 和 `lastAction()` 提供运行诊断。结束时调用 `close()` 释放通道。需要等候策略回调结束时使用 `closeAsync()`。
