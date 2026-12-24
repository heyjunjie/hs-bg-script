package org.bgadvisor.desktop;

import club.xiaojiawei.hs.api.GameAction;
import club.xiaojiawei.hs.runtime.ActionResult;
import club.xiaojiawei.hs.runtime.DispatchContext;
import club.xiaojiawei.hs.sdk.ConfirmationEvidence;

import javax.swing.SwingUtilities;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;

/** 便携宿主、标准流入口以及安装自检。 */
public final class DesktopHost {
    static final Path HOME = Path.of("").toAbsolutePath().normalize();
    static final String CORE = "core-v5";
    static final String LOCAL = "tavern";
    private static final List<String> ENGINE_FILES = List.of(
            "tools/node.exe", "bg-engine/brain-bridge-daemon.cjs", "bg-engine/snapshot-projector.cjs",
            "bg-engine/advisor-core/core-v5/engine-v5.js", "bg-engine/advisor-core/data/card-catalog.json",
            "bg-engine/node_modules/@firestone-hs/simulate-bgs-battle/package.json"
    );

    public static void main(String[] args) {
        try {
            // 随包的 GameHistory 提供构建号和上一场对战快照。
            System.setProperty("hs.bg.extendedHistory", "true");
            String mode = "desktop", strategy = CORE;
            for (int i = 0; i < args.length; i++) {
                switch (args[i]) {
                    case "--stdio", "--self-check" -> mode = args[i];
                    case "--engine" -> selectEngine(Path.of(args[++i]));
                    case "--tavern" -> strategy = LOCAL;
                    default -> throw new IllegalArgumentException("未知参数");
                }
            }
            switch (mode) {
                case "--self-check" -> {
                    selfCheck(strategy, System.out::println);
                    System.out.println("SELF_CHECK_OK");
                }
                case "--stdio" -> Wire.serve(System.in, System.out, strategy, System.err::println, null);
                default -> {
                    String choice = strategy;
                    SwingUtilities.invokeLater(() -> new HostWindow(choice).show());
                }
            }
        } catch (Exception | LinkageError ex) {
            System.err.println("启动或会话失败 · " + describe(ex));
            System.exit(1);
        }
    }

    static String describe(Throwable failure) {
        String text = failure.getMessage();
        return text == null || text.isBlank() ? failure.getClass().getSimpleName() : text;
    }

    static Path selectEngine(Path directory) throws IOException {
        Path root = directory.toRealPath();
        if (root.getFileName() != null && root.getFileName().toString().equalsIgnoreCase("bg-engine")) {
            root = root.getParent();
        }
        for (String item : ENGINE_FILES) {
            if (!Files.isRegularFile(root.resolve(item))) throw new IOException("目录缺少 " + item);
        }
        System.setProperty("hs.bg.engine.home", root.toString());
        return root;
    }

    static ActionResult result(String id, ActionResult.StatusEnum status, String message, Integer targets) {
        return new ActionResult(id, status, message, new ConfirmationEvidence(), targets, false, null);
    }

    static String actionLabel(DispatchContext context) {
        var action = context.action();
        var decision = context.decisionContext();
        if (action instanceof GameAction.PlayCard play) {
            var card = decision.entity(play.getEntityId());
            String label = card == null ? "" : Names.lookup(card.getCardId());
            StringBuilder text = new StringBuilder("打出 " + label + " #" + play.getEntityId());
            for (int target : play.getTargetEntityIds()) {
                var unit = decision.entity(target);
                if (unit == null) {
                    text.append(" → #").append(target);
                    continue;
                }
                String side = decision.getBattlegrounds().getShop().contains(unit) ? "商店"
                        : unit.getControllerId() == decision.getPlayerId() ? "我方" : "目标";
                text.append(" → ").append(side);
                if (unit.getZonePosition() > 0) text.append("第 ").append(unit.getZonePosition()).append(" 位");
                text.append(" ").append(Names.lookup(unit.getCardId())).append(" #").append(target);
            }
            return text.toString();
        }
        if (action instanceof GameAction.SelectHero hero) return "选择英雄 #" + hero.getEntityId();
        if (action instanceof GameAction.Choose choice) return "抉择 " + choice.getEntityIds();
        if (action instanceof GameAction.Buy buy) return "购买 #" + buy.getEntityId();
        if (action instanceof GameAction.Sell sell) return "出售 #" + sell.getEntityId();
        if (action instanceof GameAction.Refresh) return "刷新酒馆";
        if (action instanceof GameAction.UpgradeTavern) return "升级酒馆";
        if (action instanceof GameAction.Freeze) return "切换冻结";
        return action.toString();
    }

