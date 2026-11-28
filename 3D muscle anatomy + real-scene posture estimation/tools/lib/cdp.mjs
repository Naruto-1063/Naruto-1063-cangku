/**
 * cdp.mjs — 起真机 + 通过 DevTools 协议驱动页面。
 *
 * 只给开发期验收脚本用（_shot.mjs / _shot-proj.mjs），不参与构建。
 * 抽出来是因为「副屏」是第二个 BrowserWindow，_shot 原来只认第一个 page target，
 * 想同时驱动主窗和副窗就得有多个连接。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export const ROOT = path.resolve(import.meta.dirname, '..', '..');
export const EXE = path.join(ROOT, 'AnatomyAtlas-win32-x64', 'AnatomyAtlas.exe');

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class CDP {
  constructor(url) {
    this.url = url;
    this.id = 0;
    this.pending = new Map();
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
      m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
    };
    await this.send('Runtime.enable');
    await this.send('Page.enable');
    return this;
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
      expression, awaitPromise, returnByValue: true, userGesture: true,
    });
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    }
    return r.result.value;
  }

  async waitReady(timeoutMs = 45000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      if (await this.eval('!!window.__ANATOMY_READY__', false)) return true;
      await sleep(300);
    }
    return false;
  }

  async shot(out) {
    const shot = await this.send('Page.captureScreenshot', { format: 'png' });
    if (out) {
      fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
      fs.writeFileSync(path.resolve(out), Buffer.from(shot.data, 'base64'));
    }
    return Buffer.from(shot.data, 'base64');
  }

  close() {
    try { this.ws?.close(); } catch {}
  }
}

/**
 * 起一个真机实例。
 * @returns {{ child, port, base, userData, kill }} port 是实际使用的调试端口
 */
export function launchApp({ port = 9334, env = {} } = {}) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'anatomy-shot-'));
  const e = { ...process.env };
  // ELECTRON_RUN_AS_NODE=1 会让 exe 变成纯 node，窗口根本不出来（踩过）
  delete e.ELECTRON_RUN_AS_NODE;
  delete e.NODE_OPTIONS;
  Object.assign(e, env);
  const child = spawn(EXE, [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userData}`,
    '--window-size=1440,900',
  ], { stdio: 'ignore', env: e });

  return {
    child,
    port,
    base: `http://127.0.0.1:${port}`,
    userData,
    async kill() {
      try { child.kill(); } catch {}
      await sleep(400);
      try { fs.rmSync(userData, { recursive: true, force: true }); } catch {}
    },
  };
}

/** 列出当前所有 page target */
export async function listPages(base) {
  try {
    const list = await (await fetch(base + '/json/list')).json();
    return list.filter((t) => t.type === 'page' && !/devtools/i.test(t.url));
  } catch {
    return [];
  }
}

/** 等一个 URL 含 match 的 page target 出现并连上 */
export async function waitPage(base, match, { tries = 120, gap = 300 } = {}) {
  for (let i = 0; i < tries; i++) {
    const pages = await listPages(base);
    const p = match ? pages.find((t) => t.url.includes(match)) : pages[0];
    if (p) return p;
    await sleep(gap);
  }
  return null;
}
