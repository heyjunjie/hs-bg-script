package org.bgadvisor.reader;

import club.xiaojiawei.hs.api.*;
import club.xiaojiawei.hs.builtin.strategy.battlegrounds.BasicBattlegroundsStrategySession;
import club.xiaojiawei.hs.sdk.*;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.*;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.Consumer;

/** 仅用于训练卡池。每次根据最新可选动作重算，模拟器只结算可核对的第一步。 */
final class TrainingStrategy implements StrategySession {
    private static final ObjectMapper JSON = new ObjectMapper();
    private final StrategySession basic = new BasicBattlegroundsStrategySession((level, message, error) -> {});
    private final Consumer<String> source;
    private final boolean useSearch;
    private boolean usedBasic;

    TrainingStrategy(boolean useSearch, Consumer<String> source) {
        this.source = source;
        this.useSearch = useSearch;
    }

    @Override public void onSessionStart(SessionStart start) { basic.onSessionStart(start); }
    @Override public void onActionFeedback(ActionFeedback feedback) {
        if (usedBasic) basic.onActionFeedback(feedback);
    }
    @Override public void onSessionEnd(SessionEnd end) { basic.onSessionEnd(end); }
    @Override public void close() { basic.close(); }

    @Override public Decision decide(DecisionContext context) {
        usedBasic = false;
        String policy = "内置策略";
        if (useSearch) {
            try {
                GameAction match = search(context);
                if (match != null) return new Decision.Action(match, null, null, null, null);
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
                throw new CancellationException();
            } catch (IOException ex) {
                policy = "搜索不可用，内置策略";
            }
        }
        usedBasic = true;
        source.accept(policy);
        return basic.decide(context);
    }

    private static List<Map<String,Object>> zone(List<EntitySnapshot> units) {
        return units.stream().map(unit -> {
            Map<String,Object> row = new HashMap<>();
            row.put("entityId", unit.getId());
            row.put("cardId", unit.getCardId());
            row.put("cardType", unit.getCardType().name());
            if (unit.getTags().containsKey("ATK")) row.put("attack",unit.getAttack());
            if (unit.getTags().containsKey("HEALTH")) row.put("health",unit.getHealth());
            return row;
        }).toList();
    }

    private GameAction search(DecisionContext context) throws IOException, InterruptedException {
        var view = context.getBattlegrounds();
        var hero = view.getHero();
        if (hero == null || view.getRecruitTurn() < 1 || view.getTavernTier() < 1) return null;
        Map<String,Object> input = new HashMap<>();
        input.put("gold",view.getGold());
        input.put("round",view.getRecruitTurn());
        input.put("tier",view.getTavernTier());
        input.put("health",hero.getHealth());
        input.put("armor",hero.getArmor());
        input.put("shop",zone(view.getShop()));
        input.put("hand",zone(view.getHand()));
        input.put("board",zone(view.getMinions()));
        var options = new LinkedHashMap<Map<String,Object>,GameAction>();
        for (GameAction action : context.getActions().getAll()) {
            Map<String,Object> opt = new LinkedHashMap<>();
            if (action instanceof GameAction.Buy a) {
                opt.put("kind","buy"); opt.put("entityId",a.getEntityId());
            } else if (action instanceof GameAction.Sell a) {
                opt.put("kind","sell"); opt.put("entityId",a.getEntityId());
            } else if (action instanceof GameAction.PlayCard a && a.getTargetEntityIds().isEmpty()
                    && a.getChoiceEntityId()==null && a.getMagneticTargetEntityId()==null) {
                opt.put("kind","play"); opt.put("entityId",a.getEntityId());
                if (a.getPosition()!=null) opt.put("position",a.getPosition());
            } else if (action instanceof GameAction.UpgradeTavern a) {
                var upgrade = context.entity(a.getEntityId());
                if (upgrade == null || !upgrade.getTags().containsKey("COST")) continue;
                input.put("upgradeCost",upgrade.getCost());
                opt.put("kind","techUp"); opt.put("entityId",a.getEntityId());
            } else continue;
            options.put(opt,action);
        }
        if (options.isEmpty()) return null;
        input.put("actions",options.keySet());
        JsonNode result = compute(input);
        JsonNode step = result.path("first");
        if (step.isNull()) return null;
        for (var entry : options.entrySet()) {
            var candidate = entry.getKey();
            if (!Objects.equals(candidate.get("kind"), step.path("kind").asText())) continue;
            if (!Objects.equals(candidate.get("entityId"),step.path("entityId").asInt(-1))) continue;
            Integer position = step.hasNonNull("position") ? step.path("position").asInt(-1) : null;
            if (!Objects.equals(candidate.get("position"),position)) continue;
            source.accept("多步搜索 · " + result.path("expanded").asInt() + " 个候选");
            return entry.getValue();
        }
        throw new IOException("搜索计划不在本轮候选中");
    }

    private static JsonNode compute(Map<String,Object> payload) throws IOException, InterruptedException {
        Path bundled = Path.of("tools","node.exe").toAbsolutePath();
        String node = Files.isRegularFile(bundled) ? bundled.toString() : "node";
        Path entry = Path.of("bg-engine","offline-recruit.cjs").toAbsolutePath();
        if (!Files.isRegularFile(entry)) throw new IOException("未找到训练规划器");
        var process = new ProcessBuilder(node,entry.toString(),"--stdin")
                .redirectError(ProcessBuilder.Redirect.DISCARD).start();
        try {
            try (OutputStream out = process.getOutputStream()) { JSON.writeValue(out,payload); }
            if (!process.waitFor(3,TimeUnit.SECONDS) || process.exitValue()!=0)
                throw new IOException("规划器异常");
            try (InputStream stdout=process.getInputStream()) {
                JsonNode result = JSON.readTree(stdout);
                if (result==null || !result.path("ok").asBoolean()) throw new IOException("规划器返回异常");
                return result;
            }
        } finally {
            if (process.isAlive()) process.destroyForcibly();
        }
    }
}
