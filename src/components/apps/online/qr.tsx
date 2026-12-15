'use client';

/**
 * 联机二维码（v143）：真码生成 + 真扫码 + 我的名片页。
 *
 * - RealQr：qrcode 库生成真二维码（任何扫码 App 都能识别）——名片卡/我的名片页用；
 * - QrScannerOverlay：全屏扫码层——getUserMedia 后摄实时取流 + jsQR 逐帧识别（~5 次/秒），
 *   相册上传识别（手机可选图），相机不可用/拒绝授权时保留相册 + 手动输入兜底；
 * - MyCardPage：我的名片页（顶部头像/昵称/玩家ID，下方真二维码，支持保存到相册/长按保存）；
 * - 名片码格式：wxon:<userId>——对方扫我之后按 userId 精确搜索即可加好友（搜索接口已支持）。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronLeft, Image as ImageIcon, Keyboard, ScanLine, X } from 'lucide-react';
import { AvatarImg } from './bubbles';
import { useOnline } from '@/lib/online/store';
import { platformAvatar } from '@/lib/online/types';

// ---------------- 名片码格式 ----------------

/** 我的名片码内容（真二维码里编码的文本） */
export function buildFriendQrPayload(userId: string): string {
  return `wxon:${userId}`;
}

/** 解析扫码结果：是联机名片码 → 返回 userId；否则 null（当普通文本/链接处理） */
export function parseFriendQrPayload(text: string): string | null {
  const t = text.trim();
  return t.startsWith('wxon:') && t.length > 10 ? t.slice(5) : null;
}

// ---------------- 真二维码渲染 ----------------

/** 真二维码（qrcode 库；margin=1 高辨识度，2x 尺寸渲染保证手机屏上清晰） */
export function RealQr({ text, size = 160, className = '' }: { text: string; size?: number; className?: string }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const QR = (await import('qrcode')).default;
        const u = await QR.toDataURL(text, {
          margin: 1,
          width: Math.round(size * 2),
          errorCorrectionLevel: 'M',
          color: { dark: '#111827', light: '#FFFFFF' },
        });
        if (alive) setUrl(u);
      } catch {
        /* 生成失败保持占位 */
      }
    })();
    return () => {
      alive = false;
    };
  }, [text, size]);
  if (url) {
    return <img src={url} alt="二维码" width={size} height={size} className={`bg-white ${className}`} />;
  }
  return <div aria-hidden="true" style={{ width: size, height: size }} className={`animate-pulse rounded-lg bg-black/10 dark:bg-white/15 ${className}`} />;
}

// ---------------- 图片解码（相册上传用） ----------------

async function decodeImageFile(file: File): Promise<string | null> {
  const jsQR = (await import('jsqr')).default;
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ''));
    r.onerror = () => reject(new Error('read fail'));
    r.readAsDataURL(file);
  });
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('img fail'));
    el.src = dataUrl;
  });
  // 限宽 900 解码（够识别 + 不卡）
  const scale = Math.min(1, 900 / Math.max(1, img.naturalWidth));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h);
  const res = jsQR(data.data, w, h, { inversionAttempts: 'dontInvert' });
  return res?.data ?? null;
}

// ---------------- 全屏扫码层 ----------------

type CamState = 'starting' | 'scanning' | 'denied';

/**
 * 全屏扫一扫：相机实时识别（jsQR ~5 帧/秒）+ 相册上传 + 手动输入。
 * 识别到内容回调 onResult(text)（wxon: 名片码或普通文本/链接），由调用方决定后续流程。
 */
