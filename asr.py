# -*- coding: utf-8 -*-
"""本地离线语音识别（sherpa-onnx：Paraformer-zh + CT-Punc）。

模型放在 models/asr/ 下：
  paraformer/model.int8.onnx, paraformer/tokens.txt
  punc/model.int8.onnx,       punc/tokens.txt
首次使用需要运行 安装语音识别.bat 下载（约 300MB），之后完全离线。
"""
import base64
import io
import os
import threading
import wave

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
MODEL_DIR = os.path.join(BASE_DIR, "models", "asr")
PARAFORMER = os.path.join(MODEL_DIR, "paraformer")
PUNC = os.path.join(MODEL_DIR, "punc")


class NotReady(Exception):
    """模型还没装好。"""


def _need(path, name):
    if not os.path.isfile(os.path.join(path, name)):
        raise NotReady(
            "还没有安装语音识别模型。请先运行 安装语音识别.bat 下载（约 300MB，只需一次）。"
        )
    return os.path.join(path, name)


def _punc_model():
    for name in ("model.int8.onnx", "model.onnx"):
        f = os.path.join(PUNC, name)
        if os.path.isfile(f):
            return f
    return None


def models_ready():
    try:
        _need(PARAFORMER, "model.int8.onnx")
        _need(PARAFORMER, "tokens.txt")
        return _punc_model() is not None
    except NotReady:
        return False


def status():
    return {
        "ready": models_ready(),
        "modelDir": MODEL_DIR,
        "engine": "sherpa-onnx · Paraformer-zh + CT-Punc",
    }


_lock = threading.Lock()
_engine = None


def _load():
    global _engine
    if _engine is not None:
        return _engine
    pf_model = _need(PARAFORMER, "model.int8.onnx")
    pf_tokens = _need(PARAFORMER, "tokens.txt")
    punc_model = _punc_model()
    if punc_model is None:
        raise NotReady("还没有安装语音识别模型。请先运行 安装语音识别.bat 下载（约 500MB，只需一次）。")
    try:
        import sherpa_onnx
    except ImportError:
        raise NotReady("还没有安装语音识别运行库。请先运行 安装语音识别.bat（会安装 sherpa-onnx）。")
    try:
        rec = sherpa_onnx.OfflineRecognizer.from_paraformer(
            paraformer=pf_model,
            tokens=pf_tokens,
            num_threads=4,
            sample_rate=16000,
            feature_dim=80,
            decoding_method="greedy_search",
            debug=False,
        )
    except Exception as e:
        raise NotReady("语音识别模型加载失败：%s" % e)
    punc = None
    try:
        cfg = sherpa_onnx.OfflinePunctuationConfig()
        cfg.model.ct_transformer = punc_model
        cfg.model.num_threads = 2
        cfg.model.debug = False
        cfg.model.provider = "cpu"
        punc = sherpa_onnx.OfflinePunctuation(cfg)
    except Exception:
        punc = None
    _engine = (rec, punc)
    return _engine


def _read_wav(data):
    try:
        with wave.open(io.BytesIO(data), "rb") as w:
            ch = w.getnchannels()
            sr = w.getframerate()
            sw = w.getsampwidth()
            raw = w.readframes(w.getnframes())
    except Exception:
        raise ValueError("音频格式不对（需要 WAV）")
    if sw != 2:
        raise ValueError("音频位深需要 16bit")
    import numpy as np
    samples = np.frombuffer(raw, dtype="<i2").astype("float32") / 32768.0
    if ch > 1:
        samples = samples.reshape(-1, ch).mean(axis=1)
    if sr != 16000:
        # 简单线性重采样到 16k
        n = int(round(len(samples) * 16000.0 / sr))
        if n <= 0:
            return samples
        x = np.linspace(0, len(samples) - 1, n)
        samples = np.interp(x, np.arange(len(samples)), samples).astype("float32")
    return samples


def transcribe_wav(data):
    """WAV 二进制 -> 带标点的中文文本。"""
    samples = _read_wav(data)
    if len(samples) < 800:
        return ""
    with _lock:
        rec, punc = _load()
        stream = rec.create_stream()
        stream.accept_waveform(16000, samples)
        rec.decode_stream(stream)
        text = (stream.result.text or "").strip()
        if text and punc is not None:
            try:
                text = punc.add_punctuation(text).strip()
            except Exception:
                pass
    return text


def transcribe_b64(b64):
    try:
        data = base64.b64decode(b64)
    except Exception:
        raise ValueError("音频数据无效")
    return transcribe_wav(data)
