# -*- coding: utf-8 -*-
"""本地离线语音识别（sherpa-onnx：Paraformer-zh + CT-Punc）。

模型放在 models/asr/ 下：
  paraformer/model.int8.onnx, paraformer/tokens.txt
  punc/model.int8.onnx,       punc/tokens.txt
首次使用需要运行 安装语音识别.bat 下载（约 300MB），之后完全离线。
"""
import base64
import re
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




# ---------------- 标点丰富化（rich 模式） ----------------

_Q_END = ("吗", "呢", "么")
_Q_WORDS = ("什么", "怎么", "为什么", "为啥", "哪", "哪儿", "哪里", "哪边", "谁", "几", "多少",
            "几点", "几个", "是不是", "有没有", "能不能", "要不要", "好不好", "行不行", "对不对",
            "可不可以", "会不会", "干嘛", "啥", "难道", "是否", "怎么样", "如何", "何为",
            "是不是啊", "好吗", "行吗", "可以吗", "能吗", "对吧", "是吧", "是吗")
_Q_IN = ("怎么", "为什么", "为啥", "难道", "岂不", "何不", "是不是", "有没有", "能不能",
         "要不要", "好不好", "行不行", "对不对", "可不可以", "会不会", "干嘛", "多少钱",
         "几点", "几个", "哪里", "哪儿", "谁", "什么", "哪", "如何", "怎样", "是否",
         "可否", "能否")
_NEG = ("不知道", "不确定", "不明白", "说不清", "不管", "无论", "什么都", "什么也",
        "没什么", "什么也不", "谁都不知道", "鬼知道", "哪怕", "谁都", "谁都知道", "哪都",
        "哪也", "哪也不", "啥", "怎么也", "怎么都", "再怎么说")
_E_END = ("啊", "呀", "哇", "啦", "咯", "嘿", "哈", "哦", "哟", "嗷", "喔", "呐", "哒", "捏")
_E_WEAK_END = ("了", "吧", "嘛", "呗", "呐", "哒", "捏")
_E_WORDS = ("太棒", "太好了", "太厉害", "太可爱", "太气人", "太可恨", "好棒", "好厉害",
            "好聪明", "好可爱", "好漂亮", "好帅", "好开心", "好喜欢", "好想", "好美",
            "好玩", "好听", "好吃", "好看", "真好", "真棒", "真好看", "真不错", "真好吃",
            "真好玩", "真有意思", "超级", "简直", "居然", "竟然", "天哪", "天啊", "我的天",
            "哎呀", "哇塞", "哇哦", "救命", "笑死", "气死", "累死", "困死", "爽死",
            "干得好", "做得好", "不愧是你", "真不愧是", "绝了", "太赞", "好评", "太强",
            "好强", "太牛", "好家伙", "喜欢死", "爱死", "可爱死", "帅死", "美死", "佩服",
            "优秀", "完美", "天才", "感动", "泪目", "惊喜", "没想到", "神了")
_E_WORDS2 = ("真不错", "真好吃", "真好玩", "真好看", "真有意思", "真好啊", "真的耶",
             "快点", "快去", "快走", "赶紧", "马上", "不要", "别这样", "别动", "住手",
             "给我", "一定", "必须", "千万", "加油", "果然", "当然", "挺不错", "还不错",
             "很棒", "很好", "可以", "行吧", "才怪", "算你厉害", "不错嘛", "蛮不错")
_HES = ("嗯", "呃", "唔", "诶", "欸", "那个", "这个", "然后", "就是", "就是说", "我说",
        "其实", "怎么说", "怎么说呢", "我想想", "怎么说好", "该怎么说", "总之")
_ELL_WORDS = ("好像", "也许", "可能", "大概", "或许", "说不定", "不知道", "不确定",
              "有点", "似乎", "恐怕", "没准", "估计", "应该", "感觉", "我觉得", "其实",
              "怎么说", "或许吧", "好像有点")
_ELL_END = ("嗯", "哦", "唉", "哎", "诶", "欸", "算了", "好吧", "这个", "那个", "嘛",
            "呗", "唔", "呃", "罢了", "不管了", "随你", "随便", "无所谓", "再说吧",
            "看情况", "就这样", "然后", "总之")