export function QrScannerOverlay({
  open,
  onClose,
  onResult,
}: {
  open: boolean;
  onClose: () => void;
  onResult: (text: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [cam, setCam] = useState<CamState>('starting');
  const [manual, setManual] = useState('');
  const [showManual, setShowManual] = useState(false);
  const [hint, setHint] = useState('');
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastScanAt = useRef(0);
  const firedRef = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const stopEverything = useCallback(() => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  const fire = useCallback(
    (text: string) => {
      if (firedRef.current) return;
      firedRef.current = true;
      try {
        void navigator.vibrate?.(60);
      } catch { /* 无震动 */ }
      stopEverything();
      onResult(text);
    },
    [onResult, stopEverything],
  );

  // 相机取流 + 逐帧识别
  useEffect(() => {
    if (!open) return undefined;
    firedRef.current = false;
    setCam('starting');
    let alive = true;
    void (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (!alive) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const v = videoRef.current;
        if (v) {
          v.srcObject = stream;
          await v.play().catch(() => undefined);
        }
        setCam('scanning');
        const jsQR = (await import('jsqr')).default;
        const c = document.createElement('canvas');
        const ctx = c.getContext('2d', { willReadFrequently: true });
        const loop = (): void => {
          rafRef.current = requestAnimationFrame(loop);
          const now = performance.now();
          if (now - lastScanAt.current < 190) return;
          lastScanAt.current = now;
          const vid = videoRef.current;
          if (!vid || !ctx || vid.videoWidth === 0) return;
          const scale = Math.min(1, 720 / vid.videoWidth);
          c.width = Math.round(vid.videoWidth * scale);
          c.height = Math.round(vid.videoHeight * scale);
          ctx.drawImage(vid, 0, 0, c.width, c.height);
          const data = ctx.getImageData(0, 0, c.width, c.height);
          const res = jsQR(data.data, c.width, c.height, { inversionAttempts: 'dontInvert' });
          if (res?.data) fire(res.data);
        };
        rafRef.current = requestAnimationFrame(loop);
      } catch {
        if (alive) {
          setCam('denied');
          setShowManual(true);
        }
      }
    })();
    return () => {
      alive = false;
      stopEverything();
    };
  }, [open, fire, stopEverything]);

  if (!open) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="absolute inset-0 z-[70] flex flex-col overflow-hidden bg-[#0B0D12]"
      >
        {/* 相机画面（被拒/不可用则显示暗底光斑） */}
        <video ref={videoRef} playsInline muted autoPlay className="absolute inset-0 h-full w-full object-cover" style={{ opacity: cam === 'scanning' ? 0.92 : 0 }} />
        {cam !== 'scanning' && (
          <>
            <span aria-hidden="true" className="absolute -left-16 top-24 h-64 w-64 rounded-full bg-[#1E3A5F]/50 blur-3xl" />
            <span aria-hidden="true" className="absolute -right-10 bottom-32 h-72 w-72 rounded-full bg-[#07C160]/15 blur-3xl" />
          </>
        )}

        {/* 顶栏 */}
        <div className="relative z-10 flex shrink-0 items-center gap-2 px-3 pb-3 pt-[54px]">
          <button type="button" aria-label="关闭扫一扫" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-full bg-white/10 text-white backdrop-blur-md active:opacity-70">
            <X className="h-5 w-5" />
          </button>
          <p className="min-w-0 flex-1 text-center text-[16px] font-medium text-white/95">扫一扫</p>
          <span className="h-9 w-9" aria-hidden="true" />
        </div>

        {/* 取景框 + 激光线 */}
        <div className="relative z-10 flex min-h-0 flex-1 items-center justify-center px-10">
          <div className="relative h-[240px] w-[240px]">
            <span aria-hidden="true" className="absolute left-0 top-0 h-9 w-9 rounded-tl-xl border-l-[3px] border-t-[3px] border-[#07C160]" />
            <span aria-hidden="true" className="absolute right-0 top-0 h-9 w-9 rounded-tr-xl border-r-[3px] border-t-[3px] border-[#07C160]" />
            <span aria-hidden="true" className="absolute bottom-0 left-0 h-9 w-9 rounded-bl-xl border-b-[3px] border-l-[3px] border-[#07C160]" />
            <span aria-hidden="true" className="absolute bottom-0 right-0 h-9 w-9 rounded-br-xl border-b-[3px] border-r-[3px] border-[#07C160]" />
            {cam === 'scanning' && (
              <motion.span
                aria-hidden="true"
                className="absolute left-2 right-2 top-0 h-[2.5px] rounded-full"
                style={{ background: 'linear-gradient(90deg, transparent, #07C160, transparent)', boxShadow: '0 0 14px #07C16099' }}
                animate={{ y: [8, 224, 8] }}
                transition={{ duration: 2.2, repeat: Infinity, ease: 'easeInOut' }}
              />
            )}
            {cam === 'starting' && (
              <div className="absolute inset-0 flex items-center justify-center text-[13px] text-white/60">正在打开相机…</div>
            )}
            {cam === 'denied' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-4 text-center">
                <ScanLine className="h-9 w-9 text-white/40" strokeWidth={1.6} />
                <p className="text-[13px] leading-relaxed text-white/60">
                  相机不可用或未授权
                  <br />
                  可从相册选图识别，或手动输入对方玩家ID
                </p>
              </div>
            )}
          </div>
        </div>

        {/* 底部操作区：相册 + 手输 */}
        <div className="relative z-10 shrink-0 px-6 pb-10">
          <p className="mb-4 text-center text-[12px] text-white/45">
            {cam === 'scanning' ? '对准联机名片二维码，自动识别' : '联机名片二维码 / 普通二维码均可识别'}
          </p>
          <div className="flex items-center justify-center gap-4">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="flex h-12 w-12 items-center justify-center rounded-full bg-white/10 text-white backdrop-blur-md active:opacity-70"
              aria-label="从相册选择二维码图片"
            >
              <ImageIcon className="h-5 w-5" strokeWidth={1.9} />
            </button>
            <button
              type="button"
              onClick={() => setShowManual((v) => !v)}
              className="flex h-12 w-12 items-center justify-center rounded-full bg-white/10 text-white backdrop-blur-md active:opacity-70"
              aria-label="手动输入玩家ID"
            >
              <Keyboard className="h-5 w-5" strokeWidth={1.9} />
            </button>
          </div>
          {showManual && (
            <div className="mt-4 flex gap-2">
              <input
                value={manual}
                onChange={(e) => setManual(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && manual.trim()) fire(manual.trim());
                }}
                placeholder="输入对方玩家ID / 账号"
                autoCapitalize="off"
                autoCorrect="off"
                className="h-10 min-w-0 flex-1 rounded-[10px] bg-white/10 px-3 text-[14px] text-white outline-none backdrop-blur-md placeholder:text-white/40"
              />
              <button
                type="button"
                disabled={!manual.trim()}
                onClick={() => fire(manual.trim())}
                className="h-10 shrink-0 rounded-[10px] bg-[#07C160] px-4 text-[14px] font-medium text-white active:opacity-80 disabled:opacity-40"
              >
                查找
              </button>
            </div>
          )}
          {hint && <p className="mt-3 text-center text-[12px] text-white/70">{hint}</p>}
        </div>

        {/* 相册选图（隐藏 input；手机上会弹出图库/拍照选择） */}
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            setHint('识别中…');
            try {
              const text = await decodeImageFile(f);
              if (text) {
                setHint('');
                fire(text);
              } else setHint('没识别到二维码，换张清晰的试试');
            } catch {
              setHint('图片读取失败');
            }
          }}
        />
      </motion.div>
    </AnimatePresence>
  );
}

