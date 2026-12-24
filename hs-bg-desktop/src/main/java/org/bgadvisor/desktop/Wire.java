package org.bgadvisor.desktop;

import club.xiaojiawei.hs.core.MemoryPowerLogReader;
import club.xiaojiawei.hs.runtime.ActionResult;
import club.xiaojiawei.hs.runtime.DispatchContext;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;

/** 每个连接拥有一条内存流。只交换 SDK 数据，发送结果和外部回执分别记录。 */
final class Wire {
    private static final ObjectMapper JSON = new ObjectMapper()
            .enable(com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .disable(com.fasterxml.jackson.databind.SerializationFeature.FAIL_ON_EMPTY_BEANS);
    private static final int MAX_LINE = 1024 * 1024;
    private final LinkedBlockingQueue<Offer> offers = new LinkedBlockingQueue<>(8);
    private final OutputStream output;
    private final Consumer<String> log;
    private long next = 1;
    private String pending;

    private record Offer(DispatchContext context, CompletableFuture<ActionResult> submission) {
        void complete(ActionResult.StatusEnum status, String detail) {
            submission.complete(DesktopHost.result(context.actionId(), status, detail, null));
        }
    }

    private Wire(OutputStream output, Consumer<String> log) {
        this.output = output;
        this.log = log;
    }

    static void serve(InputStream input, OutputStream output, String strategy, Consumer<String> log,
                      String token) throws Exception {
        var in = new BufferedInputStream(input);
        if (token != null) {
            var hello = read(in);
            if (hello == null || !MessageDigest.isEqual(token.getBytes(StandardCharsets.US_ASCII),
                    hello.path("token").asText().getBytes(StandardCharsets.UTF_8))) {
                throw new IOException("连接码不匹配，已关闭本次会话");
            }
        }
        var wire = new Wire(output, log);
        try (var session = new SessionRunner(DesktopHost.HOME, strategy, wire::offer, log)) {
            log.accept("内存通道已连接，等待开局记录");
            wire.send(JSON.createObjectNode().put("type", "ready").put("strategy", strategy));
            try {
                JsonNode request;
                while ((request = read(in)) != null) {
                    String type = request.path("type").asText();
                    if ("close".equals(type)) {
                        wire.send(JSON.createObjectNode().put("type", "closed"));
                        return;
                    }
                    if ("result".equals(type)) wire.resolve(session, request);
                    else if ("frame".equals(type) || "next".equals(type)) wire.step(session, request, type);
                    else throw new IOException("无法识别的请求类型");
                }
            } finally {
                for (Offer offer : wire.offers) offer.complete(ActionResult.StatusEnum.REJECTED, "会话关闭");
            }
        }
    }

    private CompletableFuture<ActionResult> offer(DispatchContext context) {
        var offer = new Offer(context, new CompletableFuture<>());
        if (!offers.offer(offer)) offer.complete(ActionResult.StatusEnum.REJECTED, "通道积压");
        return offer.submission();
    }

    private void step(SessionRunner session, JsonNode request, String type) throws Exception {
        if ("frame".equals(type)) {
            var seq = request.path("seq");
            if (!seq.isIntegralNumber() || !seq.canConvertToLong() || seq.longValue() != next
                    || !request.path("text").isTextual()) throw new IOException("内存流缺段或重复，请从开局重新连接");
            session.append(request.get("text").textValue().getBytes(StandardCharsets.UTF_8));
            next++;
        }
        boolean allowed = request.path("allow").isBoolean() && request.get("allow").booleanValue();
        boolean ready = request.path("ready").isBoolean() && request.get("ready").booleanValue();
        int wait = Math.min(5000, Math.max(0, request.path("waitMs").asInt(800)));
        long stop = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(wait);
        MemoryPowerLogReader.PollResult result;
        do {
            result = session.poll(allowed, ready);
            var state = session.status();
            if (state.failure() != null) throw new IOException("策略会话异常", state.failure());
            long left = Math.max(0, stop - System.nanoTime());
            var offer = offers.poll(allowed && ready ? Math.min(left, 40_000_000L) : 0, TimeUnit.NANOSECONDS);
            if (offer != null) {
                var ctx = offer.context();
                var veto = session.validateBeforeSend(ctx);
                if (!allowed || !ready || veto.isPresent() || offer.submission().isDone()) {
                    offer.complete(ActionResult.StatusEnum.REJECTED, "授权已变更");
                    break;
                }
                var response = frame(result).put("type", "action").put("id", ctx.actionId())
                        .put("kind", ctx.action().getClass().getSimpleName());
                response.set("action", JSON.valueToTree(ctx.action()));
                try {
                    send(response);
                    pending = ctx.actionId();
                    offer.complete(ActionResult.StatusEnum.SENT, "已交付本地接收端");
                    log.accept("已派发 · " + DesktopHost.actionLabel(ctx));
                } catch (IOException failure) {
                    offer.complete(ActionResult.StatusEnum.UNKNOWN, "连接中断");
                    throw failure;
                }
                return;
            }
            if (!allowed || !ready || pending != null) break;
        } while (System.nanoTime() < stop);
        var status = session.status();
        var live = status.pendingAction();
        if (pending != null && (live == null || !pending.equals(live.actionId()))) pending = null;
        var response = frame(result).put("type", "state").put("phase", status.phase().name());
        if (pending != null) response.put("pending", pending);
        send(response);
    }

    private ObjectNode frame(MemoryPowerLogReader.PollResult result) {
        var snapshot = result.getFrame().getSnapshot();
        return JSON.createObjectNode().put("seq", next - 1).put("caughtUp", result.getCaughtUp())
                .put("sync", snapshot.getSyncStatus().name()).put("turn", snapshot.getTurn())
                .put("epoch", snapshot.getVersion().getEpoch()).put("revision", snapshot.getVersion().getRevision());
    }

    private void resolve(SessionRunner session, JsonNode request) throws Exception {
        String id = request.path("id").asText();
        var status = switch (request.path("status").asText()) {
            case "EXECUTED" -> ActionResult.StatusEnum.EXECUTED;
            case "REJECTED" -> ActionResult.StatusEnum.REJECTED;
            case "UNKNOWN" -> ActionResult.StatusEnum.UNKNOWN;
            case "TIMED_OUT" -> ActionResult.StatusEnum.TIMED_OUT;
            default -> null;
        };
        boolean accepted = false;
        if (status != null && id.equals(pending)) {
            var value = request.path("submittedTargetCount");
            Integer targets = value.isIntegralNumber() && value.canConvertToInt() && value.intValue() >= 0
                    ? value.intValue() : null;
            var receipt = DesktopHost.result(id, status, "本地接收端回执", targets);
            accepted = session.resolve(receipt).toCompletableFuture().get(5, TimeUnit.SECONDS);
            if (accepted) {
                pending = null;
                log.accept("收到回执 · " + status);
            }
        }
        send(JSON.createObjectNode().put("type", "receipt").put("accepted", accepted));
    }

    private static JsonNode read(BufferedInputStream in) throws IOException {
        var bytes = new ByteArrayOutputStream(2048);
        int b;
        while ((b = in.read()) != -1 && b != '\n') {
            if (bytes.size() >= MAX_LINE) throw new IOException("单条消息超过 1 MiB");
            bytes.write(b);
        }
        if (b == -1 && bytes.size() == 0) return null;
        if (b == -1) throw new IOException("收到不完整的消息");
        try {
            var value = JSON.readTree(bytes.toByteArray());
            if (value != null && value.isObject()) return value;
        } catch (IOException ignored) {
            // 不把未解析的输入、连接码或对局原文写入诊断。
        }
        throw new IOException("需要一行完整的 JSON 对象");
    }

    private void send(ObjectNode message) throws IOException {
        output.write(JSON.writeValueAsBytes(message));
        output.write('\n');
        output.flush();
    }
}
