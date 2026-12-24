package org.bgadvisor.reader;

import java.awt.*;
import java.util.List;
import java.util.Objects;
import java.util.concurrent.*;
import java.util.function.Consumer;
import javax.swing.*;
import javax.swing.border.EmptyBorder;
import javax.swing.table.DefaultTableModel;

/** 独立的八人自动招募训练窗口。模拟线程只发布已完成结算的动作。 */
public final class TrainingWindow extends JPanel {
    private static final Color INK = new Color(29,38,52), MUTED = new Color(86,99,114),
            GREEN = new Color(0,101,88), LIGHT = new Color(241,245,244), MINT = new Color(171,240,214);
    private static final String TITLE = "酒馆战棋助手 · 自动招募模拟";
    private static final String[] SPEED = {"慢速","常速","快速","即时"};
    private static final int[] DELAY = {1800,900,300,10};
    private final JLabel state = label("准备中",15,MINT);
    private final JLabel round = label("第 1 轮",22,INK);
    private final JLabel stats = label("",16,GREEN);
    private final JLabel detail = label("正在分配共享卡池…",17,INK);
    private final JLabel count = label("",13,MUTED);
    private final JPanel board = panel(new GridLayout(1,7,7,0),LIGHT);
    private final DefaultTableModel log = new DefaultTableModel(new String[]{"轮次","结算记录","来源","剩余金币"},0) {
        @Override public boolean isCellEditable(int row, int column) { return false; }
    };
    private final JTable history = new JTable(log);
    private final JSpinner seed = new JSpinner(new SpinnerNumberModel(42,0,999999999,1));
    private final JComboBox<String> policy = new JComboBox<>(new String[]{"多步搜索 + 内置策略","仅内置策略"});
    private final JComboBox<String> speed = new JComboBox<>(SPEED);
    private final JButton pause = button("暂停",true), step = button("下一步",false);
    private final javax.swing.Timer pace = new javax.swing.Timer(900, e -> advance());
    private final ExecutorService worker = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "tavern-simulator");
        t.setDaemon(true);
        return t;
    });
    private final BlockingQueue<Tick> pending = new ArrayBlockingQueue<>(1);
    private Future<?> task;
    private long generation;
    private int battles, wins, draws, searches;
    private boolean paused, finished;
    private record Tick(long generation,TavernSimulator.Event event,String policy,String end) {}

    private static Font font(int size, boolean bold) {
        int style = bold ? Font.BOLD : Font.PLAIN;
        Font f = new Font("Microsoft YaHei UI",style,size);
        return f.canDisplay('酒') ? f : new Font(Font.DIALOG,style,size);
    }
    private static JPanel panel(LayoutManager layout,Color color) {
        var p=new JPanel(layout);
        p.setBackground(color);
        return p;
    }
    private static JLabel label(String text,int size,Color color) {
        var l=new JLabel(text);
        l.setFont(font(size,size>=16));
        l.setForeground(color);
        return l;
    }
    private static JButton button(String text,boolean primary) {
        var b=new JButton(text);
        b.setBackground(primary?GREEN:Color.WHITE);
        b.setForeground(primary?Color.WHITE:INK);
        b.setFont(font(14,true));
        b.setCursor(Cursor.getPredefinedCursor(Cursor.HAND_CURSOR));
        b.setBorder(new EmptyBorder(9,15,9,15));
        return b;
    }

    TrainingWindow() {
        super(new BorderLayout());
        setBackground(LIGHT);
        var header=panel(new BorderLayout(16,0),INK);
        header.setBorder(new EmptyBorder(17,24,18,24));
        var title=label("自动招募模拟",23,Color.WHITE);
        title.setIcon(new ImageIcon(new ImageIcon(Objects.requireNonNull(
                getClass().getResource("/favicon.png"))).getImage().getScaledInstance(36,36,Image.SCALE_SMOOTH)));
        title.setIconTextGap(12);
        header.add(title,BorderLayout.WEST);
        header.add(state,BorderLayout.EAST);
        add(header,BorderLayout.NORTH);
        var content=panel(new BorderLayout(0,12),LIGHT);
        content.setBorder(new EmptyBorder(14,22,12,22));
        var info=panel(new BorderLayout(0,12),LIGHT);
        var top=panel(new BorderLayout(),LIGHT);
        top.add(round,BorderLayout.WEST);
        top.add(stats,BorderLayout.EAST);
        info.add(top,BorderLayout.NORTH);
        board.setPreferredSize(new Dimension(720,80));
        slots(List.of());
        info.add(board,BorderLayout.CENTER);
        info.add(detail,BorderLayout.SOUTH);
        content.add(info,BorderLayout.NORTH);
        history.setRowHeight(32);
        history.setFont(font(14,false));
        history.setShowVerticalLines(false);
        history.setGridColor(LIGHT);
        history.setForeground(INK);
        history.setSelectionBackground(new Color(218,243,232));
        history.setSelectionForeground(GREEN);
        history.setFillsViewportHeight(true);
        history.getTableHeader().setReorderingAllowed(false);
        history.getTableHeader().setFont(font(13,true));
        history.getTableHeader().setPreferredSize(new Dimension(800,32));
        int[] widths={66,420,220,85};
        for(int i=0;i<widths.length;i++) history.getColumnModel().getColumn(i).setPreferredWidth(widths[i]);
        var scroll=new JScrollPane(history);
        scroll.setColumnHeaderView(history.getTableHeader());
        scroll.setBorder(BorderFactory.createEmptyBorder());
        content.add(scroll,BorderLayout.CENTER);
        var footer=panel(new BorderLayout(0,9),LIGHT);
        var row=panel(new BorderLayout(),LIGHT);
        row.add(label("八人共享卡池   /   1 号位   /   无技能训练随从",13,MUTED),BorderLayout.WEST);
        row.add(count,BorderLayout.EAST);
        footer.add(row,BorderLayout.NORTH);
        var controls=panel(new BorderLayout(),LIGHT);
        var left=panel(new FlowLayout(FlowLayout.LEFT,6,0),LIGHT);
        var right=panel(new FlowLayout(FlowLayout.RIGHT,6,0),LIGHT);
        seed.setEditor(new JSpinner.NumberEditor(seed,"0"));
        ((JSpinner.DefaultEditor)seed.getEditor()).getTextField().setColumns(9);
        for(JComponent c:new JComponent[]{seed,policy,speed}) c.setFont(font(14,false));
        left.add(label("种子",14,MUTED));
        left.add(seed);
        left.add(policy);
        var restart=button("重新开局",false);
        left.add(restart);
        speed.setSelectedIndex(1);
        right.add(speed);
        right.add(step);
        right.add(pause);
        controls.add(left,BorderLayout.WEST);
        controls.add(right,BorderLayout.EAST);
        footer.add(controls);
        content.add(footer,BorderLayout.SOUTH);
        add(content);
        restart.addActionListener(e -> start());
        speed.addActionListener(e -> pace.setDelay(DELAY[speed.getSelectedIndex()]));
        pause.addActionListener(e -> {
            if (finished) { start(); return; }
            paused=!paused;
            if(paused) pace.stop(); else pace.start();
            updateControls();
        });
        step.addActionListener(e -> advance());
    }

    private void slots(List<String> units) {
        board.removeAll();
        for(int i=0;i<7;i++){
            boolean used=i<units.size();
            var card=panel(new GridLayout(2,1),used?INK:new Color(226,233,233));
            card.setBorder(new EmptyBorder(8,2,8,2));
            String unit=used?units.get(i):"";
            int split=unit.indexOf('（');
            JLabel name=label(used?(split<0?unit:unit.substring(0,split)):"空位",14,used?Color.WHITE:MUTED);
            JLabel stat=label(used&&split>=0?unit.substring(split+1).replace("）","").replace("/"," / "):
                    Integer.toString(i+1),17,used?MINT:MUTED);
            name.setHorizontalAlignment(SwingConstants.CENTER);
            stat.setHorizontalAlignment(SwingConstants.CENTER);
            card.add(name);
            card.add(stat);
            board.add(card);
        }
        board.revalidate();
        board.repaint();
    }

    private static String run(long seed,boolean search,Consumer<Tick> output,long id) {
        String[] mode={"内置策略"};
        return TavernSimulator.demo(seed,() -> new TrainingStrategy(search,s->mode[0]=s),event->{
            String source=event.type().equals("battle")?"战斗结算":
                    event.text().equals("开始招募")?"回合开始":mode[0];
            output.accept(new Tick(id,event,source,null));
        });
    }

    private void publish(Tick tick) {
        try {pending.put(tick);}
        catch (InterruptedException e) {Thread.currentThread().interrupt(); throw new CancellationException();}
    }

    void start() {
        try {seed.commitEdit();}
        catch (java.text.ParseException ex) {detail.setText("请输入 0 到 999999999 之间的整数种子。");return;}
        long selectedSeed=((Number)seed.getValue()).longValue();
        boolean search=policy.getSelectedIndex()==0;
        if(task!=null) task.cancel(true);
        pending.clear();
        long id=++generation;
        log.setRowCount(0);
        battles=wins=draws=searches=0;
        finished=paused=false;
        round.setText("第 1 轮  /  4");
        stats.setText("");
        slots(List.of());
        detail.setText("正在分配共享卡池…");
        count.setText("");
        updateControls();
        pace.setInitialDelay(80);
        pace.restart();
        task=worker.submit(()->{
            try {
                String outcome=run(selectedSeed,search,this::publish,id);
                publish(new Tick(id,null,"",outcome.substring(outcome.lastIndexOf('\n')+1)));
            } catch(CancellationException ignored) {
                Thread.currentThread().interrupt();
            } catch(RuntimeException ex) {
                publish(new Tick(id,null,"","模拟中断，请检查程序目录是否完整。"));
            }
        });
    }

    private void updateControls() {
        pause.setText(finished?"再跑一局":paused?"继续":"暂停");
        step.setEnabled(paused&&!finished);
        state.setText("离线训练    /    "+(finished?"已停止":paused?"已暂停":"自动进行中"));
    }

    void advance() {
        var t=pending.poll();
        if(t==null || t.generation()!=generation) return;
        if(t.end()!=null) {
            finished=true;
            pace.stop();
            updateControls();
            detail.setText(t.end());
            if(t.end().startsWith("训练完成")) state.setText("离线训练    /    已完成");
            return;
        }
        var v=t.event();
        boolean combat="battle".equals(v.type());
        if (combat) {
            battles++;
            if(v.text().contains("获胜")) wins++;
            if(v.text().contains("平局")) draws++;
        }
        if(t.policy().startsWith("多步搜索")) searches++;
        round.setText("第 "+v.round()+" 轮  /  4");
        stats.setText("生命  "+v.health()+"       酒馆  "+v.tier()+" 星       金币  "+v.gold());
        slots(v.board());
        detail.setText(v.text());
        count.setText(wins+" 胜    "+draws+" 平    "+(battles-wins-draws)+" 负     ·     搜索决策 "+searches+" 次");
        log.addRow(new Object[]{"   "+v.round(),"   "+v.text(),"  "+t.policy(),"   "+v.gold()});
        int i=log.getRowCount()-1;
        history.setRowSelectionInterval(i,i);
        history.scrollRectToVisible(history.getCellRect(i,0,true));
    }

    static void open() {
        var f=new JFrame(TITLE);
        f.setDefaultCloseOperation(WindowConstants.EXIT_ON_CLOSE);
        f.setIconImage(new ImageIcon(Objects.requireNonNull(TrainingWindow.class.getResource("/favicon.png"))).getImage());
        var view=new TrainingWindow();
        f.setContentPane(view);
        f.setMinimumSize(new Dimension(890,590));
        f.setSize(980,690);
        f.setLocationByPlatform(true);
        f.setVisible(true);
        view.start();
    }

    public static void main(String[] args) {
        if (args.length==0) { SwingUtilities.invokeLater(TrainingWindow::open);return; }
        boolean smoke=args[0].equals("--smoke");
        if(!smoke && !args[0].equals("--simulate")) throw new IllegalArgumentException("请使用 --simulate [种子]");
        long seed=args.length>1?Long.parseLong(args[1]):42L;
        int[] counters={0,0};
        String report=run(seed,true,t->{
            if(t.policy().startsWith("多步搜索")) counters[0]++;
            if(t.event().type().equals("battle")) counters[1]++;
            if(!smoke) System.out.printf("第 %d 轮    %s    ·    %s%n",t.event().round(),t.event().text(),t.policy());
        },0);
        if(!smoke) System.out.println(report.substring(report.lastIndexOf('\n')+1));
        if(!report.contains("训练完成") || counters[1]!=4 || (smoke && counters[0]==0)) System.exit(2);
    }
}
