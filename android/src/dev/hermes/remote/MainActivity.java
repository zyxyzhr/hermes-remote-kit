package dev.hermes.remote;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.PowerManager;
import android.provider.Settings;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

public class MainActivity extends Activity {

    /**
     * 页面以 data URL 注入，base URL 固定成一个不解析的虚拟域名。
     *
     * 两个原因：
     * 1) origin 决定 localStorage 的隔离域。若 base 用后端地址，切到另一台机器时 origin
     *    就变了，localStorage 是另一份空的 —— "上次选了哪台后端"、会话历史都会丢。
     * 2) 固定 origin 后与两台服务器都不同源，普通 fetch 会触发 CORS 预检；而服务端
     *    Origin 门是拿 API_SERVER_CORS_ORIGINS 白名单硬挡的（403，空 body）。
     *
     * 所以 HTTP 全部下移到 Java 层做（HermesBridge），页面只负责 UI。
     * Java 发出的请求不带 Origin 头，服务端 _origin_allowed("") 直接放行，
     * 既不用改两台机器的 .env，也不受预检影响。
     */
    private static final String PAGE_ORIGIN = "http://hermes.local";

    private WebView web;
    private long lastBackAt = 0L;
    private final ExecutorService pool = Executors.newCachedThreadPool();
        /**
     * 在途请求的线程池只服务 probe/approve 这类短请求；
     * 对话请求跑在 ChatHub 的进程级池里，Activity 重建不会带走它。
     */
    private ChatHub.Sink sink;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (getActionBar() != null) getActionBar().hide();

        String cfg = readAsset("config.json");
        String html = readAsset("index.html")
                .replace("/*__HERMES_CONFIG__*/", "window.HERMES_CFG = " + cfg + ";");

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setTextZoom(100);
        web.setBackgroundColor(Color.parseColor("#0f1115"));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setVerticalScrollBarEnabled(false);

