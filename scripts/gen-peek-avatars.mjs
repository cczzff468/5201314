// v4.9.94 查手机陌生人头像池（机主令「陌生人头像像 X 论坛发帖人那样」）：
// 18 张 AI 生成头像 —— 真人随手拍风为主，掺猫/狗/动漫/风景/物件（真实论坛用户头像的常见构成）。
// 出图 1024x1024 PNG → scripts/shrink-avatars.py 压到 256x256 JPG 进 public/peek-avatars。
import ZAI from 'z-ai-web-dev-sdk';
import fs from 'fs';
import path from 'path';

const OUT = '/home/z/my-project/raw-avatars';

const PROMPTS = [
  { file: 'a01', prompt: 'Casual smartphone selfie photo of a young Chinese man in his early 20s, short black hair, friendly smile, wearing a plain grey hoodie, taken at a bus stop in daylight, slightly candid, centered face, social media profile picture, realistic photo quality' },
  { file: 'a02', prompt: 'Casual selfie photo of a young Chinese woman early 20s, long straight hair with hair clip, making a peace sign, wearing a beige cardigan, cafe background softly blurred, warm natural light, centered face, social media profile picture, realistic phone photo' },
  { file: 'a03', prompt: 'Casual photo of a young Chinese man with black-rim glasses, plaid flannel shirt, holding a milk tea cup, sitting at a desk with a laptop, soft indoor lighting, looking at camera with slight smile, centered face, social media profile picture, realistic' },
  { file: 'a04', prompt: 'Casual outdoor photo of a young Chinese woman with shoulder-length wavy hair, wearing a white t-shirt and jeans, standing in a green park, sunlight through leaves, gentle smile, centered face, social media profile picture, realistic phone photo' },
  { file: 'a05', prompt: 'Photo of a sporty young Chinese man in a basketball jersey with a basketball under his arm, outdoor basketball court at dusk, confident grin, centered face, social media profile picture, realistic phone photo' },
  { file: 'a06', prompt: 'Photo of a young Chinese woman student with high ponytail, wearing a pale blue sweater, sitting in a library with bookshelves behind her, natural window light, warm quiet smile, centered face, social media profile picture, realistic' },
  { file: 'a07', prompt: 'Street style photo of a young Chinese man wearing a black baseball cap and denim jacket, chin slightly raised, city street with neon signs blurred behind, evening, centered face, social media profile picture, realistic phone photo' },
  { file: 'a08', prompt: 'Photo of a young Chinese woman office worker, neat shoulder-length hair, light blue shirt, in a bright modern office, subtle professional smile, centered face, social media profile picture, realistic phone photo' },
  { file: 'a09', prompt: 'Photo of a young Chinese man gamer sitting in front of a desk with soft purple-blue RGB lighting, wearing headphones around neck, slight smirk at camera, moody room light, centered face, social media profile picture, realistic' },
  { file: 'a10', prompt: 'Photo of a young Chinese woman with short bob hair and round glasses, paint-stained apron, standing in a small art studio with canvases behind, cheerful expression, centered face, social media profile picture, realistic' },
  { file: 'a11', prompt: 'Close-up photo of a chubby orange tabby cat looking at the camera with big curious eyes, sitting on a wooden floor, soft daylight, centered face, cute pet profile picture, realistic photo' },
  { file: 'a12', prompt: 'Photo of a shiba inu dog wearing a small red scarf, sitting on grass looking up at camera with a happy open-mouth expression, sunny day, centered, cute pet profile picture, realistic photo' },
  { file: 'a13', prompt: 'Anime style illustration avatar of a cheerful girl with headphones and pastel pink-blue hair, soft cel shading, clean background of pale gradient, centered face, anime profile picture, high quality' },
  { file: 'a14', prompt: 'Chibi anime style illustration avatar of a boy with black hair and a gaming headset, big sparkly eyes, soft blue background with stars, centered, kawaii profile picture, high quality' },
  { file: 'a15', prompt: 'Scenery profile picture: mountain lake at golden sunset, warm orange sky reflecting on calm water, pine trees silhouette, centered composition, no people, high quality photo' },
  { file: 'a16', prompt: 'Photo of a cup of latte with heart-shaped latte art on a wooden cafe table next to a small succulent plant, warm cozy light, centered composition, aesthetic cafe profile picture, realistic' },
  { file: 'a17', prompt: 'Casual photo of a young Chinese man in his mid 20s wearing a green army-style jacket, standing in front of a bookstore shelf, slight sideways glance and easy smile, centered face, social media profile picture, realistic phone photo' },
  { file: 'a18', prompt: 'Photo of a young Chinese woman with two low braids, oversized knit sweater, holding a glass of iced milk tea, in front of a convenience store at night, warm smile, centered face, social media profile picture, realistic phone photo' },
];

async function genOne(zai, p, attempt = 0) {
  const out = path.join(OUT, `${p.file}.png`);
  try {
    const res = await zai.images.generations.create({ prompt: p.prompt, size: '1024x1024' });
    const b64 = res.data?.[0]?.base64;
    if (!b64) throw new Error('empty base64');
    fs.writeFileSync(out, Buffer.from(b64, 'base64'));
    console.log(`OK ${p.file} (${Math.round(fs.statSync(out).size / 1024)} KB)`);
    return true;
  } catch (e) {
    const msg = String(e);
    console.log(`ERR ${p.file} attempt ${attempt}: ${msg.slice(0, 100)}`);
    if (attempt < 5) {
      await new Promise((r) => setTimeout(r, attempt === 0 ? 6000 : 15000));
      return genOne(zai, p, attempt + 1);
    }
    return false;
  }
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const zai = await ZAI.create();
  const todo = PROMPTS.filter((p) => !fs.existsSync(path.join(OUT, `${p.file}.png`)));
  console.log(`total ${PROMPTS.length}, todo ${todo.length}`);
  const CONC = 1;
  let idx = 0;
  let fail = 0;
  async function worker() {
    while (idx < todo.length) {
      const p = todo[idx++];
      const ok = await genOne(zai, p);
      if (!ok) fail++;
    }
  }
  await Promise.all(Array.from({ length: CONC }, worker));
  console.log(fail === 0 ? 'ALL DONE' : `DONE WITH ${fail} FAILURES`);
}

main();
