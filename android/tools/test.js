// v0.2.8 回归测试：在 jsdom 里加载真实的 index.html，用假 HermesBridge 驱动 SSE 回调。
// 覆盖：流式输出、停止（含迟到回调）、思考过程折叠回看、notice、历史配额降级。
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const PAGE = process.argv[2] || 'D:/Hermes WorkSpace/跨机协作/手机端APK/apk_v9/assets/index.html';
const html = fs.readFileSync(PAGE, 'utf8');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('[PASS] ' + name); }
  else { fail++; console.log('[FAIL] ' + name + (detail ? ' -> ' + detail : '')); }
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const sent = [];        // 记录 bridge.post 调用
const aborted = [];     // 记录 bridge.abort 调用
const approvals = [];   // 记录 bridge.approve 调用
let lastId = null;

const dom = new JSDOM(html, {
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  url: 'http://hermes.local/',
  beforeParse(window) {
    window.HERMES_CFG = {
      apiKey: 'test-key', model: 'mobile',
      backends: [{ id: 'desktop', name: '台式机', base: 'http://192.168.1.10:8642',
                   key: 'test-key', model: 'mobile', panel: '' }]
    };
    window.HermesBridge = {
      post(id, url, key, sid, body) {
        lastId = id;
        sent.push({ id, url, sid, body: JSON.parse(body) });
        // 真机由原生线程回调，这里留空由测试手动驱动
      },
      probe(id) { setTimeout(() => window.__hs && window.__hs.p(id, true), 0); },
      approve(id, url, key, body) { approvals.push({ id, url, body: JSON.parse(body) }); },
      abort(id) { aborted.push(id); },
      openUrl() {}
    };
  }
});

const w = dom.window, d = w.document;
const $ = (s) => d.querySelector(s);
const $id = (s) => d.getElementById(s);
const log = () => $id('log');
const thinkBoxes = () => Array.from(d.querySelectorAll('.think'));
const bubbles = () => Array.from(d.querySelectorAll('.msg.ai'));
const metas = () => Array.from(d.querySelectorAll('.meta')).map(n => n.textContent);
const hist = () => JSON.parse(w.localStorage.getItem('hm_b_desktop_hist') || '[]');

// 按钮可见性必须看 computed：CSS 里 #stop 是 display:none，
// 光看 style.display（内联）会把"其实看不见"误判成可见。
const vis = (n) => w.getComputedStyle(n).display !== 'none';

function sendMsg(text) {
  $id('input').value = text;
  $id('send').click();
  return lastId;
}

