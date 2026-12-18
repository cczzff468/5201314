import ZAI from 'z-ai-web-dev-sdk';
import fs from 'fs';

const shots = [
  ['/tmp/v4988-2-lockscreen.png', 'TA 手机锁屏（应似 iOS 锁屏：日期农历+超大时钟、磨砂小组件胶囊、右上退出胶囊、底部向上轻扫提示+手电筒相机圆钮+Home横杠）'],
  ['/tmp/v4988-3-passcode.png', 'TA 手机锁屏密码键盘（应似 iOS：输入密码标题、4个圆点、3x4圆形玻璃键盘）'],
  ['/tmp/v4988-5-themes.png', 'TA 手机主题页壁纸区（应有主屏壁纸/锁屏壁纸两张卡，各带从手机上传按钮）'],
];

async function main() {
  const zai = await ZAI.create();
  for (const [f, expect] of shots) {
    const data = fs.readFileSync(f);
    const b64 = data.toString('base64');
    const response = await zai.chat.completions.createVision({
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: `这是情侣模拟 iOS Web App 的截图。期望：${expect}。请简要回答：1) 画面是否符合期望（逐项）；2) 有没有明显视觉问题（文字溢出/重叠/空白破绽/错位/乱码）；3) 一句话结论（合格/不合格+原因）。150字内。` },
          { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}` } },
        ],
      }],
      thinking: { type: 'disabled' },
    });
    console.log(`\n===== ${f} =====\n${response.choices[0]?.message?.content}`);
  }
}
main().catch((e) => { console.error('ERR', e.message); process.exit(1); });
