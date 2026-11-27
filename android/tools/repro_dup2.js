// 复现「长对话切后台再回来，同一个思考过程和正文出现两份」。
// 现场特征：history 里已经有这条回复（上一次重建/收尾时落过盘，带 reasoning），
// 而 ChatHub 里还留着同一请求的一个 !done 快照（acc/reasoning 都短于历史里的完整版）。
// 旧版会 attachRunning 再画一份 -> 两个思考块 + 两段正文。
const fs = require('fs');
const { JSDOM } = require('jsdom');

const PAGE = process.argv[2];
const html = fs.readFileSync(PAGE, 'utf8');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function makePage(opts) {
  const state = { jobs: opts.jobs || [], seed: opts.seed || {}, released: [] };
  const dom = new JSDOM(html, {
    runScripts: 'dangerously', pretendToBeVisual: true, url: 'http://hermes.local/',
    beforeParse(window) {
      Object.keys(state.seed).forEach(k => {
        try { window.localStorage.setItem(k, state.seed[k]); } catch (e) {}
      });
      window.HERMES_CFG = {
        backends: [{ id: 'desktop', name: '台式机', base: 'http://192.168.1.10:8642',
                     key: 'test-key', model: 'mobile', panel: '' }]
      };
      window.HermesBridge = {
        post() {}, approve() {}, abort() {}, openUrl() {},
        probe(id) { setTimeout(() => window.__hs && window.__hs.p(id, true), 0); },
        jobs() { return JSON.stringify(state.jobs); },
        release(id) { state.released.push(id); }
      };
    }
  });
  return { w: dom.window, state };
}

const POEM = '孔雀东南飞，五里一徘徊。十三能织素，十四学裁衣。'.repeat(60);   // 约 1500 字
const REASON = '用户要《孔雀东南飞》原文，我得先联网核对版本，再整段输出。'.repeat(20);

function stats(w) {
  const dB = w.document;
  return {
    ai: dB.querySelectorAll('#log .msg.ai').length,
    think: dB.querySelectorAll('#log .think').length,
    live: dB.querySelectorAll('#log .think.live').length,
    metas: Array.from(dB.querySelectorAll('#log .meta')).map(n => n.textContent).slice(-3)
  };
}

(async function run() {
  console.log('页面: ' + PAGE);

  // S1：history 已有完整回复 + 原生层还有同一请求的在途快照
  {
    const seed = { 'hm_b_desktop_hist': JSON.stringify([
      { role: 'user', content: '输出孔雀东南飞原文' },
      { role: 'assistant', content: POEM, reasoning: REASON }
    ]) };
    const P = makePage({
      seed,
      jobs: [{ id: 'desktop:r3_live', acc: POEM.slice(0, 600), reasoning: REASON.slice(0, 300),
               done: false, failed: false, err: '' }]
    });
    await sleep(120);
    const s = stats(P.w);
    console.log('S1 历史已落盘 + 在途快照: ai=' + s.ai + ' think=' + s.think + ' live=' + s.live +
                ' release=' + JSON.stringify(P.state.released));
    console.log('S1 => ' + (s.ai > 1 || s.think > 1 ? 'REPRO 重复' : 'OK 单份'));
    P.w.close();
  }

  // S2：旧版重复落盘留下的历史（相邻两条一样的 assistant），没有任何在途作业
  {
    const seed = { 'hm_b_desktop_hist': JSON.stringify([
      { role: 'user', content: '输出孔雀东南飞原文' },
      { role: 'assistant', content: POEM, reasoning: REASON },
      { role: 'assistant', content: POEM, reasoning: REASON }
    ]) };
    const P = makePage({ seed, jobs: [] });
    await sleep(120);
    const s = stats(P.w);
    const after = JSON.parse(P.w.localStorage.getItem('hm_b_desktop_hist') || '[]');
    console.log('S2 历史里已有重复条目: ai=' + s.ai + ' think=' + s.think +
                ' 落盘条数=' + after.length);
    console.log('S2 => ' + (s.ai > 1 || s.think > 1 ? 'REPRO 重复' : 'OK 单份') +
                (after.length === 2 ? ' (历史已自动清理)' : ' (历史未清理)'));
    P.w.close();
  }

  // S3：历史里是上次中断落的半截，原生层里这次跑完了（更全）—— 应替换历史、只画一份
  {
    const seed = { 'hm_b_desktop_hist': JSON.stringify([
      { role: 'user', content: '输出孔雀东南飞原文' },
      { role: 'assistant', content: POEM.slice(0, 600) }
    ]) };
    const P = makePage({
      seed,
      jobs: [{ id: 'desktop:r4_done', acc: POEM, reasoning: REASON, done: true, failed: false, err: '' }]
    });
    await sleep(120);
    const s = stats(P.w);
    const after = JSON.parse(P.w.localStorage.getItem('hm_b_desktop_hist') || '[]');
    const ai = after.filter(m => m.role === 'assistant');
    console.log('S3 历史半截 + 在途完整: ai=' + s.ai + ' think=' + s.think +
                ' 落盘条数=' + after.length + ' 正文长度=' + (ai.length ? ai[0].content.length : 0));
    console.log('S3 => ' + (s.ai === 1 && after.length === 2 && ai.length === 1 && ai[0].content.length === POEM.length
                ? 'OK 合并成一份' : 'CHECK'));
    P.w.close();
  }
})();
