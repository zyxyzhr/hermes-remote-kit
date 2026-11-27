package dev.hermes.remote;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.IBinder;

/**
 * 前台服务：只在一个请求在途时挂着（等回复 / 流式接收中），请求收尾立刻撤掉。
 *
 * 为什么必须有它：Android 8+ 对后台进程是按「重要性」回收的，普通后台进程（无前台服务、
 * 无通知）在内存吃紧时第一个被冻结/杀掉；OPPO ColorOS 更激进，切出去几秒就可能挂起。
 * 结果就是用户在别的 App 里等回复，回来发现连接断了、回复丢了 —— 这不是网络问题。
 * 前台服务把进程提到 FOREGROUND_SERVICE 优先级，并允许在 Doze 下继续收网络数据。
 *
 * 代价（躲不掉）：Android 强制前台服务必须显示一条常驻通知，无法隐藏、无法静音到不显示。
 * 所以只在请求在途时存在，平时零通知。
 *
 * 类型选 specialUse：dataSync 在 Android 15 上（targetSdk 35 起）有「24 小时内累计 6 小时」
 * 的硬限额，超时会抛 RemoteServiceException 崩进程；specialUse 不受时长限制。
 */
public class ChatService extends Service {

    private static final String CHANNEL = "hermes_running";
    private static final int NOTIF_ID = 1001;
    private static String lastText = "正在等待回复…";

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null) {
            String t = intent.getStringExtra("text");
            if (t != null && t.length() > 0) lastText = t;
        }
        ensureChannel();
        try {
            startForeground(NOTIF_ID, build(lastText));
        } catch (Exception ignored) {
            // 通知权限被拒时部分机型会抛，服务仍可存活，不为了跑起来崩一次
        }
        return START_NOT_STICKY;
    }

    private void ensureChannel() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (nm.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel c = new NotificationChannel(CHANNEL, "会话运行中", NotificationManager.IMPORTANCE_LOW);
            c.setDescription("Hermes 在后台接收回复时显示");
            c.setShowBadge(false);
            c.setSound(null, null);
            c.enableVibration(false);
            nm.createNotificationChannel(c);
        }
    }

    private Notification build(String text) {
        PendingIntent pi = PendingIntent.getActivity(this, 0,
                new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b = new Notification.Builder(this, CHANNEL);
        b.setSmallIcon(android.R.drawable.stat_notify_sync)   // 用系统图标，工程里没有 res/
                .setContentTitle("Hermes 会话中")
                .setContentText(text)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setContentIntent(pi);
        return b.build();
    }

    static void start(Context ctx, String text) {
        try {
            Intent i = new Intent(ctx, ChatService.class);
            i.putExtra("text", text);
            if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i);
            else ctx.startService(i);
        } catch (Exception ignored) {
            // 后台启动前台服务受限时（极少见，我们只在自己前台时发起请求）静默降级：
            // 失去保活，但不该因此让整次对话失败
        }
    }

    static void stop(Context ctx) {
        try {
            ctx.stopService(new Intent(ctx, ChatService.class));
        } catch (Exception ignored) {
        }
    }
}