(async function run() {
  await sleep(30);
  check('初始化：发送按钮可见、停止隐藏',
    w.getComputedStyle($id('send')).display !== 'none' &&
    w.getComputedStyle($id('stop')).display === 'none');

  // ---------- T1 流式输出 ----------
  let id = sendMsg('你好');
  check('T1 post 被调用且 stream=true', sent.length === 1 && sent[0].body.stream === true);
  check('T1 发送中：停止按钮出现', vis($id('stop')) && !vis($id('send')));

  w.__hs.r(id, '先想一下重点');
  await sleep(30);
  check('T1 思考块生成且展开中',
    thinkBoxes().length === 1 && thinkBoxes()[0].classList.contains('open') &&
    thinkBoxes()[0].classList.contains('live'));

  w.__hs.d(id, '你');
  await sleep(40);
  let tb = thinkBoxes()[0];
  check('T1 正文首个分片后思考块自动收起',
    !tb.classList.contains('live') && !tb.classList.contains('open'));
  check('T1 折叠态有内容预览', $('.think .prev').textContent.indexOf('先想一下重点') === 0);

  w.__hs.d(id, '好');
  await sleep(80);
  check('T1 流式正文按分片累积', bubbles().length === 1 && bubbles()[0].textContent === '你好',
    bubbles().length ? bubbles()[0].textContent : 'no bubble');
  check('T1 流式中有光标动画类', bubbles()[0].classList.contains('streaming'));

  w.__hs.k(id);
  await sleep(30);
  tb = thinkBoxes()[0];
  check('T1 结束后光标动画移除', !bubbles()[0].classList.contains('streaming'));
  check('T1 结束后按钮复位', vis($id('send')) && !vis($id('stop')));
  check('T1 结束后历史落盘 2 条（user+assistant）', hist().length === 2);
  check('T1 思考过程已随历史持久化', hist()[1] && hist()[1].reasoning === '先想一下重点',
    JSON.stringify(hist()[1] || {}));
  check('T1 meta 有耗时', metas().some(t => /\ds · 台式机/.test(t)), metas().join(' | '));

  // ---------- T2 折叠回看不被后续分片抢走 ----------
  id = sendMsg('第二轮');
  w.__hs.r(id, '第二轮思考');
  await sleep(30);
  w.__hs.d(id, 'A');
  await sleep(40);
  let tb2 = thinkBoxes()[1];
  check('T2 折叠后展开', (() => { tb2.querySelector('.th').click(); return tb2.classList.contains('open'); })());
  w.__hs.d(id, 'B');
  await sleep(50);
  check('T2 正文继续流式时，用户展开的思考块保持展开', tb2.classList.contains('open'));
  check('T2 展开时标题显示「思考过程」', $id('log').querySelectorAll('.think')[1]
    .querySelector('.lbl').textContent === '思考过程');
  tb2.querySelector('.th').click();
  check('T2 再点收回且标题仍是「思考过程」(不再塞原文摘要)',
    !tb2.classList.contains('open') &&
    tb2.querySelector('.lbl').textContent === '思考过程');
  w.__hs.k(id);
  await sleep(20);

  // ---------- T3 停止：立即冻结 + 迟到回调丢弃 ----------
  const histBefore = hist().length;
  id = sendMsg('停止测试');
  w.__hs.r(id, '想着呢');
  await sleep(20);
  w.__hs.d(id, '这是一段已收到的正文');
  await sleep(60);
  $id('stop').click();
  await sleep(20);
  check('T3 点停止立即通知原生 abort', aborted[aborted.length - 1] === id, JSON.stringify(aborted));
  check('T3 停止后按钮立刻复位', vis($id('send')) && !vis($id('stop')));
  check('T3 停止后光标动画移除',
    !bubbles()[bubbles().length - 1].classList.contains('streaming'));
  check('T3 停止后保留已收到的正文',
    bubbles()[bubbles().length - 1].textContent === '这是一段已收到的正文');
  check('T3 停止提示带字数', metas().some(t => t.indexOf('已停止 · 保留已收到的') === 0), metas().join(' | '));
  check('T3 停止后思考块不再显示「思考中」',
    thinkBoxes()[thinkBoxes().length - 1].querySelector('.lbl').textContent.indexOf('思考中') < 0,
    thinkBoxes()[thinkBoxes().length - 1].querySelector('.lbl').textContent);
  const histAfterStop = hist().length;
  check('T3 停止内容已入历史', histAfterStop === histBefore + 2);

  const domBefore = log().textContent;
  w.__hs.d(id, '迟到的尾巴');
  w.__hs.r(id, '迟到的思考');
  w.__hs.e(id, 'java.io.IOException: canceled');
  w.__hs.k(id);
  await sleep(60);
  check('T3 迟到分片不写进界面', log().textContent === domBefore);
  check('T3 迟到分片不重复写历史', hist().length === histAfterStop);
  check('T3 迟到错误不弹红框', d.querySelector('.msg.ai.err') === null);

  // ---------- T4 停止时只有思考没有正文 ----------
  id = sendMsg('只有思考');
  w.__hs.r(id, '想了很多但没说');
  await sleep(30);
  $id('stop').click();
  await sleep(30);
  check('T4 空正文的思考块保留且折叠',
    thinkBoxes()[thinkBoxes().length - 1].classList.contains('open') === false &&
    thinkBoxes()[thinkBoxes().length - 1].querySelector('.tb').textContent.indexOf('想了很多但没说') === 0);
  check('T4 没有多余空气泡', bubbles().every(b => b.textContent !== '(空回复)'));

  // ---------- T5 停止时啥都没收到 ----------
  const boxesBefore = thinkBoxes().length;
  const metasBefore = metas().length;
  id = sendMsg('完全没回');
  await sleep(20);
  $id('stop').click();
  await sleep(20);
  check('T5 无内容时不留空思考块', thinkBoxes().length === boxesBefore);
  check('T5 无内容时给出「已停止」', metas().length === metasBefore + 1 && metas()[metas().length - 1] === '已停止',
    metas().join(' | '));

  // ---------- T6 notice 通道 ----------
  id = sendMsg('notice 测试');
  w.__hs.d(id, 'x');
  w.__hs.n(id, '已达到单次回复长度上限，可以让它接着写');
  await sleep(40);
  check('T6 notice 显示为 meta', metas().some(t => t.indexOf('已达到单次回复长度上限') === 0));
  w.__hs.k(id);
  await sleep(20);

  // ---------- T7 历史配额降级 ----------
  // jsdom 的 Storage 是 Proxy，给实例赋 setItem 只会变成一个新存储项，必须整个替换 window.localStorage。
  // 场景：含 5000 字以上 reasoning 的写入抛配额错，逼 persist 走第二级（reasoning 截断到 4000 字）。
  const mem = {};
  const fakeLS = {
    getItem(k) { return Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null; },
    setItem(k, v) {
      if (k.indexOf('_hist') >= 0 && typeof v === 'string' && v.length > 5000) {
        const e = new Error('QuotaExceededError'); e.name = 'QuotaExceededError'; throw e;
      }
      mem[k] = String(v);
    },
    removeItem(k) { delete mem[k]; }
  };
  Object.defineProperty(w, 'localStorage', { value: fakeLS, configurable: true, writable: true });

  id = sendMsg('配额测试');
  w.__hs.r(id, 'X'.repeat(6000));
  await sleep(20);
  w.__hs.d(id, 'ok');
  await sleep(60);
  w.__hs.k(id);
  await sleep(40);
  const hk = Object.keys(mem).filter(k => k.indexOf('_hist') >= 0)[0];
  const h = JSON.parse(mem[hk] || '[]');
  check('T7 配额失败时降级写入而非丢失', h.length > 0 && h[h.length - 2].role === 'user',
    JSON.stringify(h.map(x => x.role)));
  check('T7 降级后思考被截断到 4000 字',
    h[h.length - 1].reasoning !== undefined && h[h.length - 1].reasoning.length <= 4000,
    String(((h[h.length - 1] || {}).reasoning || '').length));

  // ---------- T9 正文先到、思考后到：思考块必须始终排在正文上方 ----------
  id = sendMsg('交错顺序');
  w.__hs.d(id, '正文先到');
  await sleep(40);
  w.__hs.r(id, '思考后到');
  await sleep(40);
  const kids = Array.from(log().children);
  const ti = kids.findIndex(n => n.classList.contains('think'));
  const bi = kids.findIndex(n => n.classList.contains('msg') && n.classList.contains('ai'));
  const aiKids = kids.filter(n => n.classList.contains('think') || (n.classList.contains('msg') && n.classList.contains('ai')));
  check('T9 思考块排在正文气泡之前（思考后到也不许被排到正文后面）',
    ti >= 0 && bi >= 0 && ti < bi, 'think@' + ti + ' bubble@' + bi);
  const lastTwo = aiKids.slice(-2);
  check('T9 本轮这一对是「先思考、后正文」',
    lastTwo.length === 2 && lastTwo[0].classList.contains('think') &&
    lastTwo[1].classList.contains('msg'),
    lastTwo.map(n => n.className).join(' > '));
  check('T9 正文已开始后才到的思考块直接以折叠态插入',
    lastTwo.length === 2 && !lastTwo[0].classList.contains('open'),
    lastTwo.length ? lastTwo[0].className : '');
  w.__hs.k(id);
  await sleep(30);
  const cs = w.getComputedStyle(thinkBoxes()[thinkBoxes().length - 1]);
  check('T9 思考块左侧有色条（和正文气泡可区分）', cs.borderLeftWidth === '3px', cs.borderLeftWidth);

  // ---------- T8 重开 App：历史里的思考过程还原成折叠块，点开能回看全文 ----------
  const histJson = JSON.stringify([
    { role: 'user', content: '上一轮的问题' },
    { role: 'assistant', content: '上一轮的回答', reasoning: '上一轮的思考过程，内容足够长以便产生两行预览' }
  ]);
  const dom2 = new JSDOM(html, {
    runScripts: 'dangerously', pretendToBeVisual: true, url: 'http://hermes.local/',
    beforeParse(window) {
      window.HERMES_CFG = { apiKey: 'test-key', model: 'mobile',
        backends: [{ id: 'desktop', name: '台式机', base: 'http://192.168.1.10:8642',
                     key: 'test-key', model: 'mobile', panel: '' }] };
      window.HermesBridge = { post() {}, probe() {}, approve() {}, abort() {}, openUrl() {} };
      try { window.localStorage.setItem('hm_b_desktop_hist', histJson); } catch (e) {}
    }
  });
  await sleep(60);
  const d2 = dom2.window.document;
  const th2 = d2.querySelector('.think');
  check('T8 重开后思考块被还原', th2 !== null);
  check('T8 还原的思考块是折叠态', th2 && !th2.classList.contains('open') && !th2.classList.contains('live'));
  check('T8 折叠态显示思考预览',
    th2 && th2.querySelector('.prev').textContent.indexOf('上一轮的思考过程') === 0);
  check('T8 历史正文也还原', d2.querySelector('.msg.ai') && d2.querySelector('.msg.ai').textContent === '上一轮的回答');
  if (th2) {
    th2.querySelector('.th').click();
    check('T8 点开能看到完整思考全文',
      th2.classList.contains('open') && th2.querySelector('.tb').textContent.length > 10);
  }

  console.log('\n' + (fail === 0 ? 'ALL PASS' : 'FAILED') + '  pass=' + pass + ' fail=' + fail);
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
