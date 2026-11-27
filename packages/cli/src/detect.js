'use strict';
// 环境探测：JDK / Android SDK / adb / tailscale。
// 所有探测都返回 { ok, detail, path? }，不抛异常，交给 doctor 汇总。

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const isWin = process.platform === 'win32';
const exe = (n) => (isWin ? `${n}.exe` : n);

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: opts.timeout || 15000, windowsHide: true });
  return {
    ok: r.status === 0,
    status: r.status,
    out: (r.stdout || '').trim(),
    err: (r.stderr || '').trim(),
  };
}

function which(name) {
  const cmd = isWin ? 'where' : 'which';
  const r = run(cmd, [name]);
  return r.ok ? r.out.split(/\r?\n/)[0].trim() : null;
}

// ---------- JDK ----------
function detectJdk() {
  const candidates = [];
  if (process.env.JAVA_HOME) candidates.push(path.join(process.env.JAVA_HOME, 'bin', exe('javac')));
  const onPath = which('javac');
  if (onPath) candidates.push(onPath);

  for (const bin of candidates) {
    if (!bin || !fs.existsSync(bin)) continue;
    const r = run(bin, ['-version']);
    const text = `${r.out} ${r.err}`;
    const m = text.match(/javac\s+(\d+)(?:\.(\d+))?/);
    const major = m ? Number(m[1]) : 0;
    // javac 1.8.0_xxx 是老式版本号
    const real = major === 1 && m[2] ? Number(m[2]) : major;
    return {
      ok: real >= 17,
      path: bin,
      version: real || null,
      detail: real ? `javac ${real}` : text.split('\n')[0],
      home: path.dirname(path.dirname(bin)),
    };
  }
  return { ok: false, detail: 'JAVA_HOME 未设置，PATH 里也没有 javac' };
}

// ---------- Android SDK ----------
function sdkRoots() {
  const roots = [];
  if (process.env.ANDROID_HOME) roots.push(process.env.ANDROID_HOME);
  if (process.env.ANDROID_SDK_ROOT && process.env.ANDROID_SDK_ROOT !== process.env.ANDROID_HOME) {
    roots.push(process.env.ANDROID_SDK_ROOT);
  }
  const home = process.env.HOME || process.env.USERPROFILE || '';
  if (home) {
    roots.push(path.join(home, 'AppData/Local/Android/Sdk')); // Windows 默认
    roots.push(path.join(home, 'Library/Android/sdk')); // macOS
    roots.push(path.join(home, 'Android/Sdk')); // Linux
  }
  return roots.filter((r) => r && fs.existsSync(r));
}

