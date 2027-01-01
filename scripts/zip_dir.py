#!/usr/bin/env python3
"""目录打包为 zip（xlsx 输出用）：python3 zip_dir.py <源目录> <输出.zip>"""
import os, sys, time, zipfile
root, out = sys.argv[1], sys.argv[2]
now = time.localtime()[:6]  # 兜底: SheetJS 写出的文件 mtime 可能早于 1980（ZIP 不支持）
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    for dirpath, _, files in os.walk(root):
        for f in sorted(files):
            fp = os.path.join(dirpath, f)
            arc = os.path.relpath(fp, root)
            mtime = time.localtime(os.path.getmtime(fp))[:6]
            zi = zipfile.ZipInfo(arc, mtime if mtime >= (1980, 1, 1, 0, 0, 0) else now)
            zi.compress_type = zipfile.ZIP_DEFLATED
            with open(fp, "rb") as fh:
                z.writestr(zi, fh.read())
print(f"packed {out} ({os.path.getsize(out)//1024}KB)")
