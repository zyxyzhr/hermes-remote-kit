'use strict';
// doctor：一条链路上到底哪一段断了。
// 顺序就是真实链路的顺序：本机工具链 → 服务器可达 → 鉴权 → 手机可达。

const fs = require('fs');
const path = require('path');
const { header, line, info, ok, warn, fail, hint, c } = require('../ui');
const { detectJdk, detectSdk, detectAdb, detectTailscale, run, which } = require('../detect');

function loadConfig(cwd) {
  const paths = [
    path.join(cwd, 'android', 'assets', 'config.json'),
    path.join(process.env.HOME || process.env.USERPROFILE || '', '.hermes-remote', 'config.json'),
  ];
  for (const p of paths) {
    try {
      if (fs.existsSync(p)) return { path: p, data: JSON.parse(fs.readFileSync(p, 'utf8')) };
    } catch (e) {
      return { path: p, error: e.message };
    }
  }
  return null;
}

async function probeBackend(base, key, timeoutMs = 8000) {
  const url = base.replace(/\/+$/, '') + '/v1/models';
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  const t0 = Date.now();
  try {
    const res = await fetch(url, {
      headers: key ? { Authorization: `Bearer ${key}` } : {},
      signal: ac.signal,
    });
    const ms = Date.now() - t0;
    let body = '';
    try {
      body = await res.text();
    } catch (e) {}
    return { ok: res.ok, status: res.status, ms, body: body.slice(0, 300) };
  } catch (e) {
    return { ok: false, error: e.name === 'AbortError' ? `超时 ${timeoutMs}ms` : e.message, ms: Date.now() - t0 };
  } finally {
    clearTimeout(timer);
  }
}

function findAndroidProject(cwd) {
  const candidates = [path.join(cwd, 'android'), cwd];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'AndroidManifest.xml')) && fs.existsSync(path.join(dir, 'src'))) {
      return dir;
    }
  }
  return null;
}

async function doctor(argv) {
  const cwd = process.cwd();
  header('Hermes Remote — doctor');

  // 1. Node
  info('本机工具链');
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  line(nodeMajor >= 18 ? 'ok' : 'fail', `Node ${process.versions.node}`, nodeMajor >= 18 ? '' : '需要 18+');

  // 2. JDK
  const jdk = detectJdk();
  line(jdk.ok ? 'ok' : 'fail', 'JDK 17+', jdk.detail);
  if (!jdk.ok) hint('装 JDK 17+ 后设置 JAVA_HOME（Adoptium / Temurin 都行）');

  // 3. Android SDK
  const sdk = detectSdk();
  line(sdk.ok ? 'ok' : 'fail', 'Android SDK', sdk.detail);
  if (!sdk.ok) hint('设置 ANDROID_HOME 指向 SDK 根目录，需要 build-tools 里有 aapt2/d8/zipalign/apksigner');

  // 4. 工程位置
  const proj = findAndroidProject(cwd);
  line(proj ? 'ok' : 'warn', 'Android 工程', proj || '当前目录下没找到（在仓库根目录跑我）');

  // 5. adb
  const adb = detectAdb(sdk);
  line(adb.ok ? 'ok' : 'warn', 'adb', adb.detail);
  if (adb.ok && adb.devices.length) hint(`已连接：${adb.devices.join(', ')}`);

  // 6. Tailscale
  console.log();
  info('网络');
  const ts = detectTailscale();
  line(ts.ok ? 'ok' : 'warn', 'Tailscale', ts.detail);
  if (ts.ok) {
    if (ts.self) hint(`本机 ${ts.self.host} → ${ts.self.ip}`);
    for (const p of ts.peers) hint(`${p.online ? '●' : '○'} ${p.host} ${p.ip} (${p.os})`);
  } else {
    hint('三端远程需要它；同一局域网内直连可以跳过');
  }

  // 7. 配置 + 后端连通性
  console.log();
  info('后端');
  const cfg = loadConfig(cwd);
  if (!cfg) {
    line('warn', '配置文件', '没找到 android/assets/config.json（首次启动 App 里也能填）');
  } else if (cfg.error) {
    line('fail', '配置文件', `${cfg.path}: ${cfg.error}`);
  } else {
    const backends = (cfg.data && cfg.data.backends) || [];
    line('ok', '配置文件', `${cfg.path}（${backends.length} 个后端）`);
    for (const b of backends) {
      if (!b.base) {
        line('warn', `后端 ${b.id || b.name || '?'}`, '地址为空，首次启动时在 App 内填写');
        continue;
      }
      const r = await probeBackend(b.base, b.key || '');
      if (r.ok) {
        line('ok', `后端 ${b.name || b.id}`, `${b.base}  HTTP ${r.status}  ${r.ms}ms`);
      } else if (r.status === 401 || r.status === 403) {
        line('fail', `后端 ${b.name || b.id}`, `${b.base}  HTTP ${r.status} —— 地址通了，key 不对`);
        hint('key 要和服务器上 api_server 的 API_SERVER_KEY 一致');
      } else if (r.status) {
        line('fail', `后端 ${b.name || b.id}`, `${b.base}  HTTP ${r.status}  ${r.body.slice(0, 80)}`);
      } else {
        line('fail', `后端 ${b.name || b.id}`, `${b.base}  ${r.error}`);
        hint('先在服务器上确认 gateway 在跑：curl -s localhost:8642/v1/models -H "Authorization: Bearer $API_SERVER_KEY"');
      }
    }
  }

  // 8. 本机端口
  const busy = [];
  const ports = [...new Set(((cfg && cfg.data && cfg.data.backends) || []).map((b) => {
    try {
      return new URL(b.base).port;
    } catch (e) {
      return null;
    }
  }).filter(Boolean))];
  for (const p of ports) {
    // 只检查本机是否在监听（Linux/macOS 用 lsof/ss，Windows 用 netstat）
    let listening = false;
    if (process.platform === 'win32') {
      listening = run('netstat', ['-ano']).out.includes(`:${p} `);
    } else {
      listening = run('sh', ['-c', `ss -ltn 2>/dev/null | grep -q ':${p} ' || lsof -nP -iTCP:${p} -sTCP:LISTEN >/dev/null 2>&1`]).ok;
    }
    if (listening) busy.push(p);
  }
  if (busy.length) line('ok', '本机端口', `监听中：${busy.join(', ')}`);

  console.log('\n' + c.dim('整条链路：JDK/SDK → 构建 → 装包 → Tailscale → 服务器鉴权 → SSE 流。'));
  console.log(c.dim('哪一步红就先修哪一步，后面的必然是它引起的。\n'));

  const hardFail = !jdk.ok || !sdk.ok || (cfg && !cfg.error && ((cfg.data.backends || []).some((b) => b.base) && false));
  return hardFail ? 1 : 0;
}

module.exports = { doctor, probeBackend, loadConfig, findAndroidProject };
