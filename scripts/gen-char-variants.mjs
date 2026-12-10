/**
 * 四位 AI 娘（Claude/Grok/Gemini/ChatGPT）表情/姿态差分批量生成（v4.9.20 机主令
 * 「悬浮球样式脸部动画全部重做（小鲸鲸除外）」）。
 *
 * 与小鲸鲸同款管线（gen-whale-variants.mjs）：
 * 以现有去底立绘（public/img/float-ball/chars/<id>.webp，透明底）合成到
 * 1024×1024 白底画布作为编辑底图 → 逐张「只改一处」image-to-image 差分 →
 * upload/char-variants/<id>/<expr>.png，再由 make-char-variants.mjs 泛洪去白底
 * → 画布与底图完全同格（换帧零抖动）→ public/img/float-ball/chars/<id>/<expr>.webp。
 *
 * 脸部动画由此从「锚点叠层画眼睛」改为「差分立绘换帧」——表情长在角色自己脸上，
 * 永不错位（v4.9.16~18 三轮眼位修不干净的根治方案）。
 *
 * 提示词铁律：所有差分只改目标部位/道具，其余（姿势/构图/大小/配色/背景）保持完全一致。
 *
 * 用法：bun scripts/gen-char-variants.mjs [id ...] [id:expr ...]
 *   bun scripts/gen-char-variants.mjs                      # 四角色全部生成缺失差分
 *   bun scripts/gen-char-variants.mjs blossom               # 只补 Claude
 *   bun scripts/gen-char-variants.mjs blossom:happy vampire:xx  # 指定重生成
 */
import ZAI from 'z-ai-web-dev-sdk';
import sharp from 'sharp';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SPRITE_DIR = join(root, 'public/img/float-ball/chars');
const BASE_DIR = join(root, 'upload/char-variants');
mkdirSync(BASE_DIR, { recursive: true });

/** 四位角色娘底图描述（image-edit 提示词用，与立绘一一对应） */
const CHAR_DESC = {
  blossom:
    'Q版3D卡通渲染少女角色：橙色齐肩卷发、头戴小雏菊花朵发饰、白色洛丽塔碎花裙（裙摆有小花朵图案）、白色泡泡袖、双手自然垂在身侧，全身立绘正面视角，白色纯色背景，柔和暖调打光。',
  vampire:
    'Q版3D卡通渲染少女角色：金色双马尾长发、头戴小皇冠发饰、红色眼睛、黑色哥特洛丽塔裙（带红色内衬与蝴蝶结）、背后有小蝙蝠翅膀、微露小虎牙，全身立绘正面视角，白色纯色背景，柔和冷调打光。',
  starcat:
    'Q版3D卡通渲染少女角色：蓝紫渐变短发配一对猫耳、左右异色瞳（一只洋红一只金色）、蓝紫色星尘主题连衣裙（裙摆有星点装饰）、身后露出毛绒猫尾巴，全身立绘正面视角，白色纯色背景，柔和冷调打光。',
  dragon:
    'Q版3D卡通渲染少女角色：银白色长直发、头上一对小鹿角状龙角、淡紫色眼睛、白色缀蓝边的高腰长裙、背后展开一对小白龙翼、身后垂下白色龙尾，全身立绘正面视角，白色纯色背景，柔和冷调打光。',
};

/** 差分清单（与鲸鲸 15 张同套语义 + inspect 专属）：key = 文件名；prompt = 只改一处 */
const VARIANTS = {
  blink: '把她的大眼睛闭上，改成两条向下弯的柔和闭眼弧线（安静闭眼），其余保持完全一致',
  happy: '改成开心的笑眼：两只眼睛变成向上弯的弯月笑眼（^^），嘴巴变成小小的开心微笑，脸颊微微泛红，其余保持完全一致',
  angry: '改成生气鼓脸：两边脸颊鼓得圆圆的，嘴巴嘟起成小波浪嘴，眉毛皱起，眼睛还是圆圆的但带一点点怒气，其余保持完全一致',
  dizzy: '改成晕乎乎的眼睛：两只眼睛替换成两个@符号形状的螺旋圈圈眼（晕眩眼），嘴巴变成歪歪的小波浪线，其余保持完全一致',
  xx: '改成出错状态：两只眼睛替换成两个手写X叉（X X眼），嘴巴变成小波浪线，其余保持完全一致',
  shy: '改成害羞表情：脸颊两边泛起明显的粉红色腮红（颜色清晰可见），眼睛微微眯起向下看（视线向下躲闪），嘴巴抿成小弧线，其余保持完全一致',
  sad: '改成委屈瘪嘴：眼角挂着清晰可见的泪珠/泪光高光点（眼睛湿润下垂），嘴巴瘪成向下的小弧线，其余保持完全一致',
  think: '改成思考表情：嘴巴变成一条小波浪线（嘴巴微歪），眼睛看向右上方（视线朝右上），其余保持完全一致',
  oh: '改成惊讶表情：嘴巴张成圆圆的O型小嘴，眼睛睁得大大的圆圆的，其余保持完全一致',
  wink: '改成单眼比耶：一只眼睛眨眼闭合成弧线，另一只眼睛保持圆圆的，嘴角一边上扬微笑，右手比出V字手势举在脸旁，其余保持完全一致',
  eat: '改成干饭姿态：双手捧着一个小碗举到嘴边，嘴巴微张正要吃饭，脸颊满足的，其余保持完全一致',
  read: '改成看书姿态：双手捧着一本打开的小书低头认真看书，眼睛向下看着书页，其余保持完全一致',
  hug: '改成求抱抱姿态：双手向前张开伸出来（拥抱的姿势），眼睛闭成开心的弯月笑眼，脸颊微红，其余保持完全一致',
  sit: '改成侧坐姿：坐在地面，双腿并拢收向身侧（裙摆铺开在身侧遮住腿），双手撑在身后地面，表情开心微笑，正面视角，人物整体大小和头顶位置保持完全一致（不要变小），其余保持完全一致',
  inspect: '改成仔细检查表情：戴上一副圆框小眼镜，微微前倾盯着看（眼神聚焦在下方），嘴巴抿成认真的一字线，其余保持完全一致',
};

