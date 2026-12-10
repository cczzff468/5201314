(async () => {
  const now = Date.now();
  const open = () => new Promise((res, rej) => {
    const r = indexedDB.open('ios-phone-db');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  const db = await open();
  const tx = db.transaction(['contacts', 'kv', 'settings'], 'readwrite');

  // ---- 联系人：机主（USER）+ AI 角色（CHAR） ----
  const owner = {
    id: 'u-e2e-11', kind: 'user', ownerId: null, name: '小柚', nickname: null,
    gender: '男', age: null, height: null, weight: null,
    persona: null, background: null, occupation: null, company: null, region: null,
    phone: '13800001111', wechatId: 'xiaoyou11', wechatPassword: 'wxe2e123',
    qqId: '88888811', qqPassword: 'qqe2e123',
    avatar: null, avatars: null, isFriend: true,
    friendWx: true, friendQq: true, friendSms: true,
    createdAt: new Date(now - 90 * 86400e3).toISOString(),
  };
  const xie = {
    id: 'c-e2e-xie', kind: 'char', ownerId: null, name: '谢予安', nickname: null,
    gender: '女', age: null, height: null, weight: null,
    persona: '谢予安，机主的恋人，温柔粘人，爱撒娇，关心机主吃没吃饭', background: null,
    occupation: null, company: null, region: null, relation: '恋人',
    phone: '13900002222', wechatId: 'xieyuan11', wechatPassword: null,
    qqId: null, qqPassword: null,
    avatar: null, avatars: null, isFriend: true,
    friendWx: true, friendQq: false, friendSms: true,
    createdAt: new Date(now - 90 * 86400e3).toISOString(),
  };
  tx.objectStore('contacts').put(owner);
  tx.objectStore('contacts').put(xie);

  // ---- 美团代付记录 ----
  const items1 = [{ name: '招牌麻辣烫', qty: 1, price: 15.8 }, { name: '冰柠檬茶', qty: 1, price: 5 }];
  const items2 = [{ name: '香辣鸡腿堡', qty: 1, price: 21 }, { name: '薯条', qty: 1, price: 9 }];
  const px1 = {
    id: 'e2epx1', uid: 'e2e-uid', orderId: 'e2eo1', idp: 'wx',
    contactId: 'u-e2e-11', contactName: '小柚', contactAvatar: null,
    fromName: '谢予安', fromAvatar: null,
    merchantName: '老谢麻辣烫', merchantEmoji: '🍲',
    amount: 20.8, itemCount: 2, items: items1, note: '多加香菜',
    status: 'paid', createdAt: now - 2 * 3600e3, paidAt: now - 1.8 * 3600e3, paidChannel: '微信支付',
    direction: 'me', chatContactId: 'c-e2e-xie',
  };
  const px2 = {
    id: 'e2epx2', uid: 'e2e-uid', orderId: 'e2eo2', idp: 'wx',
    contactId: 'c-e2e-xie', contactName: '谢予安', contactAvatar: null,
    fromName: '小柚', fromAvatar: null,
    merchantName: '汉堡大王', merchantEmoji: '🍔',
    amount: 30, itemCount: 2, items: items2,
    status: 'paid', createdAt: now - 1.5 * 3600e3, paidAt: now - 1.2 * 3600e3, paidChannel: '微信支付',
    direction: 'friend',
  };
  tx.objectStore('kv').put({ key: 'mt-proxy:e2epx1', value: px1 });
  tx.objectStore('kv').put({ key: 'mt-proxy:e2epx2', value: px2 });
  tx.objectStore('kv').put({ key: 'mt-proxy-index', value: ['e2epx1', 'e2epx2'] });

  // ---- 微信聊天记录：含 4 张代付卡（两个方向 × 请求/回执）----
  const msgs = [
    { id: 'em1', role: 'peer', content: '宝宝，吃饭了吗？', time: now - 3 * 3600e3 },
    { id: 'em2', role: 'me', content: '吃了呀', time: now - 2.9 * 3600e3 },
    { id: 'em3', role: 'peer', content: '乖，那我点的麻辣烫到啦记得趁热吃', time: now - 2.6 * 3600e3 },
    // 卡1：AI 请机主帮付（peer 的 req 卡，direction 'me'）→ 尾巴应在左
    { id: 'em4', role: 'peer', content: '', time: now - 2 * 3600e3, kind: 'mtpay', mtpay: { pid: 'e2epx1', role: 'req' } },
    { id: 'em5', role: 'peer', content: '帮我付一下嘛~', time: now - 1.95 * 3600e3 },
    // 卡2：机主请 AI 帮付（me 的 req 卡，direction 'friend'）→ 尾巴应在右
    { id: 'em6', role: 'me', content: '', time: now - 1.5 * 3600e3, kind: 'mtpay', mtpay: { pid: 'e2epx2', role: 'req' } },
    // 卡3：AI 付完的回执卡（peer 的 done 卡）→ 尾巴应在左
    { id: 'em7', role: 'peer', content: '', time: now - 1 * 3600e3, kind: 'mtpay', mtpay: { pid: 'e2epx2', role: 'done' } },
    { id: 'em8', role: 'peer', content: '帮你付好啦，汉堡马上到~', time: now - 0.95 * 3600e3 },
    // 卡4：机主付完的回执卡（me 的 done 卡）→ 尾巴应在右
    { id: 'em9', role: 'me', content: '', time: now - 0.5 * 3600e3, kind: 'mtpay', mtpay: { pid: 'e2epx1', role: 'done' } },
  ];
  tx.objectStore('kv').put({ key: 'wx-chat-msgs:c-e2e-xie', value: msgs });

  // ---- 气泡装扮：微信 iOS 主题 ----
  tx.objectStore('settings').put({
    key: 'bubbleStyle',
    value: { wx: { kind: 'default', theme: 'ios' }, qq: { kind: 'default', theme: 'default' }, sms: { kind: 'default' } },
  });

  await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
  window.localStorage.setItem('wx-session-user-id', 'u-e2e-11');
  db.close();
  return 'SEEDED';
})()
