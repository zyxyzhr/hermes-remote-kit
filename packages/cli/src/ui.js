'use strict';
// 极简 UI 层：不引第三方依赖（chalk/ora 之类），保证 npx 冷启动够快。

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const wrap = (code) => (s) => (useColor ? `\u001b[${code}m${s}\u001b[0m` : String(s));

const c = {
  red: wrap(31),
  green: wrap(32),
  yellow: wrap(33),
  blue: wrap(34),
  cyan: wrap(36),
  dim: wrap(2),
  bold: wrap(1),
};

const mark = {
  ok: () => c.green('  ok  '),
  warn: () => c.yellow(' warn '),
  fail: () => c.red(' fail '),
  skip: () => c.dim(' skip '),
};

function line(status, title, detail) {
  const tag = mark[status] ? mark[status]() : mark.skip();
  const d = detail ? c.dim(String(detail)) : '';
  console.log(`${tag} ${title}${d ? '  ' : ''}${d}`);
}

const info = (s) => console.log(c.cyan('==> ') + s);
const ok = (s) => console.log(c.green('OK  ') + s);
const warn = (s) => console.log(c.yellow('warn ') + s);
const fail = (s) => console.log(c.red('FAIL ') + s);
const hint = (s) => console.log(c.dim('     ' + s));

function header(title) {
  console.log('\n' + c.bold(title));
}

module.exports = { c, line, info, ok, warn, fail, hint, header };