_HAPPY_WORDS = ("开心", "高兴", "快乐", "哈哈", "嘿嘿", "嘻嘻", "哈哈哈", "嘿嘿嘿", "好玩",
                "有趣", "有意思", "喜欢", "好耶", "好棒", "太棒", "太好了", "棒", "厉害",
                "可爱", "漂亮", "好帅", "好吃", "好听", "好想", "欢迎", "恭喜", "加油",
                "幸福", "满足", "期待", "哇塞", "不错", "真好", "喜欢死", "兴奋", "激动",
                "美滋滋", "笑眯眯", "惊喜", "撒花", "万岁", "爽", "舒服", "赞", "好评",
                "绝了", "笑死", "笑死我了", "开心死了", "乐死", "搞笑", "滑稽", "甜蜜",
                "暖暖", "感动", "幸福死", "好幸福", "太幸福", "喜欢你", "爱你", "想死你了",
                "爱你哟", "爱你哦", "么么", "贴贴", "抱抱", "亲亲")
_HAPPY_END = ("呀", "啦", "哇", "哟", "耶", "哈", "嘿", "吧", "咯", "呗", "哒", "嗷", "喔",
              "呐", "捏", "哦", "嘛")
_URGENT_WORDS = ("迟到", "来不及", "危险", "小心", "快点", "快走", "快去", "赶紧", "马上",
                 "立刻", "立即", "住手", "救命", "不行", "不要", "不能", "别动", "别走",
                 "别这样", "别再", "别想", "别碰", "别跑", "闪开", "让开", "快跑", "抓紧",
                 "当心", "注意", "要迟到", "要迟到了", "时间到", "来不及了", "赶快", "快点呀")
_ANGRY_WORDS = ("生气", "气死", "讨厌", "烦死", "好烦", "可恶", "气人", "可恨", "受不了",
                "受够了", "滚出去", "滚开", "滚蛋", "滚", "混蛋", "笨蛋", "白痴", "蠢货",
                "废物", "闭嘴", "气炸", "恼火", "愤怒", "火大", "凭什么", "过分", "欺负",
                "找打", "找死", "恨", "恨死", "发火", "暴怒", "大怒", "抓狂", "疯了",
                "别惹我", "神经病", "去死", "该死的", "烦人", "烦死了", "岂有此理", "你有病",
                "别碰我", "少管闲事", "别烦我", "忍无可忍", "火冒三丈", "太过分了", "欺负人",
                "讨人厌", "气呼呼", "不原谅", "别过来", "真讨厌", "我最讨厌", "气死我了",
                "恼羞成怒", "怒", "发飙", "滚一边去", "见鬼去吧", "混蛋东西")
_SAD_WORDS = ("难过", "伤心", "受伤", "糟糕", "完蛋", "委屈", "想哭", "失落", "寂寞",
              "累了", "困了", "低落", "心累", "遗憾", "后悔", "孤独", "无助", "心碎",
              "呜", "呜呜", "呜呜呜", "泪目", "撑不住", "好累", "疲惫", "想放弃", "绝望",
              "崩溃", "好伤心", "好难过", "想哭死", "难受", "不舒服", "心疼", "担心",
              "害怕", "恐惧", "吓死", "可怕", "好可怕", "舍不得", "想家", "心情不好",
              "不开心", "好寂寞", "好孤独", "我没事", "算了")
_SURPRISE_WORDS = ("不会吧", "真的假的", "怎么可能", "天哪", "天啊", "我的天", "妈呀",
                   "哇塞", "哇哦", "咦", "诶", "欸", "什么鬼", "见鬼", "居然", "竟然",
                   "没想到", "怎么回事", "怎么这样", "离谱", "太离谱", "这也行", "这样也行",
                   "惊了", "震惊", "神了", "真的吗", "不会吧不会吧", "怪了", "奇怪")
_PRAISE_WORDS = ("好厉害", "好棒", "好聪明", "好可爱", "好漂亮", "好帅", "干得好", "做得好",
                 "不愧是你", "真不愧是", "厉害", "绝了", "牛", "强", "专业", "佩服", "天才",
                 "优秀", "完美", "赞", "太强了", "强啊", "可以啊", "有两下子", "真好", "棒极了",
                 "爱了爱了", "好评", "真厉害", "好强", "太牛了")
_THANKS_WORDS = ("谢谢", "感谢", "辛苦了", "辛苦", "麻烦你了", "拜托", "拜托了", "多谢",
                 "感恩", "谢啦", "谢谢你", "您好", "你好", "早上好", "晚安", "欢迎",
                 "不好意思", "麻烦你了")
_APOLOGY_WORDS = ("对不起", "抱歉", "不好意思", "是我不好", "原谅我", "怪我", "怪我吧",
                  "我错了", "抱歉啊", "对不起嘛", "实在抱歉", "抱歉抱歉", "我道歉")
