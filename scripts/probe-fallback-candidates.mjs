// 坏 fallback 的替代候选探测（机主令修复规则2：换成真机验证过有内容的官方移动端页面）
const UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';

const candidates = {
  mcd: [
    'https://www.mcdonalds.com.cn/',
    'https://www.mcdonalds.com.cn/index/Food/food',
    'https://www.mcdonalds.com.cn/menu',
    'https://www.mcdonalds.com.cn/index/Delivery/delivery',
  ],
  didi: [
    'https://common.diditaxi.com.cn/',
    'https://page.didichuxing.com/',
    'https://www.didiglobal.com/',
    'https://h5kuaidi.didiglobal.com/',
    'https://common.diditaxi.com.cn/h5/driver/index.html',
  ],
  xhs: [
    'https://www.xiaohongshu.com/explore',
    'https://www.xiaohongshu.com/',
    'https://www.xiaohongshu.com/search_result?keyword=%E5%92%96%E5%95%A1',
  ],
  hotlist: [
    'https://s.weibo.com/top/summary',
    'https://m.weibo.cn/',
    'https://m.weibo.cn/search?containerid=106003type%3D25%26t%3D3%26filter_type%3Drealtimehot',
    'https://weibo.com/hot/search',
  ],
  weread: [
    'https://weread.qq.com/',
    'https://weread.qq.com/web/search/global?keyword=%E5%92%96%E5%95%A1',
  ],
};

for (const [group, urls] of Object.entries(candidates)) {
  console.log(`\n===== ${group} =====`);
  for (const url of urls) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 12000);
      const res = await fetch(url, { redirect: 'follow', signal: ctrl.signal, headers: { 'user-agent': UA, 'accept-language': 'zh-CN,zh;q=0.9' } });
      clearTimeout(t);
      const body = await res.text().catch(() => '');
      const textLen = body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().length;
      const m = /<title[^>]*>([^<]*)<\/title>/i.exec(body);
      const title = m ? m[1].trim().slice(0, 50) : '无title';
      console.log(`${res.status} 「${title}」正文${textLen}B  ${url}`);
    } catch (e) {
      console.log(`ERR ${String(e.message || e).slice(0, 60)}  ${url}`);
    }
  }
}
