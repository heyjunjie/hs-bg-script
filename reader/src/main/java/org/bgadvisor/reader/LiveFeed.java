package org.bgadvisor.reader;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.Objects;
import java.util.concurrent.TimeUnit;

/** 只跟随用户选定的一个文件。完整行才交给解析器，文件被替换或清空时重置本局。 */
final class LiveFeed implements AutoCloseable {
    private final Path path;
    private FileChannel channel;
    private Object key;
    private AdviceSession session;
    private final ByteArrayOutputStream partial = new ByteArrayOutputStream();
    private final ByteBuffer buffer = ByteBuffer.allocate(64 * 1024);
    private long changedAt, lines;
    private boolean pending;

    record View(String state, String detail) {}

    LiveFeed(Path path) { this.path = path; }

    View poll() throws IOException {
        var info = Files.readAttributes(path, BasicFileAttributes.class);
        if (!info.isRegularFile()) throw new IOException("需要普通文件");
        Object nextKey = info.fileKey() != null ? info.fileKey() : info.creationTime();
        if (channel == null || !Objects.equals(key, nextKey) || info.size() < channel.position()) {
            close();
            channel = FileChannel.open(path, StandardOpenOption.READ);
            key = nextKey;
            session = new AdviceSession();
            lines = 0;
            partial.reset();
            pending = true;
            changedAt = System.nanoTime();
        }
        long start = channel.position();
        long end = Math.min(info.size(), start + 2L * 1024 * 1024);
        while (channel.position() < end) {
            buffer.clear();
            buffer.limit((int)Math.min(buffer.capacity(), end - channel.position()));
            if (channel.read(buffer) <= 0) break;
            buffer.flip();
            while (buffer.hasRemaining()) {
                byte b = buffer.get();
                if (b == '\n') {
                    String row = partial.toString(StandardCharsets.UTF_8);
                    if (lines == 0) row = row.replaceFirst("^\uFEFF", "");
                    if (!row.isBlank()) session.accept(row);
                    lines++;
                    partial.reset();
                } else if (b != '\r') {
                    if (partial.size() >= 1024 * 1024) throw new IOException("输入行过长");
                    partial.write(b);
                }
            }
        }
        if (start != channel.position()) {
            changedAt = System.nanoTime();
            pending = true;
        }
        if (channel.position() < channel.size()) return new View("正在追平记录", "已解析 " + lines + " 行，追平后显示当前局面。");
        if (!pending) return null;
        if (partial.size() != 0) return new View("等待行尾", "已收到部分新数据，暂不建议操作。");
        if (TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - changedAt) < 300) {
            return new View("同步中", "已读取 " + lines + " 行，正在等待完整选项。");
        }
        session.publishStableOptions();
        pending = false;
        return new View("跟读中  ·  " + lines + " 行", session.summary());
    }

    @Override public void close() throws IOException {
        if (channel != null) { channel.close(); channel = null; }
    }
}
