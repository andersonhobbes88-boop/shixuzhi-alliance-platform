// 在项目根目录运行 pnpm exec tsx local/vision.test.ts。无需数据库、账号或模型额度。
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { integer, envelope, orderedOverlap } from "../src/lib/ai/screenshot-reader";
import { boxesFor, inspectTile, readBank } from "../src/lib/ai/icon-grid";
import { parseMarketItems, parseMarketFrame, mergeMarketFrames, recognizeMarketText } from "../src/lib/ai/market-vision";
import { readMaterialFrame, recognizeImageText, MODEL_MAX_STACK_QTY, buildRecyclePrompt } from "../src/lib/ai/recycle-vision";
import { segments, prepareScreenshot, sliceTallImage } from "../src/lib/ai/image-slice";
import { gameName, resolveGameMaterial } from "../src/lib/ai/game-materials";
import { EQUIPMENT_LEVELS } from "../src/lib/calc/types";

let checks = 0;
function eq(a: unknown, b: unknown, label: string) {
  assert.deepEqual(a, b, label);
  checks++;
}
async function verify() {
  eq(integer("１１５，４６１", 1), 115461, "全角千分位");
  for (const val of ["12,34", "1.7", "1e5", "1 2", -1, 0, null, "", true, 1.2, "7银币", "999999999999999999"])
    eq(integer(val, 1), null, "无效数字");
  eq(envelope("```JSON\n[{}]\n```").rows.length, 1, "代码框");
  eq(envelope('{"items":[{}]').ok, false, "截断不读");
  eq(envelope("").ok, false, "空结果");
  const both = { raw: true, semi: true };
  const base = { kind: "raw", material: "铁", tier: "T4.1", quantity: "１７" };
  const m = (change: object) => readMaterialFrame(JSON.stringify([{ ...base, ...change }]), both);
  eq(m({ tier: "ＴⅣ．１" }).items[0].tier, "T4.1", "罗马数字");
  eq(m({ tier: null }).items[0].tier, null, "缺附魔不补零");
  eq(m({ tier: "T2.2" }).items[0].tier, null, "非法档");
  eq(m({ tier: "T4.0" }).items[0].tier, "T4.0", "明确零附魔");
  eq(m({ material: "木棉", tier: "T5.0" }).items[0].material, "棉", "木棉");
  eq(m({ gameName: "罕见锡矿" }).items.length, 0, "交叉核档");
  eq(m({ material: "稀有锡锭" }).items.length, 0, "类型冲突");
  eq(m({ material: "木制头盔" }).items.length, 0, "不能用子串推断");
  eq(m({ kind: null }).items.length, 0, "缺失种类");
  eq(m({ uncertain: true }).review.length, 1, "存疑提醒");
  eq(m({ quantity: 1.1 }).items.length, 0, "数量不截断");
  eq(m({ quantity: 1000 }).items[0].quantity > MODEL_MAX_STACK_QTY, true, "超上限交路由单列");
  eq(readMaterialFrame(JSON.stringify([base, base]), both).items.length, 2, "相同材料双堆");
  eq(readMaterialFrame(JSON.stringify([base]), { raw: false, semi: true }).items.length, 0, "单范围不改类");
  eq(buildRecyclePrompt(both).includes("按 .0 处理"), false, "不再诱导填零");
  for (const kind of ["semi", "raw"] as const) for (const material of ["木", "铁", "棉", "石", "皮"])
    for (const tier of EQUIPMENT_LEVELS) {
      const name = gameName(material, tier, kind);
      eq(resolveGameMaterial(name), { kind, material, tier }, "原有游戏字典 " + name);
      const read = m({ kind, material: name, tier }).items[0];
      eq([read.rawKind, read.material, read.tier], [kind, material, tier], "五系核对 " + name);
    }
  eq(orderedOverlap(["A","B","C"], ["C","B","A"]).length, 0, "不同序列不扣减");
  eq(orderedOverlap(["A","A","A"], ["A","A","A"]).length, 0, "同品多堆不推定重叠");
  eq(orderedOverlap(["A","B","C","D"], ["B","C","D","E"]).length, 3, "首尾重叠");
  eq(orderedOverlap(["A","B","C","X","D"], ["A","B","C","D","E"]).length, 4, "横向裁剪");
  const bid = { rawName: "６级样品", baseLevel: "Ⅵ", enchant: "+2", quantity: "３", unitPrice: "１，２００", isEquipment: true };
  const bidRead = (patch: object) => parseMarketItems(JSON.stringify([{ ...bid, ...patch }]));
  const item = bidRead({})[0];
  eq([item.name, item.baseLevel, item.enchant, item.quantity, item.unitPrice], ["样品",6,2,3,1200], "黑市列");
  for (const patch of [{ quantity: null }, { enchant: "" }, { unitPrice: "1,20" }, { unitPrice: 0 }, { enchant: 5 }, { baseLevel: 9 }, { quantity: 1.2 }, { uncertain: true }])
    eq(bidRead(patch).length, 0, "黑市非法行隔离");
  eq(bidRead({ enchant: 0 })[0].enchant, 0, "真实零");
  const top = JSON.stringify({ filterLevel: 5, filterEnchant: 3, items: [bid, bid] });
  const bottom = JSON.stringify({ items: [bid, { ...bid, rawName: "另一项", enchant: null }] });
  const frame = parseMarketFrame([top, bottom]);
  eq(frame.items.length, 3, "交界重复只计一次，同段重复保留");
  eq(frame.items.map(it => [it.baseLevel, it.enchant]), [[5,3],[5,3],[5,3]], "同图继承");
  eq(parseMarketFrame([bottom]).items.length, 1, "不跨图继承");
  eq(parseMarketFrame([top, JSON.stringify({ filterLevel: 4, items: [bid] })]).items.length, 0, "相互矛盾的筛选栏");
  eq(parseMarketFrame([JSON.stringify([bid]), JSON.stringify([{ ...bid, quantity: 8 }])]).items.length, 0, "交界数量冲突");
  const grouped = mergeMarketFrames([{ index: 0, rows: [item, item] }, { index: 2, rows: [item] }]);
  eq(grouped[0].quantity, 9, "按真实行求和");
  eq(grouped[0].qtyBySrc, { 0: 6, 2: 3 }, "来源回退");
  for (const h of [1, 200, 2400, 2401, 3600, 6100, 7500, 10001, 20000]) {
    const parts = segments(h);
    eq(parts.length <= 4 && parts[0].top === 0, true, "切片上限");
    eq(parts.every((p, i) => !i || parts[i-1].top + parts[i-1].height - p.top === 160), true, "切片连续");
    const last = parts[parts.length-1];
    eq(last.top + last.height, h, "完整覆盖原图");
  }
  const picture = async (width: number, height: number) => "data:image/png;base64," +
    (await sharp({ create: { width, height, channels: 3, background: "#324658" } }).png().toBuffer()).toString("base64");
  const small = await picture(410, 510);
  const detail = await prepareScreenshot(small);
  eq((await sharp(Buffer.from(detail.split(",")[1], "base64")).metadata()).width, 820, "小图放大");
  eq((await sliceTallImage(await picture(180, 8000))).length, 4, "真实图像分段执行");
  eq(await sliceTallImage("data:image/png;base64,bad"), [], "损坏图片");
  const stub = { async *stream() { yield { content: "[" }; yield { content: "]" }; } } as unknown as Parameters<typeof recognizeImageText>[0];
  eq(await recognizeImageText(stub, small, "mock"), "[]", "回收流式模拟");
  eq(await recognizeMarketText(stub, small, "mock"), "[]", "黑市流式模拟");
  const gz = readFileSync("src/lib/ai/vision-data/sx-icons-v2.bin");
  eq(createHash("sha256").update(gz).digest("hex"), "69aec94b450fce161dc2e1f14000e3fb5588a9dc5a47e2e67a81da13badeda47", "特征资源");
  const data = gunzipSync(gz), index = readBank(data);
  eq(index.labels.length, 6396, "参考行数");
  eq(inspectTile(index, new Uint8Array(102*102*4)).status, "空格", "暗空格");
  assert.throws(() => readBank(data.subarray(0, -3)));
  const layout = { left: 0, top: 0, width: 566, height: 789, rows: 7, cols: 5, gap: 13 };
  eq(boxesFor(layout, 566, 789).length, 35, "按格分割");
  assert.throws(() => boxesFor({ ...layout, rows: 25 }, 566, 789));
  assert.throws(() => boxesFor({ ...layout, top: -1 }, 566, 789));
  assert.throws(() => boxesFor({ ...layout, cols: 1 }, 566, 789));
  console.log("PASS", checks + 4, "checks. Offline, no external model calls.");
}
verify().catch(err => { console.error(err); process.exitCode = 1; });
