package org.bgadvisor.desktop;

import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.function.Consumer;

/** 由窗口主动开启。仅监听本机地址，单次连接后停止监听。 */
final class LocalSession implements AutoCloseable {
    private final String strategy;
    private final Consumer<String> log;
    private final ServerSocket listener;
    private final String token;
    private volatile Socket peer;
    private volatile boolean closed;

    LocalSession(String strategy, Consumer<String> log) throws IOException {
        this.strategy = strategy;
        this.log = log;
        byte[] bytes = new byte[24];
        new SecureRandom().nextBytes(bytes);
        token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        listener = new ServerSocket();
        listener.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0), 1);
    }

    String address() {
        return "127.0.0.1:" + listener.getLocalPort();
    }

    String connection() {
        return "{\"address\":\"" + address() + "\",\"token\":\"" + token + "\"}";
    }

    void serve() throws Exception {
        try (Socket socket = listener.accept()) {
            peer = socket;
            listener.close();
            if (closed) return;
            socket.setSoTimeout(30_000);
            socket.setTcpNoDelay(true);
            Wire.serve(socket.getInputStream(), socket.getOutputStream(), strategy, log, token);
        } catch (IOException ex) {
            if (!closed) throw ex;
        }
    }

    @Override
    public void close() throws IOException {
        closed = true;
        listener.close();
        Socket active = peer;
        if (active != null) active.close();
    }
}