    private static final class Names {
        private static final java.util.Properties names = new java.util.Properties();
        static {
            try (var stream = DesktopHost.class.getResourceAsStream("/names-zh.properties")) {
                if (stream != null) names.load(new java.io.InputStreamReader(stream, StandardCharsets.UTF_8));
            } catch (IOException ignored) {
                // 缺少翻译时保留原始卡号。
            }
        }

        static String lookup(String id) {
            return id == null ? "" : names.getProperty(id, id);
        }
    }

    static void selfCheck(String strategy, Consumer<String> log) throws Exception {
        byte[] sample;
        try (var file = DesktopHost.class.getResourceAsStream("/demo.txt")) {
            if (file == null) throw new IOException("缺少内存通道自检样本");
            sample = file.readAllBytes();
        }
        var emitted = new LinkedBlockingQueue<DispatchContext>();
        var receipts = new java.util.concurrent.CopyOnWriteArrayList<String>();
        boolean full = CORE.equals(strategy) && System.getProperty("hs.bg.engine.home") != null;
        try (var runner = new SessionRunner(HOME, strategy, context -> {
            emitted.add(context);
            return CompletableFuture.completedFuture(result(context.actionId(),
                    ActionResult.StatusEnum.SENT, "自检记录器收到动作", null));
        }, line -> {
            if (line.contains("engine=core-v5") || line.contains("已收到回执")) receipts.add(line);
            if (line.contains("strategy=") || line.contains("回退基础酒馆")) log.accept(line);
        })) {
            log.accept("策略插件已加载，正在检查内存分段读取和动作回执");
            int cut = sample.length / 2;
            runner.append(java.util.Arrays.copyOfRange(sample, 0, cut));
            runner.poll(false, false);
            runner.append(java.util.Arrays.copyOfRange(sample, cut, sample.length));
            long stop = System.nanoTime() + TimeUnit.SECONDS.toNanos(18);
            DispatchContext context = null;
            while (context == null && System.nanoTime() < stop) {
                runner.poll(true, true);
                if (runner.status().failure() != null) throw new IOException(runner.status().failureMessage());
                context = emitted.poll(50, TimeUnit.MILLISECONDS);
            }
            if (context == null || !(context.action() instanceof GameAction.PlayCard play)
                    || play.getEntityId() != 1056 || !play.getTargetEntityIds().equals(List.of(1053))) {
                throw new IOException("未得到预期的强固实体和目标");
            }
            log.accept("自检 · " + actionLabel(context));
            var reply = result(context.actionId(), ActionResult.StatusEnum.EXECUTED, "自检记录完成", null);
            if (!runner.resolve(reply).toCompletableFuture().get(5, TimeUnit.SECONDS)) {
                throw new IOException("动作与回执没有配对");
            }
            if (full) {
                for (int i = 0; i < 60 && receipts.stream().noneMatch(line -> line.contains("已收到回执")); i++) {
                    Thread.sleep(50);
                }
                if (receipts.stream().noneMatch(line -> line.contains("engine=core-v5") && line.contains("bound=true"))
                        || receipts.stream().noneMatch(line -> line.contains("已收到回执"))) {
                    throw new IOException("完整引擎未返回目标绑定和动作回执，请检查所选目录的引擎依赖");
                }
                log.accept("Core v5 返回了实体目标和动作回执");
            }
        }
        log.accept("自检通过 · 使用内置协议样本，未连接游戏");
    }

    private DesktopHost() {}
}
