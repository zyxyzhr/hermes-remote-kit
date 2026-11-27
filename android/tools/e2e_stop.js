// 端到端：真实流式请求中途点「停止」——UI 立即复位、已收内容保留、迟到分片被丢弃
const fs = require('fs');
const http = require('http');
const { URL } = require('url');
const { JSDOM } = require('jsdom');

const PAGE = 'D:/Hermes WorkSpace/跨机协作/手机端APK/apk_v9/assets/index.html';
const CFG = JSON.parse(fs.readFileSync('D:/Hermes WorkSpace/跨机协作/手机端APK/apk_v9/assets/config.json', 'utf8'));
const BE = CFG.backends.find(b => b.id === 'desktop');
const html = fs.readFileSync(PAGE, 'utf8');

let pass = 0, fail = 0;
const check = (n, ok, d) => { ok ? pass++ : fail++; console.log((ok ? '[PASS] ' : '[FAIL] ') + n + (ok || !d ? '' : ' -> ' + d)); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

let pending = null, abortedId = null, reqRef = null, contentChunks = 0;
let stoppedAtChunk = -1;

const dom = new JSDOM(html, {
  runScripts: 'dangerously', pretendToBeVisual: true, url: 'http://hermes.local/',
  beforeParse(window) {
    window.HERMES_CFG = { apiKey: BE.key, model: BE.model, backends: [BE] };
    window.HermesBridge = {
      post(id, url, key, sid, body) { pending = { id, url, key, sid, body: JSON.parse(body) }; },
      probe(id) { setTimeout(() => window.__hs.p(id, true), 0); },
      approve() {},
      abort(id) {
        abortedId = id;
        if (reqRef) { try { reqRef.destroy(); } catch (e) {} }   // 模拟原生 disconnect 打断读取
      },
      openUrl() {}
    };
  }
});
const w = dom.window, d = w.document;

function startStream({ url, key, sid, body }) {
  const u = new URL(url);
  const payload = JSON.stringify(body);
  const req = http.request({
    hostname: u.hostname, port: u.port, path: u.pathname, method: 'POST',
    headers: {
      'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload),
      'Authorization': 'Bear' + 'er ' + key, 'X-Hermes-Session-Id': sid || '',
      'Accept': 'text/event-stream'
    }
  }, (res) => {
    let buf = '', ev = '', data = [];
    res.setEncoding('utf8');
    res.on('data', (chunk) => {
      buf += chunk;
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        let line = buf.slice(0, idx); buf = buf.slice(idx + 1);
        if (line.endsWith('\r')) line = line.slice(0, -1);
        if (line === '') { if (data.length) emit(ev, data.join('\n')); ev = ''; data = []; continue; }
        if (line[0] === ':') continue;
        if (line.startsWith('event:')) { ev = line.slice(6).trim(); continue; }
        if (line.startsWith('data:')) { let v = line.slice(5); if (v.startsWith(' ')) v = v.slice(1); data.push(v); }
      }
    });
    res.on('end', () => { if (data.length) emit(ev, data.join('\n')); });
    res.on('error', () => {});
  });
  req.on('error', () => {});
  reqRef = req;
  req.write(payload); req.end();
}

function emit(evName, payload) {
  if (payload === '[DONE]') return;
  if (evName === 'error') { w.__hs.e(pending.id, payload); return; }
  let j; try { j = JSON.parse(payload); } catch (e) { return; }
  const ch = j.choices && j.choices[0];
  if (!ch) return;
  const dl = ch.delta || ch.message || {};
  if (dl.reasoning_content) w.__hs.r(pending.id, dl.reasoning_content);
  if (dl.content) {
    contentChunks++;
    if (stoppedAtChunk >= 0) return;              // 已停止：正文分片丢弃（原生层即便还在来也不影响）
    if (stoppedAtChunk < 0) w.__hs.d(pending.id, dl.content);
    if (contentChunks === 3) {                    // 收到第 3 个正文分片时点停止
      stoppedAtChunk = contentChunks;
      console.log('--- 在第 ' + contentChunks + ' 个正文分片时点击停止 ---');
      d.getElementById('stop').click();
    }
  }
}

(async function run() {
  await sleep(30);
  d.getElementById('input').value = '请写一段 300 字左右关于城市夜景的描写，句子之间留空行。';
  d.getElementById('send').click();
  check('页面发起流式请求', pending !== null && pending.body.stream === true);
  startStream(pending);
  const id = pending.id;

  // 等到停止发生（或超时）
  for (let i = 0; i < 200 && stoppedAtChunk < 0; i++) await sleep(50);
  check('流式过程中点到了停止', stoppedAtChunk > 0, 'chunk=' + stoppedAtChunk);

  const bubbles = () => Array.from(d.querySelectorAll('.msg.ai'));
  const partial = bubbles().length ? bubbles()[bubbles().length - 1].textContent : '';
  await sleep(100);
  check('停止后通知原生 abort', abortedId === id, String(abortedId));
  check('按钮立即复位',
    w.getComputedStyle(d.getElementById('send')).display !== 'none' &&
    w.getComputedStyle(d.getElementById('stop')).display === 'none');
  check('气泡移除流式光标', bubbles().every(b => !b.classList.contains('streaming')));
  check('已收到的部分内容保留在界面', partial.length > 0, 'len=' + partial.length);
  const metas = Array.from(d.querySelectorAll('.meta')).map(n => n.textContent);
  check('给出已停止提示', metas.some(t => t.indexOf('已停止 · 保留已收到的') === 0), metas.join(' | '));

  const histLen = JSON.parse(w.localStorage.getItem('hm_b_desktop_hist') || '[]').length;
  const beforeText = d.getElementById('log').textContent;
  // 迟到分片（模拟原生层没及时收住）
  w.__hs.d(id, '★迟到的字★');
  w.__hs.r(id, '★迟到的思考★');
  w.__hs.e(id, 'java.io.IOException: unexpected end of stream');
  w.__hs.k(id);
  await sleep(120);
  check('迟到分片不写进界面', d.getElementById('log').textContent === beforeText);
  check('迟到分片不重复写历史',
    JSON.parse(w.localStorage.getItem('hm_b_desktop_hist') || '[]').length === histLen);
  check('迟到错误不弹红框', d.querySelector('.msg.ai.err') === null);
  check('停止时的部分内容已入历史',
    JSON.parse(w.localStorage.getItem('hm_b_desktop_hist') || '[]').slice(-1)[0].content === partial);

  console.log('\n已保留内容片段: ' + JSON.stringify(partial.slice(0, 60)));
  console.log((fail === 0 ? 'ALL PASS' : 'FAILED') + '  pass=' + pass + ' fail=' + fail);
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => { console.error('E2E-STOP ERROR', e); process.exit(2); });
