// 端到端：真实服务端 SSE -> 真实页面逻辑（jsdom）-> 断言渲染结果
// 假桥只负责"发请求 + 把分片喂回页面"，解析规则与 Java 层 parseSse 一致。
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

const dom = new JSDOM(html, {
  runScripts: 'dangerously', pretendToBeVisual: true, url: 'http://hermes.local/',
  beforeParse(window) {
    window.HERMES_CFG = { apiKey: BE.key, model: BE.model, backends: [BE] };
    window.HermesBridge = {
      post(id, url, key, sid, body) { pending = { id, url, key, sid, body: JSON.parse(body), window }; },
      probe(id) { setTimeout(() => window.__hs.p(id, true), 0); },
      approve() {}, abort(id) { abortedId = id; }, openUrl() {}
    };
  }
});
const w = dom.window, d = w.document;
let pending = null, abortedId = null;

function sseRequest({ url, key, sid, body }) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const payload = JSON.stringify(body);
    const req = http.request({
      hostname: u.hostname, port: u.port, path: u.pathname, method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
        'Authorization': 'Bear' + 'er ' + key,
        'X-Hermes-Session-Id': sid || '',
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
          if (line === '') {
            if (data.length) emit(ev, data.join('\n'));
            ev = ''; data = [];
            continue;
          }
          if (line[0] === ':') continue;
          if (line.startsWith('event:')) { ev = line.slice(6).trim(); continue; }
          if (line.startsWith('data:')) {
            let v = line.slice(5);
            if (v.startsWith(' ')) v = v.slice(1);
            data.push(v);
          }
        }
      });
      res.on('end', () => { if (data.length) emit(ev, data.join('\n')); resolve(); });
    });
    req.on('error', reject);
    req.write(payload); req.end();
  });
}

let reasoningChunks = 0, dataChunks = 0;
function emit(evName, payload) {
  if (payload === '[DONE]') return;
  if (evName === 'error') { w.__hs.e(pending.id, payload); return; }
  if (evName === 'approval.request') { w.__hs.a(pending.id, payload); return; }
  let j; try { j = JSON.parse(payload); } catch (e) { return; }
  const ch = j.choices && j.choices[0];
  if (!ch) return;
  const dl = ch.delta || ch.message || {};
  if (dl.reasoning_content) { reasoningChunks++; w.__hs.r(pending.id, dl.reasoning_content); }
  if (dl.content) { dataChunks++; w.__hs.d(pending.id, dl.content); }
  if (ch.finish_reason === 'length') w.__hs.n(pending.id, '已达到单次回复长度上限，可以让它接着写');
}

(async function run() {
  await sleep(30);
  d.getElementById('input').value = '用一句话说明流式输出，并带一个英文单词 stream。';
  d.getElementById('send').click();
  check('页面发起请求', pending !== null && pending.body.stream === true);
  check('请求带会话 id', !!pending.sid, String(pending.sid));
  await sseRequest(pending);
  const id = pending.id;
  w.__hs.k(id);
  await sleep(200);

  const bubbles = Array.from(d.querySelectorAll('.msg.ai'));
  const thinks = Array.from(d.querySelectorAll('.think'));
  const text = bubbles.map(b => b.textContent).join('');
  console.log('\n--- 渲染结果 ---');
  console.log('分片数: reasoning=' + reasoningChunks + ' content=' + dataChunks);
  console.log('气泡数: ' + bubbles.length + ' / 思考块数: ' + thinks.length);
  console.log('正文: ' + text.slice(0, 160));
  if (thinks.length) console.log('思考摘要: ' + thinks[0].querySelector('.lbl').textContent.slice(0, 60));

  check('收到真实正文分片', dataChunks > 0, 'chunks=' + dataChunks);
  check('正文字数 > 10', text.length > 10, 'len=' + text.length);
  check('结束后无 streaming 光标', bubbles.every(b => !b.classList.contains('streaming')));
  check('结束后 send 复位 / stop 隐藏',
    w.getComputedStyle(d.getElementById('send')).display !== 'none' &&
    w.getComputedStyle(d.getElementById('stop')).display === 'none');
  if (reasoningChunks > 0) {
    check('思考块已折叠且不再是 live',
      thinks.length === 1 && !thinks[0].classList.contains('live') && !thinks[0].classList.contains('open'));
    check('折叠态标题固定为「思考过程」',
      thinks[0].querySelector('.lbl').textContent === '思考过程');
    check('折叠态有内容预览', thinks[0].querySelector('.prev').textContent.length > 0);
    // 回看：点开仍能看到完整思考
    thinks[0].querySelector('.th').click();
    check('点开能看到完整思考正文',
      thinks[0].classList.contains('open') && thinks[0].querySelector('.tb').textContent.length > 20);
  } else {
    console.log('(本次模型未返回 reasoning_content，跳过思考块断言)');
  }
  const hist = JSON.parse(w.localStorage.getItem('hm_b_desktop_hist') || '[]');
  check('历史写入 user+assistant', hist.length === 2 && hist[1].role === 'assistant');
  check('历史里的正文与界面一致', hist[1] && hist[1].content === text);
  if (reasoningChunks > 0) check('历史里带思考过程', !!(hist[1] && hist[1].reasoning));

  console.log('\n' + (fail === 0 ? 'ALL PASS' : 'FAILED') + '  pass=' + pass + ' fail=' + fail);
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => { console.error('E2E ERROR', e); process.exit(2); });
