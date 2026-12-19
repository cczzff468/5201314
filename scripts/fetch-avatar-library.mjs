#!/usr/bin/env node
/**
 * v4.9.95 查手机头像池换血（机主令「查手机里面的所有头像都要让它在
 * https://github.com/cczzff468/avatar-library 这里拿」）：
 * 从 avatar-library 仓库（jsdelivr CDN 镜像）下载 6 类头像到本地
 * public/peek-avatars/{cat}/{cat}_NNN.jpg —— 居中裁 256×256 JPG q82，
 * 保证沙箱/部署环境不依赖外网图床、加载稳定。
 *
 * 池子构成（贴 X 论坛发帖人头像的真实构成）：
 *   female 40 / male 40 / real 40 / anime 25 / catdog 25 / abstract 20 + flat 5（兜底）
 */
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const OUT = 'public/peek-avatars';
const CATS = [
  { cat: 'female', count: 40 },
  { cat: 'male', count: 40 },
  { cat: 'real', count: 40 },
  { cat: 'anime', count: 25 },
  { cat: 'catdog', count: 25 },
  { cat: 'abstract', count: 20 },
  { cat: 'flat', count: 5 },
];
const MIRRORS = [
  (c, n) => `https://cdn.jsdelivr.net/gh/cczzff468/avatar-library@main/${c}/${c}_${String(n).padStart(3, '0')}.jpg`,
  (c, n) => `https://fastly.jsdelivr.net/gh/cczzff468/avatar-library@main/${c}/${c}_${String(n).padStart(3, '0')}.jpg`,
];

async function fetchOne(cat, num) {
  const dst = `${OUT}/${cat}/${cat}_${String(num).padStart(3, '0')}.jpg`;
  if (existsSync(dst) && readFileSync(dst).length > 1000) return 'cached';
  for (const mk of MIRRORS) {
    const url = mk(cat, num);
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 1000) continue;
      writeFileSync(`/tmp/avsrc_${cat}_${num}.jpg`, buf);
      execFileSync('python3', [
        '-c',
        `from PIL import Image; im=Image.open('/tmp/avsrc_${cat}_${num}.jpg').convert('RGB'); w,h=im.size; s=min(w,h); im=im.crop(((w-s)//2,(h-s)//2,(w-s)//2+s,(h-s)//2+s)).resize((256,256), Image.LANCZOS); im.save('${dst}', 'JPEG', quality=82)`,
      ]);
      return 'ok';
    } catch { /* 换镜像重试 */ }
  }
  return 'FAIL';
}

const jobs = [];
for (const { cat, count } of CATS) {
  mkdirSync(`${OUT}/${cat}`, { recursive: true });
  for (let n = 1; n <= count; n++) jobs.push([cat, n]);
}
let done = 0, fail = [];
const CONC = 10;
const queue = [...jobs];
const workers = Array.from({ length: CONC }, async () => {
  for (;;) {
    const j = queue.shift();
    if (!j) return;
    const r = await fetchOne(j[0], j[1]);
    done++;
    if (r === 'FAIL') fail.push(`${j[0]}_${j[1]}`);
    if (done % 20 === 0) console.log(`[av] ${done}/${jobs.length}`);
  }
});
await Promise.all(workers);
console.log(`[av] done: ${done}, failed: ${fail.length}${fail.length ? ' -> ' + fail.join(',') : ''}`);
