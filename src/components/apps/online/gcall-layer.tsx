'use client';

/**
 * v141 群语音通话全屏层（PhoneShell 挂载，登录后常驻）：
 *
 * - 在房（inRoom=true）：深色全屏——群名 + 在线人数 + 时长；成员宫格（头像 + 名字 +
 *   说话呼吸圈 + 麦克风斜杠）；底部 静音/挂断 两圆钮；
 * - 待加入（call 有值但 inRoom=false）：不渲染（由 OnlineGlobalLayer 弹「加入/忽略」胶囊）；
 * - 结束（endText）：文案短暂停留后整层收起；
 * - 说话圈 = useGroupCall.speaking（500ms 粒度电平检测）。
 */
import { useEffect, useState } from 'react';
import { Mic, MicOff, PhoneOff } from 'lucide-react';
import { useGroupCall } from '@/lib/online/gcall';
import { AvatarImg } from './bubbles';
// v147 群语音成员名备注优先（好友备注 > 平台昵称 > 档案昵称=账号名）
import { useOnline } from '@/lib/online/store';
import { useRemarksTick } from '@/lib/online/remarks';
import { onlineUserName } from '@/lib/online/im-bridge';
// v4.9.37 群语音宫格头像实时跟随（平台槽位链，不再用服务端快照）
import { platformAvatar } from '@/lib/online/types';

function fmtDur(sec: number): string {
  return `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
}

export default function GroupCallLayer() {
  const call = useGroupCall((s) => s.call);
  const inRoom = useGroupCall((s) => s.inRoom);
  const micMuted = useGroupCall((s) => s.micMuted);
  const speaking = useGroupCall((s) => s.speaking);
  const myUserId = useGroupCall((s) => s.myUserId);
  const endText = useGroupCall((s) => s.endText);
  const leaveGroupCall = useGroupCall((s) => s.leaveGroupCall);
  const toggleMic = useGroupCall((s) => s.toggleMic);

  const [tick, setTick] = useState(0);
  // v147 成员名解析：好友备注优先（订阅好友表 + 备注版本号，改备注即时刷新）
  const friends = useOnline((s) => s.friends);
  useRemarksTick();
  const memberName = (m: { userId: string; nickname: string }): string => onlineUserName(m.userId, m.nickname);
  // v4.9.37 成员头像实时跟随：好友当前平台头像（改头像立即生效），非好友回退快照
  const memberAvatar = (m: { userId: string; avatar: string }): string => {
    const f = friends.find((x) => x.userId === m.userId);
    return (f ? platformAvatar(f, f.srcApp === 'qq' ? 'qq' : 'wx') : '') || m.avatar;
  };
  useEffect(() => {
    if (!call || !inRoom) return;
    const t = setInterval(() => setTick((v) => v + 1), 1000);
    return () => clearInterval(t);
  }, [call?.id, inRoom, call]);

  const show = (inRoom && !!call) || (!!endText && !call && false);
  if (!show) return null;

  const startedAt = call?.startedAt ? Date.parse(call.startedAt) : Date.now();
  const dur = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
  void tick;
  const members = call?.members ?? [];
  const speakingCount = Object.values(speaking).filter(Boolean).length;

  return (
    <div className="fixed inset-0 z-[100] flex flex-col bg-gradient-to-b from-[#23272C] to-[#0E1114] text-white">
      {/* 顶部：群名 + 人数 + 时长 */}
      <div className="flex shrink-0 flex-col items-center gap-1.5 px-6 pb-4 pt-16">
        <div className="text-[19px] font-semibold">{call?.groupName ?? '群语音'}</div>
        <div className="flex items-center gap-2 text-[13px] text-white/60">
          <span>{members.length} 人在线</span>
          <span>·</span>
          <span className="tabular-nums">{fmtDur(dur)}</span>
        </div>
        <div className="text-[11px] text-white/35">
          {speakingCount > 0 ? `${speakingCount} 人正在说话` : '群语音通话中'}
        </div>
      </div>

      {/* 成员宫格 */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6">
        <div className="grid grid-cols-3 gap-x-3 gap-y-6 sm:grid-cols-4">
          {members.map((m) => {
            const isSpeaking = !!speaking[m.userId];
            const isMe = m.userId === myUserId;
            const off = isMe ? micMuted : m.micMuted;
            return (
              <div key={m.userId} className="flex flex-col items-center gap-2">
                <div className={`rounded-full p-[3px] transition-all duration-200 ${isSpeaking && !off ? 'bg-emerald-400' : 'bg-transparent'}`}>
                  <div className={`rounded-full ${isSpeaking && !off ? 'p-[2px]' : ''}`}>
                    <AvatarImg src={memberAvatar(m) || undefined} name={memberName(m)} size={62} />
                  </div>
                </div>
                <div className="flex items-center gap-1 text-[12px] text-white/80">
                  <span className="max-w-[72px] truncate">{isMe ? '我' : memberName(m)}</span>
                  {off && <MicOff size={12} className="shrink-0 text-red-400" />}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 底部按钮 */}
      <div className="flex shrink-0 items-center justify-center gap-10 px-8 pb-14">
        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            aria-label={micMuted ? '取消静音' : '静音'}
            onClick={toggleMic}
            className={`flex h-[58px] w-[58px] items-center justify-center rounded-full shadow-lg transition active:scale-95 ${
              micMuted ? 'bg-white text-neutral-900' : 'bg-white/12 text-white backdrop-blur'
            }`}
          >
            {micMuted ? <MicOff size={22} /> : <Mic size={22} />}
          </button>
          <span className="text-[11px] text-white/60">{micMuted ? '取消静音' : '静音'}</span>
        </div>
        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            aria-label="挂断"
            onClick={() => void leaveGroupCall()}
            className="flex h-[68px] w-[68px] items-center justify-center rounded-full bg-[#F5554A] text-white shadow-lg transition active:scale-95"
          >
            <PhoneOff size={28} />
          </button>
          <span className="text-[11px] text-white/60">挂断</span>
        </div>
      </div>
    </div>
  );
}
