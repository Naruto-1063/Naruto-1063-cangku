// 把验证通过的新资产从 product/data/_next 提升为正式资产。
// 用法：node tools/promote-data.mjs
//
// 做三件事：
//   1. 校验 _next 完整性（文件齐全、skin.bin 长度与顶点数匹配、索引数一致）
//   2. 把当前 product/data 备份成 product/data.prev（只留一代）
//   3. _next 的内容覆盖到 product/data（逐文件复制，避免 fs.cpSync 崩溃）
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const LIVE = path.join(ROOT, 'product', 'data');
const NEXT = path.join(LIVE, '_next');
const PREV = path.join(ROOT, 'product', 'data.prev');

const REQUIRED = ['atlas.json', 'anatomy.bin', 'skeleton.json', 'skin.bin'];
const OPTIONAL = ['actions.json', 'muscles.json'];

function fail(msg) {
  console.error(`✗ ${msg}`);
  process.exit(1);
}

if (!fs.existsSync(NEXT)) fail(`找不到 ${path.relative(ROOT, NEXT)}，先跑 build-atlas + build-skeleton 输出到该目录`);

// ---- 1. 校验 ----
for (const f of REQUIRED) {
  if (!fs.existsSync(path.join(NEXT, f))) fail(`_next 缺少 ${f}`);
}

const meta = JSON.parse(fs.readFileSync(path.join(NEXT, 'atlas.json'), 'utf8'));
const binSize = fs.statSync(path.join(NEXT, 'anatomy.bin')).size;
const expBin = meta.vertexCount * 24 + meta.indexCount * 4;
if (binSize !== expBin) fail(`anatomy.bin 大小不符：${binSize} ≠ ${expBin}（vertexCount*24 + indexCount*4）`);

if (meta.indexCount % 3 !== 0) fail(`indexCount ${meta.indexCount} 不是 3 的倍数`);

// 关键：skin.bin 长度不匹配会让 atlas.js 静默降级为「无蒙皮」，
// 三维跟随会悄悄失效且没有任何报错。必须在提升前拦住。
if (!meta.skin) fail('atlas.json 缺 meta.skin（build-skeleton 没有写入？）');
const skinSize = fs.statSync(path.join(NEXT, 'skin.bin')).size;
if (meta.skin.vertexCount !== meta.vertexCount) {
  fail(`meta.skin.vertexCount=${meta.skin.vertexCount} ≠ meta.vertexCount=${meta.vertexCount}`);
}
if (skinSize !== meta.vertexCount * 4) {
  fail(`skin.bin 大小不符：${skinSize} ≠ ${meta.vertexCount * 4}`);
}

const skel = JSON.parse(fs.readFileSync(path.join(NEXT, 'skeleton.json'), 'utf8'));
if (!Array.isArray(skel.bones) || skel.bones.length !== 19) {
  fail(`skeleton.json 骨数异常：${skel.bones?.length}（应为 19，与 BONE_SLOTS=20 的上限配套）`);
}

console.log('✓ 校验通过');
console.log(`  结构 ${meta.parts.length} 个 / 顶点 ${meta.vertexCount.toLocaleString()} / 三角面 ${(meta.indexCount / 3).toLocaleString()}`);
console.log(`  anatomy.bin ${(binSize / 1048576).toFixed(1)} MB / skin.bin ${(skinSize / 1048576).toFixed(2)} MB`);

// ---- 2. 备份当前 ----
if (fs.existsSync(PREV)) fs.rmSync(PREV, { recursive: true, force: true });
fs.mkdirSync(PREV, { recursive: true });
let backed = 0;
for (const f of fs.readdirSync(LIVE)) {
  const sp = path.join(LIVE, f);
  if (!fs.statSync(sp).isFile()) continue;
  fs.copyFileSync(sp, path.join(PREV, f));
  backed++;
}
console.log(`✓ 旧资产已备份到 product/data.prev（${backed} 个文件）`);

// ---- 3. 提升 ----
const files = [...REQUIRED, ...OPTIONAL.filter((f) => fs.existsSync(path.join(NEXT, f)))];
for (const f of files) {
  fs.copyFileSync(path.join(NEXT, f), path.join(LIVE, f));
  console.log(`  ↑ ${f}`);
}

console.log(`\n✓ 提升完成。接下来执行：node tools/build.mjs && node tools/dev-sync.mjs`);
