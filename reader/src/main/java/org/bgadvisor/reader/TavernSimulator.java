package org.bgadvisor.reader;

import club.xiaojiawei.hs.api.CardTypeEnum;
import club.xiaojiawei.hs.api.GameAction;
import club.xiaojiawei.hs.api.StateVersion;
import club.xiaojiawei.hs.builtin.strategy.battlegrounds.BasicBattlegroundsStrategySession;
import club.xiaojiawei.hs.sdk.StrategySession;
import club.xiaojiawei.hs.sdk.cards.*;
import club.xiaojiawei.hs.simulation.TavernStrategyRunner;
import club.xiaojiawei.hs.simulation.TavernStrategyRunner.Stop;
import club.xiaojiawei.hs.simulation.resolution.DefaultSimulationService;

import java.util.*;
import java.util.function.BiConsumer;
import java.util.function.Consumer;
import java.util.function.Supplier;
import java.util.stream.Collectors;

/**
 * 在独立模拟分支上运行完整的招募回合，并演示八人共享卡池的战斗结算。
 * @date 2026/12/24 23:42
 */
public final class TavernSimulator {
    private TavernSimulator() {}

    /** 一号位的已结算快照。战斗结束时保留永久阵容，只更新实际剩余生命。 */
    public record Event(int round, String type, String text, int gold, int tier, int health, List<String> board) {
        public Event {
            board = List.copyOf(board);
        }
    }

    /** 只记录成功结算的动作。未到招募结束时，stop 会给出停止原因。 */
    public record Report(List<SimulationAction> actions, SimulationState state, Stop stop, List<String> steps) {
        public Report {
            actions = List.copyOf(actions);
            steps = List.copyOf(steps);
        }

        public boolean finished() {
            return stop instanceof Stop.Finished && "MAIN_CLEANUP".equals(state.getStep());
        }
    }

    /** 接管并关闭尚未开始的策略会话。原始模拟分支不变，未提供的结算信息不会自动补全。 */
    public static Report recruit(StrategySession strategy, SimulationSession branch, int maxSteps) {
        return recruit(strategy, branch, maxSteps, Map.of(), (text, state) -> {});
    }

    private static Report recruit(StrategySession strategy, SimulationSession branch, int maxSteps,
                                  Map<String, String> facts, BiConsumer<String, SimulationState> settled) {
        if (maxSteps < 0) throw new IllegalArgumentException("动作上限不能小于零");
        var steps = new ArrayList<String>();
        try (var run = new TavernStrategyRunner(strategy, branch)) {
            Stop stop = Stop.StepLimit.INSTANCE;
            for (int i = 0; i < maxSteps; i++) {
                SimulationState before = run.getState();
                stop = run.run(1, new SimulationBudget(), null);
                if (stop instanceof Stop.Unresolved u && u.getResult() instanceof ResolutionResult.PendingInformation p) {
                    String key = p.getRequest().getKey();
                    if (facts.containsKey(key)) stop = run.run(1, new SimulationBudget(),
                            new ResolutionInput.Information(key, Map.of("value", facts.get(key))));
                }
                var completed = run.getActions();
                if (completed.size() > steps.size()) {
                    String text = label(completed.getLast(), before);
                    steps.add(text);
                    settled.accept(text, run.getState());
                }
                if (!(stop instanceof Stop.StepLimit)) break;
            }
            return new Report(run.getActions(), run.getState(), stop, steps);
        }
    }

