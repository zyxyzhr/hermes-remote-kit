'use strict';
// init：把「我要连哪台机器」问清楚，写成 assets/config.json。
//
// 三种模式：
//   1. 交互（TTY）：一路问下去
//   2. 参数：--base --key --model --name --panel，缺的才问
//   3. 非 TTY（管道 / Agent 执行）：按行读 stdin，缺的取默认值，永不阻塞

const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { header, info, ok, warn, hint, c } = require('../ui');

function pickTarget(cwd) {
  const inRepo = path.join(cwd, 'android', 'assets');
  if (fs.existsSync(inRepo)) return path.join(inRepo, 'config.json');
  return path.join(os.homedir(), '.hermes-remote', 'config.json');
}

function normalizeBase(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
  return s.replace(/\/+$/, '');
}

function parseFlags(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      out[key] = next;
      i++;
    } else {
      out[key] = true;
    }
  }
  return out;
}

async function init(argv) {
  const cwd = process.cwd();
  const flags = parseFlags(argv);
  const target = pickTarget(cwd);

  header('Hermes Remote — init');
  console.log(c.dim(`配置文件：${target}\n`));

  let existing = { model: 'mobile', backends: [] };
  try {
    if (fs.existsSync(target)) existing = JSON.parse(fs.readFileSync(target, 'utf8'));
  } catch (e) {}
  const prev = (existing.backends && existing.backends[0]) || {};

  // 非 TTY：一次性读所有行备用，永不阻塞
  let piped = null;
  if (!process.stdin.isTTY) {
    piped = [];
    const rlIn = readline.createInterface({ input: process.stdin, terminal: false });
    for await (const l of rlIn) piped.push(String(l).trim());
    rlIn.close();
  }

  const answers = {
    name: flags.name || null,
    base: flags.base || null,
    key: flags.key !== undefined ? String(flags.key) : null,
    model: flags.model || null,
    panel: flags.panel || null,
  };

  let rl = null;
  let cursor = 0;
  if (process.stdin.isTTY) {
    rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  }

  const ask = async (label, dflt, fromFlag) => {
    if (fromFlag !== null && fromFlag !== undefined) {
      console.log(`${label} ${c.dim('→')} ${fromFlag}`);
      return String(fromFlag);
    }
    if (piped) {
      const v = cursor < piped.length ? piped[cursor++] : '';
      const val = v || dflt || '';
      console.log(`${label} ${c.dim('→')} ${val}`);
      return val;
    }
    const suffix = dflt ? c.dim(` [${dflt}]`) : '';
    const a = (await new Promise((res) => rl.question(`${label}${suffix}: `, res))).trim();
    return a || dflt || '';
  };

  try {
    const name = await ask('给这台服务器起个名字', prev.name || '我的服务器', answers.name);
    const base = normalizeBase(await ask('服务器地址（Tailscale 内网 IP:端口）', prev.base || '', answers.base));
    const key = await ask('API key（和服务器 API_SERVER_KEY 一致，留空则首次启动时填）', prev.key || '', answers.key);
    const model = await ask('模型名', prev.model || existing.model || 'mobile', answers.model);
    const panel = await ask('面板地址（可选）', prev.panel || '', answers.panel);

    const cfg = {
      model,
      backends: [
        {
          id: prev.id || 'default',
          name,
          base,
          key,
          model,
          panel: panel ? normalizeBase(panel) : '',
        },
      ],
    };
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, JSON.stringify(cfg, null, 2) + '\n', 'utf8');

    ok(`已写入 ${target}`);
    hint(`地址：${base || '(空，首次启动 App 内填)'}`);
    hint(`模型：${model}`);
    if (!key) warn('key 为空 —— App 首次启动会弹设置面板');
    console.log('\n下一步：');
    hint('hermes-remote doctor   检查整条链路');
    hint('hermes-remote build    出 APK');
    hint('hermes-remote install  装到手机');
  } finally {
    if (rl) rl.close();
  }
  return 0;
}

module.exports = { init, normalizeBase };
