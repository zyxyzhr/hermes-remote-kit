#!/usr/bin/env node
'use strict';
// hermes-remote-kit CLI 入口。
// 设计原则：每个命令都能单独跑、失败时告诉你哪一段断了、不引第三方依赖。

const { c } = require('../src/ui');

const USAGE = `
${c.bold('hermes-remote')} — 把 Hermes Agent 装进口袋

${c.bold('用法')}
  hermes-remote <command> [options]

${c.bold('命令')}
  init       交互式生成配置（服务器地址 / key / 模型）
  doctor     检查整条链路：JDK / SDK / adb / Tailscale / 后端鉴权
  build      构建 APK（需要 JDK 17+ 和 Android SDK）
  install    用 adb 装到手机
  help       显示这段帮助

${c.bold('常见流程')}
  hermes-remote doctor          ${c.dim('# 先看哪一段是红的')}
  hermes-remote init            ${c.dim('# 填服务器地址和 key')}
  hermes-remote build           ${c.dim('# 出 APK')}
  hermes-remote install         ${c.dim('# 推到手机')}

${c.bold('环境变量')}
  JAVA_HOME      JDK 17+ 根目录
  ANDROID_HOME   Android SDK 根目录（要有 build-tools 和 platforms）
  NO_COLOR       设成 1 关掉颜色

${c.dim('文档：https://github.com/zyxyzhr/hermes-remote-kit')}
`;

async function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0];

  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
    console.log(USAGE);
    return 0;
  }

  const rest = argv.slice(1);
  if (rest.includes('--help') || rest.includes('-h')) {
    console.log(USAGE);
    return 0;
  }

  switch (cmd) {
    case 'init': {
      const { init } = require('../src/cmd/init');
      return init(rest);
    }
    case 'doctor': {
      const { doctor } = require('../src/cmd/doctor');
      return doctor(rest);
    }
    case 'build': {
      const { build } = require('../src/cmd/build');
      return build(rest);
    }
    case 'install': {
      const { install } = require('../src/cmd/install');
      return install(rest);
    }
    case 'version':
    case '--version':
    case '-v': {
      console.log(require('../package.json').version);
      return 0;
    }
    default:
      console.error(c.red(`未知命令：${cmd}`));
      console.log(USAGE);
      return 1;
  }
}

main()
  .then((code) => process.exit(typeof code === 'number' ? code : 0))
  .catch((e) => {
    console.error(c.red('出错：') + (e && e.message ? e.message : String(e)));
    if (process.env.DEBUG) console.error(e);
    process.exit(1);
  });
