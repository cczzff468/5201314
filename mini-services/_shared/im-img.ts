/**
 * ============================================================================
 * im-img —— 入站图片落盘（v2.5.8 · 机主令「真机发的图片在网页上显示真图，不是描述」）
 * ============================================================================
 *
 * 真机微信/QQ 上发来的图片，此前只走「识图 → 文字描述」一条路——网站聊天界面里
 * 看到的永远是一句描述。本模块把图片字节落到本站 public/im-img/ 目录（按内容
 * 散列幂等命名），网站聊天界面用 /im-img/xxx.jpg 直接渲染成真图气泡。
 *
 * 消费方：
 * - im-weixin-mcp（3120）/ im-qqbot-mcp（3130）：入站图片下载后直接落盘；
 * - im-gateway（3100）核心（sources.ts）：经网关 /im-img 端点走同一条路（核心是
 *   纯脚本无 import，base64 POST 过去由网关进程落盘）。
 *
 * 与 Next 同机运行（mini-service 直接写 public/），dev server 按请求读 public/
 * 文件——写入即可访问，无需重启。
 */

import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const SHARED_DIR = dirname(fileURLToPath(import.meta.url));
/** 本站 public 根（mini-services/_shared → 上两级 = 项目根） */
const PUBLIC_IMG_DIR = join(SHARED_DIR, '..', '..', 'public', 'im-img');

/** 入站图片落盘上限（6MB——CDN 原图一般几十到几百 KB，超限的多半不是聊天图） */
const MAX_BYTES = 6 * 1024 * 1024;

/** 图片魔数嗅探（jpg/png/gif/webp）——非图片字节直接拒绝（不往 public 里塞垃圾） */
export function sniffImgMime(buf: Uint8Array): string | null {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'image/png';
  if (buf[0] === 0x47 && buf[1] === 0x49) return 'image/gif';
  if (buf[8] === 0x57 && buf[9] === 0x45) return 'image/webp'; // RIFF....WEBP
  return null;
}

/**
 * 落盘一张入站图片：
 * - 内容 sha1 散列命名（同图重复到达不重复落盘，写入 flag 'wx' 幂等）；
 * - 返回网站可用的公开路径（/im-img/im-<hash>.<ext>）；
 * - 字节非图片 / 超 6MB / 磁盘异常 → null（调用方退回纯描述文本，收发不受影响）。
 */
export function saveInboundImage(bytes: Uint8Array): string | null {
  try {
    if (!bytes || !bytes.length || bytes.length > MAX_BYTES) return null;
    const mime = sniffImgMime(bytes);
    if (!mime) return null;
    const ext = mime === 'image/png' ? 'png' : mime === 'image/gif' ? 'gif' : mime === 'image/webp' ? 'webp' : 'jpg';
    const hash = createHash('sha1').update(bytes).digest('hex').slice(0, 20);
    const name = `im-${hash}.${ext}`;
    if (!existsSync(PUBLIC_IMG_DIR)) mkdirSync(PUBLIC_IMG_DIR, { recursive: true });
    const file = join(PUBLIC_IMG_DIR, name);
    if (!existsSync(file)) writeFileSync(file, bytes);
    return `/im-img/${name}`;
  } catch {
    return null;
  }
}