    private static String label(SimulationAction step, SimulationState before) {
        if (step instanceof SimulationAction.StartRecruit) return "开始招募";
        if (step instanceof SimulationAction.EndRecruit) return "结束招募";
        if (!(step instanceof SimulationAction.Recruit move)) return step.getClass().getSimpleName();
        GameAction action = move.getAction();
        if (action instanceof GameAction.Buy a) return "购买 " + unit(before, a.getEntityId());
        if (action instanceof GameAction.Sell a) return "出售 " + unit(before, a.getEntityId());
        if (action instanceof GameAction.PlayCard a) {
            String targets = a.getTargetEntityIds().stream().map(id -> unit(before, id)).collect(Collectors.joining("、"));
            return "打出 " + unit(before, a.getEntityId())
                    + (a.getPosition() == null ? "" : " 至第 " + (a.getPosition() + 1) + " 位")
                    + (targets.isBlank() ? "" : "，指向 " + targets);
        }
        if (action instanceof GameAction.Refresh) return "刷新商店";
        if (action instanceof GameAction.UpgradeTavern) return "升级酒馆";
        if (action instanceof GameAction.Freeze) return "切换冻结";
        if (action instanceof GameAction.MoveMinion a)
            return "将 " + unit(before, a.getEntityId()) + " 移至第 " + (a.getPosition() + 1) + " 位";
        return action.toString();
    }

    private static String unit(SimulationState state, int id) {
        var entity = state.entity(state.getRecruit().reference(id));
        return entity == null ? "#" + id : unit(entity);
    }

    private static String unit(SimEntity e) {
        String name = Objects.toString(e.getCardId(), "未知卡牌");
        name = TRAINING_NAMES.getOrDefault(name, name);
        return "MINION".equals(e.getTags().get("CARDTYPE"))
                ? name + "（" + e.number("ATK") + "/" + e.number("HEALTH") + "）" : name;
    }

    private static final Map<String, String> TRAINING_NAMES = trainingNames();

    private static Map<String, String> trainingNames() {
        String[] camps = {"雪松", "山谷", "星港", "赤岩", "寒溪", "荒丘", "雾林", "碧海"};
        String[] roles = {"斥候", "守卫", "铁匠", "猎手", "学徒", "骑兵", "信使", "领队"};
        var names = new LinkedHashMap<String, String>();
        for (String camp : camps) {
            for (String role : roles) names.put("TRAINING_" + (names.size() + 1), camp + role);
        }
        return Collections.unmodifiableMap(names);
    }

    private static List<String> board(SimulationState state) {
        return state.getEntities().values().stream()
                .filter(e -> Objects.equals(e.getControllerId(), 1) && "PLAY".equals(e.getZone())
                        && "MINION".equals(e.getTags().get("CARDTYPE")))
                .sorted(Comparator.comparingInt(SimEntity::getPosition)).map(TavernSimulator::unit).toList();
    }

    private static Event snapshot(int round, String type, String text, SimulationState state, int health) {
        var player = state.player(1);
        int gold = player.number("RESOURCES") + player.number("TEMP_RESOURCES") - player.number("RESOURCES_USED");
        return new Event(round, type, text, gold, player.number("PLAYER_TECH_LEVEL"), health, board(state));
    }

    private static final List<Integer> SEATS = List.of(1, 2, 3, 4, 5, 6, 7, 8);
    private static final Map<String, String> UPGRADE_COSTS =
            Map.of("tavern:upgrade-cost:3", "7", "tavern:upgrade-cost:4", "8");

    private static BasicBattlegroundsStrategySession basic() {
        return new BasicBattlegroundsStrategySession((level, message, error) -> {});
    }

    /** 使用内置基础战棋策略运行四轮训练赛。 */
    public static String demo(long seed) {
        return demo(seed, TavernSimulator::basic);
    }

    /** 可为一号位的每轮招募提供独立策略实例，其余席位使用内置基础战棋策略。 */
    public static String demo(long seed, Supplier<? extends StrategySession> seatOne) {
        return demo(seed, seatOne, event -> {});
    }

