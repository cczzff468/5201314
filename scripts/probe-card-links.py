#!/usr/bin/env python3
"""
v2.8.2 · 21个MCP卡片链接体检探测脚本
对每个 webUrl 域名做两件实证：
1) Android App Links 声明：GET https://<host>/.well-known/assetlinks.json
2) 反内嵌响应头：GET webUrl 本身，解析 X-Frame-Options / CSP frame-ancestors
输出 JSON 到 /home/z/my-project/scripts/probe-result.json
"""
import concurrent.futures as cf
import json
import ssl
import urllib.request

UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36"
CTX = ssl.create_default_context()
CTX.check_hostname = False
CTX.verify_mode = ssl.CERT_NONE
TIMEOUT = 12

# 21个MCP的卡片链接体检清单（mcpId, 按钮链接, 备注）
MCP_LINKS = [
    ("amap",        "scheme:androidamap://map?sourceApplication=cove", "https://ditu.amap.com/search?query=x"),
    ("kgmemory",    "(无卡片)", ""),
    ("search",      "(无卡片)", ""),
    ("luckin",      "scheme:luckincoffee://", "https://h5.luckincoffee.com/"),
    ("didi",        "scheme:diditaxi://gulf?neednav=1", "https://common.diditaxi.com.cn/"),
    ("xiaohongshu", "scheme:xhsdiscover://", "https://www.xiaohongshu.com/search_result?keyword=x"),
    ("bilibili",    "scheme:bilibili://search?keyword=x", "https://search.bilibili.com/all?keyword=x"),
    ("weread",      "scheme:weread://", "https://weread.qq.com/web/search/global?keyword=x"),
    ("train12306",  "scheme:cn.12306://", "https://www.12306.cn/index/"),
    ("aihot",       "(无scheme)", "https://aihot.news/"),
    ("mcd",         "scheme:mcdonalds://", "https://www.mcdonalds.com.cn/index/Food/food"),
    ("mcd-h5",      "(麦当劳App的H5域名)", "https://i.mcdonalds.com.cn/"),
    ("mcd-link",    "(麦当劳短链域)", "https://mcd.cn/"),
    ("dida",        "scheme:ticktick://", "https://dida365.com/"),
    ("paotui",      "scheme:imeituan://www.meituan.com/track?channel=paotui", "https://run.waimai.meituan.com/"),
    ("meituan-h5",  "(美团主域)", "https://www.meituan.com/"),
    ("baidu_map",   "scheme:bdapp://map?source=cove", "https://map.baidu.com/search/x"),
    ("tencent_map", "scheme:qqmap://", "https://map.qq.com/"),
    ("netdisk",     "scheme:baidunetdisk://", "https://pan.baidu.com/"),
    ("playwright",  "(无卡片)", ""),
    ("weather",     "(无scheme)", "https://tianqi.moji.com/"),
    ("hotlist",     "(无scheme)", "https://s.weibo.com/top/summary"),
    ("express",     "(无scheme)", "https://www.kuaidi100.com/"),
    ("exchange",    "(无scheme)", "https://www.boc.cn/sourcedb/whpj/"),
]


def fetch(url: str, method: str = "GET"):
    """返回 (status, headers, body前1KB, err)"""
    try:
        req = urllib.request.Request(url, method=method, headers={"User-Agent": UA, "Accept": "*/*"})
        with urllib.request.urlopen(req, timeout=TIMEOUT, context=CTX) as r:
            body = r.read(2048)
            return r.status, dict(r.headers), body[:1024], ""
    except Exception as e:  # noqa: BLE001
        return 0, {}, b"", f"{type(e).__name__}: {e}"


def embed_verdict(headers: dict) -> str:
    xfo = (headers.get("X-Frame-Options") or headers.get("x-frame-options") or "").strip()
    csp = (headers.get("Content-Security-Policy") or headers.get("content-security-policy") or
           headers.get("Content-Security-Policy-Report-Only") or "").strip()
    parts = []
    if xfo:
        parts.append(f"XFO={xfo}")
    if "frame-ancestors" in csp:
        fa = [d for d in csp.split(";") if "frame-ancestors" in d][0].strip()
        parts.append(f"CSP[{fa[:80]}]")
    if not parts:
        return "allow(未见拒绝头)"
    return "BLOCK " + " ".join(parts)


def probe_one(item):
    mcp, link, web = item
    out = {"mcp": mcp, "button_link": link, "webUrl": web, "assetlinks": "", "embed": "", "http_status": 0}
    if not web:
        out["embed"] = "(无卡片)"
        return out
    host = web.split("/")[2]
    # 1) App Links 声明
    st, _, body, err = fetch(f"https://{host}/.well-known/assetlinks.json")
    if st == 200 and (b"targeting" in body or b"package_name" in body or body.strip().startswith(b"[")):
        out["assetlinks"] = f"YES({body[:150].decode('utf-8', 'replace')})"
    else:
        out["assetlinks"] = f"no(status={st} {err[:60]})"
    # 2) 反内嵌响应头
    st2, hdrs, _, err2 = fetch(web)
    out["http_status"] = st2
    out["embed"] = (embed_verdict(hdrs) if st2 else f"fetch失败 {err2[:80]}")
    return out


def main():
    with cf.ThreadPoolExecutor(max_workers=8) as ex:
        results = list(ex.map(probe_one, MCP_LINKS))
    with open("/home/z/my-project/scripts/probe-result.json", "w", encoding="utf-8") as f:
        json.dump(results, f, ensure_ascii=False, indent=1)
    for r in results:
        print(f"{r['mcp']:12s} | assetlinks: {r['assetlinks'][:70]:70s} | embed: {r['embed'][:60]}")
    print("\nsaved -> scripts/probe-result.json")


if __name__ == "__main__":
    main()
