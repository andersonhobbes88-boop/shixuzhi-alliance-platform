"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, FileSearch, ImagePlus, LockKeyhole, ScanSearch, ShieldCheck, Sparkles, UploadCloud } from "lucide-react";
import { AllianceSidebar } from "@/components/alliance/alliance-sidebar";

export function MaterialRecognitionDesk() {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!selectedFile) {
      setPreviewUrl("");
      return;
    }
    const url = URL.createObjectURL(selectedFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [selectedFile]);

  const onFileChange = (file: File | undefined) => {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
      setNotice("当前只接受 PNG、JPG 和 WebP 截图。");
      setSelectedFile(null);
      return;
    }
    setNotice("");
    setSelectedFile(file);
  };

  return (
    <div className="alliance-workspace-shell">
      <AllianceSidebar active="/materials/recognize" />
      <div className="alliance-workspace-content">
        <div className="alliance-workspace">
          <header className="workspace-header">
            <div className="workspace-header-inner">
              <button type="button" className="workspace-menu-button" aria-label="打开侧边栏" onClick={() => window.dispatchEvent(new Event("alliance:toggle-sidebar"))}>
                <Sparkles className="size-4" />
              </button>
              <div className="workspace-title-mark"><span className="market-brand-emblem">万</span><b>材料识别</b></div>
              <div className="workspace-header-actions"><Link href="/materials" className="market-login">返回材料库</Link></div>
            </div>
          </header>
          <main className="workspace-main">
            <div className="workspace-breadcrumb"><Link href="/">万事屋联盟台</Link><span>/</span><Link href="/materials">材料库</Link><span>/</span><span>材料识别</span></div>
            <section className="workspace-heading">
              <div>
                <span className="market-kicker">READ ONLY IMAGE DESK</span>
                <h1>材料截图识别</h1>
                <p>上传《失序之地》仓库或背包截图，识别结果只返回候选物品、数量和置信度，不会自动写入材料库、订单或积分台账。</p>
              </div>
              <Link href="/materials" className="workspace-secondary"><ArrowLeft className="size-4" />返回材料库</Link>
            </section>
            {notice && <div className="workspace-callout" role="status" aria-live="polite"><LockKeyhole className="size-4" />{notice}</div>}
            <div className="workspace-grid">
              <section className="workspace-panel recognition-card">
                <div className="workspace-panel-head"><div><span className="market-kicker">UPLOAD SCREENSHOT</span><h2>上传游戏截图</h2></div><UploadCloud className="size-5 market-gold" /></div>
                <label className="recognition-drop recognition-drop-large" htmlFor="material-recognition-file">
                  <ImagePlus className="size-8" />
                  <strong>{selectedFile ? selectedFile.name : "拖入或选择截图"}</strong>
                  <small>PNG、JPG、WebP · 建议保留物品名称和数量区域</small>
                  <span className="workspace-outline-action"><FileSearch className="size-3.5" />选择图片</span>
                  <input id="material-recognition-file" type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => onFileChange(event.target.files?.[0])} hidden />
                </label>
                {previewUrl && <div className="recognition-preview"><img src={previewUrl} alt="待识别的游戏截图预览" /><div><CheckCircle2 className="size-4" /><span>截图已载入本地预览</span></div></div>}
                <div className="workspace-modal-actions recognition-actions"><button type="button" className="workspace-primary" disabled={!selectedFile} onClick={() => setNotice("当前为只读识别工作台。候选识别接口接入后，这里会返回物品、数量和置信度，不会自动写入。")}>开始只读识别 <ScanSearch className="size-4" /></button><Link href="/materials" className="workspace-secondary">查看材料库</Link></div>
              </section>
              <aside className="workspace-aside">
                <section className="workspace-panel"><div className="workspace-panel-head"><div><span className="market-kicker">READ ONLY AI</span><h2>识别边界</h2></div><ShieldCheck className="size-5 market-gold" /></div><div className="recognition-rule-list"><div><b>会返回</b><span>候选物品、数量、识别置信度</span></div><div><b>不会写入</b><span>目录、订单、积分和仓储</span></div><div><b>人工确认</b><span>确认后才能进入材料库或采购流程</span></div></div></section>
                <section className="workspace-panel"><div className="workspace-panel-head"><div><span className="market-kicker">NEXT STEP</span><h2>识别后的去向</h2></div></div><div className="recognition-next-links"><Link href="/materials">返回物品与材料库 <ArrowLeft className="size-3.5" /></Link><Link href="/procurement">创建团队采购单 <ArrowLeft className="size-3.5" /></Link><Link href="/tools">打开制造工具 <ArrowLeft className="size-3.5" /></Link></div></section>
              </aside>
            </div>
          </main>
          <footer className="workspace-footer"><span>万事屋联盟台 · 只读识别工作台</span><span>识别结果仅供人工确认</span></footer>
        </div>
      </div>
    </div>
  );
}