function newestDir(parent) {
  if (!fs.existsSync(parent)) return null;
  const dirs = fs
    .readdirSync(parent, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => path.join(parent, d.name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return dirs.length ? dirs[dirs.length - 1] : null;
}

function findTool(sdk, name) {
  // 标准布局：build-tools/<ver>/<tool>
  const bt = path.join(sdk, 'build-tools');
  if (fs.existsSync(bt)) {
    const ver = newestDir(bt);
    if (ver) {
      for (const f of [exe(name), `${name}.bat`, name]) {
        const p = path.join(ver, f);
        if (fs.existsSync(p)) return p;
      }
    }
  }
  // 扁平布局（老式或魔改 SDK）：android-*/<tool>
  if (fs.existsSync(sdk)) {
    for (const d of fs.readdirSync(sdk, { withFileTypes: true })) {
      if (!d.isDirectory() || !/^android-/.test(d.name)) continue;
      for (const f of [exe(name), `${name}.bat`, name]) {
        const p = path.join(sdk, d.name, f);
        if (fs.existsSync(p)) return p;
      }
    }
  }
  return null;
}

function findAndroidJar(sdk) {
  const plats = path.join(sdk, 'platforms');
  if (fs.existsSync(plats)) {
    const dirs = fs
      .readdirSync(plats, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^android-/.test(d.name))
      .map((d) => path.join(plats, d.name, 'android.jar'))
      .filter((p) => fs.existsSync(p))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    if (dirs.length) return dirs[dirs.length - 1];
  }
  // 扁平布局：*ext*/android.jar
  for (const d of fs.readdirSync(sdk, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const p = path.join(sdk, d.name, 'android.jar');
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function detectSdk() {
  const roots = sdkRoots();
  if (!roots.length) {
    return { ok: false, detail: 'ANDROID_HOME 未设置，也没找到默认 SDK 目录' };
  }
  for (const sdk of roots) {
    const tools = {
      aapt2: findTool(sdk, 'aapt2'),
      d8: findTool(sdk, 'd8'),
      zipalign: findTool(sdk, 'zipalign'),
      apksigner: findTool(sdk, 'apksigner'),
    };
    const androidJar = findAndroidJar(sdk);
    const missing = Object.keys(tools).filter((k) => !tools[k]);
    if (androidJar && missing.length === 0) {
      return { ok: true, sdk, tools, androidJar, detail: sdk };
    }
    return {
      ok: false,
      sdk,
      tools,
      androidJar,
      detail: `SDK=${sdk}${missing.length ? ` 缺少 ${missing.join('/')}` : ''}${androidJar ? '' : ' 缺少 android.jar'}`,
    };
  }
  return { ok: false, detail: '找到 SDK 目录但内容不完整' };
}

// ---------- adb ----------
function detectAdb(sdkInfo) {
  const candidates = [];
  if (sdkInfo && sdkInfo.ok) candidates.push(path.join(sdkInfo.sdk, 'platform-tools', exe('adb')));
  const onPath = which('adb');
  if (onPath) candidates.push(onPath);
  const local = path.join(process.env.LOCALAPPDATA || '', 'Android/Sdk/platform-tools/adb.exe');
  candidates.push(local);
  // PATH 里可能有自定义安装位置（比如 D:\ai-tools\bin\adb.exe）
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    if (dir) candidates.push(path.join(dir, exe('adb')));
  }

  for (const bin of candidates) {
    if (!bin || !fs.existsSync(bin)) continue;
    const r = run(bin, ['version']);
    if (!r.ok) continue;
    const d = run(bin, ['devices']);
    const devices = d.out
      .split(/\r?\n/)
      .slice(1)
      .map((l) => l.trim())
      .filter((l) => l && /\sdevice$/.test(l))
      .map((l) => l.split(/\s+/)[0]);
    return { ok: true, path: bin, devices, detail: `${devices.length} 台设备已连接` };
  }
  return { ok: false, detail: '没找到 adb（可选，只有装包时需要）' };
}

// ---------- tailscale ----------
function detectTailscale() {
  const bin = which('tailscale') || (isWin ? 'C:\\Program Files\\Tailscale\\tailscale.exe' : null);
  if (!bin || (typeof bin === 'string' && !fs.existsSync(bin) && !which('tailscale'))) {
    return { ok: false, detail: '没装 tailscale（可选，但三端远程需要）' };
  }
  const r = run(bin, ['status', '--json'], { timeout: 10000 });
  if (!r.ok) return { ok: false, path: bin, detail: 'tailscale 已安装但未登录或守护进程没起来' };
  try {
    const st = JSON.parse(r.out);
    const peers = Object.values(st.Peer || {}).map((p) => ({
      host: p.HostName,
      ip: (p.TailscaleIPs || [])[0],
      online: !!p.Online,
      os: p.OS,
    }));
    const self = {
      host: (st.Self && st.Self.HostName) || null,
      ip: (st.Self && st.Self.TailscaleIPs && st.Self.TailscaleIPs[0]) || null,
    };
    return { ok: true, path: bin, self, peers, detail: `${peers.length} 个节点，${peers.filter((p) => p.online).length} 在线` };
  } catch (e) {
    return { ok: false, path: bin, detail: 'tailscale status 输出无法解析' };
  }
}

module.exports = { detectJdk, detectSdk, detectAdb, detectTailscale, run, which };
