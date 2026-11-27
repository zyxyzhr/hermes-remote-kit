// 真实 Chromium（= Android WebView 同内核）里测量布局：
// 复现「思考块被 flex 压缩成一条线」，并验证修复后高度正常。
// 用法：node layout2.js <index.html 路径>
const puppeteer = require('puppeteer-core');
const fs = require('fs');

const PAGE = process.argv[2];
const CHROME = 'C:/Users/USER/AppData/Local/Google/Chrome/Application/chrome.exe';
const html = fs.readFileSync(PAGE, 'utf8');

// page.setContent 不触发 evaluateOnNewDocument，所以把桩脚本直接拼到页面脚本前面。
const INJECT = `<script>
window.HERMES_CFG = { apiKey: 'k', model: 'mobile',
  backends: [{ id: 'desktop', name: '台式机', base: 'http://192.168.1.10:8642', key: 'k', model: 'mobile', panel: '' }] };
window.HermesBridge = {
  post: function (id) { window.__lastId = id; },
  probe: function (id) { setTimeout(function () { window.__hs && window.__hs.p(id, true); }, 0); },
  approve: function () {}, abort: function () {}, openUrl: function () {}
};
</script>`;

const patched = html.replace('<script>', INJECT + '<script>');
if (patched === html) { console.error('注入失败：页面里找不到 <script>'); process.exit(2); }

(async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'new',
    args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars']
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 393, height: 851, deviceScaleFactor: 1 });
  await page.setContent(patched, { waitUntil: 'load' });

  const result = await page.evaluate(async () => {
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    const log = document.getElementById('log');
    const input = document.getElementById('input');
    const sendBtn = document.getElementById('send');
    const diag = { whoSub: document.getElementById('whoSub').textContent, hsReady: typeof window.__hs, sent: 0 };
    for (let i = 0; i < 8; i++) {
      input.value = '第 ' + (i + 1) + ' 轮问题，用来把聊天记录撑高';
      sendBtn.click();
      const id = window.__lastId;
      if (!id) break;
      diag.sent++;
      window.__hs.r(id, '这是第 ' + (i + 1) + ' 轮的思考过程，内容要足够长才能看出两行预览的效果，再补一点字数。');
      await sleep(20);
      window.__hs.d(id, '这是第 ' + (i + 1) + ' 轮的回答正文，用来把容器撑高。'.repeat(3));
      await sleep(40);
      window.__hs.d(id, '继续补充一些正文内容，让气泡更高一些。');
      await sleep(40);
      window.__hs.k(id);
      await sleep(30);
    }
    await sleep(200);

    const kids = Array.from(log.children);
    const thinks = kids.filter(n => n.classList.contains('think'));
    const bubbles = kids.filter(n => n.classList.contains('msg') && n.classList.contains('ai'));
    const h = (n) => Math.round(n.getBoundingClientRect().height);
    return Object.assign(diag, {
      log: { clientHeight: log.clientHeight, scrollHeight: log.scrollHeight, overflowY: getComputedStyle(log).overflowY },
      thinkCount: thinks.length,
      thinkHeights: thinks.map(h),
      thinkFlex: thinks.length ? getComputedStyle(thinks[0]).flex : null,
      thinkOverflow: thinks.length ? getComputedStyle(thinks[0]).overflow : null,
      bubbleHeights: bubbles.map(h),
      prevHeight: thinks.length ? h(thinks[0].querySelector('.prev')) : null,
      headHeight: thinks.length ? h(thinks[0].querySelector('.th')) : null
    });
  });

  console.log(JSON.stringify(result, null, 2));
  const th = result.thinkHeights;
  const squashed = th.filter(x => x < 40);
  console.log('\n思考块 ' + th.length + ' 个，高度: ' + th.join(','));
  console.log('正文气泡高度: ' + result.bubbleHeights.join(','));
  console.log('被压扁(<40px)的思考块: ' + squashed.length);
  console.log(squashed.length === 0 ? 'LAYOUT OK（思考块高度正常）' : 'LAYOUT BUG（思考块被压缩）');

  await browser.close();
  process.exit(squashed.length === 0 ? 0 : 1);
})().catch(e => { console.error('LAYOUT TEST ERROR', e); process.exit(2); });
