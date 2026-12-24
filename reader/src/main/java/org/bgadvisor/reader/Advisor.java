package org.bgadvisor.reader;

import java.awt.*;
import java.awt.event.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.util.Objects;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicLong;
import javax.swing.*;
import javax.swing.border.EmptyBorder;

/** 只读的战棋状态与建议窗口。 */
public final class Advisor {
    private static final Color NAVY = new Color(19,36,49), TEAL = new Color(0,103,92), PAPER = new Color(244,247,246);
    private static final String TITLE = "酒馆战棋助手";
    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("HH:mm:ss");
    private final JFrame window = new JFrame(TITLE);
    private final JLabel status = new JLabel();
    private final JTextArea summary = new JTextArea();
    private final JLabel foot = new JLabel("  ");
    private final AtomicLong generation = new AtomicLong();
    private final ScheduledExecutorService io = Executors.newSingleThreadScheduledExecutor(daemon("reader"));
    private ScheduledFuture<?> following;
    private LiveFeed live;
    private MemoryFeed memory;

    private static ThreadFactory daemon(String name) {
        return job -> { Thread t = new Thread(job, name); t.setDaemon(true); return t; };
    }

    private static Font font(int size, int weight) {
        Font f = new Font("Microsoft YaHei UI", weight, size);
        return f.canDisplay('酒') ? f : new Font(Font.DIALOG, weight, size);
    }

    static AdviceSession read(BufferedReader in) throws IOException {
        var game = new AdviceSession();
        for (String line; (line = in.readLine()) != null; ) game.accept(line);
        game.publishStableOptions();
        return game;
    }

    static String demo() throws IOException {
        try (var r = new BufferedReader(new InputStreamReader(
                Objects.requireNonNull(Advisor.class.getResourceAsStream("/demo.txt")), StandardCharsets.UTF_8))) {
            return read(r).summary();
        }
    }

    public static void main(String[] args) throws Exception {
        if (args.length == 1 && "--demo".equals(args[0])) {
            System.out.println(demo());
            return;
        }
        if (args.length == 2 && "--report".equals(args[0])) {
            try (var in = Files.newBufferedReader(Path.of(args[1]))) {
                System.out.println(read(in).summary());
            }
            return;
        }
        SwingUtilities.invokeLater(() -> {
            var ui = new Advisor();
            ui.show();
            if (args.length == 1 && "--stdin".equals(args[0])) ui.followInput();
        });
    }

    private JButton button(String label, Runnable action, boolean primary) {
        JButton b = new JButton(label);
        b.setFont(font(14,Font.BOLD));
        b.setBackground(primary ? TEAL : Color.WHITE);
        b.setForeground(primary ? Color.WHITE : NAVY);
        b.setBorder(new EmptyBorder(10,14,10,14));
        b.setCursor(Cursor.getPredefinedCursor(Cursor.HAND_CURSOR));
        b.addActionListener(event -> action.run());
        return b;
    }

    private void show() {
        window.setDefaultCloseOperation(WindowConstants.EXIT_ON_CLOSE);
        window.setIconImage(new ImageIcon(Objects.requireNonNull(Advisor.class.getResource("/favicon.png"))).getImage());
        window.setMinimumSize(new Dimension(620,430));
        window.setSize(755,515);
        window.setLocationByPlatform(true);
        JPanel root = new JPanel(new BorderLayout());
        root.setBackground(PAPER);
        JPanel top = new JPanel(new BorderLayout(14,0));
        top.setBackground(NAVY);
        top.setBorder(new EmptyBorder(18,24,19,24));
        JLabel name = new JLabel(TITLE);
        name.setFont(font(23, Font.BOLD));
        name.setForeground(Color.WHITE);
        top.add(name, BorderLayout.WEST);
        status.setForeground(new Color(141,229,203));
        status.setFont(font(14,Font.BOLD));
        top.add(status,BorderLayout.EAST);
        root.add(top,BorderLayout.NORTH);
        JPanel content = new JPanel(new BorderLayout(8,14));
        content.setOpaque(false);
        content.setBorder(new EmptyBorder(16,22,15,22));
        JPanel bar = new JPanel(new FlowLayout(FlowLayout.LEFT,6,0));
        bar.setOpaque(false);
        bar.add(button("跟读已有文件",this::choose,true));
        bar.add(button("粘贴记录",this::paste,false));
        bar.add(button("演示局面",() -> load(null),false));
        bar.add(button("停止",this::stop,false));
        JCheckBox pin = new JCheckBox("置顶");
        pin.setOpaque(false);
        pin.setFont(font(14, Font.PLAIN));
        pin.addActionListener(e -> window.setAlwaysOnTop(pin.isSelected()));
        bar.add(pin);
        content.add(bar,BorderLayout.NORTH);
        summary.setFont(font(17, Font.PLAIN));
        summary.setMargin(new Insets(20,20,20,20));
        summary.setLineWrap(true);
        summary.setWrapStyleWord(true);
        summary.setForeground(NAVY);
        summary.setEditable(false);
        JScrollPane pane = new JScrollPane(summary);
        pane.setBorder(BorderFactory.createMatteBorder(0,4,0,0,TEAL));
        content.add(pane,BorderLayout.CENTER);
        foot.setFont(font(13,Font.PLAIN));
        foot.setForeground(new Color(75,98,103));
        content.add(foot,BorderLayout.SOUTH);
        root.add(content);
        window.setContentPane(root);
        stop();
        window.setVisible(true);
    }

