// 复现「页面没被回收、只是切后台再回来」时 onResume 反复触发 __hsResume 造成的重复。
// 真机日志序列（0.4.5）：
//   16:53:04 onresume -> attach 一份（job !done，reasoning 2525）
//   16:53:17 onresume -> partial raw=4252   （resumedIds 短路 -> resumeJobs 返回 false）
//   16:53:21 onresume -> partial raw=5398   history 里还多出 a1<我>
//   16:53:24 onresume -> partial raw=5844
// 结果屏幕上 4 个思考块、3 段正文。
const fs = require('fs');
const { JSDOM } = require('jsdom');

const PAGE = process.argv[2];
const html = fs.readFileSync(PAGE, 'utf8');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function makePage(opts) {
  const state = { sent: [], released: [], jobs: opts.jobs || [], seed: opts.seed || {}, lastId: null };
  const dom = new JSDOM(html, {
    runScripts: 'dangerously', pretendToBeVisual: true, url: 'http://hermes.local/',
    beforeParse(window) {
      Object.keys(state.seed).forEach(k => { try { window.localStorage.setItem(k, state.seed[k]); } catch (e) {} });
      window.HERMES_CFG = {
        backends: [{ id: 'desktop', name: '台式机', base: 'http://192.168.1.10:8642',
                     key: 'test-key', model: 'mobile', panel: '' }]
      };
      window.HermesBridge = {
        post(id) { state.lastId = id; state.sent.push(id); },
        probe(id) { setTimeout(() => window.__hs && window.__hs.p(id, true), 0); },
        approve() {}, abort() {}, openUrl() {},
        jobs() { return JSON.stringify(state.jobs); },
        release(id) { state.released.push(id); }
      };
    }
  });
  return { w: dom.window, state };
}

const REASON = '用户要一篇末世重生的中文短篇小说，我得先把危机设定的因果链想清楚。'.repeat(40);
const BODY = '我重生了，重生在奶龙危机降临的前三天。凌晨四点五十一分，我摸了摸左手小指的疤。';

(async function run() {
  const P = makePage({});
  await sleep(40);
  const w = P.w, doc = w.document;
  doc.getElementById('input').value = '以“我重生了”为开头写一篇末世重生小说';
  doc.getElementById('send').click();
  const rid = P.state.lastId;
  await sleep(20);

  // 流式：先吐思考，正文还没出来
  for (let i = 0; i < 40; i++) { w.__hs.r(rid, REASON.slice(i * 40, (i + 1) * 40)); await sleep(5); }
  await sleep(1300);   // 让 savePartial 的静默 800ms / 3s 节流落一次 part

  // 原生层里这条还在跑（页面从没被回收，只是切了后台）
  P.state.jobs = [{ id: rid, acc: '', reasoning: REASON, done: false, failed: false, err: '' }];

  // 连续 4 次切后台/回前台：MainActivity.onResume 每次都调 __hsResume()
  for (let k = 1; k <= 4; k++) {
    // 切后台期间流式还在继续（原生层在收帧），part 会被周期性重写
    w.__hs.r(rid, REASON.slice(0, 40));
    w.__hs.d(rid, '正文第' + k + '段：' + BODY);
    await sleep(950);
    w.__hsResume();
    await sleep(80);
  }

  const thinks = doc.querySelectorAll('#log .think').length;
  const ais = doc.querySelectorAll('#log .msg.ai').length;
  const metas = Array.from(doc.querySelectorAll('#log .meta')).map(n => n.textContent);
  const hist = JSON.parse(w.localStorage.getItem('hm_b_desktop_hist') || '[]');
  const histAi = hist.filter(m => m.role === 'assistant');

  console.log('4 次 onResume 后: think=' + thinks + ' ai气泡=' + ais);
  console.log('meta=' + JSON.stringify(metas.slice(-4)));
  console.log('落盘 assistant 条数=' + histAi.length + ' 各长度=' + JSON.stringify(histAi.map(m => String(m.content).length)));
  const bad = thinks > 1 || ais > 1 || histAi.length > 0;
  console.log(bad ? '=> REPRO: 同一条回复被画了 ' + thinks + ' 份' : '=> OK: 只有一份，且没往历史塞半截');
  w.close();
})();
