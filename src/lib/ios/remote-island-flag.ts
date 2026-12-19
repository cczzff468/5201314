'use client';

/**
 * 远程操控灵动岛可见性共享状态（极简 zustand，仿 mt-island-store）：
 * RemoteControlIsland 写入，StatusBar 只读——岛可见时隐藏「移动数据」+WiFi 图标
 * （真机灵动岛同语义，与美团/淘宝岛同口径）。
 * 独立成微型文件：StatusBar 是首屏静态组件，不能 import reverse-peek.ts 主模块
 * （其依赖树含 peek-store/proactive-msg/memory 等千行模块，会拖进首屏 bundle）。
 */
import { create } from 'zustand';

interface RemoteIslandFlagState {
  /** 远程操控灵动岛（小窗/大窗任一形态）当前是否可见 */
  visible: boolean;
  setVisible: (v: boolean) => void;
}

export const useRemoteIslandFlag = create<RemoteIslandFlagState>((set) => ({
  visible: false,
  setVisible: (v) => set((s) => (s.visible === v ? s : { visible: v })),
}));
