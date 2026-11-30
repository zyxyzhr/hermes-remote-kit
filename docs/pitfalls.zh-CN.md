# 踩过的坑

[English](pitfalls.md) | **中文**

这些不是「可能会遇到」，是**真的踩过并花了时间定位**的。每一条都写了「现象 → 容易误判成什么 → 真相 → 怎么验证」。

---

## 1. `Software caused connection abort` 不是读超时

**现象**：手机端长回复中途报 `Software caused connection abort`，看起来像客户端 300s 读超时。

**误判**：调大 OkHttp / WebView 的 read timeout。

**真相**：服务端 SSE 每 10 秒发一次心跳（keepalive comment），根本不会「闲着 300 秒」。这个错误对应的是底层 TCP 被 RST，常见来源：
- 中间层（反向代理 / 公司网关）主动切断长连接
- 手机切网（WiFi ↔ 5G）导致源 IP 变化
- Tailscale 直连降级成 DERP 中转时短暂断流

**验证**：在服务端日志里看这一轮有没有 `Turn ended`。有 → 服务端跑完了，是传输层断的；没有 → 服务端也断了。

**修法**：客户端把「连接中断」和「请求失败」分开处理 —— 断开后不要立刻重发（会重复计费/重复回复），而是走 `resumeJobs()` 去拉在途快照。

---

## 2. 长对话切后台再回来，出现两份思考过程 + 两遍正文

**现象**：长对话里切到后台、再切回来，屏幕上多出一个「思考中…」和一个「思考过程」，正文也重复一遍。

**误判**：服务端发了两次 / 模型生成了两遍。

**真相**：服务端每轮只有一条 inbound，历史里也只有一条 user。重复是**客户端渲染层多画了一份**，成因有三层，逐层才修干净：

1. **前缀判等太严**：恢复时用「正文逐字全等」判断「这条已经画过了」，但在途快照 `acc` 永远是历史的**前缀**（历史长、快照短），全等永远不成立 → 又画一份。
   修法：改成前缀三分（`same` / `histLonger` / `txtLonger`），并且低于 16 字不做前缀判定 —— 否则「用户真的又问了一遍同样的话」会被误杀。

2. **短路返回没标记**：`resumeJobs()` 发现这个 job 已经恢复过（`resumedIds` 里有）就直接 `return`，但没有把 `hadRunning` 置真，调用方以为「没有在跑的 job」→ 转去走「半截兜底」再画一份。
   修法：短路分支里也要 `if (!j.done) hadRunning = true;`。

3. **半截兜底没有门**：流式每 3 秒回写一次 `part`，每次切回前台都会触发一次兜底重画，切 4 次画 4 份。
   修法：`resumeAll()` 加一个 `partialDone` 门，一页只兜一次。

**验证**：用 jsdom 造 4 次连续 `onResume` 序列，断言 DOM 里 `think` 和 `ai` 各只有 1 个，并且 localStorage 没有多出垃圾记录。仓库里 `android/tools/repro_dup3.js` 就是这个用例。

---

## 3. Android 15 上前台服务会被 6 小时限额杀掉

**现象**：ChatService 用了 `foregroundServiceType="dataSync"`，某些设备上跑久了直接崩，日志是 `RemoteServiceException`。

**真相**：Android 15 对 `dataSync` 类型的前台服务有「24 小时内累计 6 小时」的硬限额，超了系统直接抛异常。

**修法**：改成 `specialUse` + `PROPERTY_SPECIAL_USE_FGS_SUBTYPE`。`specialUse` 不受时长限制，代价是上架 Google Play 需要说明用途（自用分发无所谓）。

---

## 4. APK 装不上：`resources.arsc` 被压缩了

**现象**：`adb install` 报 `INSTALL_PARSE_FAILED_UNEXPECTED_EXCEPTION` 或 `resources.arsc must be stored uncompressed and aligned`。

**真相**：Android 11+ 强制要求 `resources.arsc` 不压缩且 4 字节对齐（v2 资源表要做 mmap）。用 `zip -j` 或 `jar uf` 往 aapt2 产出的 APK 里塞 `classes.dex`，会**重打包整个 zip**，把 `resources.arsc` 压成 DEFLATED。

**验证**：

```bash
python3 -c "import zipfile;z=zipfile.ZipFile('x.apk');print([(i.filename,i.compress_type) for i in z.infolist() if i.filename=='resources.arsc'])"
# compress_type=0 才对（STORED），8 就是 DEFLATED，装不上
```

**修法**：用 `android/tools/add_dex.py` —— 逐条复制原 zip 条目并保留每条自己的 `compress_type`，只追加 `classes.dex`。之后 `zipalign -p 4` 补对齐。

---

## 5. 只用 JDK 17 也能 `--release 8` 编译，不用再装 JDK 8

**现象**：老流程要求 JDK 8 跑 `javac -source 1.8 -target 1.8 -bootclasspath android.jar`，同时 JDK 17 跑 d8。用户得装两个 JDK。

**真相**：`javac --release 8 -classpath android.jar` 就够。`--release` 只约束 JDK 自身 API 集合，`android.*` 通过 classpath 正常解析。JDK 17 支持 target 到 8。

**修法**：`build.sh` / `build.bat` 都用一套 JDK 17，少一个环境变量、少一半「我装错 Java 了吧」的问题。

---

## 6. MSYS / Git-Bash 下原生工具不认 `/c/...` 路径

**现象**：`javac -d /c/Users/x/out` 静默成功但没产物；`node /tmp/a.js` 报 `MODULE_NOT_FOUND`。