// ---------------- 我的名片页 ----------------

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('load fail'));
    el.src = src;
  });
}

/** 名片长图合成（白卡：头像 + 昵称 + 账号 + 真二维码 + 页脚；v144 玩家ID→账号） */
async function composeCardImage(me: { nickname: string; searchCode: string; account?: string; userId: string }, avatar: string): Promise<string> {
  const W = 640;
  const H = 920;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('canvas');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, W, H);
  // 顶部绿条 + 大标题区
  ctx.fillStyle = '#07C160';
  ctx.fillRect(0, 0, W, 12);
  // 头像（圆形裁剪；无头像画首字母）
  const AV = 136;
  const acx = W / 2;
  const acy = 130;
  ctx.save();
  ctx.beginPath();
  ctx.arc(acx, acy, AV / 2, 0, Math.PI * 2);
  ctx.clip();
  let drew = false;
  if (avatar) {
    try {
      const img = await loadImage(avatar);
      ctx.drawImage(img, acx - AV / 2, acy - AV / 2, AV, AV);
      drew = true;
    } catch { /* 画兜底 */ }
  }
  if (!drew) {
    ctx.fillStyle = '#07C160';
    ctx.fillRect(acx - AV / 2, acy - AV / 2, AV, AV);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 68px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText((me.nickname || '?').slice(0, 1).toUpperCase(), acx, acy + 4);
  }
  ctx.restore();
  // 昵称 / ID
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#111827';
  ctx.font = 'bold 46px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(me.nickname, acx, acy + AV / 2 + 66);
  ctx.fillStyle = '#6B7280';
  ctx.font = '27px sans-serif';
  ctx.fillText(`账号：${me.account || me.searchCode}`, acx, acy + AV / 2 + 110);
  // 二维码
  const QR = (await import('qrcode')).default;
  const qrUrl = await QR.toDataURL(buildFriendQrPayload(me.userId), { margin: 1, width: 720, errorCorrectionLevel: 'M' });
  const QS = 372;
  const qx = W / 2 - QS / 2;
  const qy = acy + AV / 2 + 148;
  ctx.strokeStyle = '#F3F4F6';
  ctx.lineWidth = 2;
  ctx.strokeRect(qx - 14, qy - 14, QS + 28, QS + 28);
  const qrImg = await loadImage(qrUrl);
  ctx.drawImage(qrImg, qx, qy, QS, QS);
  // 页脚
  ctx.fillStyle = '#9CA3AF';
  ctx.font = '24px sans-serif';
  ctx.fillText('微信 · 联机名片 · 扫码加我', acx, qy + QS + 62);
  return c.toDataURL('image/png');
}

