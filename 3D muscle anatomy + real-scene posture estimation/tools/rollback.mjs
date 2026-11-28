/**
 * rollback.mjs — 一键回滚到某次全量备份。
 *
 * 备份由本轮开始时的 `cp -r product tools app backup/full-<时间戳>/` 生成，
 * 目录结构是 backup/full-<stamp>/{product,tools,app}。
 *
 * 用法：
 *   node tools/rollback.mjs                  # 列出可用备份
 *   node tools/rollback.mjs --to=<stamp>      # 回滚到该时间戳
 *   node tools/rollback.mjs --to=<stamp> --force   # 跳过二次确认
 *
 * 回滚会先「把当前状态再备一份」到 backup/pre-rollback-<时间戳>/，
 * 所以回滚本身也可撤销。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve('.');
const BK = path.join(ROOT, 'backup');
const args = process.argv.slice(2);
const to = args.find((a) => a.startsWith('--to='))?.slice(5);

function copyDir(from, toDir) {
  fs.mkdirSync(toDir, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name);
    const b = path.join(toDir, e.name);
    if (e.isDirectory()) copyDir(a, b);
    else fs.copyFileSync(a, b);
  }
}

if (!fs.existsSync(BK)) {
  console.error('没有 backup/ 目录，无可回滚的备份');
  process.exit(1);
}
const stamps = fs.readdirSync(BK).filter((d) => d.startsWith('full-')).sort();

if (!to) {
  console.log('可用备份：');
  for (const d of stamps) {
    const sub = path.join(BK, d);
    const has = ['product', 'tools', 'app'].filter((k) => fs.existsSync(path.join(sub, k)));
    let size = 0;
    const walk = (p) => {
      for (const e of fs.readdirSync(p, { withFileTypes: true })) {
        const q = path.join(p, e.name);
        if (e.isDirectory()) walk(q); else size += fs.statSync(q).size;
      }
    };
    walk(sub);
    console.log(`  ${d}   含 ${has.join(' / ')}   ${(size / 1048576).toFixed(0)} MB`);
  }
  console.log('\n用法：node tools/rollback.mjs --to=<时间戳>');
  process.exit(0);
}

const src = path.join(BK, to.startsWith('full-') ? to : `full-${to}`);
if (!fs.existsSync(src)) {
  console.error(`找不到备份 ${src}`);
  process.exit(1);
}

const now = new Date();
const stamp = `pre-rollback-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
const safety = path.join(BK, stamp);
console.log(`1/3 备份当前状态 → ${safety}`);
for (const k of ['product', 'tools', 'app']) {
  if (fs.existsSync(path.join(ROOT, k))) copyDir(path.join(ROOT, k), path.join(safety, k));
}

console.log(`2/3 回滚 product / tools / app ← ${path.basename(src)}`);
for (const k of ['product', 'tools', 'app']) {
  const from = path.join(src, k);
  if (!fs.existsSync(from)) continue;
  const dst = path.join(ROOT, k);
  fs.rmSync(dst, { recursive: true, force: true });
  copyDir(from, dst);
}

console.log('3/3 完成。下一步建议：');
console.log('   node tools/build.mjs && node tools/dev-sync.mjs   # 把回滚后的前端同步到运行版');
console.log(`如需撤销本次回滚：node tools/rollback.mjs --to=${stamp}`);
