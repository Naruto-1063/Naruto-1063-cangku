// 解剖图谱资产加载器
// 资产格式（由 tools/build-atlas.mjs 生成）：
//   atlas.json  —— 元数据：每个结构的位置/偏移/层号/名称
//   anatomy.bin —— 二进制：位置(Float32) + 法线(Float32) + 索引(Uint32)，全库共用一块
// 蒙皮数据（由 tools/build-skeleton.mjs 生成，可缺省）：
//   skin.bin     —— 每顶点 4 字节：骨索引×2 + 权重×2
//   skeleton.json —— 21 根骨的 rest pose 定义
export async function loadAtlas(base = 'data/') {
  const metaRes = await fetch(base + 'atlas.json');
  if (!metaRes.ok) throw new Error('atlas.json 读取失败：' + metaRes.status);
  const meta = await metaRes.json();

  const binRes = await fetch(base + 'anatomy.bin');
  if (!binRes.ok) throw new Error('anatomy.bin 读取失败：' + binRes.status);
  const buffer = await binRes.arrayBuffer();

  const { vertexCount, indexCount, offsets } = meta;
  const pos = new Float32Array(buffer, offsets.position, vertexCount * 3);
  const nrm = new Float32Array(buffer, offsets.normal, vertexCount * 3);
  const idx = new Uint32Array(buffer, offsets.index, indexCount);

  // 每个三角面属于哪个结构（用于拾取）
  const faceCount = indexCount / 3;
  const facePart = new Uint32Array(faceCount);
  const parts = meta.parts;
  for (let p = 0; p < parts.length; p++) {
    const part = parts[p];
    const f0 = part.iOffset / 3;
    const fn = part.iCount / 3;
    for (let f = 0; f < fn; f++) facePart[f0 + f] = p;
  }

  // 蒙皮数据：缺任何一份都按「无蒙皮」处理，图谱模式不受影响
  let skin = null;
  let skeleton = null;
  if (meta.skin && meta.skin.vertexCount === vertexCount) {
    try {
      const [skinRes, skelRes] = await Promise.all([
        fetch(base + meta.skin.file),
        fetch(base + 'skeleton.json'),
      ]);
      if (skinRes.ok && skelRes.ok) {
        const raw = new Uint8Array(await skinRes.arrayBuffer());
        if (raw.length === vertexCount * 4) {
          skin = raw;
          skeleton = await skelRes.json();
        }
      }
    } catch (e) {
      // 蒙皮不可用不是致命错误
      console.warn('蒙皮数据加载失败，将使用静态模型：', e.message);
    }
  }

  return { meta, buffer, pos, nrm, idx, facePart, parts, skin, skeleton };
}

/**
 * 头部器官（眼球 + 耳廓，可选资产）。由 tools/build-head-organs.mjs 生成，
 * 与 atlas.json 完全解耦：删掉 head-organs.json / .bin 就回到「眼睛是黑窟窿」，
 * 其它流程不受影响。任何一步失败都返回 null，不抛错。
 */
export async function loadHeadOrgans(base = 'data/') {
  try {
    const jr = await fetch(base + 'head-organs.json');
    if (!jr.ok) return null;
    const meta = await jr.json();
    const br = await fetch(base + (meta.file || 'head-organs.bin'));
    if (!br.ok) return null;
    const buf = await br.arrayBuffer();
    const vc = meta.vertexCount;
    const ic = meta.indexCount;
    const o = meta.offsets || {};
    if (buf.byteLength < vc * 12 * 2 + vc * 3 + ic * 4) return null;
    return {
      pos: new Float32Array(buf, o.position, vc * 3),
      nrm: new Float32Array(buf, o.normal, vc * 3),
      rgb: new Uint8Array(buf, o.color, vc * 3),
      idx: new Uint32Array(buf, o.index, ic),
    };
  } catch (e) {
    console.warn('头部器官加载失败，按无眼球/耳廓处理：', e.message);
    return null;
  }
}

/**
 * 头部皮肤壳（可选资产）。由 tools/build-skin-shell.mjs 生成，与 atlas.json 解耦：
 * 删掉 skin-shell.json / .bin 就回到「骨 + 面肌」，其它流程不受影响。
 * 布局 [position][normal][index][color]，三段几何共用一条逐顶点色（皮肤/眼白/虹膜/瞳孔）。
 */
export async function loadShell(base = 'data/') {
  try {
    const jr = await fetch(base + 'skin-shell.json');
    if (!jr.ok) return null;
    const meta = await jr.json();
    const br = await fetch(base + (meta.file || 'skin-shell.bin'));
    if (!br.ok) return null;
    const buf = await br.arrayBuffer();
    const vc = meta.vertexCount;
    const ic = meta.indexCount;
    const o = meta.offsets || {};
    const need = vc * 12 * 2 + ic * 4 + (o.color != null ? vc * 3 : 0);
    if (buf.byteLength < need) {
      console.warn(`皮肤壳长度不足（${buf.byteLength} < ${need}），按无皮肤处理`);
      return null;
    }
    return {
      meta,
      pos: new Float32Array(buf, o.position, vc * 3),
      nrm: new Float32Array(buf, o.normal, vc * 3),
      idx: new Uint32Array(buf, o.index, ic),
      rgb: o.color != null ? new Uint8Array(buf, o.color, vc * 3) : null,
    };
  } catch (e) {
    console.warn('皮肤壳加载失败，按无皮肤处理：', e.message);
    return null;
  }
}
