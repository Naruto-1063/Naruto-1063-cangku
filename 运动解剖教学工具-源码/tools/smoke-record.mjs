/**
 * smoke-record.mjs — 在真机（打包后的 Electron）里验证记录 / 录像 / 设置落盘。
 *
 * 为什么要跑真机：这几条链路全都依赖主进程 IPC（文件写入、settings.json、
 * getDisplayMedia 的 handler），在浏览器里单独打开 product/index.html 是测不到的，
 * window.host 根本不存在。
 *
 * 用 CDP 而不是点 DOM：`__ANATOMY_DIAG__` 直接暴露了 takeRecord / toggleRecord，
 * 断言可以拿到返回值，比截图比对稳。
 *
 *   node tools/smoke-record.mjs            # 记录 + 设置
 *   node tools/smoke-record.mjs --video    # 额外跑一段 2 秒录像
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const ROOT = path.resolve(import.meta.dirname, '..');
const EXE = path.join(ROOT, 'AnatomyAtlas-win32-x64', 'AnatomyAtlas.exe');
const PORT = 9333;
const BASE = `http://127.0.0.1:${PORT}`;
const WITH_VIDEO = process.argv.includes('--video');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
const ok = (name, extra = '') => {
  pass++;
  console.log(`  \u2713 ${name}${extra ? '  ' + extra : ''}`);
};
const bad = (name, why) => {
  fail++;
  console.log(`  \u2717 ${name}  ${why}`);
};

class CDP {
  constructor(url) {
    this.url = url;
    this.id = 0;
    this.pending = new Map();
    this.ws = null;
  }
  async open() {
    this.ws = new WebSocket(this.url);
    await new Promise((res, rej) => {
      this.ws.onopen = res;
      this.ws.onerror = () => rej(new Error('CDP 连接失败'));
    });
    this.ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (!m.id || !this.pending.has(m.id)) return;
      const { res, rej } = this.pending.get(m.id);
      this.pending.delete(m.id);
      if (m.error) rej(new Error(JSON.stringify(m.error)));
      else res(m.result);
    };
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression, awaitPromise = true) {
    const r = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise,
      returnByValue: true,
      userGesture: true,
    });
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    }
    return r.result.value;
  }
  close() {
    try {
      this.ws?.close();
    } catch {}
  }
}

async function findPage(timeoutMs = 45000) {
  const t0 = Date.now();
  let last = '';
  while (Date.now() - t0 < timeoutMs) {
    try {
      const list = await (await fetch(BASE + '/json/list')).json();
      const page = list.find((t) => t.type === 'page' && !/devtools/i.test(t.url));
      if (page?.webSocketDebuggerUrl) return page;
      last = JSON.stringify(list.map((t) => t.type + ':' + t.url));
    } catch (e) {
      last = e.message;
    }
    await sleep(350);
  }
  throw new Error('等不到可调试页面：' + last);
}

async function main() {
  if (!fs.existsSync(EXE)) throw new Error('找不到运行时：' + EXE);

  // 用临时 userData：既不污染真实设置，也能顺带验证「首次启动无 settings.json」的路径
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'anatomy-smoke-'));

  // 关键：开发机的 shell 里常常有 ELECTRON_RUN_AS_NODE=1（WorkBuddy / VSCode 一类
  // 的宿主会设），Electron 会退化成纯 Node，于是所有 Chromium 开关都变成
  // 「bad option」而静默不启动。NODE_OPTIONS 里的 --require 预载同理，一并摘掉。
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_OPTIONS;

  const child = spawn(EXE, [`--remote-debugging-port=${PORT}`, `--user-data-dir=${userData}`], {
    stdio: 'ignore',
    detached: false,
    env,
  });

  let cdp = null;
  try {
    const page = await findPage();
    cdp = new CDP(page.webSocketDebuggerUrl);
    await cdp.open();
    await cdp.send('Runtime.enable');

    // 等 boot() 打完
    const t0 = Date.now();
    let ready = false;
    while (Date.now() - t0 < 60000) {
      ready = await cdp.eval('!!window.__ANATOMY_READY__', false);
      if (ready) break;
      await sleep(400);
    }
    if (!ready) {
      // 别只说「没 ready」——把渲染层能自述的状态都打出来，否则要重跑一遍才知道卡在哪
      const diag = await cdp.eval(
        `({
          url: location.href,
          title: document.title,
          hasHost: !!window.host,
          bootNote: document.getElementById('bootNote')?.textContent || '',
          stageHint: document.getElementById('stageHint')?.textContent || '',
          bootMask: !!document.getElementById('bootMask'),
          err: window.__BOOT_ERR__ || '',
          text: (document.body?.innerText || '').replace(/\\s+/g, ' ').slice(0, 300),
        })`,
        false
      );
      throw new Error('应用 60 秒内没有 ready\n' + JSON.stringify(diag, null, 1));
    }
    ok('应用启动完成');
    console.log(`  ${await cdp.eval('window.__ANATOMY_STATE__.parts + " 结构 / " + (window.__ANATOMY_STATE__.tris/1000|0) + "k 面"', false)}`);

    // ---- 1. MP4 能力探测 ----
    const types = await cdp.eval('window.__ANATOMY_DIAG__.probeVideoTypes()', false);
    if (types.mp4) ok('MP4 录制可用', types.mp4);
    else bad('MP4 录制可用', '本机没有 H.264 编码器 → 会退回 WebM');
    console.log(`  webm: ${types.webm || '（无）'}`);

    // ---- 2. 设置读写 ----
    const saved = await cdp.eval(
      `(async () => { await window.__ANATOMY_DIAG__.patchSettings({ renderScale: 0.667, ghostOpacity: 21, hotkeys: { capture: 'F8' } }); return window.__ANATOMY_DIAG__.getSettings(); })()`
    );
    if (saved.renderScale === 0.667 && saved.ghostOpacity === 21 && saved.hotkeys.capture === 'F8') {
      ok('设置写入内存');
    } else bad('设置写入内存', JSON.stringify(saved));

    const sf = path.join(userData, 'settings.json');
    // 磁盘写入是异步完成的，稍微等一拍
    for (let i = 0; i < 20 && !fs.existsSync(sf); i++) await sleep(100);
    if (fs.existsSync(sf)) {
      const disk = JSON.parse(fs.readFileSync(sf, 'utf8'));
      if (disk.renderScale === 0.667 && disk.hotkeys?.capture === 'F8') {
        ok('设置落盘 settings.json', path.relative(ROOT, sf) || sf);
      } else bad('设置落盘内容', JSON.stringify(disk).slice(0, 120));
    } else bad('设置落盘', '找不到 ' + sf);

    // 还原，别让后续录像跑在 67% 分辨率上
    await cdp.eval(`window.__ANATOMY_DIAG__.patchSettings({ renderScale: 1, ghostOpacity: 13, hotkeys: { capture: 'F2' } })`);

    // ---- 3. 一键记录 ----
    // 图谱模式下先选中一块有网格的肌肉，才能走到「肌肉卡片」那条分支
    await cdp.eval(`window.__ANATOMY_SELECT__('muscle.rectus_femoris')`, false);
    await sleep(200);
    const rec = await cdp.eval('window.__ANATOMY_DIAG__.takeRecord()');
    if (!rec || !rec.ok) {
      bad('一键记录', JSON.stringify(rec));
    } else {
      ok('一键记录', rec.rel);
      const need = ['frame.jpg', 'thumb.jpg', 'model.png', 'note.md', 'meta.json'];
      const miss = need.filter((f) => !fs.existsSync(path.join(rec.dir, f)));
      if (!miss.length) ok('五个文件齐全', need.join(' '));
      else bad('记录文件', '缺 ' + miss.join(','));

      const meta = JSON.parse(fs.readFileSync(path.join(rec.dir, 'meta.json'), 'utf8'));
      if (meta.time && meta.action === '股直肌') {
        ok('meta.json 可解析', `${meta.time} / ${meta.action} / 置信度 ${meta.confidence}`);
      } else bad('meta.json 内容', JSON.stringify(meta).slice(0, 160));

      const note = fs.readFileSync(path.join(rec.dir, 'note.md'), 'utf8');
      if (note.includes('股直肌') && note.includes('起点')) ok('教学卡片 note.md（肌肉页）', note.length + ' 字');
      else bad('教学卡片 note.md', '内容不对：' + note.slice(0, 80));

      const js = fs.statSync(path.join(rec.dir, 'frame.jpg')).size;
      if (js > 30000) ok('frame.jpg 尺寸正常', (js / 1024).toFixed(0) + ' KB');
      else bad('frame.jpg 过小', js + ' 字节');
    }

    // ---- 4. 记录夹列表 ----
    const rootDir = await cdp.eval('window.__ANATOMY_DIAG__.ensureRecordRoot()');
    const list = await cdp.eval(`window.host.listRecords({ dir: ${JSON.stringify(rootDir)}, limit: 5 })`);
    if (list?.ok && list.items.length) {
      const it = list.items[0];
      if (it.thumb?.startsWith('data:image/jpeg;base64,')) ok('记录夹缩略图', it.day + '/' + it.name);
      else bad('记录夹缩略图', '没有生成 data URI');
      if (it.note && it.note.includes('#')) ok('记录夹带教学卡片');
      else bad('记录夹带教学卡片', 'note 为空');
    } else bad('记录夹列表', JSON.stringify(list).slice(0, 160));

    // ---- 5. 延迟记录（只看倒计时是否起停） ----
    const delayed = await cdp.eval(
      `(() => { window.__ANATOMY_DIAG__.scheduleRecord(2); const on = !document.getElementById('countdown').classList.contains('hidden'); const n = document.getElementById('countNum').textContent; document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'})); window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'})); return { on, n, after: document.getElementById('countdown').classList.contains('hidden') }; })()`,
      false
    );
    if (delayed.on && delayed.n === '2' && delayed.after) ok('延迟记录倒计时 + Esc 取消');
    else bad('延迟记录倒计时', JSON.stringify(delayed));

    // ---- 6. 录像（可选） ----
    if (WITH_VIDEO) {
      await cdp.eval(`window.__ANATOMY_DIAG__.patchSettings({ recordScope: 'stage', videoFormat: 'mp4' })`);
      const started = await cdp.eval('window.__ANATOMY_DIAG__.toggleRecord()');
      await sleep(2200);
      const mid = await cdp.eval('window.__ANATOMY_DIAG__.recordState()', false);
      if (mid?.recording) ok('录像进行中', mid.ext);
      else bad('录像进行中', JSON.stringify(mid));
      const stopped = await cdp.eval('window.__ANATOMY_DIAG__.toggleRecord()');
      if (stopped?.ok) {
        ok('录像保存', `${stopped.ext} ${(stopped.bytes / 1024).toFixed(0)} KB / ${Math.round(stopped.ms / 1000)}s`);
        const clip = path.join(stopped.dir, 'clip.' + stopped.ext);
        if (fs.existsSync(clip) && fs.statSync(clip).size > 8000) ok('clip 文件落地', path.basename(clip));
        else bad('clip 文件', '不存在或过小');
        const vmeta = JSON.parse(fs.readFileSync(path.join(stopped.dir, 'meta.json'), 'utf8'));
        if (vmeta.videoExt === stopped.ext) ok('meta 记录视频信息', vmeta.videoExt + ' / ' + vmeta.videoMs + 'ms');
        else bad('meta 视频信息', JSON.stringify(vmeta).slice(0, 120));
      } else bad('录像保存', JSON.stringify(stopped));
    }
  } finally {
    cdp?.close();
    try {
      child.kill();
    } catch {}
    await sleep(400);
    try {
      fs.rmSync(userData, { recursive: true, force: true });
    } catch {}
  }

  console.log(`\n合计 ${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => {
  console.error('冒烟失败：' + e.message);
  process.exit(1);
});
