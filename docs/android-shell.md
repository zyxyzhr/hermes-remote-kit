# Android 壳的实现

## 三个 Java 文件

| 文件 | 行数量级 | 职责 |
|---|---|---|
| `MainActivity.java` | ~500 | WebView 初始化、JS 桥注册、生命周期、返回键、文件选择 |
| `ChatHub.java` | ~350 | OkHttp 请求、SSE 逐行解析、Job 管理、回调分发 |
| `ChatService.java` | ~120 | 前台服务，在途时挂着防系统回收 |

## 为什么 SSE 必须走 Java 桥

WebView 里 `fetch()` 读 SSE：

- `response.body.getReader()` 在 WebView 里行为不一致，部分版本会缓冲到结束才给
- 页面切后台时 JS 定时器和网络会被挂起
- 页面被重建（切后台被杀）时 JS 侧的流对象全丢

所以流式解析放在 Java：`OkHttp` 的 `ResponseBody.source()` 逐行读，读到一段就通过 `evaluateJavascript` 回调给页面。**Java 侧的 Job 活在 Activity 之外**，页面重建也能接着喂。

## JS 桥接口

Java 侧注册 `window.HermesBridge`，页面只依赖这几个方法：

```js
HermesBridge.start(url, headersJson, bodyJson, jobId)  // 发起流式请求
HermesBridge.stop(jobId)                                // 中断
HermesBridge.snapshot()                                 // 返回所有在途 job 的 JSON
```

Java 侧回调页面里的全局函数：

```js
window.__onDelta(jobId, textChunk)
window.__onDone(jobId, fullText, usage)
window.__onError(jobId, message)
```

## 在途恢复（resumeJobs）

```
页面重建 → index.html init()
  └ resumeAll()
      ├ snapshot() 拿到在途 job 列表
      ├ 每个 job:
      │   ├ 已经画过（resumedIds）→ 只把回调重绑到新页面，不重画
      │   ├ 未画过 → 用 acc 渲染一次，标记 resumedIds
      │   └ job 已完成 → 用最终文本渲染一次
      └ 没有在途 job + localStorage 有半截记录 → 提示「上次回复中断」
```

三层幂等（历史 vs 快照前缀判等、短路分支也要标记、半截兜底加门）是这个项目 debug 花时间最多的地方，详见 `docs/pitfalls.zh-CN.md` 第 2 条。

## 前台服务

只在**有在途请求**时启动，请求结束就停。`specialUse` 类型（见 pitfalls 第 3 条）。

通知内容就是「正在回复…」，点击回到 App。

## 构建

没有 Gradle，6 步：

```
javac --release 8  →  jar  →  d8  →  aapt2 compile/link  →  add_dex.py  →  zipalign  →  apksigner
```

`build.sh`（bash）和 `build.bat`（cmd）逻辑一致。SDK 布局探测兼容标准 `build-tools/` 和扁平 `android-*/` 两种。

## 版本号

只改一个地方：`AndroidManifest.xml` 的 `versionCode` / `versionName`。构建脚本不参与版本管理，避免「改了两处忘了第三处」。

## 测试

`android/tools/` 下是 jsdom 驱动的回归测试，直接跑 `index.html` 的逻辑，不用真机：

```bash
npm i -D jsdom
NODE_PATH=./node_modules node tools/test.js        # 基础渲染/历史
NODE_PATH=./node_modules node tools/resume_test.js # 在途恢复
NODE_PATH=./node_modules node tools/switch_test.js # 多后端切换
NODE_PATH=./node_modules node tools/repro_dup3.js  # 重复渲染复现（应输出 1 份）
```

真机验证用 `adb` 截图 + `adb logcat -s HermesJS`（Java 侧打的调试日志）。
