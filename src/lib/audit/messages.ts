// 审计日志行的最小结构（与后台列表返回字段一致，避免依赖 schema 类型）
export interface AuditLogRow {
  action: string;
  admin_name?: string | null;
  /** detail 列在库里是 text（写入时 JSON.stringify），Supabase 会原样返回字符串；历史数据也可能是对象 */
  detail?: unknown;
  /** 对象 ID（Supabase 返回列名为 target_id），用于名字缺失时的兜底展示 */
  targetId?: string | null;
  target_id?: string | null;
  created_at?: string | null;
}

type Detail = Record<string, unknown>;

// detail 兼容多种形态：对象（正常 jsonb）/ JSON 字符串 / 历史双重编码字符串（jsonb 里存了
// 「JSON.stringify 后的文本」，需反复解码到对象为止）/ 空值
const parseDetail = (v: unknown): Detail => {
  let cur: unknown = v;
  for (let i = 0; i < 3; i += 1) {
    if (cur && typeof cur === "object") return cur as Detail;
    if (typeof cur !== "string" || !cur) return {};
    try {
      cur = JSON.parse(cur);
    } catch {
      return {};
    }
  }
  return cur && typeof cur === "object" ? (cur as Detail) : {};
};

const CN = (v: unknown): string => (typeof v === "string" && v ? v : "");
const NUM = (v: unknown): string => (typeof v === "number" ? String(v) : CN(v));

const money = (v: unknown): string => {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return CN(v);
  return `${n.toLocaleString("zh-CN")} 银币`;
};

// 等级加成率：0.3 → +30%（成本上浮 30%）
const pctMarkup = (v: unknown): string => {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return CN(v);
  return `+${Math.round(n * 100)}%`;
};

// 回收比例：0.8 → 80%
const pctRate = (v: unknown): string => {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return CN(v);
  return `${Math.round(n * 100)}%`;
};

const STATUS_CN: Record<string, string> = {
  pending: "待处理",
  processing: "制作中",
  completed: "已完成",
  cancelled: "已取消",
};

const tagNamesOf = (d: Detail): string[] =>
  Array.isArray(d.tagNames) ? (d.tagNames as unknown[]).map((x) => CN(x)).filter(Boolean) : [];