    private void render(String mode, String body) {
        status.setText(mode);
        summary.setText(body);
        summary.setCaretPosition(0);
        foot.setText("内置基础策略    ·    只读建议    ·    最近更新 " + TIME.format(LocalTime.now()));
    }

    private void post(long id, String mode, String body) {
        SwingUtilities.invokeLater(() -> {
            if (generation.get() == id) render(mode, body);
        });
    }

    private long reset() {
        long id = generation.incrementAndGet();
        if (following != null) following.cancel(false);
        io.execute(() -> {
            if (live != null) try { live.close(); } catch (IOException ignored) {}
            live = null;
            if (memory != null) try { memory.close(); } catch (IOException ignored) {}
            memory = null;
        });
        return id;
    }

    private void stop() {
        reset();
        render("未连接", "先点「演示局面」，查看回合、手牌和目标建议。\n\n"
                + "对局时可选择已有的 Power.log，从本局开头跟读。切换到新文件后请重新选择。也可以粘贴一段完整记录。\n\n"
                + "本窗口不会开启游戏日志、操作游戏或上传数据。");
    }

    private void choose() {
        JFileChooser selector = new JFileChooser();
        selector.setDialogTitle("选择包含本局开头的 Power.log");
        if (selector.showOpenDialog(window) != JFileChooser.APPROVE_OPTION) return;
        Path path = selector.getSelectedFile().toPath();
        long id = reset();
        render("正在打开", "从文件开头还原局面…");
        following = io.scheduleWithFixedDelay(() -> {
            if (generation.get() != id) return;
            try {
                if (live == null) live = new LiveFeed(path);
                var v = live.poll();
                if (v != null) post(id,v.state(),v.detail());
            } catch (IOException | RuntimeException e) {
                SwingUtilities.invokeLater(() -> {
                    if (generation.get() != id) return;
                    reset();
                    render("已停止", "无法读取完整局面，请确认文件可读、属于本局且格式为 UTF-8。");
                });
            }
        },0,350,TimeUnit.MILLISECONDS);
    }

    private void paste() {
        JTextArea text = new JTextArea(13,55);
        text.setFont(font(13,Font.PLAIN));
        if (JOptionPane.showConfirmDialog(window,new JScrollPane(text),"粘贴从本局开始的 Power 记录",
                JOptionPane.OK_CANCEL_OPTION) == JOptionPane.OK_OPTION) load(text.getText());
    }

    private void load(String text) {
        long id = reset();
        render("正在解析","正在还原局面…");
        io.execute(() -> {
            try {
                String result = text == null ? demo() : read(new BufferedReader(new StringReader(text))).summary();
                post(id,text == null ? "演示  ·  合成数据" : "粘贴  ·  单次分析",result);
            } catch (IOException | RuntimeException e) {
                post(id,"无法还原","请使用从本局开头开始的完整记录。");
            }
        });
    }

    private void followInput() {
        long id = reset();
        render("内存通道", "等待标准输入提供的 UTF-8 Power 记录…");
        var pipe = new MemoryFeed.Pipe();
        daemon("power-stdin").newThread(() -> pipe.receive(System.in)).start();
        following = io.scheduleWithFixedDelay(new Runnable() {
            String last;
            boolean draining;
            public void run() {
                if (generation.get() != id) { pipe.close(); return; }
                try {
                    if (memory == null) memory = new MemoryFeed(pipe);
                    String result = memory.poll();
                    boolean done = pipe.drained();
                    if (!Objects.equals(result,last) || draining != done) {
                        post(id,done ? "内存通道  ·  输入结束" : "内存通道  ·  标准输入",result);
                        last = result;
                        draining = done;
                    }
                } catch (IOException | RuntimeException e) {
                    pipe.close();
                    SwingUtilities.invokeLater(() -> {
                        if (generation.get() != id) return;
                        reset();
                        render("内存通道已停止", "输入中断或格式错误，请从本局开头重新提供记录。");
                    });
                }
            }
        },0,75,TimeUnit.MILLISECONDS);
    }
}
