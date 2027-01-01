// 临时脚本：视觉抽查两张补图裁切效果 + S3 上传 v4
import sharp from "sharp";
import fs from "node:fs";
import path from "node:path";
import { LLMClient, Config, S3Storage } from "coze-coding-dev-sdk";

const client = new LLMClient(new Config());

// 1) 抽查裁切图标
for (const f of ["g_patch_负重坐骑.jpg", "g_patch_速度坐骑.jpg"]) {
  const fp = path.join("/tmp/goods-pipeline-crops", f);
  const b64 = (await sharp(fp).jpeg({ quality: 85 }).toBuffer()).toString("base64");
  const resp = await client.invoke(
    [
      {
        role: "user",
        content: [
          { type: "text", text: "这张 170px 游戏图标：是什么动物？什么颜色（普通红棕野猪/异色青蓝野猪；黑灰狼/异色紫狼）？左上角罗马数字是多少？30字内。" },
          { type: "image_url", image_url: { url: `data:image/jpeg;base64,${b64}` } },
        ],
      },
    ],
    { model: "doubao-seed-2-0-pro-260215", thinking: "disabled", temperature: 0 }
  );
  console.log(`${f}: ${resp.content}`);
}

// 2) S3 上传
const xlsx = path.join(process.cwd(), "public", "品货库-图标填充版.xlsx");
const buf = fs.readFileSync(xlsx);
const s3 = new S3Storage();
const key = await s3.uploadFile({
  fileContent: buf,
  fileName: "品货库-图标填充版-v4.xlsx",
  contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
});
console.log("S3 key:", key);
const url = await s3.generatePresignedUrl({ key, expireTime: Math.floor(Date.now() / 1000) + 7 * 24 * 3600 });
console.log("PRESIGNED:", url);