// 把审计日志翻译成铁铁能直接读懂的大白话，不出现任何内部代号，
// 名字缺失时用「（编号 xx）」兜底，绝不显示「未知/未命名」这类废词。
export function formatAuditMessage(row: AuditLogRow): string {
  const d = parseDetail(row.detail);
  const who = row.admin_name || "管理员";
  const refId = CN(row.targetId) || CN(row.target_id);

  // 会员称呼：只用真实姓名，绝不出现 #编号 之类的代号；名字缺失退化为编号
  const memberText = (): string => {
    const name = CN(d.name) || CN(d.memberName) || CN(d.buyerName);
    if (name) return `会员「${name}」`;
    return refId ? `会员（编号 ${refId}）` : "会员";
  };

  // 等级称呼
  const levelText = (): string => {
    const name = CN(d.name);
    if (name) return `会员等级「${name}」`;
    return refId ? `会员等级（编号 ${refId}）` : "会员等级";
  };

  // 订单称呼：优先订单编号，其次买家姓名，最后才退化为泛称
  const orderLabel = (): string => {
    const no = CN(d.orderNo);
    if (no) return `订单编号为 ${no} 的打造申请`;
    const buyer = CN(d.buyerName) || CN(d.memberName);
    if (buyer) return `会员「${buyer}」的打造申请`;
    return refId ? `编号 ${refId} 的打造申请` : "某笔打造申请";
  };

  // level.update 的逐字段变化（旧值 → 新值），由写入端对比生成
  const describeChanges = (): string => {
    const c = d.changes;
    if (!c || typeof c !== "object") return "";
    const parts: string[] = [];
    const pair = (v: unknown): [unknown, unknown] => {
      const arr = Array.isArray(v) ? v : [];
      return [arr[0], arr[1]];
    };
    const [no, nn] = pair((c as Detail).name);
    if (no !== undefined && nn !== undefined) parts.push(`更名「${CN(no)}」→「${CN(nn)}」`);
    const [mo, mn] = pair((c as Detail).markup);
    if (mo !== undefined && mn !== undefined && Number(mo) !== Number(mn)) parts.push(`加成率 ${pctMarkup(mo)} → ${pctMarkup(mn)}`);
    const [co, cn] = pair((c as Detail).creditLimit);
    if (co !== undefined && cn !== undefined && Number(co) !== Number(cn)) parts.push(`欠款额度 ${money(co)} → ${money(cn)}`);
    const [ao, an] = pair((c as Detail).active);
    if (ao !== undefined && an !== undefined && Boolean(ao) !== Boolean(an)) parts.push(Boolean(an) ? "改为启用" : "改为停用");
    const [ro, rn] = pair((c as Detail).rechargeThreshold);
    if (ro !== undefined && rn !== undefined && Number(ro) !== Number(rn)) parts.push(`储值晋升阈值 ${money(ro)} → ${money(rn)}`);
    const [so, sn] = pair((c as Detail).consumeThreshold);
    if (so !== undefined && sn !== undefined && Number(so) !== Number(sn)) parts.push(`消费晋升阈值 ${money(so)} → ${money(sn)}`);
    const [io, inn] = pair((c as Detail).inPromotion);
    if (io !== undefined && inn !== undefined && Boolean(io) !== Boolean(inn)) parts.push(Boolean(inn) ? "纳入自动晋升" : "移出自动晋升");
    return parts.join("，");
  };

  switch (row.action) {
    // —— 会员 ——
    case "member.create": {
      const name = CN(d.name);
      const label = name ? `会员「${name}」` : refId ? `会员（编号 ${refId}）` : "会员";
      return `${who} 新建了${label}，初始余额 ${money(d.initialBalance ?? d.balance)}`;
    }
    case "member.update":
    case "member.profile":
      return `${who} 修改了${memberText()}的资料`;
    case "member.toggle":
      return d.active ? `${who} 启用了${memberText()}的账号` : `${who} 停用了${memberText()}的账号`;
    case "member.delete":
      return `${who} 删除了${memberText()}及其全部订单、流水与标签数据`;
    case "member.password.reset":
      return `${who} 重置了${memberText()}的登录密码`;
    case "member.level": {
      const levelName = CN(d.levelName) || (NUM(d.levelId) ? `等级 #${NUM(d.levelId)}` : "指定等级");
      return `${who} 把${memberText()}的等级手动设为「${levelName}」`;
    }
    case "member.tags": {
      const names = tagNamesOf(d);
      if (names.length) return `${who} 给${memberText()}设置了标签：${names.join("、")}`;
      const ids = Array.isArray(d.tagIds) ? (d.tagIds as unknown[]).length : 0;
      if (ids > 0) return `${who} 给${memberText()}设置了 ${ids} 个标签`;
      return `${who} 清空了${memberText()}的标签`;
    }
    case "member.balance":
    case "member.fund.recharge":
    case "member.fund.consume":
    case "member.fund.refund":
    case "member.fund.adjust": {
      const t = CN(d.type) || row.action.replace("member.fund.", "");
      const amount = money(d.amount);
      if (t === "consume") return `${who} 从${memberText()}的账户扣了 ${amount}，备注：${CN(d.remark) || "无"}`;
      if (t === "recharge") return `${who} 给${memberText()}的账户充了 ${amount}，备注：${CN(d.remark) || "无"}`;
      if (t === "refund") return `${who} 给${memberText()}退款 ${amount}，备注：${CN(d.remark) || "无"}`;
      return `${who} 调整了${memberText()}的余额（${amount}），备注：${CN(d.remark) || "无"}`;
    }

    // —— 储值流水 ——
    case "tx.delete":
      return `${who} 删除了${memberText()}的一笔储值流水（${money(d.removedAmount)}），并把其余额回退到 ${money(d.newBalance)}`;

    // —— 打造申请 ——
    case "order.cancelItems":
      return `${who} 取消了${orderLabel()}里的 ${NUM(d.cancelItems)} 件商品明细`;
    case "order.status":
      return `${who} 把${orderLabel()}的状态改为「${STATUS_CN[CN(d.status)] || CN(d.status) || "未知"}」`;

    // —— 推广订单 ——
    case "promo.delete":
      return `${who} 删除了 ${NUM(d.deleted)} 条推广奖励记录，涉及 ${NUM(d.affectedOrders)} 个订单的奖励基准已同步重算`;

    // —— 材料回收 ——
    case "recycle.status":
    case "recycle.confirm":
    case "recycle.done":
    case "recycle.cancelled": {
      const st = CN(d.status) || row.action.replace("recycle.", "");
      const verb = st === "confirm" ? "确认了" : st === "done" ? "完成了" : st === "cancelled" ? "取消了" : "更新了";
      return `${who} ${verb}${memberText()}的回收单（编号 ${CN(d.orderNo) || refId || "未知"}）`;
    }
    case "recycle.delete": {
      const back = d.reversed === true ? `，并回退了 ${money(d.reversedAmount)} 的结算款` : "";
      return `${who} 删除了${memberText()}的订单编号为 ${CN(d.orderNo) || refId || "未知"} 的材料回收订单${back}`;
    }
    case "recycle.rate":
      return `${who} 把材料回收比例改为：原材料 ${pctRate(d.rawRate)}、半成品 ${pctRate(d.semiRate)}`;

    // —— 装备 / 价格 / 广告 / 素材 ——
    case "equipment.create":
      return `${who} 在装备库新增了装备「${CN(d.name) || "未命名"}」`;
    case "equipment.update":
      return `${who} 修改了装备「${CN(d.name) || "未命名"}」的配置`;
    case "equipment.delete":
      return `${who} 从装备库删除了装备「${CN(d.name) || "未命名"}」`;
    case "material.image":
      return `${who} 更新了材料「${CN(d.material) || "未知"}」的参考图`;
    case "price.update":
    case "prices.material":
    case "prices.artifact": {
      const parts: string[] = [];
      if (Number(d.materials) > 0) parts.push(`原材料价格 ${NUM(d.materials)} 项`);
      if (Number(d.artifacts) > 0) parts.push(`神器价格 ${NUM(d.artifacts)} 项`);
      if (d.markups === true) parts.push("会员加成率");
      if (Number(d.materialMarkups) > 0) parts.push(`半成品加成系数 ${NUM(d.materialMarkups)} 组`);
      if (CN(d.material)) return `${who} 修改了材料「${CN(d.material)}」在 ${CN(d.tier) || "某档位"} 档的价格`;
      if (CN(d.series)) return `${who} 修改了神器「${CN(d.series)}」在 ${CN(d.tier) || "某等级"} 的价格`;
      return parts.length ? `${who} 保存了价格设置（${parts.join("、")}）` : `${who} 保存了价格设置`;
    }
    case "prices.excel":
      return `${who} 通过 Excel ${CN(d.type) === "materials" ? "导入/导出了材料价格表" : "导入/导出了神器价格表"}`;
    case "equipment.excel":
      return `${who} 通过 Excel 导入/导出了装备库`;
    case "ads.create":
      return `${who} 新建了广告「${CN(d.title) || "未命名"}」`;
    case "ads.update":
      return `${who} 修改了广告「${CN(d.title) || "未命名"}」`;
    case "ads.toggle":
      return d.active ? `${who} 启用了广告「${CN(d.title) || "未命名"}」` : `${who} 停用了广告「${CN(d.title) || "未命名"}」`;
    case "ads.delete":
      return `${who} 删除了广告「${CN(d.title) || "未命名"}」`;
    case "loadout.pin":
      return d.pinned
        ? `${who} 把${CN(d.memberName) ? `「${d.memberName}」的` : ""}配装方案「${CN(d.name) || "未命名"}」设为铁铁精选置顶`
        : `${who} 取消了${CN(d.memberName) ? `「${d.memberName}」的` : ""}配装方案「${CN(d.name) || "未命名"}」的铁铁精选置顶`;
    case "ai.materials":
      return `${who} 用 AI 归类并写入了材料价格数据`;
    case "ai.equipment":
      return `${who} 用 AI 归类并写入了装备库数据`;
    case "banned_words.add": {
      const list = Array.isArray(d.words) ? d.words.map((x: unknown) => CN(String(x))).filter(Boolean).slice(0, 5) : [];
      const more = Number(d.added ?? 0) > 5 ? ` 等 ${d.added} 个` : list.length ? "" : "";
      return `${who} 新增违禁词「${list.join("、")}」${more}`;
    }
    case "banned_words.update": {
      const parts: string[] = [];
      if (d.word != null) parts.push(`改为「${CN(d.word)}」`);
      if (d.category != null) parts.push(`分类改为「${CN(d.category)}」`);
      return `${who} 修改违禁词${parts.length ? `（${parts.join("，")}）` : ""}`;
    }
    case "banned_words.delete":
      return `${who} 删除了违禁词「${CN(d.word) || `#${refId}`}」`;
    case "banned_words.ai_suggest":
      return `${who} 使用 AI 补全违禁词（${CN(d.topic) || "通用"}，采纳 ${Number(d.added ?? 0)} 个）`;
    case "agreement.publish":
      return `${who} 发布了协议新版本「${CN(d.title)} v${d.version}」${d.notified ? "并通知全员" : ""}`;
    case "agreement.notify": {
      const n = Number(d.notified ?? 0);
      return `${who} 向全员发送协议更新通知（${CN(d.title)} v${d.version}，送达 ${n} 人）`;
    }
    case "design.tokens":
      return `${who} 更新了全站主题色板（主强调 ${typeof d.accent === "string" ? d.accent : ""}）`;
    case "design.doc":
      return `${who} 保存了设计系统文档（${Number(d.length ?? 0)} 字）`;
    case "design.reset":
      return `${who} 恢复了设计中心默认值`;
    case "watermark.set":
      return `${who} ${d.enabled ? "开启了" : "关闭了"}后台溯源水印`;
    case "design.asset.create":
      return `${who} 新增了设计素材「${CN(d.name)}」`;
    case "design.asset.update":
      return `${who} 更新了设计素材「${CN(d.name)}」`;
    case "design.asset.delete":
      return `${who} 删除了设计素材 #${Number(d.id ?? 0)}`;
    case "loadout.admin_unshare": {
      const count = Array.isArray(d.ids) ? d.ids.length : 1;
      const act = d.action === "publish" ? "恢复共享" : d.action === "pin" ? "设为精选" : d.action === "unpin" ? "取消精选" : "取消共享";
      return `${who} 在后台批量${act}了 ${count} 个配装方案`;
    }
    case "loadout.ai_review": {
      const n = Array.isArray(d.ids) ? d.ids.length : Number(d.limit ?? 0);
      const risky = Number(d.risky ?? 0);
      const violations = Number(d.violations ?? 0);
      return `${who} 用 AI 巡查了 ${n} 个共享攻略（关注 ${risky}、违规 ${violations}）`;
    }

    // —— 管理员 / 等级 / 模板 / 敏感策略 ——
    case "admin.grant":
      return `${who} 把${memberText()}授权为管理员`;
    case "admin.revoke":
      return `${who} 撤销了${memberText()}的管理员身份`;
    case "admin.permissions":
      return `${who} 修改了管理员「${CN(d.name) || (refId ? `编号 ${refId}` : "未知")}」的权限`;
    case "admin.icon":
      return `${who} 更换了管理员「${CN(d.name) || (refId ? `编号 ${refId}` : "未知")}」的头像`;
    case "level.create": {
      const mk = d.markup;
      return `${who} 新建了${levelText()}${mk !== undefined ? `，初始加成率 ${pctMarkup(mk)}` : ""}`;
    }
    case "level.update": {
      const changes = describeChanges();
      return `${who} 修改了${levelText()}${changes ? `：${changes}` : "的配置"}`;
    }
    case "level.delete":
      return `${who} 删除了${levelText()}`;
    case "level.reorder": {
      const names = Array.isArray(d.names) ? (d.names as unknown[]).map((x) => CN(x)).filter(Boolean) : [];
      if (names.length >= 2) return `${who} 调整了会员等级排列顺序：${names.join(" → ")}`;
      const dir = CN(d.dir);
      const nm = CN(d.name);
      if (nm && (dir === "up" || dir === "down")) {
        const other = CN(d.targetName);
        return `${who} ${dir === "up" ? "上移" : "下移"}了会员等级「${nm}」${other ? `（与「${other}」交换位置）` : ""}`;
      }
      return `${who} 调整了会员等级的排列顺序`;
    }
    case "level.set_default": {
      const nm = CN(d.name);
      return `${who} 把${nm ? `「${nm}」` : levelText()}设为新会员默认等级`;
    }
    case "level.gen_icon":
      return `${who} 为${levelText()}生成了 AI 图标`;
    case "admin_template.create":
    case "template.create":
      return `${who} 新建了管理员权限模板「${CN(d.name) || "未命名"}」`;
    case "admin_template.update":
    case "template.update":
      return `${who} 修改了管理员权限模板「${CN(d.name) || "未命名"}」`;
    case "admin_template.delete":
    case "template.delete":
      return `${who} 删除了管理员权限模板「${CN(d.name) || "未命名"}」`;
    case "tag.create":
      return `${who} 新建了会员标签「${CN(d.name) || "未命名"}」`;
    case "tag.update":
      return `${who} 修改了会员标签「${CN(d.name) || "未命名"}」`;
    case "tag.delete":
      return `${who} 删除了会员标签「${CN(d.name) || "未命名"}」`;
    case "sensitive.change":
    case "sensitive_password.change":
      return `${who} 修改了敏感操作密码`;
    case "sensitive.policy":
    case "sensitive_policies.update": {
      const policies = Array.isArray(d.policies) ? (d.policies as unknown[]) : [];
      if (policies.length) {
        const need = policies.filter((p) => (p as Detail).v === true).length;
        return `${who} 调整了敏感操作策略（${need} 项需要验密、${policies.length - need} 项免验密）`;
      }
      return `${who} 调整了敏感操作策略：${CN(d.label) || CN(d.key) || "未知项"}`;
    }

    default:
      return `${who} 执行了操作（${row.action}）`;
  }
}
