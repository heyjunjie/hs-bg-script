package org.bgadvisor.reader;

import club.xiaojiawei.hs.api.*;
import club.xiaojiawei.hs.builtin.strategy.battlegrounds.BasicBattlegroundsStrategySession;
import club.xiaojiawei.hs.core.DiskPlayerBindingTracker;
import club.xiaojiawei.hs.core.GameLogSession;
import club.xiaojiawei.hs.core.LocalPlayerResolver;
import club.xiaojiawei.hs.log.LogRecord;
import club.xiaojiawei.hs.sdk.*;
import club.xiaojiawei.hs.sdk.cards.RuleSet;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.Properties;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.StringJoiner;

/**
 * 从传入的 Power 记录生成只读战棋建议。
 * @date 2026/12/24 23:18
 */
public final class AdviceSession {
    private final GameLogSession game = new GameLogSession("reader");
    private final DiskPlayerBindingTracker identity = new DiskPlayerBindingTracker();
    private GameLogSession.Frame frame;
    private BasicBattlegroundsStrategySession strategy;
    private long strategyEpoch = -1;
    private long sequence;
    private long stableSequence = -1;
    private String rendered;
    private LocalPlayerResolver.Resolution memoryPlayer;

    synchronized String fromMemory(GameLogSession.Frame next, LocalPlayerResolver.Resolution owner) {
        frame = next;
        memoryPlayer = owner;
        sequence++;
        rendered = null;
        return summary();
    }

    /** 按顺序传入完整日志行。切换输入文件时应新建会话。 */
    public synchronized void accept(String line) {
        if (line == null || line.isBlank()) return;
        var record = new LogRecord("Power", ++sequence, line);
        frame = game.accept(record);
        identity.accept(record, frame);
        rendered = null;
    }

    /** 仅在文件已追平且尾部稳定时发布尚未遇到下一包的选项。 */
    public synchronized void publishStableOptions() {
        if (stableSequence != sequence && game.pendingOptionsHeader().isPresent()) {
            frame = game.publishStableDiskOptions();
            stableSequence = sequence;
            rendered = null;
        }
    }

    /** 仅显示通过身份确认的局面，决策只使用当前日志提供的选项。 */
    public synchronized String summary() {
        if (frame == null) return "等待战棋记录。";
        if (rendered == null) {
            try {
                rendered = render(frame.getSnapshot());
            } catch (IllegalStateException | IllegalArgumentException ex) {
                rendered = "当前记录不完整，等待新的局面。";
            }
        }
        return rendered;
    }

    private String render(GameSnapshot state) {
        if (state.getSyncStatus() == SyncStatusEnum.ENDED) return "对局已结束。";
        if (state.getSyncStatus() == SyncStatusEnum.DESYNCHRONIZED) return "对局记录缺失，请从本局开头重新读取。";
        if (state.getGameType().isBlank()) return "等待战棋对局开始。";
        if (!"GT_BATTLEGROUNDS".equals(state.getGameType())) return "当前记录不属于酒馆战棋。";
        var binding = memoryPlayer != null ? memoryPlayer : identity.resolve(state, true);
        Integer player = binding.getPlayerId();
        if (player == null) return binding.getReason() + "。";
        var view = state.battlegrounds(player);
        String header = switch (view.getPhase()) {
            case COMBAT -> "战斗中";
            case RECRUIT -> "招募阶段";
            case HERO_SELECTION -> "选择英雄";
            case FINISHED -> "本局已结束";
            case UNKNOWN -> "等待阶段确认";
        };
        if (view.getRecruitTurn() > 0) header += "    第 " + view.getRecruitTurn() + " 回合";
        if (view.getTavernTier() > 0) header += "    酒馆 " + view.getTavernTier() + " 星";
        if (view.getPhase() != BattlegroundsView.PhaseEnum.RECRUIT) return header;
        if (state.player(player).getEntity().getTags().containsKey("RESOURCES"))
            header += "    " + view.getGold() + " 金币";
        var next = recommend(state, view);
        return header + "\n\n" + next + "\n\n" + row("我方", view.getMinions()) + "\n"
                + row("商店", view.getShop()) + "\n" + row("手牌", view.getHand());
    }

