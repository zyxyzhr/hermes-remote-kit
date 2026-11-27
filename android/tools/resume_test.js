// v0.4.0 回归：页面被系统回收重建后，在途回复能不能接回来。
// 覆盖三种情形：
//   T10 原生层还在跑  -> 从 jobs() 快照接回气泡、继续追显、完成时落历史
//   T11 原生层已跑完但页面没取走 -> 直接落进历史 + release
//   T12 进程被杀（原生层缓冲也没了）-> 用 localStorage 里的半截内容补出来
const fs = require('fs');
const { JSDOM } = require('jsdom');

const PAGE = process.argv[2];
const html = fs.readFileSync(PAGE, 'utf8');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('[PASS] ' + name); }
  else { fail++; console.log('[FAIL] ' + name + (detail ? ' -> ' + detail : '')); }
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function makePage(opts) {
  const state = {
    sent: [], aborted: [], released: [], jobsCalls: 0,
    jobs: opts.jobs || [], seed: opts.seed || {}, lastId: null
  };
  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    url: 'http://hermes.local/',
    beforeParse(window) {
      Object.keys(state.seed).forEach(k => {
        try { window.localStorage.setItem(k, state.seed[k]); } catch (e) {}
      });
      window.HERMES_CFG = {
        apiKey: 'k',
        backends: [{ id: 'desktop', name: '台式机', base: 'http://192.168.1.10:8642',
                     key: 'test-key', model: 'mobile', panel: '' }]
      };
      window.HermesBridge = {
        post(id, url, key, sid, body) { state.lastId = id; state.sent.push({ id }); },
        probe(id) { setTimeout(() => window.__hs && window.__hs.p(id, true), 0); },
        approve() {}, abort(id) { state.aborted.push(id); }, openUrl() {},
        jobs() { state.jobsCalls++; return JSON.stringify(state.jobs); },
        release(id) { state.released.push(id); }
      };
    }
  });
  return { dom, w: dom.window, state };
}

