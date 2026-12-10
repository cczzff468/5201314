'use client';

// 外观与主题页（v129 机主令：删掉「状态栏模式」与「App 图标」两块——本页只剩
// 浅色/深色/跟随系统三选一；状态栏口径与 App 图标切换能力仍在，只是不再占本页）。

import {
  Check,
  Monitor,
  Moon,
  Sun,
} from 'lucide-react';

import type { LucideIcon } from 'lucide-react';

import {
  useSettings,
  type ThemeMode,
} from '@/lib/ios/store';

import {
  GroupCard,
  DetailShell,
} from './shared';

// ---------------- 外观与主题 ----------------

export function ThemePage({ onBack }: { onBack: () => void }) {
  const theme = useSettings((s) => s.theme);
  const setTheme = useSettings((s) => s.setTheme);

  const options: { value: ThemeMode; label: string; icon: LucideIcon }[] = [
    { value: 'light', label: '浅色', icon: Sun },
    { value: 'dark', label: '深色', icon: Moon },
    { value: 'auto', label: '跟随系统', icon: Monitor },
  ];

  return (
    <DetailShell title="显示与亮度" onBack={onBack} gray>
      <GroupCard>
        {options.map((o) => {
          const Icon = o.icon;
          return (
            <button
              key={o.value}
              type="button"
              onClick={() => setTheme(o.value)}
              className="flex h-[46px] w-full items-center gap-3 px-4 text-left text-zinc-900 transition-colors active:bg-black/[0.05] dark:text-zinc-100 dark:active:bg-white/10"
            >
              <Icon className="h-5 w-5 shrink-0 text-zinc-500 dark:text-zinc-400" strokeWidth={2} />
              <span className="flex-1 text-[16px]">{o.label}</span>
              {theme === o.value && (
                <Check className="h-5 w-5 shrink-0 text-[#007AFF] dark:text-[#0A84FF]" strokeWidth={2.5} />
              )}
            </button>
          );
        })}
      </GroupCard>

      <p className="mt-3 px-1 text-[12px] leading-relaxed text-zinc-500 dark:text-zinc-400">
        跟随系统将随设备深色模式自动切换，过渡动画平滑。
      </p>
    </DetailShell>
  );
}
