#!/usr/bin/env python3
"""v4.9.98「实时状态」→「健康」App：生成 Apple Health 风格图标
（白底圆角方 + 粉红渐变爱心，与既有 public/icons 1024x1024 规范一致）"""
import numpy as np
from PIL import Image, ImageDraw

S = 4                      # 4x 超采样抗锯齿
W = 1024 * S
R_CORNER = int(W * 0.225)  # iOS 图标圆角 ≈22.5%

img = Image.new('RGBA', (W, W), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
# 白底圆角方（iOS 壳层自身还会再裁 15px 圆角，PNG 自带圆角双保险）
d.rounded_rectangle([0, 0, W - 1, W - 1], radius=R_CORNER, fill=(255, 255, 255, 255))

# ---- 爱心（参数曲线，宽 ≈66% 画布，视觉居中） ----
t = np.linspace(0, 2 * np.pi, 1440)
hx = 16 * np.sin(t) ** 3
hy = -(13 * np.cos(t) - 5 * np.cos(2 * t) - 2 * np.cos(3 * t) - np.cos(4 * t))
span_x = hx.max() - hx.min()
span_y = hy.max() - hy.min()
scale = (W * 0.66) / span_x
cx = W / 2
cy = W / 2 + (span_y * scale) * 0.04  # 视觉重心微调
pts = [((cx + (x - (hx.max() + hx.min()) / 2) * scale), (cy + (y - (hy.max() + hy.min()) / 2) * scale))
       for x, y in zip(hx, hy)]

# ---- 粉红→玫红 纵向渐变（Apple Health 心形主色） ----
grad = Image.new('RGBA', (W, W), (0, 0, 0, 0))
gd = ImageDraw.Draw(grad)
top_c, bot_c = (255, 98, 132), (250, 42, 82)
ys = [p[1] for p in pts]
y0, y1 = min(ys), max(ys)
for yy in range(int(y0), int(y1) + 1):
    k = (yy - y0) / max(1, (y1 - y0))
    col = tuple(int(a + (b - a) * k) for a, b in zip(top_c, bot_c)) + (255,)
    gd.line([(0, yy), (W, yy)], fill=col)

mask = Image.new('L', (W, W), 0)
ImageDraw.Draw(mask).polygon(pts, fill=255)
heart = Image.composite(grad, Image.new('RGBA', (W, W), (0, 0, 0, 0)), mask)

# 顶部左上高光（柔光提亮，Apple 图标的立体感；alpha 走 hl、只叠在心形内不溢出白底）
hl = Image.new('L', (W, W), 0)
hd = ImageDraw.Draw(hl)
hd.ellipse([cx - W * 0.30, cy - W * 0.34, cx + W * 0.10, cy + W * 0.06], fill=46)
hl = hl.filter(__import__('PIL.ImageFilter', fromlist=['GaussianBlur']).GaussianBlur(W * 0.05))
white = Image.new('RGBA', (W, W), (255, 255, 255, 255))
white.putalpha(hl)
heart = Image.alpha_composite(heart, white)

out = Image.alpha_composite(img, heart).resize((1024, 1024), Image.LANCZOS)
out.save('/home/z/my-project/public/icons/health.png')
print('saved', out.size)