(async function run() {
  // ---------------- 阶段一：先跑一个正常页面，产出一条"在途回复" ----------------
  const A = makePage({});
  await sleep(30);
  const aId = A.w.document.getElementById('input');
  aId.value = '讲个长故事';
  A.w.document.getElementById('send').click();
  const runId = A.state.lastId;
  await sleep(20);
  A.w.__hs.r(runId, '我想想先讲什么。');
  await sleep(20);
  A.w.__hs.d(runId, '从前有座山，');
  await sleep(30);
  A.w.__hs.d(runId, '山里有个庙。');
  await sleep(1300);   // 让 savePartial 的 1s 节流过去
  const partRaw = A.w.localStorage.getItem('hm_part');
  const histRaw = A.w.localStorage.getItem('hm_b_desktop_hist');
  const accBefore = Array.from(A.w.document.querySelectorAll('.msg.ai')).map(n => n.textContent).join('');
  check('阶段一：正文已流式出来', accBefore.indexOf('山里有个庙') >= 0, accBefore);
  check('阶段一：在途内容已写进 localStorage（进程被杀时的兜底）', !!partRaw && partRaw.indexOf('山里有个庙') >= 0, String(partRaw).slice(0, 80));
  A.w.close();

  // ---------------- T10 原生层还在跑，页面重建后接回 ----------------
  {
    const seed = {};
    if (histRaw) seed['hm_b_desktop_hist'] = histRaw;
    const B = makePage({
      seed,
      jobs: [{ id: runId, acc: '从前有座山，山里有个庙。', reasoning: '我想想先讲什么。',
               done: false, failed: false, err: '' }]
    });
    await sleep(40);
    const dB = B.w.document;
    const bubbles = Array.from(dB.querySelectorAll('.msg.ai'));
    check('T10 页面重建后：回复气泡被接回来了', bubbles.length === 1, '气泡数 ' + bubbles.length);
    check('T10 接回的内容 = 原生层累积的全文',
      bubbles.length === 1 && bubbles[0].textContent.indexOf('山里有个庙') >= 0,
      bubbles.length ? bubbles[0].textContent : '(无)');
    check('T10 思考过程也一并还原', dB.querySelectorAll('.think').length === 1);
    check('T10 停止按钮可用（还能中断）',
      B.w.getComputedStyle(dB.getElementById('stop')).display !== 'none');

    // 继续追显：原生层后续分片应当接上
    B.w.__hs.d(runId, '庙里有个老和尚。');
    await sleep(60);
    const b2 = Array.from(dB.querySelectorAll('.msg.ai'));
    check('T10 后续分片继续追显',
      b2.length === 1 && b2[0].textContent.indexOf('老和尚') >= 0,
      b2.length ? b2[0].textContent : '(无)');

    B.w.__hs.k(runId);
    await sleep(80);
    const hist = JSON.parse(B.w.localStorage.getItem('hm_b_desktop_hist') || '[]');
    const lastMsg = hist[hist.length - 1];
    check('T10 完成后写进历史且内容完整',
      lastMsg && lastMsg.role === 'assistant' && lastMsg.content.indexOf('老和尚') >= 0,
      lastMsg ? lastMsg.content : '(无)');
    check('T10 完成后思考过程随历史一起持久化',
      lastMsg && lastMsg.reasoning && lastMsg.reasoning.indexOf('我想想') >= 0);
    check('T10 完成后通知原生层丢缓冲', B.state.released.indexOf(runId) >= 0);
    check('T10 完成后按钮复位',
      B.w.getComputedStyle(dB.getElementById('send')).display !== 'none');
    B.w.close();
  }

  // ---------------- T11 已跑完但页面没取走：直接落历史 ----------------
  {
    const seed = {};
    if (histRaw) seed['hm_b_desktop_hist'] = histRaw;
    const C = makePage({
      seed,
      // job id 带后端前缀（v0.4.1）：页面只认当前后端的作业
      jobs: [{ id: 'desktop:r9_done', acc: '完整的最终回复。', reasoning: '', done: true, failed: false, err: '' }]
    });
    await sleep(40);
    const dC = C.w.document;
    const hist = JSON.parse(C.w.localStorage.getItem('hm_b_desktop_hist') || '[]');
    const lastMsg = hist[hist.length - 1];
    check('T11 已结束的作业落进历史',
      lastMsg && lastMsg.role === 'assistant' && lastMsg.content.indexOf('完整的最终回复') >= 0,
      lastMsg ? lastMsg.content : '(无)');
    check('T11 该作业被 release', C.state.released.indexOf('desktop:r9_done') >= 0);
    check('T11 不重复渲染成在途气泡', C.w.getComputedStyle(dC.getElementById('stop')).display === 'none');
    C.w.close();
  }

  // ---------------- T12 进程被杀：只有半截 partial ----------------
  {
    const seed = {
      'hm_b_desktop_hist': JSON.stringify([{ role: 'user', content: '讲个长故事' }]),
      'hm_part': JSON.stringify({ id: 'dead', acc: '讲到一半就被杀了。', reasoning: '' })
    };
    const D = makePage({ seed, jobs: [] });
    await sleep(40);
    const dD = D.w.document;
    const bubbles = Array.from(dD.querySelectorAll('.msg.ai'));
    check('T12 半截回复被补出来', bubbles.length === 1 && bubbles[0].textContent.indexOf('讲到一半') >= 0,
      bubbles.length ? bubbles[0].textContent : '(无)');
    check('T12 提示说明已中断',
      Array.from(dD.querySelectorAll('.meta')).some(n => n.textContent.indexOf('中断') >= 0));
    const hist = JSON.parse(D.w.localStorage.getItem('hm_b_desktop_hist') || '[]');
    check('T12 半截内容也进历史（不会下次又消失）',
      hist.length === 2 && hist[1].content.indexOf('讲到一半') >= 0);
    check('T12 partial 用完即清', !D.w.localStorage.getItem('hm_part'));
    D.w.close();
  }

  console.log('\n' + (fail === 0 ? 'ALL PASS' : 'FAILED') + '  pass=' + pass + ' fail=' + fail);
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => { console.error('TEST ERROR', e); process.exit(2); });
