# 酒馆战棋策略引擎

这里提供 Core v5 的候选生成、招募搜索、战斗模拟适配、局面投影和进程通信源码。公开目录没有附带玩家记录、第三方引擎实现、卡牌全文或统计快照。

## 运行离线示例

在当前目录用 Node.js 运行以下命令。示例仅用内置模块，无需安装 npm 依赖、打开游戏或连接网络。

```sh
node examples/offline.cjs
```

示例用合成数据区分同一张法术的不同目标及同名副本，并检查满手、升本预算、生命与护甲、过期战斗记录。它只覆盖这些独立函数，未执行完整回合搜索或战斗模拟。

## 完整引擎所需的额外文件

1. 在有权使用依赖的环境中执行 `npm ci --ignore-scripts`。若本机已经缓存锁文件中的依赖，可以加上 `--offline`。锁文件保留两个模拟器的独立依赖树。
2. [外部文件清单](external-files.txt) 以当前目录为基准列出本地构建使用、公开仓库未附带的数据和规则文件。处理完整快照需要另备已获授权的相应卡表、标签、策略数据和维护规则。不要把现有本地数据、对局记录或用户路径提交到仓库。
3. 仅安装 npm 依赖无法独立启动完整决策服务。原始数据和源码绑定按原逻辑校验，公开源码已去掉历史局号与在线配置，不能将旧构建的校验结果当作公开源码的验证结果。

## 来源与许可

本项目代码沿用[仓库根目录许可证](../LICENSE)。[Hearthstone-Script](https://github.com/xjw580/Hearthstone-Script) 提供桌面宿主，局面投影和策略实现位于本项目。`advisor-core/strategy-v4` 仅保留招募策略仍引用的离线计算模块。

[Firestone 模拟器](https://www.npmjs.com/package/@firestone-hs/simulate-bgs-battle) 的 1.1.773 与 2.1.5 包均声明 All rights reserved。维护清单另记载 1.1.779 的部分规则来源。此处仅提供适配代码和来源清单，未包含这些包或上游规则实现。[reference-data](https://www.npmjs.com/package/@firestone-hs/reference-data) 的 3.0.218 和 3.0.223 包声明 MIT 许可。其他依赖适用各自的许可，详见 [npm 锁文件](package-lock.json)。

本地构建另用 HearthstoneJSON 卡牌资料、Firestone / Zero to Heroes 统计和网易炉石盒子参考资料。这些资料没有随本目录分发。公开的规则集清单只记录来源、构建信息和摘要。
