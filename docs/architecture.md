# 架构

## 三端拓扑

```
手机 (Android 8+)                     常开机器 (Windows/macOS/Linux)
┌─────────────────────┐               ┌──────────────────────────────┐
│ MainActivity        │               │ Hermes gateway               │
│  └ WebView          │  Tailscale    │  └ platform: api_server      │
│     ├ index.html    │◄─────────────►│     ├ GET  /v1/models        │
│     ├ 聊天/HIST     │  100.x.y.z    │     ├ POST /v1/chat/...      │
│     └ localStorage  │    :8642      │     └ SSE  text/event-stream │
│                     │               │                              │
│ ChatHub (Java)      │               │ agent loop                   │
│  └ OkHttp SSE 解析   │               │  ├ 工具调用（terminal/read）  │
│ ChatService (FGS)   │               │  └ 模型（LLM provider）       │
└─────────────────────┘               └──────────────────────────────┘
```

**没有任何公网端口。** 手机和服务器之间的唯一通路是 Tailscale（WireGuard），IP 是 100.64/10 网段的私有地址。

## 为什么中间要 Tailscale

三种做法对比：

| 做法 | 代价 |
|---|---|
| 服务器端口直接暴露公网 + 自签 https | 要域名、要证书、要防爆破，home IP 还会变 |
| 内网直连（同一 WiFi） | 出门就用不了 |
| **Tailscale** | 装个客户端，端到端加密，NAT 穿透，IP 固定，ACL 可控 |

Tailscale 的代价是「两端都要装」。手机端装官方 App 就行，不需要 root。

## 为什么手机端是 WebView 壳而不是原生 App

聊天的核心是「渲染 Markdown 流式文本」。原生做要自己实现 Markdown 解析、代码高亮、滚动锚定、历史分页 —— 这些在 Web 里是几十行 HTML/CSS。

壳的成本：一个 `index.html` + 三个 Java 文件。改界面直接改 HTML，不用重新编译（甚至可以用 `adb push` 热更 assets 调试）。

代价：SSE 流必须经过 Java 桥（WebView 的 `fetch` 读不到完整流，见 `docs/android-shell.md`）。

## 一次对话的数据流

```
1. 用户在输入框打字 → index.html send()
2. JS 调 window.HermesBridge.start(...) → Java ChatHub
3. ChatHub 用 OkHttp 发 POST /v1/chat/completions  (stream: true)
4. 服务端 api_server 转发给 agent，agent 逐 token 产出
5. 服务端以 SSE 推 delta:
     data: {"choices":[{"delta":{"content":"你"}}]}
     data: {"choices":[{"delta":{"content":"好"}}]}
     : keepalive          ← 每 10 秒一次，防止中间层超时断流
     data: [DONE]
6. ChatHub 每读到一段就通过 JS 接口回调给页面（不是等全部读完）
7. index.html 累积文本 → md() 渲染 → 更新 DOM
8. 结束后把 {user, assistant, think} 写进 localStorage
```

关键点：**流式回调必须逐段过桥**。如果等 Java 读完整个响应再一次性交给 JS，就退化成「转圈半天然后一次蹦出来」。

## 各组件的职责边界

| 组件 | 负责 | 不负责 |
|---|---|---|
| `index.html` | 渲染、历史、多后端切换、设置面板 | 网络请求、SSE 解析 |
| `ChatHub.java` | HTTP、SSE 解析、在途作业管理、回调分发 | 任何 UI |
| `ChatService.java` | 在途时挂前台服务防被杀 | 业务逻辑 |
| `MainActivity.java` | WebView 生命周期、JS 桥注册、文件选择 | 聊天逻辑 |
| Hermes `api_server` | 鉴权、会话、模型调用、SSE 生成 | 任何渲染 |

边界清楚的好处：换后端（Hermes → 任何 OpenAI 兼容服务）只改 config.json；换界面只改 index.html；换传输层只改 ChatHub。

## 在途作业（job）模型

这是整个壳最复杂的地方。核心问题：**Android 随时可能把 App 杀掉，但服务器上的回复还在生成。**

做法：
- 每次发请求在 `ChatHub` 里登记一个 `Job{id, acc, done}`
- 流式过程中不断更新 `acc`（累积文本）
- 页面被重建（切后台回来、旋转屏幕）时，`resumeAll()` 检查有没有未完成的 job
- 有 → 把 `acc` 交给页面重新渲染，**不要重新发请求**
- 没有但 localStorage 里有半截记录 → 提示「上次回复在 N 字处中断」

坑全在「怎么判断这条已经画过了」，见 `docs/pitfalls.zh-CN.md` 第 2 条。
