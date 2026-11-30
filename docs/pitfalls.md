# Pitfalls

[English](pitfalls.md) | [中文](pitfalls.zh-CN.md)

These are not "you might run into this". Each one **cost real time to pin down**. Every entry
follows the same shape: symptom → what it looks like → what it actually is → how to prove it.

---

## 1. `Software caused connection abort` is not a read timeout

**Symptom**: a long reply dies mid-stream with `Software caused connection abort`, which looks
exactly like the client hitting a 300 s read timeout.

**Wrong turn**: raising the OkHttp / WebView read timeout.

**What it is**: the server sends an SSE heartbeat every 10 seconds, so the connection is never
idle for 300 s. This error means the underlying TCP got a RST. Common sources:

- a middlebox (reverse proxy, corporate gateway) cutting long-lived connections
- the phone switching networks (Wi-Fi ↔ 5G), which changes the source IP
- Tailscale degrading from direct to DERP relay and briefly dropping the flow

**Prove it**: check the server log for this turn's `Turn ended`. Present → the server finished
normally and the transport died. Absent → the server died too.

**Fix**: treat "connection dropped" and "request failed" as different things. Do not retry
immediately after a drop — that double-bills and double-replies. Instead call `resumeJobs()`
and pull the in-flight snapshot.

---

## 2. Long conversation + background + return = duplicated reasoning and duplicated body

**Symptom**: background the app mid-conversation, come back, and there is an extra
"thinking…" plus a second reasoning block, with the message body repeated.

**Wrong turn**: assuming the server sent the turn twice or the model generated it twice.

**What it is**: the server has exactly one inbound per turn and the history holds exactly one
user message. The duplicate is the **client rendering the same thing twice**. Three separate
causes, each needing its own fix:

1. **Prefix comparison was too strict**: recovery decided "already drawn" by comparing the body
   for exact equality — but the in-flight snapshot `acc` is always a **prefix** of the history
   entry (history long, snapshot short), so equality never held and it drew another bubble.
   Fix: compare three ways (`same` / `histLonger` / `txtLonger`), and skip the prefix test below
   16 characters — otherwise a user genuinely repeating themselves gets swallowed.

2. **Early return without a flag**: `resumeJobs()` saw the job in `resumedIds`, returned
   immediately, and never set `hadRunning`. The caller concluded "nothing is running", fell
   through to the partial-reply fallback, and drew a second copy.
   Fix: the short-circuit branch must still do `if (!j.done) hadRunning = true;`.

3. **The fallback had no gate**: streaming wrote `part` back every 3 seconds, so every return
   to foreground triggered one more repaint. Four background cycles, four copies.
   Fix: a `partialDone` gate in `resumeAll()` — one fallback repaint per page load.

**Prove it**: build four consecutive `onResume` sequences in jsdom and assert the DOM holds
exactly one `think` and one `ai`, with no junk records added to localStorage.
`android/tools/repro_dup3.js` is that test case.

---

## 3. Android 15 kills `dataSync` foreground services at six hours

**Symptom**: `ChatService` uses `foregroundServiceType="dataSync"`; on some devices it crashes
after running a while, with `RemoteServiceException` in the log.

**What it is**: Android 15 enforces a hard cap of **6 cumulative hours per 24** for `dataSync`
foreground services. Past it, the system throws.

**Fix**: use `specialUse` + `PROPERTY_SPECIAL_USE_FGS_SUBTYPE`. `specialUse` has no duration
limit; the cost is that Play Store submission requires declaring the use case (irrelevant for
sideloading).

---

## 4. APK won't install: `resources.arsc` got compressed

**Symptom**: `adb install` fails with `INSTALL_PARSE_FAILED_UNEXPECTED_EXCEPTION` or
`resources.arsc must be stored uncompressed and aligned`.

