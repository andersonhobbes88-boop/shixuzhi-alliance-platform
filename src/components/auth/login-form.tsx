"use client";
import {recognitionFetch} from "@/lib/ui/recognition";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronDown, Loader2, LogIn, UserPlus, Camera, Crown, X, AlertTriangle, ZoomIn } from "lucide-react";
import { PasswordInput } from "@/components/ui/password-input";
import { SliderCaptcha } from "@/components/auth/slider-captcha";

type Mode = "login" | "register";

/** 正确截图示例图（用户提供的游戏内原图，压缩后 public/name-plate-real.jpg）。弹窗与注册区共用；点击放大 3~4 倍便于阅读（不占满全屏）。 */
function NamePlateExample({ className = "" }: { className?: string }) {
  const [zoom, setZoom] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setZoom(true)}
        title="点击放大查看"
        className="group relative shrink-0 cursor-zoom-in"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/name-plate-real.jpg"
          alt="正确截图示例：个人角色头顶金色名字与血条（点击放大）"
          className={"shrink-0 rounded-md border border-line object-cover transition-opacity group-hover:opacity-85 " + className}
          draggable={false}
        />
        <span className="absolute bottom-1 right-1 rounded bg-black/55 p-0.5 text-white/90 transition-colors group-hover:bg-black/75">
          <ZoomIn className="h-3 w-3" aria-hidden />
        </span>
      </button>
      {zoom && (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center bg-black/65 p-4"
          onClick={(e) => {
            e.stopPropagation(); // 不冒泡给外层弹窗（识别失败弹窗等），避免一并关闭
            setZoom(false);
          }}
        >
          <div className="relative" onClick={(e) => e.stopPropagation()}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/name-plate-real.jpg"
              alt="正确截图示例（放大）"
              className="max-h-[72vh] w-auto rounded-lg border border-line object-contain shadow-2xl"
              draggable={false}
            />
            <button
              type="button"
              onClick={() => setZoom(false)}
              aria-label="关闭放大"
              className="absolute -right-2.5 -top-2.5 rounded-full border border-line bg-card p-1 text-ink-2 shadow-md transition-colors hover:text-ink"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/** 注册区「正确截图示例」：默认折叠为单行，点击展开（避免注册表单被撑长）。 */
function NamePlateGuide() {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-2 overflow-hidden rounded-card border border-warning/25 bg-warning/[0.07]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left text-[12px] font-medium text-foreground transition-colors hover:bg-warning/10"
      >
        <span>如何截出可识别的个人角色图？（点击{open ? "收起" : "查看示例"}）</span>
        <ChevronDown className={"h-3.5 w-3.5 shrink-0 text-ink-3 transition-transform " + (open ? "rotate-180" : "")} />
      </button>
      {open && (
        <div className="flex items-start gap-3 border-t border-warning/20 p-2.5">
          <NamePlateExample className="h-32 w-[74px]" />
          <div className="min-w-0 space-y-1 text-[12px] leading-relaxed">
            <p className="font-medium text-foreground">正确的截图示例 ←（点击图可放大）</p>
            <p className="text-ink-2">
              请<b>登录你自己的游戏账号</b>，把镜头对准画面中的<b>个人人物角色</b>截图：
            </p>
            <p className="text-ink-2">
              角色头顶需有<b className="text-[#c78a1f]">金黄色的名字与血条</b>，名字清晰完整、无遮挡。
            </p>
            <p className="text-ink-3">普通玩家（蓝色名字）、NPC、聊天窗口或别人发来的截图都无法识别。</p>
          </div>
        </div>
      )}
    </div>
  );
}

export function LoginForm({ initialMode }: { initialMode?: Mode } = {}) {
  const router = useRouter();
  const sp = useSearchParams();
  const next = sp.get("next") || "/";
  const [mode, setMode] = useState<Mode>(
    sp.get("mode") === "register" ? "register" : initialMode ?? "login",
  );

  // 登录
  const [loginName, setLoginName] = useState("");
  const [password, setPassword] = useState("");

  // 注册
  const [name, setName] = useState("");
  const [regLogin, setRegLogin] = useState("");
  const [regPwd, setRegPwd] = useState("");
  const [regPwd2, setRegPwd2] = useState("");
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [nameBusy, setNameBusy] = useState(false);
  const [nameHint, setNameHint] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<{ name: string; title: string; leader: boolean }[] | null>(null);
  const [guildName, setGuildName] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [captchaReset, setCaptchaReset] = useState(0);
  // 注册协议：勾选同意 + 查看全文弹窗（服务端落库签章）
  const [agreeReg, setAgreeReg] = useState(false);
  const [showRegAgreement, setShowRegAgreement] = useState(false);
  const [regAgreement, setRegAgreement] = useState<{ title: string; version: number; content: string } | null>(null);
  // 邀请码（选填）：URL ?invite= 或此前通过邀请链接浏览时暂存的 localStorage 回填（30 天有效）
  const [inviteCode, setInviteCode] = useState("");
  const [inviteAuto, setInviteAuto] = useState(false);
  // 识别失败弹窗：所有失败路径（内容不符/非图片/网络异常）都弹窗告知原因 + 展示正确示例
  const [showNameFail, setShowNameFail] = useState(false);
  const [nameFailReason, setNameFailReason] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // 弹出识别失败引导：展示具体原因 + 正确截图示例 + 重新上传
  const showNameFailDialog = (reason: string) => {
    setNameFailReason(reason);
    setShowNameFail(true);
  };

  // 邀请码回填：优先 URL ?invite=，其次邀请链接浏览时暂存的 localStorage（30 天有效）——
  // 新用户先去逛了别的页面再回注册页，邀请码同样保留
  useEffect(() => {
    const fromUrl = (sp.get("invite") ?? "").trim().toUpperCase();
    if (fromUrl && fromUrl.length <= 32) {
      setInviteCode(fromUrl);
      setInviteAuto(true);
      return;
    }
    try {
      const saved = JSON.parse(window.localStorage.getItem("guild_invite_capture") ?? "null") as { code?: string; ts?: number } | null;
      if (saved?.code && typeof saved.ts === "number" && Date.now() - saved.ts < 30 * 24 * 3600 * 1000) {
        setInviteCode(saved.code.toUpperCase());
        setInviteAuto(true);
      }
    } catch {
      /* localStorage 不可用时静默 */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 打开注册协议全文（从服务端拉当前生效版本）
  type Doc={title:string;version:number;content:string}
  const [terms,changeTerms]=useState<{register:Doc;privacy:Doc}>()
  useEffect(()=>{
    if(mode!=="register")return
    const ac=new AbortController()
    setAgreeReg(false);changeTerms(undefined)
    Promise.all(["register","privacy"].map(async k=>{
     const r=await fetch("/api/agreements?kind="+k,{cache:"no-store",signal:ac.signal})
     if(!r.ok)throw Error()
     return (await r.json()).data as Doc
    })).then(([register,privacy])=>changeTerms({register,privacy})).catch(()=>{if(!ac.signal.aborted)setError("协议读取失败，请刷新")})
    return ()=>ac.abort()
  },[mode])
  function openDoc(k:"register"|"privacy"){if(terms){setRegAgreement(terms[k]);setShowRegAgreement(true)}}

  const recognizeNameFromImage = async (file: File) => {
    if (!file.type.startsWith("image/")) {
      showNameFailDialog("你选择的文件不是图片，请上传游戏角色截图（PNG / JPG）。");
      return;
    }
    setNameBusy(true);
    setNameError(null);
    setNameHint(null);
    setCandidates(null);
    setShowNameFail(false);
    try {
      const { compressImageFile } = await import("@/lib/image/client-compress");
      const compressed = await compressImageFile(file, 1280, 0.85, 512 * 1024);
      const res = await recognitionFetch("/api/auth/recognize-name", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image: compressed }),
      });
      const payload = (await res.json().catch(() => null)) as {
        data?: { candidates?: { name: string; title: string; leader: boolean }[] };
        error?: string;
      } | null;
      if (!res.ok) {
        // 内容不符（422/400）或其它失败：统一弹框告知原因，并展示正确示例引导重新上传
        showNameFailDialog(payload?.error || "识别失败，请稍后重试。");
        return;
      }
      const list = (payload?.data?.candidates || []).filter((c) => c.name);
      if (list.length === 0) {
        showNameFailDialog("你上传的截图中没有找到符合条件的角色昵称。");
        return;
      }
      if (list.length === 1) {
        setName(list[0].name);
        setNameHint("已自动填写：" + list[0].name);        return;
      }
      setCandidates(list);
    } catch {
      showNameFailDialog("图片无法解析或网络异常，请换一张游戏角色截图重试。");
    } finally {
      setNameBusy(false);
    }
  };

  // 注册模式下全局监听粘贴：无需先点击选中输入框，直接 Ctrl/⌘+V 即可上传截图识别
  useEffect(() => {
    if (mode !== "register") return;
    const onPaste = (e: ClipboardEvent) => {
      if (nameBusy) return;
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA)$/.test(target.tagName) && target.getAttribute("readonly") == null) return;
      const item = Array.from(e.clipboardData?.items ?? []).find((it) => it.type.startsWith("image/"));
      const file = item?.getAsFile();
      if (file) {
        e.preventDefault();
        void recognizeNameFromImage(file);
      } else if (e.clipboardData && e.clipboardData.files.length > 0) {
        // 剪贴板里有文件但不是图片：明确告知，而不是静默结束
        e.preventDefault();
        showNameFailDialog("剪贴板中的内容不是图片，请先在游戏中截图，再 Ctrl / ⌘ + V 粘贴。");
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, nameBusy]);

  const pickGuild = (c: { title: string }) => {
    const t = c.title.trim();
    setGuildName(t && t !== "自由民" ? t : null);
  };

  const onNameFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) void recognizeNameFromImage(file);
  };

  const onNamePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const item = Array.from(e.clipboardData.items).find((it) => it.type.startsWith("image/"));
    const file = item?.getAsFile();
    if (file) {
      e.preventDefault();
      void recognizeNameFromImage(file);
    } else if (e.clipboardData.files.length > 0) {
      e.preventDefault();
      showNameFailDialog("剪贴板中的内容不是图片，请先在游戏中截图，再 Ctrl / ⌘ + V 粘贴。");
    }
  };

  // 「重新上传」：识别失败弹框内直接唤起文件选择
  const openFilePicker = () => {
    fileInputRef.current?.click();
  };

  const onNameDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (e.dataTransfer.types.includes("Files")) setDragOver(true);
  };

  const onNameDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
  };

  const onNameDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const file = Array.from(e.dataTransfer.files).find((f) => f.type.startsWith("image/"));
    if (file) void recognizeNameFromImage(file);
    else if (e.dataTransfer.files.length > 0)
      showNameFailDialog("拖入的文件不是图片，请上传游戏角色截图（PNG / JPG）。");
  };


  async function submitLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!/^[0-9A-Za-z\u4e00-\u9fa5]+$/.test(loginName.trim())) {
      setError("登录账号不可包含符号或空格");
      return;
    }
    if (/\s/.test(password)) {
      setError("密码不能包含空格");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ loginName: loginName.trim(), password, scope: "member" }),
      });
      const json = (await res.json()) as { data?: { role?: string; mustChangePassword?: boolean }; error?: string };
      if (!res.ok) {
        setError(json.error ?? "登录失败");
        return;
      }
      // URL 显式携带 next（从材料回收 / 打造申请等具体入口跳来）→ 无论角色一律回 next，做到「从哪来回哪去」；
      // 未带 next（直接访问 /login）才按角色分流：管理员进管理后台，会员回首页
      const target = next && next !== "/" ? next : json.data?.role === "admin" ? "/admin" : "/";
      router.replace(target);
      router.refresh();
    } catch {
      setError("网络错误，请重试");
    } finally {
      setLoading(false);
    }
  }

  async function submitRegister(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setOk(null);
    if (!/^[0-9A-Za-z\u4e00-\u9fa5]+$/.test(regLogin.trim())) {
      setError("登录账号不可包含符号或空格");
      return;
    }
    if (regPwd.length < 6) {
      setError("密码至少 6 位");
      return;
    }
    if (/\s/.test(regPwd)) {
      setError("密码不能包含空格");
      return;
    }
    if (regPwd !== regPwd2) {
      setError("两次输入的密码不一致");
      return;
    }
    if (!captchaToken) {
      setError("请先完成滑动验证");
      return;
    }
    if (!agreeReg||!terms) {
      setError("请先阅读并勾选同意《用户注册协议》");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          loginName: regLogin.trim(),
          password: regPwd,
          confirmPassword: regPwd2,
          captchaToken,
          agree: true,registerVersion:terms.register.version,privacyVersion:terms.privacy.version,
          ...(inviteCode.trim() ? { inviteCode: inviteCode.trim().toUpperCase() } : {}),
          ...(guildName ? { guild: guildName } : {}),
        }),
      });
      const json = (await res.json()) as { data?: { name?: string }; error?: string };
      if (!res.ok) {
        setError(json.error ?? "注册失败");
        setCaptchaToken(null);
        setCaptchaReset((n) => n + 1);
        return;
      }
      setOk("注册成功，正在跳转登录…");
      setLoginName(regLogin.trim());
      setCaptchaToken(null);
      setCaptchaReset((n) => n + 1);
      try {
        window.localStorage.removeItem("guild_invite_capture");
      } catch {
        /* 静默 */
      }
      setTimeout(() => setMode("login"), 900);
    } catch {
      setError("网络错误，请重试");
      setCaptchaToken(null);
      setCaptchaReset((n) => n + 1);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="card alliance-auth-card w-full max-w-sm p-7">
      <div className="mb-6 text-center">
        <h1 className="text-[22px] font-semibold tracking-tight">{mode === "login" ? "登录" : "注册会员"}</h1>
        <div className="mx-auto mt-3 inline-flex items-center gap-2 text-left">
          {/* 使用联盟站当前图标与全称，避免认证页回落到旧交易站的纯文字品牌图。 */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="h-8 w-8 rounded-lg object-contain" src="/icon.png" alt="万事屋联盟台图标" />
          <span className="text-[15px] font-semibold tracking-wide text-ink">万事屋联盟台</span>
        </div>
      </div>

      {mode === "login" ? (
        <form onSubmit={submitLogin} className="space-y-4">
          <div>
            <p className="field-label mb-1.5">会员名</p>
            <input
              value={loginName}
              onChange={(e) => setLoginName(e.target.value)}
              autoComplete="username"
              className="input"
              placeholder="请输入会员名"
              required
            />
          </div>
          <div>
            <p className="field-label mb-1.5">密码</p>
            <PasswordInput
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              inputClassName="input"
              required
            />
          </div>
          {error && <p className="text-[12.5px] text-danger">{error}</p>}
          <button type="submit" disabled={loading} className="btn-primary w-full disabled:opacity-60">
            {loading ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <LogIn className="mr-1.5 h-4 w-4" />}
            登录
          </button>
          <p className="pt-1 text-center text-[13px] text-ink-3">
            还没有账号？
            <button
              type="button"
              onClick={() => {
                setMode("register");
                setError(null);
                setOk(null);
              }}
              className="ml-1 font-medium text-accent hover:underline"
            >
              注册
            </button>
          </p>
        </form>
      ) : (
        <form onSubmit={submitRegister} className="space-y-4">
          <div
            onDragOver={onNameDragOver}
            onDragLeave={onNameDragLeave}
            onDrop={onNameDrop}
            className={
              "rounded-control transition-colors " +
              (dragOver ? "ring-2 ring-accent ring-offset-2 ring-offset-background" : "")
            }
          >
            <div className="mb-1.5 flex items-center justify-between">
              <p className="field-label">会员名</p>
              <label className="flex cursor-pointer items-center gap-1 text-[12px] font-medium text-accent transition-opacity hover:opacity-80">
                <Camera className="h-3.5 w-3.5" aria-hidden />
                {nameBusy ? "识别中…" : "游戏截图识别"}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={onNameFileChange}
                />
              </label>
            </div>
            <input
              value={name}
              readOnly
              className="input cursor-default select-none bg-line-soft/40"
              placeholder="需上传游戏截图识别（不可手动输入）"
              required
            />
            {!name && !nameError && (
              <p className="mt-1 text-[12px] text-ink-3">
                点击「游戏截图识别」选择图片；或直接 <span className="font-medium text-ink-2">Ctrl / ⌘ + V</span> 粘贴、拖拽截图到此处，自动识别角色昵称
              </p>
            )}
            {nameHint && <p className="mt-1 text-[12px] text-success">{nameHint}</p>}
            {nameError && <p className="mt-1 text-[12px] text-danger">{nameError}</p>}
            {candidates && candidates.length > 1 && (
              <div className="mt-2 space-y-1.5 rounded-card border border-line-soft bg-card/60 p-2">
                <p className="flex items-center justify-between px-1 text-[11.5px] text-ink-3">
                  <span>截图中发现 {candidates.length} 个角色昵称，点击选择你自己的：</span>
                  <button
                    type="button"
                    onClick={() => setCandidates(null)}
                    className="text-ink-3 transition-opacity hover:opacity-70"
                    aria-label="关闭候选"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden />
                  </button>
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {candidates.map((c) => (
                    <button
                      key={c.name + c.title}
                      type="button"
                      onClick={() => {
                        setName(c.name);
                        pickGuild(c);
                        setCandidates(null);
                        setNameHint("已选择：" + c.name);
                      }}
                      className={
                        "flex items-center gap-1 rounded-pill border px-2.5 py-1 text-[12.5px] transition-colors " +
                        (c.leader
                          ? "border-warning/40 bg-warning/10 text-ink hover:bg-warning/20"
                          : "border-line bg-card text-ink hover:bg-accent-soft")
                      }
                    >
                      {c.leader && <Crown className="h-3 w-3 text-warning" aria-hidden />}
                      <span className="font-medium">{c.name}</span>
                      {c.title && <span className="text-[11px] text-ink-3">{c.title}</span>}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <NamePlateGuide />
            <p className="mt-1.5 text-[12px] leading-relaxed text-warning">
              注意：单个游戏账号（角色昵称）仅可注册一个会员账号，不可重复注册。
            </p>
          </div>
          <div>
            <p className="field-label mb-1.5">登录账号</p>
            <input
              value={regLogin}
              onChange={(e) => setRegLogin(e.target.value)}
              className="input"
              placeholder="中英文 / 数字，至少 1 位（不含符号空格）"
              autoComplete="username"
              required
            />
          </div>
          <div>
            <p className="field-label mb-1.5">密码</p>
            <PasswordInput
              value={regPwd}
              onChange={(e) => setRegPwd(e.target.value)}
              inputClassName="input"
              placeholder="至少 6 位，不含空格"
              autoComplete="new-password"
              required
            />
          </div>
          <div>
            <p className="field-label mb-1.5">确认密码</p>
            <PasswordInput
              value={regPwd2}
              onChange={(e) => setRegPwd2(e.target.value)}
              inputClassName="input"
              autoComplete="new-password"
              required
            />
          </div>
          <div>
            <p className="field-label mb-1.5">邀请码（选填）</p>
            <input
              value={inviteCode}
              onChange={(e) => {
                setInviteCode(e.target.value.toUpperCase());
                setInviteAuto(false);
              }}
              className="input font-mono tracking-widest"
              placeholder="有好友邀请码就填上吧"
              maxLength={32}
              autoComplete="off"
            />
            {inviteAuto && inviteCode ? (
              <p className="mt-1 text-[12px] text-success">已自动填写好友的邀请码，注册后即成为铜牌会员。</p>
            ) : (
              <p className="mt-1 text-[12px] text-ink-3">填写好友的邀请码，注册即成为铜牌会员。</p>
            )}
          </div>
          <div>
            <p className="field-label mb-1.5">安全验证</p>
            <SliderCaptcha onToken={setCaptchaToken} resetSignal={captchaReset} />
          </div>
          <label className="flex items-start gap-2 text-[12.5px] leading-relaxed text-ink-2">
            <input
              type="checkbox"
              disabled={!terms} checked={agreeReg}
              onChange={(e) => setAgreeReg(e.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-accent"
            />
            <span>
              我已阅读并同意
              <button
                type="button"
                onClick={()=>openDoc("register")}
                className="font-medium text-accent hover:underline"
              >
                《用户注册协议》
              </button>
              和<button type="button" className="font-medium text-accent" onClick={()=>openDoc("privacy")}>《隐私政策》</button>
            </span>
          </label>
          {error && <p className="text-[12.5px] text-danger">{error}</p>}
          {ok && <p className="text-[12.5px] text-success">{ok}</p>}
          <button type="submit" disabled={loading} className="btn-primary w-full disabled:opacity-60">
            {loading ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <UserPlus className="mr-1.5 h-4 w-4" />}
            注册并登录
          </button>
          <p className="pt-1 text-center text-[13px] text-ink-3">
            已有账号？
            <button
              type="button"
              onClick={() => {
                setMode("login");
                setError(null);
                setOk(null);
              }}
              className="ml-1 font-medium text-accent hover:underline"
            >
              返回登录
            </button>
          </p>
        </form>
      )}
      {showNameFail && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 p-4"
          onClick={() => setShowNameFail(false)}
        >
          <div
            className="w-full max-w-sm overflow-hidden rounded-xl border border-line bg-card shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 border-b border-line px-5 py-3.5">
              <AlertTriangle className="h-4.5 w-4.5 text-warning" />
              <span className="text-[15px] font-semibold">未识别到正确的角色截图</span>
            </div>
            <div className="space-y-3 px-5 py-4 text-[13px] text-ink-2">
              <p>{nameFailReason || "你上传的截图中没有找到符合条件的角色昵称。"}</p>
              <div className="flex items-start gap-3">
                <NamePlateExample className="h-36 w-24" />
                <div className="space-y-1.5 leading-relaxed">
                  <p className="font-medium text-foreground">正确的截图示例 ←（点击图可放大）</p>
                  <p>
                    请<b>登录你自己的游戏账号</b>
                    ，把镜头对准画面中的<b>个人人物角色</b>截图：
                  </p>
                  <p>
                    角色头顶需有<b className="text-[#c78a1f]">金黄色的名字与血条</b>
                    ，名字清晰完整、无遮挡。
                  </p>
                  <p className="text-ink-3">识别后点击你自己的昵称即可完成填写。</p>
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
              <button
                type="button"
                onClick={() => setShowNameFail(false)}
                className="btn-ghost rounded-control px-4 py-1.5 text-[13px]"
              >
                我知道了
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowNameFail(false);
                  if (fileInputRef.current) fileInputRef.current.click();
                }}
                className="btn-primary rounded-control px-4 py-1.5 text-[13px]"
              >
                重新上传
              </button>
            </div>
          </div>
        </div>
      )}
      {showRegAgreement && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/55 p-4"
          onClick={() => setShowRegAgreement(false)}
        >
          <div
            className="flex max-h-[82vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-line bg-card shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
              <span className="text-[15px] font-semibold">
                {regAgreement?.title ?? "用户注册协议"}
                {regAgreement ? <span className="ml-2 text-[12px] text-ink-3">v{regAgreement.version}</span> : null}
              </span>
              <button type="button" onClick={() => setShowRegAgreement(false)} className="text-ink-3 hover:text-foreground">
                ✕
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-5 py-4">
              {regAgreement ? (
                <div className="whitespace-pre-wrap text-[13px] leading-relaxed text-ink-2">{regAgreement.content}</div>
              ) : (
                <p className="py-8 text-center text-[13px] text-ink-3">正在加载协议内容…</p>
              )}
            </div>
            <div className="flex justify-end border-t border-line px-5 py-3">
              <button
                type="button"
                onClick={() => {
                  setShowRegAgreement(false);
                }}
                className="btn-primary rounded-control px-4 py-1.5 text-[13px]"
              >
                返回注册
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
