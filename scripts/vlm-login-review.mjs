/** VLM 目检登录界面截图（v130 批前审查） */
import ZAI from 'z-ai-web-dev-sdk';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const files = process.argv.slice(2);
const zai = await ZAI.create();

for (const f of files) {
  const p = f.startsWith('/') ? f : join(root, f);
  const b64 = readFileSync(p).toString('base64');
  const res = await zai.chat.completions.create({
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: '这是一个手机登录界面的截图。请客观描述：1)整体布局结构（从上到下有哪些区块、各自位置）；2)布局上不合理/不美观的地方（间距、对齐、比例、拥挤或空旷的区域）；3)头像+账号名区域的位置是否突兀；4)输入框横线风格是否清晰；5)其他视觉问题。用中文简洁列出。' },
          { type: 'image_url', image_url: { url: `data:image/png;base64,${b64}` } },
        ],
      },
    ],
    model: 'glm-4.5v',
  });
  console.log(`\n===== ${f} =====\n${res.choices[0]?.message?.content ?? '(no content)'}`);
}
