// WPS DISPIMG 图标提取（装备库 xlsx 专用）：从 cellimages.xml + N 列公式还原行号 → dataURI 映射
// 供装备 Excel 导入与装备图标自动回灌共用
// 品货表浮动图标提取：图标以 oneCellAnchor 锚定在 drawing 层（xl/media 全量嵌入，H 列单元格无值），
// 解析 anchor 的 from 行 + r:embed → media → dataURI，键为 Excel 行号（1-based）
import "server-only";
import JSZip from "jszip";
import sharp from "sharp";

export async function extractFloatingIcons(buf: Buffer): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  try {
    const zip = await JSZip.loadAsync(buf);
    const drawingName = Object.keys(zip.files).find((n) => /^xl\/drawings\/drawing\d+\.xml$/.test(n));
    if (!drawingName) return out;
    const relsName = drawingName.replace("drawings/", "drawings/_rels/") + ".rels";
    const relsXml = zip.files[relsName] ? await zip.files[relsName].async("string") : "";
    const relToTarget = new Map<string, string>();
    // Target 相对 rels 所在目录（xl/drawings/），如 "../media/image1.png" → 归一为 "xl/media/image1.png"
    const baseDir = drawingName.replace(/\/[^/]*$/, "");
    for (const m of relsXml.matchAll(/<Relationship[^>]*Id="(rId\d+)"[^>]*Target="([^"]+)"/g)) {
      const t = m[2];
      const rawPath = t.startsWith("/") ? t.slice(1) : `${baseDir}/${t}`;
      const norm = rawPath
        .split("/")
        .reduce<string[]>((acc, seg) => {
          if (seg === "..") acc.pop();
          else if (seg !== "." && seg !== "") acc.push(seg);
          return acc;
        }, [])
        .join("/");
      relToTarget.set(m[1], norm);
    }

    const drawingXml = await zip.files[drawingName].async("string");
    for (const m of drawingXml.matchAll(
      /<(?:xdr:)?(?:oneCellAnchor|twoCellAnchor)[\s\S]*?<\/(?:xdr:)?(?:oneCellAnchor|twoCellAnchor)>/g
    )) {
      const block = m[0];
      const rowM = block.match(/<(?:xdr:)?row>(\d+)<\/(?:xdr:)?row>/);
      const blipM = block.match(/r:embed="(rId\d+)"/);
      if (!rowM || !blipM) continue;
      const mediaPath = relToTarget.get(blipM[1]);
      const media = mediaPath ? zip.file(mediaPath) : undefined;
      if (!media) continue;
      try {
        const raw = await media.async("nodebuffer");
        const small = await sharp(raw).resize(170, 170, { fit: "inside" }).jpeg({ quality: 85 }).toBuffer();
        out.set(Number(rowM[1]) + 1, `data:image/jpeg;base64,${small.toString("base64")}`);
      } catch {
        // 单图损坏跳过
      }
    }
  } catch {
    // 整体解析失败不阻断数据导入
  }
  return out;
}

export async function extractDispimgIcons(buf: Buffer): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  try {
    const zip = await JSZip.loadAsync(buf);
    const sheetXml = await zip.file("xl/worksheets/sheet1.xml")?.async("string");
    const ciXml = await zip.file("xl/cellimages.xml")?.async("string");
    const relsXml = await zip.file("xl/_rels/cellimages.xml.rels")?.async("string");
    if (!sheetXml || !ciXml || !relsXml) return out;

    // imgId → rId（逐 cellImage 块配对 name 与 blip embed）
    const idToRid = new Map<string, string>();
    for (const block of ciXml.matchAll(/<etc:cellImage>[\s\S]*?<\/etc:cellImage>/g)) {
      const name = block[0].match(/name="(ID_[0-9A-F]+)"/)?.[1];
      const rid = block[0].match(/r:embed="(rId\d+)"/)?.[1];
      if (name && rid) idToRid.set(name, rid);
    }
    // rId → media 路径（Target 相对 xl/，如 "media/image12.jpg"）
    const ridToTarget = new Map<string, string>();
    for (const m of relsXml.matchAll(/Id="(rId\d+)"[^>]*Target="([^"]+)"/g)) {
      const t = m[2];
      ridToTarget.set(m[1], t.startsWith("/") ? t.slice(1) : `xl/${t}`);
    }

    // N 列 DISPIMG 行 → 压缩 data URI
    for (const m of sheetXml.matchAll(/<c r="N(\d+)"[^>]*><f>_xlfn\.DISPIMG\(&quot;(ID_[0-9A-F]+)&quot;,1\)<\/f>/g)) {
      const row = Number(m[1]);
      const mediaPath = ridToTarget.get(idToRid.get(m[2]) ?? "");
      const media = mediaPath ? zip.file(mediaPath) : undefined;
      if (!media) continue;
      const raw = await media.async("nodebuffer");
      const small = await sharp(raw).resize(112, 112, { fit: "inside" }).jpeg({ quality: 82 }).toBuffer();
      out.set(row, `data:image/jpeg;base64,${small.toString("base64")}`);
    }
  } catch {
    // 图标提取失败不阻断数据导入
  }
  return out;
}
