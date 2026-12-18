import ZAI from 'z-ai-web-dev-sdk';
import fs from 'fs';

const shots = [
  ['/tmp/v4989-1-home-dark.png', 'TA 手机主屏（深色外观：图标与页面应为深色质感，四列图标+小组件+底部 Dock；不应有 AI 提示文字）'],
  ['/tmp/v4989-2-wx-chat-media.png', 'TA 手机微信聊天页（应有机主同款绿/白气泡、一条真表情包大图、一条语音气泡（播放钮+波形+5″时长）、一条图片占位卡；不应有「保存在这部手机里的真实聊天记录」提示文字）'],
  ['/tmp/v4989-3-bankcard-detail.png', 'TA 手机银行卡详情页（应有实体银行卡面+卡内余额+卡类型/持卡人/所属银行/银行卡号行组）'],
  ['/tmp/v4989-4-sms-plus.png', 'TA 手机短信聊天加号面板（应为机主信息 App 同款三宫格：相机/图片/文字图片，不应有红包转账等微信专属项）'],
  ['/tmp/v4989-5-theme.png', 'TA 手机 iOS 主题 App（应有外观三选一、主屏壁纸/锁屏壁纸两张卡（主屏无「恢复」按钮）、图标样式三选一；不应有「TA 的手机当前用的是…」等 AI 提示）'],
  ['/tmp/v4989-6-notes.png', 'TA 手机备忘录列表（金色 iOS 备忘录风格：大标题「备忘录」在顶部可点返回、右上角有更多按钮、白卡笔记行；左上角不应有返回按钮，底部不应有 AI 生成提示）'],
  ['/tmp/v4989-7-files.png', 'TA 手机文件 App（iOS 文件风格：浅灰底白卡文件列表、蓝色文件图标、底部浏览/最近项目底栏；详情抽屉有文件全文）'],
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
          { type: 'text', text: `这是情侣模拟 iOS Web App「查手机」（TA 的手机）的截图。期望：${expect}。请简要回答：1) 画面是否符合期望（逐项）；2) 有没有明显视觉问题（文字溢出/重叠/空白破绽/错位/乱码）；3) 一句话结论（合格/不合格+原因）。150字内。` },
          { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}` } },
        ],
      }],
      thinking: { type: 'disabled' },
    });
    console.log(`\n===== ${f} =====\n${response.choices[0]?.message?.content}`);
  }
}
main().catch((e) => { console.error('ERR', e.message); process.exit(1); });
