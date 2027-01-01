// 对比普通版/异色版坐骑图标：判断异色-7级能否由普通版-7级直接复制
// 用法：node scripts/compare-mount-icons.mjs
import "dotenv/config";
import fs from "node:fs";
import { LLMClient, Config } from "coze-coding-dev-sdk";

const llm = new LLMClient(new Config());

const CROPS = "/tmp/goods-pipeline-crops";
// crop 文件号 = items 索引 - 前置占位数（占位插入在 crop 之后，无 crop 文件）
// 占位: items[194]=异色-7级野猪、items[224]=异色-7级狼王
const GROUPS = [
  {
    name: "巨齿野猪",
    imgs: [
      { tag: "A-普通7级巨齿野猪", file: `${CROPS}/g_164.jpg` },
      { tag: "B-异色6级巨齿野猪", file: `${CROPS}/g_193.jpg` },
      { tag: "C-异色8级巨齿野猪", file: `${CROPS}/g_194.jpg` },
    ],
  },
  {
    name: "吞天狼王",
    imgs: [
      { tag: "A-普通7级吞天狼王", file: `${CROPS}/g_208.jpg` },
      { tag: "B-异色6级吞天狼王", file: `${CROPS}/g_222.jpg` },
      { tag: "C-异色8级吞天狼王", file: `${CROPS}/g_223.jpg` },
    ],
  },
];

const b64 = (f) => `data:image/jpeg;base64,${fs.readFileSync(f).toString("base64")}`;

for (const g of GROUPS) {
  const content = [
    { type: "text", text: `这是同一游戏里三个坐骑物品图标（${g.name}）。请逐个描述：1)背景底色 2)动物主体颜色 3)左上角角标罗马数字及角标颜色 4)边框样式。最后判断三个图标是否为完全相同的动物图案（允许底色不同）。只输出 JSON：{"icons":[{"bg":"...","body":"...","badge":"...","frame":"..."}],"same_design":true/false,"differences":"..."}` },
    ...g.imgs.map((im) => ({ type: "image_url", image_url: { url: b64(im.file), detail: "high" } })),
  ];
  const resp = await llm.invoke(
    [{ role: "user", content }],
    { model: "doubao-seed-2-0-pro-260215", thinking: "disabled", temperature: 0 },
  );
  const txt = resp?.content ?? JSON.stringify(resp).slice(0, 400);
  console.log(`\n===== ${g.name} =====`);
  console.log(typeof txt === "string" ? txt : JSON.stringify(txt));
}
