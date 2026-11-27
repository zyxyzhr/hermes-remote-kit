package dev.hermes.remote;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 请求的真实宿主：进程级单例，不挂在 Activity 上。
 *
 * 为什么必须这样：Activity 在后台被系统回收重建是常态（ColorOS 尤其），旧实现把线程池、
 * 连接表、请求状态全放在 MainActivity 里，onDestroy 一关就 shutdownNow()，在途的 SSE 立刻断；
 * 而页面重载后只会从 localStorage 的 history 重绘，history 里又只有在 finish 时才写入的完整回复。
 * 两件事叠加，就是用户看到的「切到后台再回来，回复的显示没了」——自己发的问题还在，回复没了。
 *
 * 现在的分工：
 *   ChatHub  —— 跑请求、累积正文/思考、缓冲推送（没有 WebView 订阅者时只累积）
 *   Activity —— 只是订阅者，重建后 attach 上、从 snapshot() 拿全量补齐，后续帧继续追显
 */
final class ChatHub {

    /** 推送通道：由 MainActivity 实现，内部往当前 WebView 里 evaluateJavascript。 */
    interface Sink {
        void js(String code);
    }

    static final class Job {
        String id;
        final StringBuilder acc = new StringBuilder();
        final StringBuilder reasoning = new StringBuilder();
        boolean done;
        boolean failed;
        String err;
        long updatedAt;
    }

    private static final ExecutorService pool = Executors.newCachedThreadPool();
    private static final Map<String, HttpURLConnection> live = new ConcurrentHashMap<String, HttpURLConnection>();
    private static final Map<String, String> aborted = new ConcurrentHashMap<String, String>();
    private static final Map<String, Job> jobs = new ConcurrentHashMap<String, Job>();
    private static volatile Sink sink;
    private static volatile Context app;

    private ChatHub() {
    }

    static void init(Context c) {
        if (c != null && app == null) app = c.getApplicationContext();
    }

    static void attach(Sink s) {
        sink = s;
    }

    static void detach(Sink s) {
        if (sink == s) sink = null;
    }

    /**
     * 在途 + 刚结束但页面还没取走的作业快照（页面重载后靠它把气泡补回来）。
     * 结束超过 5 分钟还每人取的就丢掉，避免无限堆积。
     */
    static String snapshot() {
        JSONArray arr = new JSONArray();
        long now = System.currentTimeMillis();
        List<String> stale = new ArrayList<String>();
        for (Job j : jobs.values()) {
            if (j.done && now - j.updatedAt > 5 * 60 * 1000L) {
                stale.add(j.id);
                continue;
            }
            try {
                JSONObject o = new JSONObject();
                o.put("id", j.id);
                o.put("acc", j.acc.toString());
                o.put("reasoning", j.reasoning.toString());
                o.put("done", j.done);
                o.put("failed", j.failed);
                o.put("err", j.err == null ? "" : j.err);
                arr.put(o);
            } catch (Exception ignored) {
            }
        }
        for (int i = 0; i < stale.size(); i++) jobs.remove(stale.get(i));
        return arr.toString();
    }

    /** 页面已经把结果写进历史了，服务端缓冲可以丢。 */
    static void release(String id) {
        if (id != null) jobs.remove(id);
    }

    static void post(final String id, final String url, final String apiKey,
                     final String sessionId, final String body) {
        final Job job = new Job();
        job.id = id;
        job.updatedAt = System.currentTimeMillis();
        jobs.put(id, job);
        trim();
        if (app != null) ChatService.start(app, "正在等待回复…");

        pool.execute(new Runnable() {
            @Override
            public void run() {
                HttpURLConnection c = null;
                try {
                    c = open(url, apiKey, sessionId, id);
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
                    if (code < 200 || code >= 300) {
                        fail(job, "HTTP " + code + " " + MainActivity.readAll(c.getErrorStream()));
                        return;
                    }
                    String ct = String.valueOf(c.getContentType());
                    if (ct.indexOf("event-stream") >= 0) {
                        readSse(job, c);
                    } else {
                        String all = MainActivity.readAll(c.getInputStream());
                        JSONObject j = new JSONObject(all);
                        JSONArray ch = j.optJSONArray("choices");
                        if (ch != null && ch.length() > 0) {
                            JSONObject msg = ch.getJSONObject(0).optJSONObject("message");
                            String txt = msg == null ? "" : msg.optString("content", "");
                            if (txt.length() > 0) emitData(job, txt);
                        }
                    }
                } catch (Exception e) {
                    // 用户点过「停止」时 disconnect 会让阻塞中的 readLine 抛异常，那是取消的正常收尾
                    if (!aborted.containsKey(id)) fail(job, MainActivity.describe(e));
                } finally {
                    live.remove(id);
                    if (c != null) {
                        try { c.disconnect(); } catch (Exception ignored) { }
                    }
                    aborted.remove(id);
                    job.done = true;
                    job.updatedAt = System.currentTimeMillis();
                    push("window.__hs&&window.__hs.k(" + MainActivity.q(id) + ")");
                    if (live.isEmpty() && app != null) ChatService.stop(app);
                }
            }
        });
    }

