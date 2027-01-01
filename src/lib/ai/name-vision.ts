/**
 * 游戏截图「玩家名牌」识别（注册时自动填写用户名）。
 *
 * 规则从会长「铁铁」与普通玩家的名牌对比中学习得出（见 AGENTS.md）：
 * - 名牌结构（自上而下）：左侧 1 字底色方块 → 主名文字 → 称号/公会行 → 血条横格
 * - 身份编码：
 *   · 姓氏方块底色：金黄=会长/管理，蓝=普通玩家，蓝底白字「抖」=抖音渠道标识（非姓氏）
 *   · 主名文字颜色：金黄=会长，白=普通玩家
 *   · 称号行：金色公会名（会长所在公会）/ 蓝色「自由民」（无公会）/ 蓝色公会名（成员）
 *   · 血条：金黄色（4 格）= 会长，蓝色 = 普通玩家
 * - 姓名合并：方块字是姓名首字时与主名拼接（铁+铁=铁铁、天+青=天青、百+夫长=百夫长）；
 *   方块是渠道标识（如「抖」）时不拼接，主名即全名（音菜根儿）
 * - 排除项：黑底大横幅 NPC（如「指挥官 王镇全」）、无名牌的怪物/场景元素
 */

export const NAME_VISION_MODEL = "doubao-seed-2-0-pro-260215";

export interface NamePlateCandidate {
  /** 合并后的玩家名（方块字 + 主名，或主名本身） */
  name: string;
  /** 称号/公会行文本（如 万事屋 / 自由民 / 有序合欢宗）；无法识别为空串 */
  title: string;
  /** 是否会长/管理特征（金黄血条或金黄主名） */
  leader: boolean;
}

export function buildNamePlatePrompt(): string {
  return [
    "你是游戏截图名牌识别器。任务：只找出截图中「会长/管理身份的玩家名牌」（金黄色血条），输出其玩家名候选列表。",
    "- 只有血条为金黄色（或主名文字金黄色、姓氏方块金黄底）的玩家才算命中",
    "- 血条为蓝色的普通玩家（无论是否清晰）一律不输出",
    "- 不是玩家角色的元素（NPC、怪物、黑底横幅指挥官、场景文字）一律不输出",
    "",
    "## 名牌结构（自上而下）",
    "1. 左侧一个 1 字底色小方块（姓氏或渠道标识）",
    "2. 主名文字（1~5 字）",
    "3. 称号/公会行小字（如 万事屋 / 自由民 / 某某公会），可能带盾形徽章",
    "4. 名字下方的血条横格",
    "",
    "## 姓名合并规则",
    "- 方块字是姓名首字时：全名 = 方块字 + 主名（例：方块[铁]+主名[铁]=铁铁；方块[天]+[青]=天青；方块[百]+[夫长]=百夫长）",
    "- 方块是渠道标识时不拼接：蓝底白字方块[抖] + 主名[音菜根儿] → 全名就是 音菜根儿",
    "",
    "## 身份判定（leader 字段）",
    "- 血条为金黄色 或 主名文字为金黄色 或 姓氏方块为金黄底 → leader=true（会长/管理）",
    "- 血条为蓝色且主名为白色 → leader=false（普通玩家）",
    "",
    "## 排除项（不输出）",
    "- 蓝色血条的普通玩家（如无公会的自由民、普通公会成员）",
    "- 黑底大横幅 NPC 名牌（如画面顶部「指挥官 王镇全」类）",
    "- 无名牌的怪物、坐骑、场景元素",
    "- 文字模糊/被裁切无法完整读出的名牌",
    "",
    "## 输出格式",
    "只输出 JSON 数组，禁止任何其它文字或 markdown 代码块：",
    '[{"name":"会长玩家全名","title":"其称号或公会名","leader":true}]',
    "- name 不允许臆测：读不清就不要输出该名牌",
    "- title 读不出时用空字符串（会长通常有金色公会名，如 万事屋）",
    "- 同一玩家多次出现只输出一次",
    "- 没有金黄色血条玩家时输出 []",
  ].join("\n");
}

function stripFences(text: string): string {
  let t = text.trim();
  if (t.startsWith("```")) {
    t = t.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  }
  return t.trim();
}

/** 解析 AI 输出为候选列表；非法/越界内容静默丢弃 */
export function parseNamePlates(text: string): NamePlateCandidate[] {
  const raw = stripFences(text);
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    const m = raw.match(/\[[\s\S]*\]/);
    if (!m) return [];
    try {
      parsed = JSON.parse(m[0]);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];

  const out: NamePlateCandidate[] = [];
  const seen = new Set<string>();
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const name = typeof o.name === "string" ? o.name.trim() : "";
    if (!name || name.length > 12) continue;
    const title = typeof o.title === "string" ? o.title.trim().slice(0, 20) : "";
    const leader = o.leader === true;
    // 仅接受会长特征角色（服务端兜底：模型误报蓝血条玩家时丢弃）
    if (!leader) continue;
    const key = name + "|" + title;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name, title, leader });
  }
  return out.slice(0, 8);
}
