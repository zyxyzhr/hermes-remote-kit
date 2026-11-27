// v0.4.1 回归：跨后端切换 + 连接中断
//   T13 思考/正文在途时切后端 —— 回复不能丢，也不能串到另一个后端的会话里
//   T14 链路中断但已有正文 —— 保留半截并落历史，不弹红框
//   T15 只有思考就中断 —— 思考块保留，红框无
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

function makePage() {
  const state = { posts: [], aborts: [] };
  const dom = new JSDOM(html, {
    runScripts: 'dangerously', pretendToBeVisual: true, url: 'http://hermes.local/',
    beforeParse(w) {
      w.HERMES_CFG = { apiKey: 'k', backends: [
        { id: 'desktop', name: '台式机', base: 'http://192.168.1.10:8642', key: 'k1', model: 'mobile', panel: '' },
        { id: 'laptop', name: '笔记本', base: 'http://192.168.1.11:8642', key: 'k2', model: 'mobile', panel: '' }
      ] };
      w.HermesBridge = {
        post(id, url, key, sid, body) { state.posts.push({ id, url, sid }); },
        probe(id) { setTimeout(() => w.__hs.p(id, true), 5); },
        approve() {}, abort(id) { state.aborts.push(id); }, openUrl() {},
        jobs() { return '[]'; }
      };
    }
  });
  return { dom, w: dom.window, d: dom.window.document, state };
}
const logText = (d) => d.getElementById('log').textContent;
const metas = (d) => Array.from(d.querySelectorAll('#log .meta')).map(e => e.textContent);
const hist = (w, be) => JSON.parse(w.localStorage.getItem('hm_b_' + be + '_hist') || '[]');

async function switchTo(d, id) {
  d.getElementById('who').click();          // 打开面板时才会重绘 beList
  await sleep(60);
  const rows = Array.from(d.getElementById('beList').children);
  const idx = id === 'laptop' ? 1 : 0;
  rows[idx].click();
}

(async () => {
  // ================= T13 在途切后端 =================
  {
    const P = makePage();
    const { w, d } = P;
    await sleep(200);

    d.getElementById('input').value = '讲个长故事';
    d.getElementById('send').click();
    await sleep(50);
    const rid = P.state.posts[0].id;
    check('T13 请求 id 带后端前缀', rid.indexOf('desktop:') === 0, rid);

    w.__hs.r(rid, '我先想想结构……');
    await sleep(60);
    await switchTo(d, 'laptop');          // 思考中途切走
    await sleep(120);
    check('T13 切走后旧后端请求没有被 abort', P.state.aborts.length === 0, JSON.stringify(P.state.aborts));
    check('T13 笔记本视图里看不到台式机的思考', logText(d).indexOf('我先想想结构') < 0);

    w.__hs.d(rid, '从前有座山，');
    w.__hs.d(rid, '山里有座庙。');
    await sleep(120);
    check('T13 切走后仍在收流（笔记本视图不串字）', logText(d).indexOf('从前有座山') < 0);

    w.__hs.k(rid);
    await sleep(150);

    const hd = hist(w, 'desktop');
    const asst = hd.filter(m => m.role === 'assistant');
    check('T13 回复落进台式机历史', asst.length === 1 && asst[0].content.indexOf('山里有座庙') >= 0,
      JSON.stringify(hd).slice(0, 200));
    check('T13 思考过程一起落盘', asst[0] && asst[0].reasoning && asst[0].reasoning.indexOf('我先想想') >= 0);
    check('T13 没有串进笔记本历史', hist(w, 'laptop').length === 0, JSON.stringify(hist(w, 'laptop')));

    await switchTo(d, 'desktop');         // 切回来
    await sleep(200);
    check('T13 切回台式机后回复完整显示',
      logText(d).indexOf('山里有座庙') >= 0 && logText(d).indexOf('我先想想结构') >= 0,
      logText(d).slice(0, 160));
    check('T13 切回后仍只有一个正文气泡',
      d.querySelectorAll('#log .msg.ai').length === 1,
      String(d.querySelectorAll('#log .msg.ai').length));
    w.close();
  }

  // ================= T14 中断但已有正文 =================
  {
    const P = makePage();
    const { w, d } = P;
    await sleep(200);
    d.getElementById('input').value = '写点什么';
    d.getElementById('send').click();
    await sleep(50);
    const rid = P.state.posts[0].id;
    w.__hs.d(rid, '这是已经收到的半截正文。');
    await sleep(80);
    w.__hs.e(rid, 'Software caused connection abort');
    await sleep(120);

    check('T14 正文没被错误覆盖掉', logText(d).indexOf('这是已经收到的半截正文') >= 0, logText(d).slice(0, 160));
    check('T14 不弹红框', d.querySelector('#log .msg.ai.err') === null);
    check('T14 提示中断原因', metas(d).some(t => t.indexOf('连接中断') >= 0 && t.indexOf('Software caused') >= 0),
      metas(d).join(' | '));
    const hd = hist(w, 'desktop');
    check('T14 半截正文已落历史',
      hd.length === 2 && hd[1].role === 'assistant' && hd[1].content.indexOf('半截正文') >= 0,
      JSON.stringify(hd).slice(0, 200));
    w.close();
  }

  // ================= T15 只有思考就中断 =================
  {
    const P = makePage();
    const { w, d } = P;
    await sleep(200);
    d.getElementById('input').value = '想一想';
    d.getElementById('send').click();
    await sleep(50);
    const rid = P.state.posts[0].id;
    w.__hs.r(rid, '我正在推演这个问题的解法……');
    await sleep(60);
    w.__hs.e(rid, 'Software caused connection abort');
    await sleep(120);

    check('T15 思考块还在', d.querySelector('#log .think') !== null);
    check('T15 不弹红框', d.querySelector('#log .msg.ai.err') === null);
    check('T15 提示已保留思考', metas(d).some(t => t.indexOf('已保留思考') >= 0), metas(d).join(' | '));
    check('T15 没有多余空气泡', d.querySelectorAll('#log .msg.ai').length === 0,
      String(d.querySelectorAll('#log .msg.ai').length));
    check('T15 按钮已复位', w.getComputedStyle(d.getElementById('send')).display !== 'none');
    w.close();
  }

  console.log('\n' + (fail ? 'FAILED' : 'ALL PASS') + '  pass=' + pass + ' fail=' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
