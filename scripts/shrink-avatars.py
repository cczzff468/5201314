# -*- coding: utf-8 -*-
# 压缩头像：1024 PNG → 256x256 JPG（q82）进 public/peek-avatars/aNN.jpg
import os
from PIL import Image

SRC = '/home/z/my-project/raw-avatars'
DST = '/home/z/my-project/public/peek-avatars'
os.makedirs(DST, exist_ok=True)

total = 0
for name in sorted(os.listdir(SRC)):
    if not name.endswith('.png'):
        continue
    stem = name[:-4]
    img = Image.open(os.path.join(SRC, name)).convert('RGB')
    side = min(img.size)
    # 居中方形裁剪（头像圆形裁切安全）
    left = (img.width - side) // 2
    top = (img.height - side) // 2
    img = img.crop((left, top, left + side, top + side)).resize((256, 256), Image.LANCZOS)
    out = os.path.join(DST, f'{stem}.jpg')
    img.save(out, 'JPEG', quality=82, optimize=True)
    total += os.path.getsize(out)

files = sorted(os.listdir(DST))
print('files:', len(files), 'total KB:', total // 1024)
assert len(files) == 18, files
