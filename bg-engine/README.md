# 酒馆战棋策略引擎

## 运行公开的招募规划器

在本目录中使用 Node.js。规划器只读标准输入，做完一次搜索就退出。无需联网、安装 npm 依赖或启动游戏。

```powershell
Get-Content -Raw -Encoding UTF8 examples/recruit.json | node offline-recruit.cjs --stdin
node examples/offline.cjs
```

[示例局面](examples/recruit.json)里有 6 金币。买一张 5/4 要 5 金币，两张 3/3 各要 3 金币。规划器比较购买和上场顺序，选出依次购买并打出 12、13 号随从的四步方案。最终场上攻击和生命合计 12。把第一步限制为 11 号，返回的方案就只有买入并打出这张 5/4。

也可在 CommonJS 里调用 `require('./offline-recruit.cjs').planRecruit(snapshot)`。返回的 `first` 是首步，`steps` 是候选路线，`remainingGold` 是剩余金币。没有适合的第一步时 `first` 为 `null`。后续步骤是预测，局面变化后需要重新计算。

| 输入 | 说明 |
|---|---|
| `round`、`tier`、`health`、`gold` | 招募回合、酒馆等级、当前生命和金币。可另给 `armor`、`upgradeCost`、`remainingMs`。未知升级费用时不推演升本。 |
| `board`、`hand`、`shop` | 分区列出随从，提供唯一的 `entityId`、`attack` 和 `health`。可填 `cardId`、`tier`、`cost`、`playCost`、`sellValue`、`keywords`。法术等非随从需要给出 `cardType`，仅占用容量。 |
| `actions` | 已知的第一步选项，每项给出 `kind` 和 `entityId`。支持 `buy`、`play`、`sell`、`techUp`。传空数组就不建议动作。省略时按可见资源和容量推演，适用于独立练习。 |

规划器复用 Core v5 升本曲线、原始束搜索分支筛选、场面战力、生命风险和动作预算模型。它最多保留 48 个分支，默认搜索 6 步，给出剩余毫秒数时最多 8 步。计算只使用已知随从属性与常见关键词，不推演卡牌特殊效果、三连、目标法术、刷新后的未知商店或真实战斗胜率。每条完成的买入路线必须实际部署对应的随从，卖出路线必须补回空位。搜索分数仅用于比较候选方案。

[独立示例](examples/offline.cjs)验证第一步限制、满场替换、预算不足、低血量升本与目标身份等行为。`brain-bridge-daemon.cjs` 是另一条完整的 Core v5 与 Firestone 决策路径，仍需要下列额外资源。

## 完整引擎所需的额外文件

1. 在有权使用依赖的环境中执行 `npm ci --ignore-scripts`。若本机已经缓存锁文件中的依赖，可以加上 `--offline`。锁文件保留两个模拟器的独立依赖树。
2. [外部文件清单](external-files.txt) 以当前目录为基准列出本地构建使用、公开仓库未附带的数据和规则文件。处理完整快照需要另备已获授权的相应卡表、标签、策略数据和维护规则。不要把现有本地数据、对局记录或用户路径提交到仓库。
3. 仅安装 npm 依赖无法独立启动完整决策服务。原始数据和源码绑定按原逻辑校验，公开源码已去掉历史局号与在线配置，不能将旧构建的校验结果当作公开源码的验证结果。

## 来源与许可

本项目代码沿用[仓库根目录许可证](../LICENSE)。[Hearthstone-Script](https://github.com/xjw580/Hearthstone-Script) 提供桌面宿主，局面投影和策略实现位于本项目。`advisor-core/strategy-v4` 仅保留招募策略仍引用的离线计算模块。

[Firestone 模拟器](https://www.npmjs.com/package/@firestone-hs/simulate-bgs-battle) 的 1.1.773 与 2.1.5 包均声明 All rights reserved。维护清单另记载 1.1.779 的部分规则来源。此处仅提供适配代码和来源清单，未包含这些包或上游规则实现。[reference-data](https://www.npmjs.com/package/@firestone-hs/reference-data) 的 3.0.218 和 3.0.223 包声明 MIT 许可。其他依赖适用各自的许可，详见 [npm 锁文件](package-lock.json)。

本地构建另用 HearthstoneJSON 卡牌资料、Firestone / Zero to Heroes 统计和网易炉石盒子参考资料。这些资料没有随本目录分发。公开的规则集清单只记录来源、构建信息和摘要。