_AFFECTION_WORDS = ("抱抱", "亲亲", "爱你", "喜欢你", "想你了", "摸摸", "贴贴", "人家",
                    "撒娇", "么么", "举高高", "猫猫", "喵", "想死你了", "要抱抱", "亲一下",
                    "爱你哟", "爱你哦", "宝贝", "乖", "乖乖", "可爱死了", "萌", "嘤嘤",
                    "嘤", "捏捏", "蹭蹭", "蹭", "想亲亲", "好想你", "想你了啦", "贴贴嘛")
_PUNCT = "，。！？；…,.!?;，"
_SPLIT = re.compile(r"([^" + _PUNCT + r"]+)([" + _PUNCT + r"]*)")


def _clause_cues(content, more_bang=False, more_ell=False):
    """返回这一小句命中了哪些语气。"""
    c = content.strip()
    out = {"q": False, "e_strong": False, "e_weak": False, "h": False, "happy": False,
           "angry": False, "sad": False, "urgent": False, "surprise": False,
           "praise": False, "thanks": False, "apology": False, "affection": False}
    if not c:
        return out
    q = c.endswith(_Q_END) or any(c.endswith(w) for w in _Q_WORDS)
    if not q and not any(n in c for n in _NEG):
        q = any(w in c for w in _Q_IN)
    out["q"] = q
    e_strong = c.endswith(_E_END) or any(w in c for w in _E_WORDS)
    out["e_strong"] = e_strong
    out["e_weak"] = bool((not e_strong) and more_bang and not q and
                         (c.endswith(_E_WEAK_END) or any(w in c for w in _E_WORDS2)))
    h = any(c.endswith(w) for w in _HES)
    if more_ell and not q and not h:
        h = any(w in c for w in _ELL_WORDS) or any(c.endswith(w) for w in _ELL_END)
    out["h"] = h

    def has(lst):
        return any(w in c for w in lst)

    out["happy"] = has(_HAPPY_WORDS) or c.endswith(_HAPPY_END) or has(_PRAISE_WORDS)
    out["angry"] = has(_ANGRY_WORDS)
    out["sad"] = has(_SAD_WORDS)
    out["urgent"] = has(_URGENT_WORDS)
    out["surprise"] = has(_SURPRISE_WORDS)
    out["praise"] = has(_PRAISE_WORDS)
    out["thanks"] = has(_THANKS_WORDS)
    out["apology"] = has(_APOLOGY_WORDS)
    out["affection"] = has(_AFFECTION_WORDS)
    return out


