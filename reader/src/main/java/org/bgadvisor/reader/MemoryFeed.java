package org.bgadvisor.reader;

import club.xiaojiawei.hs.core.ChannelSource;
import club.xiaojiawei.hs.core.MemoryPowerLogReader;
import java.io.IOException;
import java.io.InputStream;
import java.util.Arrays;
import java.util.Objects;

/** 使用宿主提供的内存通道。字节解码、断流恢复和选项结算由共享读取器处理。 */
public final class MemoryFeed implements AutoCloseable {
    private final MemoryPowerLogReader reader;
    private final AdviceSession decisions;
    private String current = "等待对局开头。";
    private Object version;
    private boolean ready;

    public MemoryFeed(ChannelSource source) {
        reader = new MemoryPowerLogReader(Objects.requireNonNull(source), "public-memory");
        decisions = new AdviceSession();
    }

    /** 每次只处理有限字节。落后、丢包、身份不完整或断开时，不返回旧局面的动作。 */
    public synchronized String poll() throws IOException {
        var result = reader.poll(8192, 256 * 1024);
        var frame = result.getFrame();
        if (!result.getCaughtUp() || result.getHistoryBoundaryMissing()) {
            version = null;
            current = switch (result.getSourceStatus()) {
                case UNAVAILABLE -> "数据源已断开。";
                case WAITING_FOR_LINE -> "正在等待完整记录。";
                case CATCHING_UP -> "正在追平内存记录。";
                default -> "等待本局完整开局。";
            };
        } else if (result.getLinesRead() > 0 || !frame.getEvents().isEmpty()
                || !frame.getSnapshot().getVersion().equals(version) || ready != frame.decisionReady()) {
            version = frame.getSnapshot().getVersion();
            ready = frame.decisionReady();
            current = decisions.fromMemory(frame, result.getLogIdentity());
        }
        return current;
    }

    @Override public synchronized void close() throws IOException {
        reader.close();
    }

    /** 标准输入的有界缓冲区。缓冲区满时生产者等待，禁止覆盖未读取的字节。 */
    static final class Pipe implements ChannelSource {
        private final Identity identity = new Identity("stdin", 0);
        private final byte[] bytes = new byte[512 * 1024];
        private long oldest;
        private long written;
        private boolean ended;
        private boolean closed;
        private IOException failure;

        synchronized void put(byte[] block, int count) throws InterruptedException {
            Objects.checkFromIndexSize(0, count, block.length);
            if (count > bytes.length) throw new IllegalArgumentException("输入块过长");
            while (!closed && written - oldest + count > bytes.length) wait();
            if (closed) return;
            int start = (int)(written % bytes.length);
            int prefix = Math.min(count, bytes.length - start);
            System.arraycopy(block, 0, bytes, start, prefix);
            System.arraycopy(block, prefix, bytes, 0, count - prefix);
            written += count;
        }

        void receive(InputStream in) {
            try {
                byte[] block = new byte[32 * 1024];
                while (!closed()) {
                    int size = in.read(block);
                    if (size < 0) break;
                    put(block, size);
                }
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
            } catch (IOException ex) {
                synchronized (this) { failure = ex; }
            } finally {
                synchronized (this) { ended = true; }
            }
        }

        synchronized boolean closed() { return closed; }
        synchronized boolean drained() { return ended && oldest == written; }

        @Override public synchronized Chunk read(Cursor expected, int maxBytes) throws IOException {
            if (failure != null) throw failure;
            if (closed) return new Chunk(StatusEnum.UNAVAILABLE, null, 0, 0, 0, new byte[0]);
            if (expected != null && !identity.equals(expected.getIdentity()))
                return new Chunk(StatusEnum.REPLACED, identity, oldest, written, oldest, new byte[0]);
            long from = expected == null ? oldest : expected.getNextByteSequence();
            if (from < oldest) return new Chunk(StatusEnum.OVERRUN, identity, oldest, written, oldest, new byte[0]);
            if (from > written || maxBytes < 0) throw new IOException("无效的内存日志位置");
            int n = (int)Math.min(maxBytes, written - from);
            byte[] payload = new byte[n];
            int start = (int)(from % bytes.length);
            int prefix = Math.min(n, bytes.length - start);
            System.arraycopy(bytes, start, payload, 0, prefix);
            System.arraycopy(bytes, 0, payload, prefix, n - prefix);
            oldest = from + n;
            notifyAll();
            return new Chunk(n == 0 ? StatusEnum.EMPTY : StatusEnum.DATA, identity, from, written, from, payload);
        }

        @Override public synchronized void close() {
            closed = true;
            Arrays.fill(bytes, (byte)0);
            notifyAll();
        }
    }
}
