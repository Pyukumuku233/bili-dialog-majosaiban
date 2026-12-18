# -*- coding: utf-8 -*-
"""下载本地语音识别模型（Paraformer-zh + CT-Punc int8），只需运行一次。

来源：国内镜像 hf-mirror.com（HuggingFace 镜像）+ GitHub Releases，失败再走官方源。
装完在本目录的 models/asr 下，之后完全离线。总大小约 310MB。
"""
import os
import sys
import tarfile
import time
import urllib.request

BASE = os.path.dirname(os.path.abspath(__file__))
MODELS = os.path.join(BASE, "models", "asr")

# (镜像仓库, 文件名, 本地相对路径)
FILES = [
    ("csukuangfj/sherpa-onnx-paraformer-zh-2023-09-14", "model.int8.onnx", "paraformer/model.int8.onnx"),
    ("csukuangfj/sherpa-onnx-paraformer-zh-2023-09-14", "tokens.txt", "paraformer/tokens.txt"),
]

# 标点模型：GitHub Release 的 int8 压缩包（比 fp32 小 4 倍，内存省 200MB）
PUNC_TAR_URLS = [
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/punctuation-models/sherpa-onnx-punct-ct-transformer-zh-en-vocab272727-2024-04-12-int8.tar.bz2",
    "https://ghproxy.net/https://github.com/k2-fsa/sherpa-onnx/releases/download/punctuation-models/sherpa-onnx-punct-ct-transformer-zh-en-vocab272727-2024-04-12-int8.tar.bz2",
]
PUNC_MEMBER = "model.int8.onnx"
PUNC_DEST = os.path.join(MODELS, "punc", "model.int8.onnx")

MIRRORS = [
    "https://hf-mirror.com/{repo}/resolve/main/{name}",
    "https://huggingface.co/{repo}/resolve/main/{name}",
]


def human(n):
    if n > 1024 * 1024:
        return "%.1f MB" % (n / 1024 / 1024)
    if n > 1024:
        return "%.1f KB" % (n / 1024)
    return "%d B" % n


def _fetch(url, dest):
    tmp = dest + ".part"
    print("下载 %s" % url.split("/")[-1])
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    t0 = time.time()
    with urllib.request.urlopen(req, timeout=60) as r, open(tmp, "wb") as f:
        total = r.headers.get("Content-Length")
        got = 0
        last = 0
        while True:
            chunk = r.read(1024 * 256)
            if not chunk:
                break
            f.write(chunk)
            got += len(chunk)
            if got - last > 8 * 1024 * 1024:
                last = got
                sec = max(0.1, time.time() - t0)
                pct = (got / int(total) * 100) if total else 0
                print("  %s / %s (%.0f%%)  %.1f MB/s" % (
                    human(got), human(int(total)) if total else "?",
                    pct, got / 1024 / 1024 / sec), flush=True)
    return tmp


def download(repo, name, dest):
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    tmp = dest + ".part"
    last_err = None
    for pat in MIRRORS:
        url = pat.format(repo=repo, name=name)
        try:
            tmp = _fetch(url, dest)
            os.replace(tmp, dest)
            print("  完成：%s（%s）" % (dest, human(os.path.getsize(dest))))
            return True
        except Exception as e:
            last_err = e
            print("  失败：%s" % e)
    print("下载失败：%s" % last_err)
    return False


def download_punc():
    os.makedirs(os.path.dirname(PUNC_DEST), exist_ok=True)
    tmp = PUNC_DEST + ".tar.part"
    last_err = None
    for url in PUNC_TAR_URLS:
        try:
            tmp = _fetch(url, PUNC_DEST + ".tar")
            print("  解压 %s" % PUNC_MEMBER)
            with tarfile.open(tmp, "r:bz2") as t:
                member = None
                for m in t.getmembers():
                    if m.isfile() and m.name.endswith("/" + PUNC_MEMBER):
                        member = m
                        break
                if member is None:
                    raise RuntimeError("压缩包里没有 " + PUNC_MEMBER)
                with t.extractfile(member) as src, open(PUNC_DEST, "wb") as dst:
                    dst.write(src.read())
            try:
                os.remove(tmp)
            except OSError:
                pass
            print("  完成：%s（%s）" % (PUNC_DEST, human(os.path.getsize(PUNC_DEST))))
            return True
        except Exception as e:
            last_err = e
            print("  失败：%s" % e)
    print("标点模型下载失败：%s" % last_err)
    return False


def main():
    print("模型目录：%s" % MODELS)
    ok = True
    for repo, name, rel in FILES:
        dest = os.path.join(MODELS, rel)
        if os.path.isfile(dest) and os.path.getsize(dest) > 1024:
            print("已存在：%s" % rel)
            continue
        if not download(repo, name, dest):
            ok = False
            break
    if ok and not (os.path.isfile(PUNC_DEST) and os.path.getsize(PUNC_DEST) > 1024):
        ok = download_punc()
    if ok:
        print("\n全部完成，重新打开 台词上屏 即可用「🎤 语音」。")
    else:
        print("\n有文件没下载成功，可以再运行一次本脚本（已下载的会跳过）。")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