**真相**：git-bash 的路径转换对**参数**生效，但这里被显式关掉了（`MSYS_NO_PATHCONV=1`），原生 Windows 程序收到 `/c/Users/...` 会当成相对的 `\c\Users\...`。

**修法**：脚本里凡是传给原生工具的路径，统一用 `cygpath -m` 转成 `C:/...`：

```bash
native() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi }
```

---

## 7. `.bat` 文件存成 UTF-8 + 中文，cmd 会解析崩

**现象**：`build.bat` 前面加了几行中文注释，跑起来报 `'""' 不是内部或外部命令`、`'--ks' 不是内部或外部命令`，引号全乱。

**真相**：cmd 按当前代码页（中文系统是 CP936/GBK）逐字节读 `.bat`。UTF-8 中文的字节序列会被解析成乱码，进而把后面的引号配对搞乱。`chcp 65001` 只能影响之后的输出，救不了文件本身。

**修法**：`.bat` 全部用**纯 ASCII**（注释和提示都写英文）。要中文提示就让 bat 调 `powershell -c Write-Host`，或者干脆走 `.sh`。

---

## 8. Node 的 `readline.question` 在非 TTY 下会挂死

**现象**：`echo "a\nb" | node cli.js` —— 第一个问题就卡住不动。

**真相**：管道模式下 stdin 会被一次性读完并立即 EOF，`question()` 的回调可能永远不触发（取决于 node 版本）。

**修法**：CLI 里先判断 `process.stdin.isTTY`。非 TTY 就一次性 `for await (const line of rl)` 全读进数组，然后按顺序取值，缺的用默认值 —— **永不阻塞**。这对「让 Agent 跑一键安装」是硬要求。

---

## 9. Tailscale 显示 `idle` 不等于离线

**现象**：`tailscale status` 里手机节点是 `idle`，以为连不上。

**真相**：`idle` 是「最近没有活跃流量」，节点仍然可达。真正离线会显示 `offline` 或干脆不出现。

**验证**：直接 `curl http://100.x.y.z:8642/v1/models -H "Authorization: Bearer $KEY"`，能通就是通的。

---

## 10. WebView 加载 http 图片不会被拦，但要 `usesCleartextTraffic`

**现象**：担心页面是 http，图片也是 http，会不会被 mixed content 策略拦。

**真相**：**同协议不同端口不构成 mixed content**（mixed content 指 https 页面加载 http 资源）。真正会拦的是 Android 9+ 默认禁止明文流量，所以需要在 manifest 里显式开 `android:usesCleartextTraffic="true"`。

**附注**：`setAllowFileAccess(false)` 只限制 `file://` 访问，不影响 `http://`。

---

## 11. localStorage 5MB 配额会静默毁掉「思考过程」

**现象**：长对话后重开 App，历史或思考过程凭空消失。

**真相**：`localStorage.setItem` 撞配额时**抛异常**而不是截断。旧代码把异常 `catch` 掉继续跑，表现就是「写失败了但没人知道」。

**修法**：写入函数返回布尔值，调用方拿到 `false` 时降级（丢最老的消息 / 只存正文不存思考过程），并且把「降级」这件事告诉用户。别把 base64 图片塞进 localStorage —— 一张 5MB 的 gif 就是 6.7MB 字符串。

---

## 12. `100vh` 在 Android WebView 里会被键盘顶飞

**现象**：输入框聚焦弹键盘后，整个布局往上窜，输入行跑到屏幕中间。

**真相**：`100vh` 不等于「可视区域高度」，键盘弹出后它不变，但 WebView 实际可视区变小了。

**修法**：`windowSoftInputMode="adjustResize"` + 用 `100dvh`（或 JS 读 `visualViewport.height` 写 CSS 变量）。测试时记得 `adb shell input keyevent 4` 先收键盘，再截图。

---

## 13. jsdom 测试报 `MODULE_NOT_FOUND: jsdom`

**现象**：`node tools/test.js` 直接挂在 `require('jsdom')`。

**真相**：jsdom 没装在项目目录，但全局某处有。

**修法**：`NODE_PATH=<全局 node_modules 路径> node tools/test.js`，或者老实 `npm i -D jsdom`。

---

## 14. SSE 流式响应拿不到服务端做的 data URL 替换

**现象**：非流式请求里，`MEDIA:C:\path\x.gif` 会被替换成 `![](data:image/gif;base64,...)`；流式请求里还是原样文本。

**真相**：替换逻辑 `_resolve_media_to_data_urls()` 挂在**响应收尾**（非流式返回、`/v1/runs` 的 `assistant.completed` 事件）上。流式 `chat/completions` 的 delta 是逐字推的，`MEDIA:` 路径可能被拆在多个 chunk 里，没法整体替换。

**结论**：想让手机端显示本地图片，要么改客户端调 `/v1/runs` 用 `assistant.completed` 的完整文本覆盖气泡，要么给服务端加一个受控的文件端点。**客户端单独做渲染解决不了这个问题** —— 因为手机拿不到服务器上的文件。

---

## 15. 服务端日志证明「只发了一次」

排查「看起来发了两次/显示两遍」时，第一个要看的**不是**客户端，是服务端日志里这一轮的 inbound 条数：

```
15:15:57 inbound msg_len=9 "输出孔雀东南飞原文"
15:15:57 ... Turn ended
```

只有一条 inbound → 传输层和服务端都是干净的，问题 100% 在客户端渲染。**先缩小到层，再进层里找**，这是省时间的关键。