**What it is**: Android 11+ requires `resources.arsc` to be stored uncompressed and 4-byte
aligned (the v2 resource table gets mmap'd). Using `zip -j` or `jar uf` to inject `classes.dex`
into an aapt2-produced APK **repacks the whole zip**, deflating `resources.arsc`.

**Prove it**:

```bash
python3 -c "import zipfile;z=zipfile.ZipFile('x.apk');print([(i.filename,i.compress_type) for i in z.infolist() if i.filename=='resources.arsc'])"
# compress_type=0 is correct (STORED). 8 means DEFLATED and it will not install.
```

**Fix**: use `android/tools/add_dex.py` — it copies every existing zip entry preserving that
entry's own `compress_type` and only appends `classes.dex`. Then `zipalign -p 4` restores
alignment.

---

## 5. One JDK 17 is enough — `--release 8` replaces a JDK 8 install

**Symptom**: the old flow needed JDK 8 for
`javac -source 1.8 -target 1.8 -bootclasspath android.jar` and JDK 17 for `d8`. Two JDKs to
install and keep straight.

**What it is**: `javac --release 8 -classpath android.jar` is sufficient. `--release` pins the
JDK's own API surface; `android.*` resolves normally through the classpath, and JDK 17 can
target 8.

**Fix**: `build.sh` and `build.bat` both run on a single JDK 17 — one less env var and half the
"did I install the wrong Java" problems.

---

## 6. Under MSYS / Git-Bash, native tools reject `/c/...` paths

**Symptom**: `javac -d /c/Users/x/out` exits successfully but produces nothing; `node /tmp/a.js`
fails with `MODULE_NOT_FOUND`.

**What it is**: git-bash's path translation applies to **arguments**, but it is explicitly off
here (`MSYS_NO_PATHCONV=1`), so a native Windows binary receives `/c/Users/...` and reads it as
the relative path `\c\Users\...`.

**Fix**: convert every path handed to a native tool with `cygpath -m`:

```bash
native() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi }
```

---

## 7. A `.bat` saved as UTF-8 with Chinese comments breaks cmd

**Symptom**: a few Chinese comment lines at the top of `build.bat`, and the run dies with
`'""' is not recognized as an internal or external command`, `'--ks' is not recognized…`, with
quoting shredded.

**What it is**: cmd reads `.bat` byte by byte under the current code page (CP936/GBK on a
Chinese system). UTF-8 Chinese byte sequences decode to garbage, which desynchronizes the quote
pairing further down. `chcp 65001` only affects output from that point on — it cannot rescue the
file itself.

**Fix**: keep `.bat` files **pure ASCII** (comments and messages in English). If you need
Chinese output, have the bat call `powershell -c Write-Host`, or ship a `.sh` instead.

---

## 8. Node's `readline.question` hangs when stdin is not a TTY

**Symptom**: `echo "a\nb" | node cli.js` — it freezes on the first question.

**What it is**: in pipe mode stdin gets consumed and hits EOF immediately; the `question()`
callback may never fire, depending on the Node version.

**Fix**: check `process.stdin.isTTY` first. When it is not a TTY, read everything at once with
`for await (const line of rl)`, then consume values in order and fall back to defaults for
anything missing — **never block**. This is a hard requirement for "let an agent run the
one-click install".

---

## 9. Tailscale showing `idle` does not mean offline

**Symptom**: the phone node reads `idle` in `tailscale status`, assumed unreachable.

**What it is**: `idle` means "no recent active traffic". The node is still reachable. A truly
disconnected node shows `offline` or drops out of the list entirely.

**Prove it**: `curl http://100.x.y.z:8642/v1/models -H "Authorization: Bearer ***"` — if it
answers, it is up.

---

## 10. WebView will load http images, but you still need `usesCleartextTraffic`

**Symptom**: worry that an http page loading http images gets blocked by the mixed-content
policy.

**What it is**: **same protocol on a different port is not mixed content** (mixed content means
an https page loading http resources). What does block you is Android 9+ forbidding cleartext by
default, so the manifest needs `android:usesCleartextTraffic="true"`.

**Note**: `setAllowFileAccess(false)` only restricts `file://`, not `http://`.

---

## 11. localStorage's 5 MB quota silently destroys reasoning traces

**Symptom**: after a long conversation, reopening the app shows missing history or a missing
reasoning block.

**What it is**: `localStorage.setItem` **throws** on quota exhaustion rather than truncating.
The old code caught the exception and carried on, so a failed write was indistinguishable from a
successful one.

**Fix**: make the write function return a boolean; on `false`, degrade (drop the oldest messages,
or persist the body without the reasoning) and tell the user it degraded. And never put base64
images in localStorage — one 5 MB gif becomes a 6.7 MB string.

---

## 12. `100vh` gets shoved off-screen by the keyboard in Android WebView

**Symptom**: focusing the input opens the keyboard and the whole layout jumps, leaving the input
row mid-screen.

**What it is**: `100vh` is not the visible viewport height. The keyboard does not change `100vh`,
but it does shrink the actual WebView area.

**Fix**: `windowSoftInputMode="adjustResize"` plus `100dvh` (or read `visualViewport.height` in
JS and write a CSS variable). When testing, run `adb shell input keyevent 4` to dismiss the
keyboard before taking a screenshot.

---

## 13. jsdom tests fail with `MODULE_NOT_FOUND: jsdom`

**Symptom**: `node tools/test.js` dies on `require('jsdom')`.

**What it is**: jsdom is not installed in the project directory, but exists somewhere globally.

**Fix**: `NODE_PATH=<global node_modules path> node tools/test.js`, or just `npm i -D jsdom`.

---

## 14. Streaming responses never receive the server's data-URL rewriting

**Symptom**: a non-streaming request turns `MEDIA:C:\path\x.gif` into
`![](data:image/gif;base64,...)`; the streaming request leaves the raw text.

**What it is**: the rewriting lives in `_resolve_media_to_data_urls()`, which is hooked into
**response finalization** (the non-streaming return, and the `assistant.completed` event of
`/v1/runs`). In streaming `chat/completions` the delta is pushed token by token, so a `MEDIA:`
path can straddle several chunks and cannot be replaced as a whole.

**Conclusion**: to show local images on the phone, either have the client use `/v1/runs` and
overwrite the bubble with the complete text from `assistant.completed`, or add a controlled file
endpoint on the server. **Client-side rendering alone cannot solve this** — the phone has no
access to files on the server.

---

## 15. Server logs are how you prove "it only sent once"

When something "looks like it was sent twice / shown twice", the first place to look is **not**
the client — it is the inbound count for that turn in the server log:

```
15:15:57 inbound msg_len=9 "输出孔雀东南飞原文"
15:15:57 ... Turn ended
```

One inbound → transport and server are both clean, and the problem is 100% in client rendering.
**Narrow to the layer first, then search inside the layer.** That is the whole time-saving trick.