    private String recommend(GameSnapshot state, BattlegroundsView view) {
        int player = view.getPlayerId();
        if (!frame.decisionReady() || !Integer.valueOf(player).equals(state.getCurrentPlayerId())
                || !"MAIN_ACTION".equals(state.getStep()) || state.getTurn() <= 0
                || state.getChoices().values().stream().anyMatch(c -> c.getStatus() == ChoiceStatusEnum.OFFERED))
            return "等待当前操作结算或选择完成。";
        var observation = new GameObservation(sequence, state, frame.getHistory(),
                VisualObservation.Companion.unavailable("仅分析对局记录"), player, 0, null);
        var legal = observation.getActions().getAll();
        if (legal.isEmpty()) return "等待客户端给出可用选项。";
        if (strategy == null || strategyEpoch != state.getVersion().getEpoch()) {
            strategy = new BasicBattlegroundsStrategySession((level, message, error) -> {},
                    id -> "BG28_503".equals(id), () -> null);
            strategy.onSessionStart(new SessionStart(state.getVersion(), player));
            strategyEpoch = state.getVersion().getEpoch();
        }
        var context = new DecisionContext(RequestKindEnum.TURN, state, player, "reader-" + sequence,
                null, Instant.MAX, () -> false, Map.of(), RuleSet.Companion.empty(),
                MissingSimulationService.INSTANCE, observation, null, ConfigView.Companion.fixed(Map.of()), null);
        if (strategy.decide(context) instanceof Decision.Action result && legal.contains(result.getAction())) {
            String label = describe(result.getAction(), view);
            if (label != null) return "建议  " + label;
        }
        return "当前没有明确的招募建议。";
    }

    private static String describe(GameAction action, BattlegroundsView view) {
        if (action instanceof GameAction.Refresh) return "刷新商店";
        if (action instanceof GameAction.UpgradeTavern) return "升级酒馆";
        if (action instanceof GameAction.Freeze) return "切换商店冻结状态";
        if (action instanceof GameAction.Buy a) return at("购买", "商店", view.getShop(), a.getEntityId());
        if (action instanceof GameAction.Sell a) return at("出售", "我方", view.getMinions(), a.getEntityId());
        if (action instanceof GameAction.MoveMinion a) {
            String from = at("移动", "我方", view.getMinions(), a.getEntityId());
            return from == null ? null : from + " 到第 " + (a.getPosition() + 1) + " 位";
        }
        if (action instanceof GameAction.PlayCard a) {
            String text = at("打出", "手牌", view.getHand(), a.getEntityId());
            if (text == null || a.getChoiceEntityId() != null || a.getMagneticTargetEntityId() != null) return null;
            if (a.getPosition() != null) text += "，放在第 " + (a.getPosition() + 1) + " 位";
            for (int id : a.getTargetEntityIds()) {
                String target = at("指向", "我方", view.getMinions(), id);
                if (target == null) target = at("指向", "商店", view.getShop(), id);
                if (target == null) return null;
                text += "，" + target;
            }
            return text;
        }
        return null;
    }

    private static String at(String verb, String zone, List<EntitySnapshot> cards, int id) {
        for (var card : cards) if (card.getId() == id) {
            int pos = card.getZonePosition();
            if (pos < 1 || pos > cards.size()
                    || cards.stream().filter(c -> c.getZonePosition() == pos).count() != 1) return null;
            return verb + zone + "第 " + pos + " 位的" + cardLabel(card);
        }
        return null;
    }

    private static String row(String zone, List<EntitySnapshot> cards) {
        StringJoiner parts = new StringJoiner("    ");
        for (var card : cards) {
            String index = card.getZonePosition() > 0 ? card.getZonePosition() + ". " : "";
            parts.add(index + cardLabel(card));
        }
        return zone + "    " + (cards.isEmpty() ? "—" : parts);
    }

    private static final Properties NAMES = loadNames();

    private static Properties loadNames() {
        Properties names = new Properties();
        try (var stream = AdviceSession.class.getResourceAsStream("/names-zh.properties")) {
            if (stream != null) names.load(new InputStreamReader(stream, StandardCharsets.UTF_8));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        return names;
    }

    private static String cardLabel(EntitySnapshot card) {
        String id = card.getCardId();
        String name = id.matches("[A-Za-z0-9_]{1,64}") ? NAMES.getProperty(id, id) : "未知卡牌";
        if (card.getCardType() == CardTypeEnum.MINION && card.getTags().containsKey("ATK")
                && card.getTags().containsKey("HEALTH")) name += " (" + card.getAttack() + "/" + card.getHealth() + ")";
        return name;
    }
}