const CANVAS = 1024;

/** 去底立绘合成到白底 1024 画布（内容高度 ~82%，上下留边）→ 编辑底图 PNG */
async function makeWhiteBase(id) {
  const out = join(BASE_DIR, `${id}-white.png`);
  if (existsSync(out)) return out;
  const sprite = join(SPRITE_DIR, `${id}.webp`);
  const meta = await sharp(sprite).metadata();
  const contentH = Math.round(CANVAS * 0.82);
  const contentW = Math.round((meta.width / meta.height) * contentH);
  await sharp({
    create: { width: CANVAS, height: CANVAS, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } },
  })
    .composite([{ input: await sharp(sprite).resize({ width: contentW, height: contentH }).png().toBuffer(), left: Math.round((CANVAS - contentW) / 2), top: Math.round((CANVAS - contentH) / 2) }])
    .png()
    .toFile(out);
  console.log(`white-base ${id} (${contentW}x${contentH} in 1024)`);
  return out;
}

// 解析参数：id / id:expr
const args = process.argv.slice(2);
const ids = Object.keys(CHAR_DESC).filter((id) => !args.length || args.some((a) => a.split(':')[0] === id));
const forced = args.filter((a) => a.includes(':')).map((a) => a.split(':'));

const zai = await ZAI.create();

for (const id of ids) {
  const desc = CHAR_DESC[id];
  const dir = join(BASE_DIR, id);
  mkdirSync(dir, { recursive: true });
  const whiteBase = await makeWhiteBase(id);
  const srcUrl = `data:image/png;base64,${readFileSync(whiteBase).toString('base64')}`;

  const targets = Object.entries(VARIANTS).filter(([k]) => {
    if (forced.length) return forced.some(([fid, fe]) => fid === id && fe === k);
    return !existsSync(join(dir, `${k}.png`));
  });
  if (!targets.length) {
    console.log(`nothing to generate for ${id}`);
    continue;
  }

  for (const [key, change] of targets) {
    const out = join(dir, `${key}.png`);
    const prompt = `${desc}只做一处修改：${change}。除此之外的姿势、构图、人物大小在画面中的位置、颜色、白色背景、光照、画面比例必须与原图完全相同，不添加任何其它新元素`;
    let ok = false;
    for (let attempt = 1; attempt <= 4 && !ok; attempt++) {
      try {
        const res = await zai.images.generations.edit({ prompt, images: [{ url: srcUrl }], size: '1024x1024' });
        const b64 = res?.data?.[0]?.base64;
        if (!b64) throw new Error('empty response');
        writeFileSync(out, Buffer.from(b64, 'base64'));
        ok = true;
        console.log(`ok ${id}/${key}.png (${Math.round(Buffer.from(b64, 'base64').length / 1024)}KB)`);
        await new Promise((r) => setTimeout(r, 3500)); // 每张间隔 3.5s 防限流
      } catch (e) {
        console.error(`fail ${id}/${key} attempt ${attempt}: ${e.message ?? e}`);
        if (attempt === 4) process.exitCode = 1;
        // 429 限流退避拉长（10s + 20s + 30s），其余 4s
        const is429 = String(e.message ?? e).includes('429');
        await new Promise((r) => setTimeout(r, is429 ? attempt * 10000 : 4000));
      }
    }
  }
}
