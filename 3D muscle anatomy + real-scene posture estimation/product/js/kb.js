// 知识库访问层：肌肉条目 + 动作规则
// 与渲染、推理完全解耦——内容团队改 JSON 不需要动代码
export class KB {
  constructor(muscleData, actionData) {
    this.data = muscleData;
    this.actions = actionData.actions;
    this.byId = new Map();
    for (const m of muscleData.muscles) this.byId.set(m.id, m);
    this._index();
  }

  static async load(base = 'data/') {
    const [m, a] = await Promise.all([
      fetch(base + 'muscles.json').then((r) => r.json()),
      fetch(base + 'actions.json').then((r) => r.json()),
    ]);
    return new KB(m, a);
  }

  _index() {
    this.searchIndex = this.data.muscles.map((m) => ({
      id: m.id,
      hay: [m.zh, m.en, m.la, m.group, ...(m.aliases || [])].join(' ').toLowerCase(),
      zh: m.zh,
      en: m.en,
    }));
  }

  get(id) {
    return this.byId.get(id) || null;
  }

  /** 只用于展示：没有条目的 ID 也不崩 */
  name(id) {
    const m = this.byId.get(id);
    if (m) return m.zh;
    const tail = id.split('.').pop();
    return tail.replace(/_/g, ' ');
  }

  search(q, limit = 12) {
    const s = (q || '').trim().toLowerCase();
    if (!s) return [];
    const scored = [];
    for (const it of this.searchIndex) {
      const i = it.hay.indexOf(s);
      if (i < 0) continue;
      scored.push({ ...it, score: i === 0 ? 0 : i });
    }
    scored.sort((a, b) => a.score - b.score || a.zh.length - b.zh.length);
    return scored.slice(0, limit);
  }

  actionDef(id) {
    return this.actions.find((a) => a.id === id) || null;
  }
}
