package org.bgadvisor.desktop;

import javax.swing.*;
import javax.swing.border.EmptyBorder;
import java.awt.*;
import java.awt.datatransfer.StringSelection;
import java.awt.event.WindowAdapter;
import java.awt.event.WindowEvent;
import java.nio.file.Path;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;

/** 桌面窗口。只在事件线程更新控件，策略、通道、自检均在单独的线程运行。 */
final class HostWindow {
    private static final Color INK = new Color(0x142D30);
    private static final Color ACCENT = new Color(0x086456);
    private static final Color PAPER = new Color(0xF2F5F2);
    private static final Color MUTED = new Color(0x526765);
    private static final Color MINT = new Color(0xA8E6C1);
    private static final DateTimeFormatter CLOCK = DateTimeFormatter.ofPattern("HH:mm:ss");
    private final JFrame frame = new JFrame("酒馆战棋助手");
    private final JComboBox<String> strategy = new JComboBox<>(new String[]{"Core v5  /  公开招募搜索", "本地策略"});
    private final JLabel engine = label("随包策略", 14, MUTED, false);
    private final JLabel phase = label("●  待机", 15, MINT, true);
    private final JLabel channel = label("本机通道未开启", 14, MUTED, false);
    private final JTextArea events = new JTextArea();
    private final JButton connect = button("开启本机会话", true);
    private final JButton copy = button("复制连接信息", false);
    private final JButton check = button("运行自检", false);
    private final JButton folder = button("选择引擎目录", false);
    private final JButton reset = button("使用内置搜索", false);
    private LocalSession active;
    private boolean busy;
    private boolean closing;

    HostWindow(String initial) {
        frame.setDefaultCloseOperation(WindowConstants.DO_NOTHING_ON_CLOSE);
        frame.setMinimumSize(new Dimension(780, 530));
        frame.setSize(860, 600);
        frame.setLocationRelativeTo(null);
        var panel = new JPanel(new BorderLayout());
        panel.setBackground(PAPER);
        var header = row(INK, 22, 30);
        header.add(label("酒馆战棋助手", 25, Color.WHITE, true), BorderLayout.WEST);
        header.add(phase, BorderLayout.EAST);
        panel.add(header, BorderLayout.NORTH);
        var body = row(PAPER, 22, 30);
        var settings = row(Color.WHITE, 16, 18);
        var controls = flow(Color.WHITE, 12);
        controls.add(label("战棋策略", 15, INK, true));
        strategy.setFont(font(14, false));
        strategy.setBackground(Color.WHITE);
        strategy.setSelectedIndex(DesktopHost.LOCAL.equals(initial) ? 1 : 0);
        strategy.setPreferredSize(new Dimension(234, 36));
        controls.add(strategy);
        controls.add(folder);
        controls.add(reset);
        settings.add(controls, BorderLayout.NORTH);
        settings.add(engine, BorderLayout.SOUTH);
        body.add(settings, BorderLayout.NORTH);
        var center = row(PAPER, 1, 0);
        var actions = flow(PAPER, 10);
        actions.add(connect);
        actions.add(copy);
        actions.add(check);
        actions.add(channel);
        center.add(actions, BorderLayout.NORTH);
        var journal = row(Color.WHITE, 16, 20);
        journal.add(label("会话记录", 16, INK, true), BorderLayout.NORTH);
        events.setFont(font(14, false));
        events.setEditable(false);
        events.setLineWrap(true);
        events.setWrapStyleWord(true);
        events.setForeground(INK);
        events.setBackground(Color.WHITE);
        var scroll = new JScrollPane(events);
        scroll.setBorder(null);
        journal.add(scroll, BorderLayout.CENTER);
        center.add(journal, BorderLayout.CENTER);
        body.add(center, BorderLayout.CENTER);
        body.add(label("宿主接收外部提供的内存流并返回策略动作。程序不会读取游戏进程或控制鼠标。", 13,
                MUTED, false), BorderLayout.SOUTH);
        panel.add(body, BorderLayout.CENTER);
        frame.setContentPane(panel);
        strategy.addActionListener(e -> refresh());
        folder.addActionListener(e -> chooseFolder());
        reset.addActionListener(e -> {
            System.clearProperty("hs.bg.engine.home");
            refresh();
        });
        check.addActionListener(e -> start(true));
        connect.addActionListener(e -> {
            if (active == null) start(false);
            else stop();
        });
        copy.addActionListener(e -> {
            if (active == null) return;
            try {
                Toolkit.getDefaultToolkit().getSystemClipboard().setContents(new StringSelection(active.connection()), null);
                append("已复制一次性连接信息，请仅交给可信的本机接收端");
            } catch (IllegalStateException failure) {
                append("剪贴板正忙，请重试");
            }
        });
        frame.addWindowListener(new WindowAdapter() {
            @Override public void windowClosing(WindowEvent event) {
                closing = true;
                if (busy) stop();
                else frame.dispose();
            }
        });
        refresh();
        append("宿主就绪。首次使用可运行自检，核对策略加载、强固目标和动作回执。");
        append("开启会话后，将连接信息交给提供对局数据的本机程序。关闭会话即失效。");
    }

    void show() {
        frame.setVisible(true);
    }