    /** 每次结算后同步通知调用方，便于单步播放。回调抛出异常会停止模拟。 */
    public static String demo(long seed, Supplier<? extends StrategySession> seatOne, Consumer<Event> event) {
        Objects.requireNonNull(event);
        var service = new DefaultSimulationService();
        var options = new SimulationOptions();
        var match = TavernMatchmaking.Companion.start(SEATS, seed);
        var definitions = new ArrayList<CardRuleDefinition>();
        definitions.add(rule("PASSIVE", Map.of("CARDTYPE", "HERO_POWER", "COST", "0")));
        var heroes = new LinkedHashMap<Integer, TavernStartingHero>();
        for (int seat : SEATS) heroes.put(seat, new TavernStartingHero("Hero" + seat, "PASSIVE", 30, 0));

        // 训练卡池只有无技能随从，每种两份，不触发三连或发现。
        var stock = new LinkedHashMap<String, TavernPoolCard>();
        var copies = new LinkedHashMap<String, Integer>();
        for (int i = 1; i <= TRAINING_NAMES.size(); i++) {
            String id = "TRAINING_" + i;
            definitions.add(rule(id, Map.of("CARDTYPE", "MINION", "TECH_LEVEL", "1", "COST", "0",
                    "ATK", Integer.toString(i % 3 + 1), "HEALTH", Integer.toString(i % 4 + 1), "BACON_SELL_VALUE", "1")));
            stock.put(id, new TavernPoolCard(1, 3, 1, Map.of(), null));
            copies.put(id, 2);
        }
        var three = Collections.nCopies(3, CardTypeEnum.MINION);
        var four = Collections.nCopies(4, CardTypeEnum.MINION);
        var pool = new TavernPool(stock, copies, Map.of(1, three, 2, four, 3, four), 1, Map.of());
        RuleSet rules = RuleSet.Companion.of("training", definitions);
        var lobby = TavernOpeningKt.initialRecruits(match, new StateVersion("arena", 1, 1), heroes, 9, pool, rules, seed);
        var out = new StringBuilder("八人训练赛    1 号位    种子 ").append(seed)
                .append("\n共享训练卡池，仅含无技能随从。\n");
        int battles = 0;
        int actions = 0;
        for (int round = 1; round <= 4; round++) {
            out.append("\n第 ").append(round).append(" 轮");
            int currentRound = round;
            for (int seat : SEATS) {
                var before = lobby.getStates().get(seat);
                var branch = service.create(before, rules, options);
                var report = recruit(seat == 1 ? seatOne.get() : basic(), branch, 32, UPGRADE_COSTS,
                        (text, state) -> {
                            if (seat == 1) event.accept(snapshot(currentRound, "recruit", text, state, health(state, 1)));
                        });
                if (seat == 1) out.append("\n").append(String.join(" → ", report.steps())).append("\n");
                if (!report.finished()) return out.append("\n").append(seat).append(" 号位暂停。")
                        .append(reason(report.stop())).toString();
                actions += report.actions().stream().filter(a -> a instanceof SimulationAction.Recruit).count();
                var completed = new ResolutionResult.Completed(report.state(), ResolutionTrace.Companion.getEMPTY());
                lobby = lobby.withRecruit(before, completed);
            }
            String army = String.join("、", board(lobby.getStates().get(1)));
            out.append("场上    ").append(army.isEmpty() ? "无随从" : army).append("\n");
            Event outcome = null;
            var results = new ArrayList<SimulationState>();
            for (int seat : SEATS) {
                int opponent = match.getOpponents().get(seat);
                if (opponent < seat) continue;
                var opened = TavernCombatSessionKt.openTavernCombat(service, lobby.getStates().get(seat),
                        lobby.getStates().get(opponent), rules, options);
                if (!(opened instanceof SimulationOpenResult.Opened ready)) return out.append("战斗局面不完整。").toString();
                var battle = ready.getSession();
                var combat = fight(battle, seat, opponent);
                if (!(combat instanceof ResolutionResult.Completed))
                    return out.append("战斗暂停。").append(detail(combat)).toString();
                var damage = battle.resolve(new SimulationAction.SettleTavernCombat(match.getDamageCap()), new SimulationBudget());
                if (!(damage instanceof ResolutionResult.Completed done))
                    return out.append("伤害结算暂停。").append(detail(damage)).toString();
                results.add(done.getState());
                battles++;
                if (seat == 1) {
                    var state = done.getState();
                    Integer winner = TavernCombatResultKt.tavernCombatResult(state).getWinnerId();
                    String result = "迎战 " + opponent + " 号位    "
                            + (winner == null ? "平局" : winner == 1 ? "获胜" : "落败")
                            + "    双方生命 " + health(state, seat) + " / " + health(state, opponent);
                    out.append(result).append("\n");
                    outcome = snapshot(round, "battle", result, lobby.getStates().get(1), health(state, 1));
                }
            }
            event.accept(Objects.requireNonNull(outcome));
            if (round == 4) break;
            var standings = new ArrayList<>(SEATS);
            var lives = new HashMap<Integer, Integer>();
            for (SimulationState state : results)
                for (int seat : SEATS) if (state.player(seat) != null) lives.put(seat, health(state, seat));
            standings.sort(Comparator.comparingInt((Integer p) -> lives.get(p)).reversed());
            var handoff = TavernLobbyRoundResultKt.finishRound(match, results, standings);
            match = handoff.getNext();
            for (var entry : handoff.getActions().entrySet()) {
                var before = lobby.getStates().get(entry.getKey());
                var session = service.create(before, rules, options);
                var next = session.resolve(entry.getValue(), new SimulationBudget());
                if (!(next instanceof ResolutionResult.Completed done))
                    return out.append("下一轮准备暂停。").append(detail(next)).toString();
                lobby = lobby.withRecruit(before, done);
            }
        }
        return out.append("\n训练完成    全场 ").append(actions).append(" 次招募操作 · ")
                .append(battles).append(" 场战斗").toString();
    }

