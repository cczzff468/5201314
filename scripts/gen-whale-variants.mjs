/**
 * 小鲸鲸桌宠表情/姿态差分批量生成（v4.9.8）。
 *
 * 以机主上传的小鲸鲸全身立绘（白底 910x942）为底，逐张做「只改一处」的
 * image-to-image 编辑，产出表情/姿态差分 → upload/whale-variants/<name>.png，
 * 再由 make-whale-skin.mjs 泛洪去白底 → public/img/float-ball/whale/<name>.webp。
 *
 * 提示词铁律：所有差分只改目标部位/道具，其余（姿势/构图/大小/配色/背景）保持完全一致，
 * 保证差分与底图内容包围盒对齐（眨眼换帧不抖动的关键）。
 *
 * 用法：bun scripts/gen-whale-variants.mjs [name ...]  （不传 = 全部生成缺失的）
 */
import ZAI from 'z-ai-web-dev-sdk';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(root, 'upload/1796524938097.png');
const OUT_DIR = join(root, 'upload/whale-variants');
mkdirSync(OUT_DIR, { recursive: true });

/** 差分清单：key = 文件名；prompt = 只改一处的编辑指令 */
const VARIANTS = {
  blink: '把她的大圆蓝色眼睛闭上，改成两条向下弯的柔和闭眼弧线（安静闭眼），其余保持完全一致',
  happy: '改成开心的笑眼：两只眼睛变成向上弯的弯月笑眼（^^），嘴巴变成小小的开心微笑，脸颊微微泛红，其余保持完全一致',
  angry: '改成生气鼓脸：两边脸颊鼓得圆圆的，嘴巴嘟起成波浪小嘴，眉毛皱起，眼睛还是圆圆的但带一点点怒气，其余保持完全一致',
  dizzy: '改成晕乎乎的眼睛：两只眼睛替换成两个@符号形状的螺旋圈圈眼（晕眩眼），嘴巴变成歪歪的小波浪线，其余保持完全一致',
  xx: '改成出错状态：两只眼睛替换成两个手写X叉（X X眼），嘴巴变成小波浪线，头顶呆毛耷拉成问号形状，其余保持完全一致',
  shy: '改成害羞表情：脸颊两边泛起明显红晕腮红，眼睛微微眯起向下看（视线向下躲闪），嘴巴抿成小弧线，其余保持完全一致',
  sad: '改成委屈瘪嘴：眼角挂着一点点泪光（眼睛湿润微垂），嘴巴瘪成向下的小弧线，头顶呆毛耷拉下来，其余保持完全一致',
  think: '改成思考表情：嘴巴变成一条小波浪线（嘴巴微歪），眼睛看向右上方（视线朝右上），一只手抬到下巴旁做思考状，其余保持完全一致',
  oh: '改成惊讶表情：嘴巴张成圆圆的O型小嘴，眼睛睁得大大的圆圆的，其余保持完全一致',
  wink: '改成单眼比耶：一只眼睛眨眼闭合成弧线，另一只眼睛保持圆圆的，嘴角一边上扬微笑，右手比出V字手势举在脸旁，其余保持完全一致',
  eat: '改成干饭姿态：双手捧着一个白色小饭碗（碗里是白色米饭）举到嘴边，嘴巴微张正要吃饭，脸颊满足的，其余保持完全一致',
  read: '改成看书姿态：双手捧着一本打开的蓝色小书低头认真看书，眼睛向下看着书页，其余保持完全一致',
  hug: '改成求抱抱姿态：双手向前张开伸出来（拥抱的姿势），眼睛闭成开心的弯月笑眼，脸颊微红，其余保持完全一致',
  sit: '改成坐姿：坐在地面（裙摆铺开在身侧），双腿向前伸出，双手撑在身后地面，表情开心微笑，正面视角，其余保持完全一致',
};

const BASE_DESC =
  'Q版3D卡通渲染少女角色：深海蓝渐变长卷发、白色蕾丝女仆发箍、头顶一根长呆毛、横向伸展的鲸鱼鳍状兽耳、深蓝色女仆长裙、白色荷叶边围裙（正面印小鲸鱼logo）、背后白色大蝴蝶结、后腰延伸出深蓝色鲸鱼尾，全身立绘，白色纯色背景，柔和冷调打光。';

const only = process.argv.slice(2);
const targets = Object.entries(VARIANTS).filter(([k]) => (only.length ? only.includes(k) : !existsSync(join(OUT_DIR, `${k}.png`))));
if (!targets.length) {
  console.log('nothing to generate');
  process.exit(0);
}

const zai = await ZAI.create();
const srcUrl = `data:image/png;base64,${readFileSync(SRC).toString('base64')}`;

for (const [key, change] of targets) {
  const out = join(OUT_DIR, `${key}.png`);
  const prompt = `${BASE_DESC}只做一处修改：${change}。除此之外的姿势、构图、人物大小在画面中的位置、颜色、白色背景、光照、画面比例必须与原图完全相同，不添加任何其它新元素`;
  let ok = false;
  for (let attempt = 1; attempt <= 2 && !ok; attempt++) {
    try {
      const res = await zai.images.generations.edit({ prompt, images: [{ url: srcUrl }], size: '1024x1024' });
      const b64 = res?.data?.[0]?.base64;
      if (!b64) throw new Error('empty response');
      writeFileSync(out, Buffer.from(b64, 'base64'));
      ok = true;
      console.log(`ok ${key}.png (${Math.round(Buffer.from(b64, 'base64').length / 1024)}KB)`);
    } catch (e) {
      console.error(`fail ${key} attempt ${attempt}: ${e.message ?? e}`);
      if (attempt === 2) process.exitCode = 1;
      else await new Promise((r) => setTimeout(r, 1500));
    }
  }
}
