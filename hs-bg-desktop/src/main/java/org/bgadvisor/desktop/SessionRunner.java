package org.bgadvisor.desktop;

import club.xiaojiawei.hs.core.MemoryPowerLogReader;
import club.xiaojiawei.hs.runtime.ActionExecutor;
import club.xiaojiawei.hs.runtime.ActionResult;
import club.xiaojiawei.hs.runtime.DispatchContext;
import club.xiaojiawei.hs.runtime.GameStrategyCoordinator;
import club.xiaojiawei.hs.runtime.loader.PluginApiManifest;
import club.xiaojiawei.hs.runtime.loader.PluginCatalog;
import club.xiaojiawei.hs.runtime.loader.PluginProvider;
import club.xiaojiawei.hs.sdk.HostServices;
import club.xiaojiawei.hs.sdk.PluginContext;
import club.xiaojiawei.hs.sdk.PluginLog;
import club.xiaojiawei.hs.sdk.StrategyPlugin;
import club.xiaojiawei.hs.sdk.cards.RuleSet;
import org.bgadvisor.host.MemoryStrategyHost;

import java.io.IOException;
import java.net.URL;
import java.net.URLClassLoader;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.CompletionStage;
import java.util.function.Consumer;
import java.util.jar.Attributes;
import java.util.jar.JarFile;

/**
 * 单通道、单策略的 JVM 宿主。调用方分块追加字节并定期轮询，执行和回执均由调用方提供。
 * 执行器应立即返回异步结果。请从回调之外关闭会话，关闭会等待回调结束。
 */
public final class SessionRunner implements AutoCloseable {
    private static final String ENTRY = "org.bgadvisor.session.BattlegroundsPlugin";
    private final URLClassLoader loader;
    private final PluginCatalog catalog;
    private final StreamSource source;
    private final MemoryStrategyHost host;

    public SessionRunner(Path installation, String strategyId, ActionExecutor executor,
                         Consumer<String> log) throws Exception {
        Objects.requireNonNull(executor, "executor");
        Objects.requireNonNull(log, "log");
        Objects.requireNonNull(strategyId, "strategyId");
        Path jar = installation.toRealPath().resolve("plugin/strategies/bg-advisor/plugin.jar");
        if (!Files.isRegularFile(jar) || !jar.equals(jar.toRealPath())) {
            throw new IOException("找不到安装目录内的独立策略插件 " + jar);
        }
        var manifest = PluginApiManifest.Companion.read(jar);
        try (var file = new JarFile(jar.toFile(), false)) {
            if (file.getManifest().getMainAttributes().containsKey(Attributes.Name.CLASS_PATH)) {
                throw new IOException("独立策略插件不允许通过 Class-Path 引入其他文件");
            }
        }

        loader = new URLClassLoader(new URL[]{jar.toUri().toURL()}, SessionRunner.class.getClassLoader());
        PluginCatalog opened = null;
        try {
            // load(root, ...) 会扫描并实例化同级插件，禁用列表也不能阻止发现阶段的构造。
            var provider = new PluginProvider(jar.toString(), jar.getParent(), manifest, () -> createPlugin(loader));
            var defaults = context(log);
            opened = PluginCatalog.Companion.loadProviders(List.of(provider), Set.of(), (descriptor, path) -> defaults);
            if (!opened.failedPlugins().isEmpty()) {
                throw new IOException("策略插件加载失败", opened.failedPlugins().getFirst().getError());
            }
            var plugin = opened.plugins().get("bg-advisor");
            if (plugin == null) throw new IOException("插件标识与 bg-advisor 不符");
            var factory = plugin.strategies().get(strategyId);
            if (factory == null) throw new IllegalArgumentException("未知策略 " + strategyId);
            source = new StreamSource();
            host = new MemoryStrategyHost(source, factory, plugin.context(), executor);
            catalog = opened;
        } catch (Throwable failure) {
            try (loader; PluginCatalog partial = opened) {
                throw failure;
            }
        }
    }

    private static StrategyPlugin createPlugin(URLClassLoader loader) {
        try {
            var type = Class.forName(ENTRY, false, loader).asSubclass(StrategyPlugin.class);
            if (type.getClassLoader() != loader) {
                throw new IllegalStateException("策略入口不能来自宿主的类路径");
            }
            return type.getConstructor().newInstance();
        } catch (ReflectiveOperationException failure) {
            throw new IllegalStateException("无法创建策略入口 " + ENTRY, failure);
        }
    }

    private static PluginContext context(Consumer<String> log) {
        PluginLog output = (level, message, error) ->
                log.accept("[" + level + "] " + message + (error == null ? "" : " " + error));
        var none = HostServices.Companion.none();
        var services = new HostServices(output, none.getCards(), none.getSimulation(), none.getSpells());
        return new PluginContext(Map.of(), RuleSet.Companion.empty(), services);
    }

    public void append(byte[] bytes) throws IOException {
        source.append(bytes);
    }

    public MemoryPowerLogReader.PollResult poll(boolean inputAllowed, boolean presentationReady) throws IOException {
        return host.poll(inputAllowed, presentationReady);
    }

    public CompletionStage<Boolean> resolve(ActionResult result) {
        return host.observeResolution(result);
    }

    public Optional<String> validateBeforeSend(DispatchContext context) {
        return host.validateBeforeSend(context);
    }

    public GameStrategyCoordinator.Status status() {
        return host.status();
    }

    @Override
    public synchronized void close() throws Exception {
        try (loader; catalog) {
            host.closeAsync().toCompletableFuture().join();
        }
    }
}