    private static CardRuleDefinition rule(String id, Map<String, String> tags) {
        return new CardRuleDefinition(id, tags, List.of(), Set.of(), Set.of(), null, null, null, null, false);
    }

    private static int health(SimulationState state, int seat) {
        var hero = state.getEntities().values().stream().filter(e -> Objects.equals(e.getControllerId(), seat)
                && "HERO".equals(e.getTags().get("CARDTYPE")) && "PLAY".equals(e.getZone())).findFirst().orElseThrow();
        return hero.number("HEALTH") - hero.number("DAMAGE");
    }

    private static ResolutionResult fight(SimulationSession battle, int first, int second) {
        // 独立招募分支可能出现相同的入场序号。本训练赛中按座次、再按左至右确定同时结算顺序。
        var order = new HashMap<String, String>();
        for (var entity : battle.getState().getEntities().values()) {
            if (!"MINION".equals(entity.getTags().get("CARDTYPE")) || !"PLAY".equals(entity.getZone())) continue;
            order.put("order:" + entity.getRef(), Integer.toString(entity.getControllerId() * 1000 + entity.getPosition()));
        }
        var result = battle.resolve(new SimulationAction.TavernCombat(first, second), new SimulationBudget());
        while (result instanceof ResolutionResult.PendingInformation p) {
            String key = p.getRequest().getKey();
            String value = order.remove(key);
            if (value == null) break;
            result = p.getContinuation().resume(new ResolutionInput.Information(key, Map.of("value", value)),
                    new SimulationBudget());
        }
        return result;
    }

    private static String reason(Stop stop) {
        if (stop instanceof Stop.Unresolved u) return detail(u.getResult());
        if (stop instanceof Stop.MissingInformation m) return m.getRequest().getMessage();
        if (stop instanceof Stop.Unsupported u) return u.getIssue().getMessage();
        if (stop instanceof Stop.Waiting w) return w.getReason();
        if (stop instanceof Stop.Cancelled) return "模拟取消。";
        if (stop instanceof Stop.StepLimit) return "达到动作上限。";
        return "动作不在本次模拟的合法选项中。";
    }

    private static String detail(ResolutionResult resolution) {
        if (resolution instanceof ResolutionResult.PendingInformation p) return p.getRequest().getMessage();
        if (resolution instanceof ResolutionResult.Unsupported u) return u.getIssue().getMessage();
        if (resolution instanceof ResolutionResult.PendingChoice) return "等待选择。";
        if (resolution instanceof ResolutionResult.PendingRandom) return "等待随机结果。";
        if (resolution instanceof ResolutionResult.BudgetExhausted) return "达到结算上限。";
        return "模拟已取消。";
    }

    public static void main(String[] args) {
        System.out.println(demo(args.length == 0 ? 42L : Long.parseLong(args[0])));
    }
}