    private void chooseFolder() {
        var dialog = new JFileChooser();
        dialog.setFileSelectionMode(JFileChooser.DIRECTORIES_ONLY);
        dialog.setDialogTitle("选择已有的可信引擎目录");
        if (dialog.showOpenDialog(frame) != JFileChooser.APPROVE_OPTION) return;
        int answer = JOptionPane.showConfirmDialog(frame, "使用该目录内的 Node 程序和决策脚本？仅选择可信资源。",
                "使用本地引擎", JOptionPane.OK_CANCEL_OPTION);
        if (answer != JOptionPane.OK_OPTION) return;
        try {
            Path home = DesktopHost.selectEngine(dialog.getSelectedFile().toPath());
            strategy.setSelectedIndex(0);
            refresh();
            append("已选择 " + home.getFileName() + "。运行自检可核对完整引擎回执。");
        } catch (Exception failure) {
            append(DesktopHost.describe(failure));
        }
    }

    private void refresh() {
        boolean core = strategy.getSelectedIndex() == 0;
        String path = System.getProperty("hs.bg.engine.home");
        strategy.setEnabled(!busy);
        folder.setEnabled(!busy && core);
        reset.setEnabled(!busy && core && path != null);
        String name = path == null ? "公开招募搜索与本地策略，已包含运行时" : "已选引擎目录  ·  " + Path.of(path).getFileName();
        engine.setText(core ? name : "使用宿主本地规则，无需启动外部引擎");
        engine.setToolTipText(core ? path : null);
        check.setEnabled(!busy);
        copy.setEnabled(active != null && !closing);
        connect.setEnabled(!busy || active != null);
        connect.setText(active == null ? "开启本机会话" : "关闭会话");
    }

    private void start(boolean diagnostic) {
        if (busy) return;
        boolean core = strategy.getSelectedIndex() == 0;
        String id = core ? DesktopHost.CORE : DesktopHost.LOCAL;
        busy = true;
        phase.setText(diagnostic ? "●  正在自检" : "●  正在启动");
        refresh();
        Thread.ofPlatform().name("desktop-session").start(() -> {
            try {
                if (diagnostic) DesktopHost.selfCheck(id, this::append);
                else try (var session = new LocalSession(id, this::append)) {
                    SwingUtilities.invokeLater(() -> {
                        active = session;
                        if (closing) {
                            stop();
                            return;
                        }
                        channel.setText(session.address());
                        phase.setText("●  等待连接");
                        refresh();
                    });
                    session.serve();
                }
                finish(diagnostic ? "自检通过" : "会话已关闭", null);
            } catch (Exception | LinkageError failure) {
                finish(diagnostic ? "自检未通过" : "连接已关闭", DesktopHost.describe(failure));
            }
        });
    }

    private void finish(String status, String error) {
        SwingUtilities.invokeLater(() -> {
            busy = false;
            active = null;
            phase.setText("●  " + status);
            channel.setText("本机通道未开启");
            if (error != null) append(error);
            refresh();
            if (closing) frame.dispose();
        });
    }

    private void stop() {
        phase.setText("●  正在关闭");
        if (active != null) {
            try {
                active.close();
            } catch (Exception failure) {
                append(DesktopHost.describe(failure));
            }
            copy.setEnabled(false);
            connect.setEnabled(false);
        }
    }

    private void append(String text) {
        if (text.startsWith("[DEBUG]") || text.startsWith("[TRACE]")) return;
        SwingUtilities.invokeLater(() -> {
            if (text.startsWith("内存通道已连接")) {
                phase.setText("●  已连接");
                copy.setEnabled(false);
            }
            events.append(CLOCK.format(LocalTime.now()) + "     " + text + "\n");
            if (events.getLineCount() > 400) {
                try {
                    events.replaceRange("", 0, events.getLineStartOffset(55));
                } catch (javax.swing.text.BadLocationException ignored) {
                    events.setText("");
                }
            }
            events.setCaretPosition(events.getDocument().getLength());
        });
    }

    private static Font font(int size, boolean bold) {
        return new Font("Microsoft YaHei UI", bold ? Font.BOLD : Font.PLAIN, size);
    }

    private static JLabel label(String text, int size, Color color, boolean bold) {
        var label = new JLabel(text);
        label.setFont(font(size, bold));
        label.setForeground(color);
        return label;
    }

    private static JButton button(String text, boolean primary) {
        var button = new JButton(text);
        button.setFont(font(14, true));
        button.setBackground(primary ? ACCENT : new Color(0xDCE9E3));
        button.setForeground(primary ? Color.WHITE : INK);
        button.setBorder(new EmptyBorder(10, 16, 10, 16));
        button.setFocusPainted(false);
        button.setCursor(Cursor.getPredefinedCursor(Cursor.HAND_CURSOR));
        return button;
    }

    private static JPanel row(Color color, int v, int h) {
        var component = new JPanel(new BorderLayout(0, 13));
        component.setBackground(color);
        component.setBorder(new EmptyBorder(v, h, v, h));
        return component;
    }

    private static JPanel flow(Color color, int gap) {
        var component = new JPanel(new FlowLayout(FlowLayout.LEFT, gap, 0));
        component.setBackground(color);
        return component;
    }
}
