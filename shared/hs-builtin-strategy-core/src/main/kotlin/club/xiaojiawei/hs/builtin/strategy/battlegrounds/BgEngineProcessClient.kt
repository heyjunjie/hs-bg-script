package club.xiaojiawei.hs.builtin.strategy.battlegrounds

import club.xiaojiawei.hs.sdk.PluginLog
import java.io.BufferedReader
import java.io.BufferedWriter
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.nio.charset.StandardCharsets
import java.nio.file.Files
import java.nio.file.Path
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/**
 * 管理常驻 Node.js 战棋决策与 Firestone 战斗模拟守护进程。
 * 通过标准输入输出 NDJSON 协议收发请求并按超时控制回收等待。
 * @author 肖嘉威
 * @date 2026/12/20 07:22
 */
internal class BgEngineProcessClient private constructor(
    private val scriptPath: Path?,
    private val nodeBinary: String,
) {
    private val lifecycleLock = Any()
    private var closed = false
    private val writeLock = Any()
    private val nextId = AtomicLong(1L)
    private val pending = ConcurrentHashMap<Long, CompletableFuture<Map<String, Any?>>>()

    @Volatile
    private var process: Process? = null

    @Volatile
    private var writer: BufferedWriter? = null

    @Volatile
    private var warmedUp = false
    private val warmingUp = AtomicBoolean()

    /**
     * 异步发送预热心跳，减少首回合决策冷启动等待。
     */
    fun warmupAsync(log: PluginLog) {
        if (warmedUp || !warmingUp.compareAndSet(false, true)) return
        val thread = Thread({
            try {
                if (warmedUp) return@Thread
                val reply = request(linkedMapOf("method" to "ping"), 20_000L, log)
                if (reply?.get("ok") == true) {
                    log.info("bg-engine 预热成功，engineVersion=${reply["engineVersion"]}，workers=${reply["workers"]}")
                } else {
                    log.warn("bg-engine 预热未收到有效回执")
                }
            } catch (ex: Throwable) {
                log.warn("bg-engine 预热异常：${ex.javaClass.simpleName}")
            } finally {
                warmingUp.set(false)
            }
        }, "bg-engine-warmup")
        thread.isDaemon = true
        thread.start()
    }

    /**
     * 向守护进程发送一条 RPC 请求并等待结果字段；失败或超时返回 null。
     */
    @Suppress("UNCHECKED_CAST")
    fun request(payload: Map<String, Any?>, timeoutMs: Long, log: PluginLog? = null): Map<String, Any?>? {
        val script = scriptPath ?: resolveScriptPath()
        if (script == null || !Files.isRegularFile(script)) {
            log?.warn("bg-engine 未找到守护进程脚本，method=${payload["method"]}")
            return null
        }
        val id = nextId.getAndIncrement()
        val future = CompletableFuture<Map<String, Any?>>()
        val message = linkedMapOf<String, Any?>("id" to id)
        message.putAll(payload)
        val line = BgEngineJson.encode(message)
        val activeWriter = synchronized(lifecycleLock) {
            if (closed) return null
            val active = ensureStarted(script, log) ?: return null
            pending[id] = future
            active
        }
        return try {
            synchronized(writeLock) {
                activeWriter.write(line)
                activeWriter.newLine()
                activeWriter.flush()
            }
            val effectiveTimeout = timeoutMs.coerceAtLeast(150L)
            val response = future.get(effectiveTimeout, TimeUnit.MILLISECONDS)
            if (response["ok"] == true) {
                val result = response["result"] as? Map<String, Any?>
                synchronized(lifecycleLock) {
                    if (writer === activeWriter && result != null &&
                        (payload["method"] != "ping" || result["ok"] == true)
                    ) warmedUp = true
                }
                result
            } else {
                log?.warn("bg-engine RPC 失败：${response["error"]}")
                null
            }
        } catch (_: TimeoutException) {
            pending.remove(id)
            log?.warn("bg-engine RPC 超时（${timeoutMs}ms）：${payload["method"]}")
            null
        } catch (ex: Throwable) {
            pending.remove(id)
            log?.warn("bg-engine RPC 异常：${ex.message}")
            null
        }
    }

    private fun ensureStarted(script: Path, log: PluginLog?): BufferedWriter? = synchronized(lifecycleLock) {
        val current = process
        val currentWriter = writer
        if (current != null && current.isAlive && currentWriter != null) {
            return@synchronized currentWriter
        }
        closeCurrent()
        try {
            val builder = ProcessBuilder(nodeBinary, script.toAbsolutePath().toString())
            builder.directory(script.parent.toFile())
            val started = builder.start()
            val bufferedWriter = BufferedWriter(OutputStreamWriter(started.outputStream, StandardCharsets.UTF_8))
            val reader = BufferedReader(InputStreamReader(started.inputStream, StandardCharsets.UTF_8))
            val stderrReader = BufferedReader(InputStreamReader(started.errorStream, StandardCharsets.UTF_8))
            process = started
            writer = bufferedWriter
            startReaderThread(started, reader, log)
            startStderrThread(stderrReader, log)
            log?.info("bg-engine 守护进程已启动，pid=${started.pid()}")
            bufferedWriter
        } catch (ex: Throwable) {
            log?.warn("无法启动 bg-engine 守护进程：${ex.message}")
            null
        }
    }

    @Suppress("UNCHECKED_CAST")
    private fun startReaderThread(proc: Process, reader: BufferedReader, log: PluginLog?) {
        val thread = Thread({
            try {
                while (true) {
                    val line = reader.readLine() ?: break
                    val trimmed = line.trim()
                    if (trimmed.isEmpty()) continue
                    try {
                        val decoded = BgEngineJson.decode(trimmed) as? Map<String, Any?> ?: continue
                        val id = (decoded["id"] as? Number)?.toLong() ?: continue
                        pending.remove(id)?.complete(decoded)
                    } catch (ex: Throwable) {
                        log?.warn("bg-engine 响应解析失败：${ex.message}")
                    }
                }
            } catch (ex: java.io.IOException) {
                if (process === proc) log?.warn("bg-engine 读取中断：${ex.message}")
            } finally {
                synchronized(lifecycleLock) {
                    if (process === proc) {
                        val exit = runCatching { proc.exitValue().toString() }.getOrDefault("通道已断开")
                        log?.warn("bg-engine 已断开，pid=${proc.pid()}，退出状态=$exit")
                        closeCurrent()
                    }
                }
            }
        }, "bg-engine-stdout")
        thread.isDaemon = true
        thread.start()
    }

    private fun startStderrThread(reader: BufferedReader, log: PluginLog?) {
        val thread = Thread({
            try {
                while (true) {
                    val line = reader.readLine() ?: break
                    if (line.isNotBlank()) log?.warn(line)
                }
            } catch (_: Throwable) {
                // 进程关闭时忽略读取中断。
            }
        }, "bg-engine-stderr")
        thread.isDaemon = true
        thread.start()
    }

    private fun failPending(message: String) {
        val iterator = pending.entries.iterator()
        while (iterator.hasNext()) {
            val entry = iterator.next()
            iterator.remove()
            entry.value.complete(mapOf("ok" to false, "error" to message))
        }
    }

    fun close() = synchronized(lifecycleLock) {
        closed = true
        closeCurrent()
    }

    private fun closeCurrent() {
        val oldWriter = writer
        val oldProc = process
        writer = null
        process = null
        warmedUp = false
        failPending("bg-engine 进程已退出")
        if (oldWriter != null) {
            try {
                oldWriter.write("{\"id\":0,\"method\":\"shutdown\"}")
                oldWriter.newLine()
                oldWriter.flush()
                oldWriter.close()
            } catch (_: Throwable) {
                // 忽略退出时写入异常。
            }
        }
        if (oldProc != null && oldProc.isAlive) {
            try {
                if (!oldProc.waitFor(500, TimeUnit.MILLISECONDS)) {
                    oldProc.destroyForcibly()
                }
            } catch (_: Throwable) {
                oldProc.destroyForcibly()
            }
        }
    }

    internal companion object {
        private const val SCRIPT_RELATIVE = "bg-engine/brain-bridge-daemon.cjs"

        /** 只使用宿主指定目录下的本地引擎，目录不全时不启动子进程。 */
        fun bundledAt(root: Path): BgEngineProcessClient? {
            val node = root.resolve("tools/node.exe")
            val script = root.resolve(SCRIPT_RELATIVE)
            val engine = script.parent
            val required = listOf(
                node, script, engine.resolve("snapshot-projector.cjs"),
                engine.resolve("advisor-core/core-v5/engine-v5.js"),
                engine.resolve("advisor-core/data/card-catalog.json"),
                engine.resolve("node_modules/@firestone-hs/simulate-bgs-battle/package.json"),
            )
            if (required.any { !Files.isRegularFile(it) }) return null
            return BgEngineProcessClient(script, node.toString())
        }

        fun plannerAt(directory: Path): BgEngineProcessClient? {
            val node = directory.resolve("node.exe")
            val script = directory.resolve("plan.cjs")
            if (!Files.isRegularFile(node) || !Files.isRegularFile(script)) return null
            return BgEngineProcessClient(script, node.toString())
        }

        val shared: BgEngineProcessClient by lazy {
            BgEngineProcessClient(resolveScriptPath(), resolveNodeBinary()).also { client ->
                Runtime.getRuntime().addShutdownHook(Thread({
                    synchronized(client.lifecycleLock) {
                        client.closeCurrent()
                    }
                }, "bg-engine-shutdown"))
            }
        }

        private fun resolveNodeBinary(): String {
            val bundled = Path.of("tools", "node.exe").toAbsolutePath()
            if (Files.isRegularFile(bundled)) return bundled.toString()
            System.getProperty("hs.bg.node.binary")?.takeIf { it.isNotBlank() }?.let { return it }
            System.getenv("HS_BG_NODE_BINARY")?.takeIf { it.isNotBlank() }?.let { return it }
            val defaultPath = Path.of("C:\\Program Files\\nodejs\\node.exe")
            return if (Files.isRegularFile(defaultPath)) defaultPath.toString() else "node"
        }

        private fun resolveScriptPath(): Path? {
            val bundled = Path.of(SCRIPT_RELATIVE).toAbsolutePath()
            if (Files.isRegularFile(bundled)) return bundled
            System.getProperty("hs.bg.engine.script")?.takeIf { it.isNotBlank() }?.let {
                val p = Path.of(it)
                if (Files.isRegularFile(p)) return p
            }
            System.getenv("HS_BG_ENGINE_SCRIPT")?.takeIf { it.isNotBlank() }?.let {
                val p = Path.of(it)
                if (Files.isRegularFile(p)) return p
            }
            val candidates = mutableListOf<Path>()
            candidates.add(Path.of(SCRIPT_RELATIVE))
            candidates.add(Path.of("").toAbsolutePath().resolve(SCRIPT_RELATIVE))
            try {
                val location = BgEngineProcessClient::class.java.protectionDomain?.codeSource?.location
                if (location != null) {
                    var dir: Path? = Path.of(location.toURI()).toAbsolutePath().normalize()
                    repeat(6) {
                        val current = dir ?: return@repeat
                        candidates.add(current.resolve(SCRIPT_RELATIVE))
                        dir = current.parent
                    }
                }
            } catch (_: Throwable) {
                // 忽略 URI 解析异常。
            }
            return candidates.firstOrNull { Files.isRegularFile(it) }?.normalize()
        }
    }
}