/** 我的名片页：名字/ID/头像在上，真二维码在下，可保存到相册（下载/长按保存） */
export function MyCardPage({ onBack }: { onBack: () => void }) {
  const me = useOnline((s) => s.me);
  const [cardImg, setCardImg] = useState('');
  const [saved, setSaved] = useState('');

  const avatar = me ? platformAvatar(me, 'wx') || me.avatar : '';

  useEffect(() => {
    if (!me) return;
    let alive = true;
    void composeCardImage({ nickname: me.nickname, searchCode: me.searchCode, account: me.account, userId: me.userId }, avatar)
      .then((u) => {
        if (alive) setCardImg(u);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [me, avatar]);

  const save = (): void => {
    if (!cardImg) return;
    try {
      const a = document.createElement('a');
      a.href = cardImg;
      a.download = '我的名片.png';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setSaved('已保存；若没弹出下载，可长按名片图保存到相册');
    } catch {
      setSaved('长按名片图即可保存到相册');
    }
    setTimeout(() => setSaved(''), 3200);
  };

  if (!me) {
    return (
      <div className="flex h-full w-full flex-col bg-[#F5F5F5] dark:bg-[#111113]">
        <div className="flex shrink-0 items-center gap-2 border-b border-black/[0.06] bg-white/95 px-2 pb-2 pt-11 dark:border-white/10 dark:bg-[#1C1C1E]">
          <button type="button" aria-label="返回" onClick={onBack} className="rounded-full p-1.5 text-neutral-600 dark:text-neutral-300">
            <ChevronLeft className="h-5 w-5" />
          </button>
          <div className="flex-1 text-center text-[16px] font-semibold text-neutral-900 dark:text-neutral-50">我的名片</div>
          <span className="min-w-8" />
        </div>
        <div className="pt-20 text-center text-[13px] text-neutral-400">登录联机账号后可查看名片</div>
      </div>
    );
  }

  return (
    <div className="relative flex h-full w-full flex-col bg-gradient-to-b from-[#EDEDED] to-[#DDDDDD] dark:from-[#17171A] dark:to-[#101012]">
      {/* 顶栏 */}
      <div className="flex shrink-0 items-center gap-2 border-b border-black/[0.06] bg-white/95 px-2 pb-2 pt-11 dark:border-white/10 dark:bg-[#1C1C1E]">
        <button type="button" aria-label="返回" onClick={onBack} className="rounded-full p-1.5 text-neutral-600 dark:text-neutral-300">
          <ChevronLeft className="h-5 w-5" />
        </button>
        <div className="flex-1 text-center text-[16px] font-semibold text-neutral-900 dark:text-neutral-50">我的名片</div>
        <span className="min-w-8" />
      </div>

      <div className="flex-1 overflow-y-auto px-6 pb-10 pt-8">
        {/* 名片主体（白色圆角卡：上头像/名字/ID，下二维码） */}
        <div className="mx-auto flex max-w-[320px] flex-col items-center rounded-3xl bg-white p-6 shadow-[0_10px_40px_rgba(0,0,0,0.10)] dark:bg-[#1C1C1E]">
          <div className="relative">
            <AvatarImg src={avatar || undefined} name={me.nickname} size={92} />
            <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 rounded-full bg-[#07C160] px-2 py-px text-[9px] font-medium text-white">联机</span>
          </div>
          <div className="mt-3 text-[20px] font-bold text-neutral-900 dark:text-neutral-50">{me.nickname}</div>
          <div className="mt-1 text-[12px] text-neutral-400">账号：{me.account || me.searchCode}</div>
          <button
            type="button"
            className="mt-1 text-[11px] text-[#576B95] active:opacity-70"
            onClick={() => {
              try {
                void navigator.clipboard?.writeText(me.account || me.searchCode);
              } catch { /* 忽略 */ }
            }}
          >
            点击复制账号
          </button>
          <div className="mt-5 rounded-2xl bg-white p-3 ring-1 ring-black/5 dark:ring-white/10">
            <RealQr text={buildFriendQrPayload(me.userId)} size={190} />
          </div>
          <p className="mt-3 text-center text-[11px] leading-relaxed text-neutral-400">
            对方用「添加朋友 › 扫一扫」扫码即可加我
            <br />
            搜索我的账号也可以找到我
          </p>
        </div>

        {/* 保存到相册 */}
        <div className="mx-auto mt-6 flex max-w-[320px] flex-col items-center gap-3">
          <button
            type="button"
            onClick={save}
            disabled={!cardImg}
            className="w-full rounded-full bg-[#07C160] py-3 text-[15px] font-semibold text-white shadow-[0_8px_20px_rgba(7,193,96,0.35)] active:opacity-85 disabled:opacity-40"
          >
            保存到相册
          </button>
          {saved && <p className="text-center text-[11.5px] text-neutral-500 dark:text-neutral-400">{saved}</p>}
          {/* 合成长图预览（长按可保存） */}
          {cardImg && (
            <div className="w-full">
              <img src={cardImg} alt="我的名片" className="w-full rounded-2xl shadow-lg" />
              <p className="mt-2 text-center text-[11px] text-neutral-400">长按上方图片也可保存到相册</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