def _prosody(samples):
    """粗略判断：句尾音调是否上扬（疑问）、最后是否更响（激动）。"""
    import numpy as np
    n = len(samples)
    out = {"rising": False, "loud": False}
    try:
        if n < 4800:
            return out
        fr = 320
        frames = [samples[i:i + fr] for i in range(0, n - fr, fr)]
        if len(frames) < 6:
            return out
        f0s = []
        for fr_ in frames:
            e = float(np.sqrt(np.mean(fr_ * fr_) + 1e-12))
            if e < 0.008:
                continue
            x = fr_ - fr_.mean()
            c = np.correlate(x, x, "full")[len(x) - 1:]
            if c[0] <= 0:
                continue
            lag_min = 16000 // 400
            lag_max = 16000 // 70
            seg = c[lag_min:lag_max]
            if len(seg) == 0:
                continue
            k = int(np.argmax(seg)) + lag_min
            if c[k] / c[0] > 0.45:
                f0s.append(16000.0 / k)
        if len(f0s) >= 4:
            mid = max(1, len(f0s) // 2)
            first = float(np.median(f0s[:mid]))
            last = float(np.median(f0s[-max(2, mid):]))
            if first > 0 and last > first * 1.12:
                out["rising"] = True
        qn = max(1, n // 4)
        tail = float(np.sqrt(np.mean(samples[-qn:] ** 2) + 1e-12))
        mean = float(np.sqrt(np.mean(samples ** 2) + 1e-12))
        if tail > mean * 1.6 and tail > 0.03:
            out["loud"] = True
    except Exception:
        pass
    return out


def enhance_punctuation(text, samples=None, more_bang=False, more_ell=False,
                        more_tilde=False):
    """把平铺的「。」按语气改成 ？ ！ ！！ ～ ……（rich 模式）。
    more_bang / more_ell / more_tilde 打开后，更爱用「！」「……」「～」来表现人物性格。
    生气用「！！」，开心/激动用「！」，开心格外爱用「～」。
    """
    t = (text or "").strip()
    if not t:
        return t
    pros = _prosody(samples) if samples is not None else {"rising": False, "loud": False}
    parts = _SPLIT.findall(t)
    if not parts:
        return t
    out = []
    total = len(parts)
    alt = False   # 不好判断时 ！/～ 交替

    def merry(kind):
        nonlocal alt
        if more_tilde and not kind["no_tilde"]:
            if kind["happy"]:
                return "～"
            mark = "～" if alt else "！"
            alt = not alt
            return mark
        return "！"

    for idx, (content, punct) in enumerate(parts):
        k = _clause_cues(content, more_bang, more_ell)
        k["no_tilde"] = k["angry"] or k["sad"] or k["urgent"]
        last = idx == total - 1
        cur = punct or ""
        if k["q"] and (k["e_strong"] or (k["surprise"] and more_bang)):
            new = "？！"
        elif k["q"]:
            new = "？"
        elif k["angry"]:
            new = "！！"
        elif k["surprise"] and more_bang and not k["q"]:
            new = "？！"
        elif k["h"] and cur in ("，", "。", ""):
            new = "……"
        elif k["e_strong"]:
            new = merry(k)
        elif k["sad"] or k["apology"]:
            new = "……" if cur in ("，", "。", "") else (cur or "。")
        elif (k["thanks"] or k["praise"] or k["affection"]) and cur in ("，", "。", ""):
            new = "～" if more_tilde else "！"
        elif k["e_weak"]:
            new = merry(k)
        elif k["happy"] and more_tilde and cur in ("，", "。", ""):
            new = "～"
        elif k["urgent"] and cur in ("，", "。", ""):
            new = "！"
        elif last and (cur == "。" or cur == ""):
            if pros.get("rising"):
                new = "？"
            elif pros.get("loud"):
                new = "！"
            else:
                new = cur or "。"
        else:
            new = cur or "，"
        # 保留原有的「！」「？」「～」「…」，不降级；但生气的「！」升级成「！！」
        if cur and cur != new and ("！" in cur or "？" in cur or "…" in cur or "～" in cur):
            if k["angry"] and new == "！！" and "？" not in cur and "…" not in cur and "～" not in cur:
                pass
            else:
                new = cur
        out.append(content + new)
    return "".join(out)


def _voiced_seconds(samples):
    """粗略估算有效人声时长（秒），用来过滤静音/噪声下的乱识。"""
    import numpy as np
    fr = 320   # 20ms @16k
    n = len(samples) // fr
    if n <= 0:
        return 0.0
    try:
        arr = np.asarray(samples, dtype="float32")[:n * fr].reshape(n, fr)
        e = np.sqrt(np.mean(arr * arr, axis=1) + 1e-12)
        # 噪声底噪通常 < 0.004，人声大多 > 0.008
        active = (e > max(0.006, float(np.median(e)) * 1.8)).sum()
        return float(active) * (fr / 16000.0)
    except Exception:
        return 0.0


def _looks_like_garbage(text):
    """像「二零一零年零零十十零零…」这种重复乱码（模型在静音上乱猜）。"""
    t = re.sub(r"[^\u4e00-\u9fff]", "", text or "")
    if len(t) < 8:
        return False
    uniq = len(set(t))
    return uniq / float(len(t)) < 0.35


def transcribe_wav(data, mode="rich", more_bang=False, more_ell=False, more_tilde=False):
    """WAV 二进制 -> 带标点的中文文本。mode=rich 时按语气丰富标点。"""
    samples = _read_wav(data)
    if len(samples) < 800:
        return ""
    # 静音保护：有效人声太短就直接当作没听到，避免模型在底噪上乱猜
    if _voiced_seconds(samples) < 0.18:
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
    if text and _looks_like_garbage(text):
        return ""
    if text and mode == "rich":
        try:
            text = enhance_punctuation(text, samples, more_bang, more_ell, more_tilde)
        except Exception:
            pass
    return text


def warmup():
    """后台预加载模型，首次识别不用等。"""
    try:
        _load()
    except Exception:
        pass


def transcribe_b64(b64, mode="rich", more_bang=False, more_ell=False, more_tilde=False):
    try:
        data = base64.b64decode(b64)
    except Exception:
        raise ValueError("音频数据无效")
    return transcribe_wav(data, mode, more_bang, more_ell, more_tilde)
