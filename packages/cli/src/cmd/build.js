'use strict';
// build：找到 android 工程，按平台选 build.sh / build.bat，原样透传参数。

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { header, info, fail, hint, ok, c } = require('../ui');

function findProject(cwd) {
  const cands = [path.join(cwd, 'android'), cwd];
  for (const dir of cands) {
    if (fs.existsSync(path.join(dir, 'AndroidManifest.xml')) && fs.existsSync(path.join(dir, 'src'))) return dir;
  }
  return null;
}

function hasBash() {
  const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['bash'], { encoding: 'utf8', windowsHide: true });
  return r.status === 0 && !!r.stdout.trim();
}

function build(argv) {
  const cwd = process.cwd();
  header('Hermes Remote — build');

  const proj = findProject(cwd);
  if (!proj) {
    fail('当前目录下没有 android 工程（找不到 AndroidManifest.xml + src/）');
    hint('在仓库根目录跑，或者 git clone 下来再跑');
    return 1;
  }
  info(`工程：${proj}`);

  const debug = argv.includes('--debug');
  const isWin = process.platform === 'win32';
  let cmd;
  let args;

  if (isWin && !hasBash()) {
    cmd = path.join(proj, 'build.bat');
    args = debug ? ['debug'] : [];
    info('使用 build.bat（没检测到 bash）');
  } else {
    cmd = 'bash';
    args = [path.join(proj, 'build.sh'), ...(debug ? ['--debug'] : [])];
    info('使用 build.sh');
  }

  if (isWin && cmd.endsWith('.bat')) {
    const r = spawnSync(process.env.ComSpec || 'cmd.exe', ['/c', cmd, ...args], {
      cwd: proj,
      stdio: 'inherit',
      windowsHide: false,
    });
    return r.status === null ? 1 : r.status;
  }

  const r = spawnSync(cmd, args, { cwd: proj, stdio: 'inherit' });
  if (r.error) {
    fail(r.error.message);
    hint('如果是 Windows：装 Git for Windows 就自带 bash，或者直接用 build.bat');
    return 1;
  }
  return r.status === null ? 1 : r.status;
}

module.exports = { build, findProject };
