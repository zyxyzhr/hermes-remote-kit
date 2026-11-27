'use strict';
// install：adb install -r，找 build/ 下最新的 apk。

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { header, info, ok, fail, hint, warn, c, line } = require('../ui');
const { detectSdk, detectAdb } = require('../detect');

function newestApk(dir) {
  if (!fs.existsSync(dir)) return null;
  const apks = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.apk') && !/unsigned/i.test(f))
    .map((f) => path.join(dir, f))
    .map((p) => ({ p, t: fs.statSync(p).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  return apks.length ? apks[0].p : null;
}

function install(argv) {
  header('Hermes Remote — install');

  const explicit = argv.find((a) => a.endsWith('.apk'));
  const cwd = process.cwd();
  const apk = explicit ? path.resolve(explicit) : newestApk(path.join(cwd, 'android', 'build'));

  if (!apk || !fs.existsSync(apk)) {
    fail('没找到 apk');
    hint('先跑 hermes-remote build，或者 install 时直接指定路径：hermes-remote install ./xxx.apk');
    return 1;
  }
  info(`APK：${apk}  (${(fs.statSync(apk).size / 1024).toFixed(0)} KB)`);

  const sdk = detectSdk();
  const adb = detectAdb(sdk);
  if (!adb.ok) {
    fail('没找到 adb');
    hint('装 Android platform-tools 并加进 PATH');
    return 1;
  }
  if (!adb.devices.length) {
    fail('没有已连接的设备');
    hint('手机开 USB 调试 → 数据线连上 → 手机弹窗点「允许」');
    hint('或者用无线调试：adb connect <手机IP>:5555');
    return 1;
  }
  info(`设备：${adb.devices.join(', ')}`);

  const r = spawnSync(adb.path, ['install', '-r', apk], { encoding: 'utf8', windowsHide: true });
  const out = `${r.stdout || ''}${r.stderr || ''}`.trim();
  console.log(c.dim(out));
  if (r.status === 0 && /Success/i.test(out)) {
    ok('已安装');
    hint('打开 App，设置面板里填服务器地址和 key（如果构建时没预置）');
    return 0;
  }
  fail('安装失败');
  if (/INSTALL_FAILED_UPDATE_INCOMPATIBLE/i.test(out)) {
    hint('包名相同但签名不同 —— 先卸载旧版：adb uninstall dev.hermes.remote');
  } else if (/INSTALL_FAILED_VERSION_DOWNGRADE/i.test(out)) {
    hint('版本号比已装的低，加 -d 或先卸载');
  }
  return 1;
}

module.exports = { install, newestApk };
