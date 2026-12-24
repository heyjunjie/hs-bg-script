# 来源与许可

酒馆战棋助手的项目源码按 [GNU GPL v3](LICENSE) 提供。第三方组件、名称和数据保留各自的权利声明。

## 项目来源

本项目基于肖嘉威（xjw580）的 [Hearthstone-Script](https://github.com/xjw580/Hearthstone-Script) 开发，保留上游作者与许可证。以 `39d8368e` 为旧基线，选择性合入 [v5.0.0-beta.2 的源码](https://github.com/xjw580/Hearthstone-Script/commit/110c3dba8de92b81d6bf2cdb43f30ef3c545be21)。2026 年 12 月 24 日发布的独立源码包括战棋策略整合、牌局元数据与回溯、定向法术判定、视觉库拆分和只读桌面程序。发行源码见 [heyjunjie/hs-bg-script](https://github.com/heyjunjie/hs-bg-script)。

训练预览版额外包含本项目的训练大厅入口、可见属性招募搜索和共享内存流适配。预览版模拟使用独立训练数据，无需商业模拟器或完整卡表。

## 桌面宿主

2026 年 12 月 25 日的 [桌面宿主源码](https://github.com/heyjunjie/hs-bg-script/tree/v0.4.0-desktop.1) 使用本项目的内存流读取、会话协调、战棋决策和插件运行时，新增独立 Windows 入口与本机通信接口。采用下列 Temurin、Node.js、Kotlin、Jackson 依赖。Node.js 及其原始许可证位于 `BG-Advisor/planner`，SLF4J API 的许可文本保留在 JAR 内的 `META-INF/LICENSE.txt`。桌面宿主使用公开 SDK 和独立窗口，不包含训练程序、私有引擎目录或原生游戏接入模块。

## 宿主策略插件

2026 年 12 月 25 日的插件发行包复用上游 SDK 与本项目战棋策略，新增策略入口、内存观测适配及招募搜索服务。对应 [GPL v3 项目源码](https://github.com/heyjunjie/hs-bg-script/tree/v0.3.0-host.1)。宿主提供 SDK 和运行依赖。包内的 `BG-Advisor/planner/node.exe` 来自 [Node.js v24.18.0 Windows x64](https://nodejs.org/dist/v24.18.0/)，原始许可和第三方声明见同目录 `LICENSE`，对应的 [Node.js 源码](https://github.com/nodejs/node/tree/v24.18.0) 由 Node.js 项目提供。包内不含完整的第三方卡表、Firestone 模拟器和游戏接入程序。

## 便携包

- 训练预览包包含 [Node.js v24.18.0](https://nodejs.org/dist/v24.18.0/) Windows x64 的 node.exe。原始许可及第三方声明位于 tools/LICENSE，对应 [Node.js 源码](https://github.com/nodejs/node/tree/v24.18.0) 由 Node.js 项目提供。

- [Eclipse Temurin 21.0.13.1+2](https://github.com/adoptium/temurin21-binaries/releases/tag/jdk-21.0.13.1%2B2) 提供 Windows x64 JRE。保留发行包中的 `runtime/NOTICE` 和 `runtime/legal/`。对应的 [OpenJDK 源码压缩包](https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13.1%2B2/OpenJDK21U-jdk-sources_21.0.13.1_2.tar.gz) 由 Adoptium 提供。
- [Kotlin 标准库](https://github.com/JetBrains/kotlin) 和 [JetBrains Annotations](https://github.com/JetBrains/java-annotations) 来自 JetBrains 及其贡献者。Apache 2.0 许可文本见 [THIRD-PARTY](THIRD-PARTY/Apache-2.0.txt)。
- Jackson 2.18.0 来自 FasterXML 及其贡献者。保留 JAR 中的许可、署名和 [第三方声明](THIRD-PARTY)。
- 中文显示名称取自 [HearthstoneJSON](https://hearthstonejson.com/) 的卡牌 ID 与中文名字段，使用本地卡表 260747 中的部分条目。卡名、游戏名称和商标归各权利人所有。未附带完整卡表、卡图或玩家记录。
- 构建工具 Gradle Wrapper 的版权和许可归 Gradle 及其贡献者所有。模拟器及参考资料的边界见 [引擎说明](bg-engine/README.md)。