    /**
     * 主动中断。两个要点同旧版：
     * 1) 先记 aborted，正在读流的线程接下来抛的 IOException 才不会被当成错误上报；
     * 2) disconnect 放后台线程 —— 它可能阻塞到 socket 关闭，在 JavaBridge 线程直接调会卡住网页侧调用。
     */
    static void abort(final String id) {
        aborted.put(id, "1");
        final HttpURLConnection c = live.remove(id);
        if (c == null) return;
        pool.execute(new Runnable() {
            @Override
            public void run() {
                try {
                    c.disconnect();
                } catch (Exception ignored) {
                }
            }
        });
    }

    // ------------------------------------------------------------------
    private static void fail(Job job, String msg) {
        job.failed = true;
        job.err = msg;
        push("window.__hs&&window.__hs.e(" + MainActivity.q(job.id) + "," + MainActivity.q(msg) + ")");
    }

    private static void push(String code) {
        Sink s = sink;
        if (s == null) return;   // 没有订阅者（Activity 正在重建）：只靠 job 缓冲，恢复时补
        try {
            s.js(code);
        } catch (Exception ignored) {
        }
    }

    private static void trim() {
        if (jobs.size() <= 6) return;
        String oldestId = null;
        long oldest = Long.MAX_VALUE;
        for (Job j : jobs.values()) {
            if (j.done && j.updatedAt < oldest) {
                oldest = j.updatedAt;
                oldestId = j.id;
            }
        }
        if (oldestId != null) jobs.remove(oldestId);
    }

    private static HttpURLConnection open(String url, String apiKey, String sessionId, String reqId) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(300000);
        c.setRequestProperty("Accept", "application/json, text/event-stream");
        if (apiKey != null && apiKey.length() > 0) {
            c.setRequestProperty("Authorization", "Bearer " + apiKey);
        }
        if (sessionId != null && sessionId.length() > 0) {
            c.setRequestProperty("X-Hermes-Session-Id", sessionId);
        }
        if (reqId != null) live.put(reqId, c);
        return c;
    }

    private static void readSse(final Job job, HttpURLConnection c) throws Exception {
        BufferedReader br = new BufferedReader(new InputStreamReader(c.getInputStream(), "UTF-8"));
        MainActivity.parseSse(br, new MainActivity.SseSink() {
            @Override
            public void frame(String evName, String data) {
                handleFrame(job, evName, data);
            }
        }, aborted, job.id);
        br.close();
    }

    /** 处理一个完整 SSE 帧；正文/思考同时累积进 job（这是 Activity 重建后能补全的唯一来源）。 */
    private static void handleFrame(Job job, String evName, String payload) {
        if ("[DONE]".equals(payload)) return;
        if ("error".equals(evName)) {
            fail(job, payload);
            return;
        }
        if ("approval.request".equals(evName)) {
            push("window.__hs&&window.__hs.a(" + MainActivity.q(job.id) + "," + MainActivity.q(payload) + ")");
            return;
        }
        try {
            JSONObject j = new JSONObject(payload);
            JSONArray ch = j.optJSONArray("choices");
            if (ch == null || ch.length() == 0) return;
            JSONObject c0 = ch.getJSONObject(0);
            JSONObject d = c0.optJSONObject("delta");
            if (d == null) {
                JSONObject m = c0.optJSONObject("message");
                if (m == null) return;
                d = m;
            }
            String rc = d.optString("reasoning_content", "");
            if (rc.length() > 0) {
                job.reasoning.append(rc);
                push("window.__hs&&window.__hs.r(" + MainActivity.q(job.id) + "," + MainActivity.q(rc) + ")");
            }
            String txt = d.optString("content", "");
            if (txt.length() > 0) {
                job.acc.append(txt);
                push("window.__hs&&window.__hs.d(" + MainActivity.q(job.id) + "," + MainActivity.q(txt) + ")");
            }
            String fr = c0.optString("finish_reason", "");
            if ("length".equals(fr)) {
                push("window.__hs&&window.__hs.n(" + MainActivity.q(job.id)
                        + "," + MainActivity.q("已达到单次回复长度上限，可以让它接着写") + ")");
            }
        } catch (Exception ignored) {
            // 非 JSON 分片（心跳等），跳过
        }
    }

    private static void emitData(Job job, String text) {
        job.acc.append(text);
        push("window.__hs&&window.__hs.d(" + MainActivity.q(job.id) + "," + MainActivity.q(text) + ")");
    }
}
