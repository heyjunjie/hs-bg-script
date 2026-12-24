package org.bgadvisor.desktop;

import club.xiaojiawei.hs.core.ChannelSource;

import java.io.IOException;
import java.util.UUID;

/** 一个会话独占的内存环形流。游标始终使用绝对字节位置，覆盖后由读取器重新同步。 */
final class StreamSource implements ChannelSource {
    private static final byte[] EMPTY = new byte[0];
    private final Identity identity = new Identity(UUID.randomUUID().toString(), 0);
    private byte[] ring;
    private long written;

    StreamSource() {
        this(8 * 1024 * 1024);
    }

    StreamSource(int capacity) {
        if (capacity <= 0) throw new IllegalArgumentException("通道容量必须大于零");
        ring = new byte[capacity];
    }

    synchronized void append(byte[] bytes) throws IOException {
        if (ring == EMPTY) throw new IOException("内存通道已关闭");
        int size = Math.min(bytes.length, ring.length);
        long end = Math.addExact(written, bytes.length);
        int start = (int) ((end - size) % ring.length);
        int first = Math.min(size, ring.length - start);
        System.arraycopy(bytes, bytes.length - size, ring, start, first);
        System.arraycopy(bytes, bytes.length - size + first, ring, 0, size - first);
        written = end;
    }

    @Override
    public synchronized Chunk read(Cursor expected, int maxBytes) throws IOException {
        if (maxBytes < 0) throw new IllegalArgumentException("读取长度不能为负");
        if (ring == EMPTY) return new Chunk(StatusEnum.UNAVAILABLE, null, 0, 0, 0, EMPTY);
        long oldest = Math.max(0, written - ring.length);
        if (expected != null && !identity.equals(expected.identity())) {
            return new Chunk(StatusEnum.REPLACED, identity, oldest, written, oldest, EMPTY);
        }
        long from = expected == null ? oldest : expected.nextByteSequence();
        if (from < oldest) return new Chunk(StatusEnum.OVERRUN, identity, oldest, written, oldest, EMPTY);
        if (from > written) throw new IOException("读取位置超出写入位置");
        int size = (int) Math.min(maxBytes, written - from);
        if (size == 0) return new Chunk(StatusEnum.EMPTY, identity, oldest, written, from, EMPTY);

        byte[] result = new byte[size];
        int start = (int) (from % ring.length);
        int first = Math.min(size, ring.length - start);
        System.arraycopy(ring, start, result, 0, first);
        System.arraycopy(ring, 0, result, first, size - first);
        return new Chunk(StatusEnum.DATA, identity, oldest, written, from, result);
    }

    @Override
    public synchronized void close() {
        ring = EMPTY;
    }
}