        web.addJavascriptInterface(new Bridge(), "HermesBridge");
        web.setWebViewClient(new WebViewClient());
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(android.webkit.ConsoleMessage cm) {
                android.util.Log.i("HermesJS", cm.message() + " @" + cm.lineNumber());
                return true;
            }
        });

        web.loadDataWithBaseURL(PAGE_ORIGIN, html, "text/html", "UTF-8", null);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#0f1115"));
        root.addView(web, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);

        getWindow().setStatusBarColor(Color.parseColor("#161a21"));
        if (Build.VERSION.SDK_INT >= 26) {
            getWindow().setNavigationBarColor(Color.parseColor("#161a21"));
        }
        requestNotifPermission();
        ChatHub.init(this);
        sink = new ChatHub.Sink() {
            @Override
            public void js(String code) {
                call(code);
            }
        };
        ChatHub.attach(sink);
    }

    /**
     * Android 13 起前台服务的常驻通知也要用户授权。拒绝了不影响后台保活（服务照样跑），
     * 只是通知栏看不见那条提示，所以只请求一次、不阻塞任何流程。
     */
    private void requestNotifPermission() {
        try {
            if (Build.VERSION.SDK_INT >= 33
                    && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 7011);
            }
        } catch (Exception ignored) {
        }
    }

    // ------------------------------------------------------------------
    // JS 桥：HTTP 全在这里发，页面侧没有 fetch，也就没有 CORS 什么事。
    // ------------------------------------------------------------------
    private class Bridge {

        /**
         * 发起一次对话请求；增量通过 window.__hs 回调给页面。
         * 真正的执行在 ChatHub（进程级）：Activity 被系统回收重建时请求不会跟着断，
         * 页面重载后靠 jobs() 快照续显 —— 详见 ChatHub 的类注释。
         */
        @JavascriptInterface
        public void post(final String id, final String url, final String apiKey,
                         final String sessionId, final String body) {
            ChatHub.post(id, url, apiKey, sessionId, body);
        }

        /** 页面重载后拉取在途/刚结束的作业快照（JSON 数组）。 */
        @JavascriptInterface
        public String jobs() {
            return ChatHub.snapshot();
        }

        /** 页面已把结果写入历史，通知原生层丢弃缓冲。 */
        @JavascriptInterface
        public void release(final String id) {
            ChatHub.release(id);
        }

        /** 连通性探测：只关心能不能拿到 2xx。 */
        @JavascriptInterface
        public void probe(final String id, final String url, final String apiKey) {
            pool.execute(new Runnable() {
                @Override
                public void run() {
                    HttpURLConnection c = null;
                    boolean ok = false;
                    try {
                        c = (HttpURLConnection) new URL(url).openConnection();
                        c.setConnectTimeout(15000);
                        c.setReadTimeout(20000);
                        if (apiKey != null && apiKey.length() > 0) {
                            c.setRequestProperty("Authorization", "Bearer " + apiKey);
                        }
                        c.setRequestMethod("GET");
                        int code = c.getResponseCode();
                        ok = code >= 200 && code < 300;
                        if (!ok) readAll(c.getErrorStream());
                    } catch (Exception ignored) {
                    } finally {
                        if (c != null) c.disconnect();
                    }
                    emitProbe(id, ok);
                }
            });
        }

        /** 回送审批决定。body 必须恰好是 {request_id, execution_generation, choice}
         *  —— authority 路径用 set(body) 做严格键校验，多一个键就 invalid_params。 */
        @JavascriptInterface
        public void approve(final String id, final String url, final String apiKey, final String body) {
            pool.execute(new Runnable() {
                @Override
                public void run() {
                    HttpURLConnection c = null;
                    try {
                        c = (HttpURLConnection) new URL(url).openConnection();
                        c.setConnectTimeout(15000);
                        c.setReadTimeout(60000);
                        if (apiKey != null && apiKey.length() > 0) {
                            c.setRequestProperty("Authorization", "Bearer " + apiKey);
                        }
                        c.setRequestProperty("Content-Type", "application/json");
                        c.setRequestMethod("POST");
                        c.setDoOutput(true);
                        byte[] out = body.getBytes("UTF-8");
                        c.setFixedLengthStreamingMode(out.length);
                        OutputStream os = c.getOutputStream();
                        os.write(out);
                        os.flush();
                        os.close();
                        int code = c.getResponseCode();
                        String txt = readAll(code >= 200 && code < 300 ? c.getInputStream() : c.getErrorStream());
                        if (code < 200 || code >= 300) {
                            call("window.__hs&&window.__hs.e(" + q(id) + "," + q("审批回送失败 HTTP " + code + " " + txt) + ")");
                        }
                    } catch (Exception e) {
                        call("window.__hs&&window.__hs.e(" + q(id) + "," + q(describe(e)) + ")");
                    } finally {
                        if (c != null) c.disconnect();
                    }
                    call("window.__hs&&window.__hs.k(" + q(id) + ")");
                }
            });
        }

        /** 主动中断某条在途请求（连接表在 ChatHub 里）。 */
        @JavascriptInterface
        public void abort(final String id) {
            ChatHub.abort(id);
        }

        /** 后台运行是否已被系统豁免（页面设置面板显示用）。 */
        @JavascriptInterface
        public String bgState() {
            try {
                PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
                if (pm == null) return "unknown";
                return pm.isIgnoringBatteryOptimizations(getPackageName()) ? "ok" : "limited";
            } catch (Exception e) {
                return "unknown";
            }
        }

        /** 弹系统的「忽略电池优化」请求。ColorOS 还另外要求允许自启动 / 允许完全后台行为。 */
        @JavascriptInterface
        public void openBatterySettings() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                                Uri.parse("package:" + getPackageName())));
                    } catch (Exception e) {
                        try {
                            startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
                        } catch (Exception ignored) {
                            Toast.makeText(MainActivity.this, "打不开电池优化设置", Toast.LENGTH_SHORT).show();
                        }
                    }
                }
            });
        }

        /** 外链交给系统浏览器，不在单页壳里导航（会顶掉聊天状态）。 */
        @JavascriptInterface
        public void openUrl(final String url) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
                    } catch (Exception e) {
                        Toast.makeText(MainActivity.this, "没有可打开该链接的应用", Toast.LENGTH_SHORT).show();
                    }
                }
            });
        }
    }

    /** SSE 帧的回调（抽成接口是为了让解析逻辑能在纯 JDK 下回归测试）。 */
    interface SseSink {
        void frame(String evName, String data);
    }

    /**
     * 把 SSE 字节流切成帧。SSE 是「field: value 行 + 空行分隔」的格式，
     * 事件名缺省为 message；data 行的多行内容用 \n 连接。
     *
     * 注意 data: 后面只去掉**一个**空格（规范里的分隔符），不能 trim：
     * 流式增量常以空格开头，trim 会把英文单词之间、代码缩进的空白吃掉，正文粘成一片。
     */
    static void parseSse(BufferedReader br, SseSink sink, Map<String, String> aborted, String id)
            throws Exception {
        String line;
        String evName = "";
        StringBuilder dataBuf = new StringBuilder();
        while ((line = br.readLine()) != null) {
            if (aborted != null && aborted.containsKey(id)) break;
            if (line.length() == 0) {
                if (dataBuf.length() > 0) sink.frame(evName, dataBuf.toString());
                evName = "";
                dataBuf.setLength(0);
                continue;
            }
            if (line.charAt(0) == ':') continue;              // 注释/心跳
            if (line.startsWith("event:")) {
                evName = line.substring(6).trim();
                continue;
            }
            if (line.startsWith("data:")) {
                String v = line.substring(5);
                if (v.startsWith(" ")) v = v.substring(1);
                if (dataBuf.length() > 0) dataBuf.append('\n');
                dataBuf.append(v);
            }
        }
        if (dataBuf.length() > 0) sink.frame(evName, dataBuf.toString());
    }

    static String readAll(InputStream is) {
        if (is == null) return "";
        try {
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = is.read(buf)) > 0) bo.write(buf, 0, n);
            is.close();
            String s = new String(bo.toByteArray(), "UTF-8");
            return s.length() > 400 ? s.substring(0, 400) : s;
        } catch (Exception e) {
            return "";
        }
    }

    static String describe(Exception e) {
        String cls = e.getClass().getSimpleName();
        String m = e.getMessage();
        if (cls.contains("UnknownHost") || cls.contains("ConnectException")) {
            return "连不上目标地址（Tailscale 是否在线？地址是否写对？）";
        }
        if (cls.contains("SocketTimeout")) {
            return "请求超时";
        }
        return m == null ? e.toString() : m;
    }

    // -------------------- 回调进 JS --------------------
    private void call(final String js) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (web != null) web.evaluateJavascript(js, null);
            }
        });
    }

    static String q(String s) {
        if (s == null) return "''";
        StringBuilder b = new StringBuilder("'");
        for (int i = 0; i < s.length(); i++) {
            char ch = s.charAt(i);
            switch (ch) {
                case '\\': b.append("\\\\"); break;
                case '\'': b.append("\\'"); break;
                case '\n': b.append("\\n"); break;
                case '\r': b.append("\\r"); break;
                case '\t': b.append("\\t"); break;
                case '\u2028': b.append("\\u2028"); break;
                case '\u2029': b.append("\\u2029"); break;
                default:
                    if (ch < 0x20) b.append(String.format("\\u%04x", (int) ch));
                    else b.append(ch);
            }
        }
        return b.append("'").toString();
    }

    private void emitProbe(String id, boolean ok) {
        call("window.__hs&&window.__hs.p(" + q(id) + "," + (ok ? "true" : "false") + ")");
    }


    // -------------------- 生命周期 --------------------
    @Override
    public boolean onKeyDown(int code, KeyEvent ev) {
        if (code == KeyEvent.KEYCODE_BACK) {
            if (web != null && web.canGoBack()) {
                web.goBack();
                return true;
            }
            long now = System.currentTimeMillis();
            if (now - lastBackAt < 2000) {
                finish();
                return true;
            }
            lastBackAt = now;
            Toast.makeText(this, "再按一次退出", Toast.LENGTH_SHORT).show();
            return true;
        }
        return super.onKeyDown(code, ev);
    }

    @Override
    protected void onPause() {
        super.onPause();
        // 不调 web.onPause()：它会暂停 JS 定时器/布局，而增量是靠 evaluateJavascript 推的，
        // 主动暂停只会让后台期间的追显变得不确定。保活靠前台服务 + ChatHub 缓冲。
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
        // 回到前台时页面可能刚被重建：让它重新拉一次在途快照（页面侧幂等）
        call("window.__hsResume&&window.__hsResume()");
    }

    @Override
    protected void onDestroy() {
        // 只摘掉自己的订阅通道：在途请求活在 ChatHub 里，Activity 重建后还要接着用
        if (sink != null) ChatHub.detach(sink);
        pool.shutdownNow();
        if (web != null) {
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    private String readAsset(String name) {
        try {
            InputStream is = getAssets().open(name);
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = is.read(buf)) > 0) bo.write(buf, 0, n);
            is.close();
            return new String(bo.toByteArray(), "UTF-8");
        } catch (Exception e) {
            return "";
        }
    }
}
