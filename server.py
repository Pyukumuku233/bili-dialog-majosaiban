#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
台词上屏 · 本地服务
=================================================
零第三方依赖，只使用 Python 标准库。

  /            控制台（输入台词 + 调样式）
  /overlay     直播姬「浏览器」源要填的透明叠加层

  实时同步： GET  /api/events        (SSE，服务端推送)
  状态接口： GET  /api/state
             POST /api/state        合并样式字段
             POST /api/send         上屏一句话
             POST /api/clear        清空
             POST /api/replay       重新逐字播放
             POST /api/finish       立即显示整句
             POST /api/topmost      控制窗口置顶开关
             POST /api/shutdown     退出服务

用法：
  python server.py            启动并自动打开控制窗口
  python server.py --no-open  只启动服务
  python server.py --port 6000
"""

import ctypes
import json
import re
import os
import queue
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
from ctypes import wintypes
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# ---------------------------------------------------------------- 基础路径

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PUBLIC_DIR = os.path.join(BASE_DIR, "public")
PORTRAITS_DIR = os.path.join(PUBLIC_DIR, "portraits")
DATA_DIR = os.path.join(BASE_DIR, "data")
STATE_FILE = os.path.join(DATA_DIR, "state.json")
DEFAULTS_FILE = os.path.join(BASE_DIR, "defaults.json")
CONFIG_DIR = os.path.join(BASE_DIR, "configs")
LOG_FILE = os.path.join(DATA_DIR, "server.log")

HOST = "127.0.0.1"
PORT = int(os.environ.get("BILI_DIALOG_PORT", "57331"))
APP_TITLE = "台词上屏"

# ---------------------------------------------------------------- 默认状态

DEFAULTS = {
    "text": "",
    "showText": True,
    "visible": False,
    "seq": 0,
    "replayToken": 0,
    "finishToken": 0,
    "topmost": False,
    "typing": {"speed": 45, "pauseEnabled": True, "pause": 140},
    "fit": {"enabled": True, "chars": 40},
    "hotkey": {"enabled": True, "kind": "key", "mods": 3, "vk": 68, "button": 0,
               "label": "Ctrl+Alt+D", "capturing": False, "error": "",
               "keyFallback": {"mods": 3, "vk": 68, "label": "Ctrl+Alt+D"}},
    "voiceHotkey": {"enabled": True, "kind": "key", "mods": 0, "vk": 0, "button": 0,
                    "label": "", "capturing": False, "error": "",
                    "keyFallback": {"mods": 0, "vk": 0, "label": ""}},
    "voiceToken": 0,
    "font": {
        "family": "STZhongsong",
        "size": 44,
        "weight": 400,
        "italic": False,
        "color": "#f5f1ec",
        "colorAlpha": 1.0,
        "letterSpacing": 2,
        "lineHeight": 1.75,
        "align": "left",
        "stroke": {"width": 0, "color": "#000000", "alpha": 1.0},
        "shadow": {
            "enabled": True,
            "x": 0,
            "y": 2,
            "blur": 8,
            "spread": 0,
            "color": "#000000",
            "alpha": 0.55,
        },
    },
    "name": {
        "show": True,
        "text": "输入名字",
        "surname": "输入",
        "given": "名字",
        "accent": "#e0505a",
        "stroke": {"width": 0, "color": "#000000", "alpha": 1},
        "shadow": {"enabled": False, "x": 0, "y": 2, "blur": 6, "spread": 0, "color": "#000000", "alpha": 0.6},
        "size": 75,
        "color": "#ffffff",
        "bg": "#fb7299",
        "bgAlpha": 0,
        "radius": 0,
    },
    "box": {
        "widthPct": 92,
        "heightPct": 30,
        "valign": "middle",
        "bg": "#121016",
        "bgAlpha": 0.86,
        "radius": 0,
        "borderWidth": 0,
        "borderColor": "#ffffff",
        "borderAlpha": 0.14,
        "padX": 56,
        "padY": 36,
        "opacity": 1.0,
        "show": True,
    },
    "anchor": "bottom-center",
    "offsetX": 0,
    "offsetY": 0,
    "scale": 1.0,
    "portraitSet": "",
    "emotion": "平静",
    "voice": {"enabled": True, "tone": "soft", "pitch": 220, "timbre": 2600, "volume": 0.22, "every": 3, "len": 90, "mic": "", "punct": "rich", "punctBang": True, "punctEllipsis": True, "tilde": True, "zhOnly": True, "fixRules": "", "autoListen": False, "autoSend": True, "autoPause": 600, "autoSens": 60, "holdSeconds": 3},
    "emotionRules": {
        "endFirst": True,
        "list": [
            {"match": "。", "emotion": "平静"},
            {"match": ".", "emotion": "平静"},
            {"match": "…", "emotion": "平静"},
            {"match": "~", "emotion": "微笑"},
            {"match": "～", "emotion": "微笑"},
            {"match": "?", "emotion": "疑惑"},
            {"match": "？", "emotion": "疑惑"},
            {"match": "!", "emotion": "惊讶"},
            {"match": "！", "emotion": "惊讶"},
        ],
    },
    "portrait": {
        "enabled": True,
        "smartLock": False,
        "lockAlign": "center",
        "side": "left",
        "z": -1,
        "heightPct": 78,
        "offsetX": 40,
        "offsetY": 0,
        "opacity": 1.0,
        "fade": 220,
        "mirror": False,
        "hop": True,
    },
    "portrait2": {
        "enabled": False,
        "z": -2,
        "heightPct": 78,
        "offsetX": 40,
        "offsetY": 0,
        "opacity": 1.0,
        "fade": 220,
        "mirror": False,
        "hop": True,
    },
    "history": [],
    "stack": {"enabled": True, "max": 3, "stepY": 80, "stepX": 28,
              "opacity": 0.30, "duration": 320, "tilt": 18,
              "widthPct": 100, "heightPct": 100, "shrink": 6, "fontPct": 100},
    "historyCfg": {
        "enabled": True,
        "count": 3,
        "anchor": "top-left",
        "offsetX": 40,
        "offsetY": 40,
        "widthPct": 40,
        "maxHeightPct": 35,
        "gap": 8,
        "align": "left",
        "font": {
            "family": "Microsoft YaHei",
            "size": 26,
            "weight": 400,
            "italic": False,
            "color": "#e6ebf4",
            "colorAlpha": 0.9,
            "lineHeight": 1.5,
            "stroke": {"width": 0, "color": "#000000", "alpha": 1.0},
        },
        "box": {
            "bg": "#0b0d12",
            "bgAlpha": 0.55,
            "radius": 14,
            "padX": 18,
            "padY": 12,
            "borderWidth": 0,
            "borderColor": "#ffffff",
            "borderAlpha": 0.12,
            "opacity": 1.0,
        },
    },
}

# 这些字段只由服务端维护，客户端提交时忽略
PORTRAIT_EMOTION_ALIASES = {
    "平静": ["Normal1", "Normal", "Calm"],
    "微笑": ["Smile"],
    "疑惑": ["Pensive"],
    "惊讶": ["Surprised"],
    "生气": ["Angry"],
    "害怕": ["Fearful"],
    "伤心": ["Fearful"],
    "脸红": ["Flushed"],
    "流汗": ["Sweat1-1", "Sweat1"],
}


PROTECTED = ("seq", "replayToken", "finishToken", "history", "text", "visible", "emotion", "voiceToken")

# ---------------------------------------------------------------- 全局

STATE_LOCK = threading.RLock()
STATE = {}
CLIENTS = set()          # 每个 SSE 连接一个 queue.Queue
_STATE_WRITE_LOCK = threading.Lock()


def log(*args):
    """同时写日志文件和（如果有）控制台。"""
    msg = " ".join(str(a) for a in args)
    line = "[%s] %s\n" % (time.strftime("%H:%M:%S"), msg)
    try:
        with open(LOG_FILE, "a", encoding="utf-8") as f:
            f.write(line)
    except OSError:
        pass
    if sys.stdout is not None:
        try:
            sys.stdout.write(line)
            sys.stdout.flush()
        except Exception:
            pass


def deep_merge(dst, patch):
    """把 patch 递归合并进 dst（就地修改并返回 dst）。"""
    for key, value in patch.items():
        if isinstance(value, dict) and isinstance(dst.get(key), dict):
            deep_merge(dst[key], value)
        else:
            dst[key] = value
    return dst


def config_name(raw):
    name = str(raw or "").strip()
    for ch in ("/", "\\", ":", "*", "?", '"', "<", ">", "|"):
        name = name.replace(ch, "_")
    name = name.strip(" .")
    return name[:40]


def config_path(name):
    n = config_name(name)
    if not n:
        return None
    return os.path.join(CONFIG_DIR, n + ".json")


def list_configs():
    try:
        os.makedirs(CONFIG_DIR, exist_ok=True)
        return sorted(fn[:-5] for fn in os.listdir(CONFIG_DIR) if fn.lower().endswith(".json"))
    except OSError:
        return []


def load_defaults():
    """内置默认值 + 用户保存的 defaults.json（把某套设置设为默认时生成）。"""
    base = json.loads(json.dumps(DEFAULTS))
    try:
        with open(DEFAULTS_FILE, "r", encoding="utf-8") as f:
            extra = json.load(f)
        if isinstance(extra, dict):
            deep_merge(base, extra)
    except (OSError, ValueError):
        pass
    return base


def load_state():
    global STATE
    STATE = load_defaults()
    try:
        with open(STATE_FILE, "r", encoding="utf-8") as f:
            saved = json.load(f)
        if isinstance(saved, dict):
            deep_merge(STATE, saved)
    except (OSError, ValueError):
        pass
    # 精度/类型兜底
    STATE["visible"] = bool(STATE.get("visible"))
    log("state loaded:", "seq=%s" % STATE.get("seq"))


def save_state():
    """原子写盘，避免半截文件。"""
    os.makedirs(DATA_DIR, exist_ok=True)
    with _STATE_WRITE_LOCK:
        snapshot = json.dumps(STATE, ensure_ascii=False, indent=2)
        tmp = STATE_FILE + ".tmp"
        try:
            with open(tmp, "w", encoding="utf-8") as f:
                f.write(snapshot)
            os.replace(tmp, STATE_FILE)
        except OSError as exc:
            log("save_state failed:", exc)


def broadcast():
    """把当前完整状态推给所有 SSE 客户端。"""
    with STATE_LOCK:
        payload = json.dumps(STATE, ensure_ascii=False)
        for q in list(CLIENTS):
            try:
                q.put_nowait(payload)
            except queue.Full:
                pass


def snapshot():
    with STATE_LOCK:
        return json.loads(json.dumps(STATE))


VOICE_STATE = {"phase": "idle", "since": 0.0}   # idle / recording / waiting / preview
VOICE_WAIT_TIMEOUT = 4.0   # 停止录音后等识别结果的超时（超时就认为这次作废）


def _voice_set(phase):
    VOICE_STATE["phase"] = phase
    VOICE_STATE["since"] = time.time()


def _voice_token():
    with STATE_LOCK:
        STATE["voiceToken"] = int(STATE.get("voiceToken") or 0) + 1
        broadcast()
    save_state()


_ENG_PHRASES = [
    ("thank you", "谢谢"), ("thanks a lot", "非常感谢"), ("good morning", "早上好"),
    ("good night", "晚安"), ("good evening", "晚上好"), ("excuse me", "打扰一下"),
    ("no problem", "没问题"), ("bye bye", "拜拜"), ("see you", "再见"),
    ("oh my god", "我的天"), ("let's go", "走吧"), ("come on", "来吧"),
    ("i love you", "我爱你"), ("love you", "爱你"), ("i'm sorry", "对不起"),
    ("not bad", "不错"), ("of course", "当然"), ("what the", "什么"),
]
_ENG_WORDS = {
    "hello": "你好", "hi": "嗨", "hey": "嘿", "ok": "好的", "okay": "好的",
    "yes": "是的", "yeah": "耶", "yep": "是的", "no": "不", "nope": "不",
    "sorry": "对不起", "thanks": "谢谢", "thank": "谢谢", "please": "请",
    "bye": "拜拜", "wow": "哇", "oh": "哦", "ah": "啊", "eh": "诶", "uh": "嗯",
    "um": "嗯", "hmm": "嗯", "haha": "哈哈", "hehe": "嘿嘿", "lol": "哈哈",
    "good": "好", "great": "太棒了", "nice": "不错", "cool": "酷", "sure": "好",
    "really": "真的", "maybe": "也许", "whatever": "随便", "wait": "等等",
    "stop": "停下", "help": "救命", "baby": "宝贝", "dear": "亲爱的",
    "love": "爱", "guys": "各位", "team": "大家", "go": "走", "come": "来",
    "run": "跑", "what": "什么", "why": "为什么", "how": "怎么", "who": "谁",
    "where": "哪里", "when": "什么时候", "again": "再一次", "one": "一",
    "two": "二", "three": "三", "one two three": "一二三", "god": "天哪",
    "damn": "可恶", "shit": "靠", "fuck": "靠", "hello there": "你好",
    "morning": "早上好", "night": "晚上", "day": "天", "today": "今天",
    "tomorrow": "明天", "yesterday": "昨天", "now": "现在", "here": "这里",
    "there": "那里", "this": "这个", "that": "那个", "it": "", "is": "",
    "are": "", "am": "", "the": "", "a": "", "an": "", "to": "", "of": "",
    "in": "", "on": "", "at": "", "and": "", "or": "", "but": "", "with": "",
    "for": "", "you": "", "i": "", "me": "", "my": "", "we": "", "he": "", "she": "",
}
_ZH_PUNCT = "，。！？、；：,.!?;:"


def apply_zh_only(text):
    """只保留中文：常见英文转中文，剩下的英文直接去掉；整句没有中文就返回空。"""
    t = text or ""
    low = t.lower()
    for en, zh in _ENG_PHRASES:
        if en in low:
            low = re.sub(r"\b" + re.escape(en) + r"\b", zh, low)
    for en, zh in sorted(_ENG_WORDS.items(), key=lambda kv: -len(kv[0])):
        if en and en in low:
            low = re.sub(r"\b" + re.escape(en) + r"\b", zh, low)
    # 剩下没收录的英文单词直接去掉
    low = re.sub(r"[A-Za-z]+", "", low)
    low = re.sub(r"\s+", "", low)
    # 清理空标点
    low = re.sub(r"[，,]([，,。.])", r"\1", low)
    # 只合并空的逗号/句号，不要动「！！」「……」「？！」这些有意义的重复
    low = re.sub(r"([，。、；：,:;])\1+", r"\1", low)
    low = low.strip(" ，,、；;:.")
    if not re.search(r"[\u4e00-\u9fff0-9]", low):
        return ""
    return low


def apply_fix_rules(text):
    """把语音识别里容易混的专有名词纠正回来（按「纠错词表」）。"""
    t = text or ""
    try:
        with STATE_LOCK:
            rules = str((STATE.get("voice") or {}).get("fixRules") or "")
    except Exception:
        rules = ""
    for line in rules.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        for sep in ("→", "->", "=>", "＝", "=", "：", ":"):
            if sep in line:
                wrong, right = line.split(sep, 1)
                wrong, right = wrong.strip(), right.strip()
                if wrong and right and wrong != right:
                    if wrong.startswith("re:"):
                        try:
                            t = re.sub(wrong[3:], right, t)
                        except Exception:
                            pass
                    else:
                        t = t.replace(wrong, right)
                break
    return t


def trigger_voice():
    """语音快捷键：
    idle      -> 弹出快捷输入框并开始录音
    recording -> 停止录音、等识别结果
    preview   -> 把快捷输入框里的文字发出去并关闭输入框
    连续乱按也不能卡死：等待识别超过 VOICE_WAIT_TIMEOUT 就当作 idle
    """
    now = time.time()
    # 连按的抖动（400ms 内）直接忽略，避免页面录音状态和服务端状态错位
    if now - VOICE_STATE.get("last_press", 0.0) < 0.4:
        return
    VOICE_STATE["last_press"] = now
    with STATE_LOCK:
        if (STATE.get("voice") or {}).get("autoListen"):
            return   # 自动监听开启时，语音快捷键停用
    phase = VOICE_STATE.get("phase", "idle")
    if phase == "waiting":
        if time.time() - VOICE_STATE.get("since", 0.0) < VOICE_WAIT_TIMEOUT:
            return
        phase = "idle"
        _voice_set("idle")
    if phase == "preview":
        _voice_set("idle")
        if QUICKBAR:
            QUICKBAR.submit_current()
        return
    if phase == "recording":
        _voice_set("waiting")
        _voice_token()
        return
    # idle：弹出输入框 + 开始录音
    if QUICKBAR:
        QUICKBAR.show()
    _voice_set("recording")
    _voice_token()


def detect_emotion(text):
    """按用户自定义的规则判断表情。

    - 词长优先：能匹配到的规则里，取最长的那条（！？ 优先于 ！ / ？，！！！ 优先于 ！）
    - 长度相同时，句尾优先就取最靠后的匹配；否则也取最后出现的那条
    - 判断不出来返回空串（保持原表情）
    """
    rules = STATE.get("emotionRules") or {}
    raw = rules.get("list") or []
    end_first = bool(rules.get("endFirst", True))
    t = (text or "").rstrip()
    if not t:
        return ""
    items = []
    for r in raw:
        if not isinstance(r, dict):
            continue
        m = str(r.get("match") or "")
        e = str(r.get("emotion") or "").strip()
        if m and e:
            items.append((m, e))
    if not items:
        return ""

    best = None   # (长度, 结束位置, 规则序号, 表情)
    for idx, (m, e) in enumerate(items):
        p = t.rfind(m)
        if p < 0:
            continue
        cand = (len(m), p + len(m) - 1, idx, e)
        if best is None:
            best = cand
            continue
        if cand[0] > best[0]:
            best = cand
        elif cand[0] == best[0]:
            # 一样长：句尾优先取更靠后的；关掉句尾优先时同长度仍然取最后出现的
            if cand[1] > best[1] or (cand[1] == best[1] and (not end_first) and cand[2] == best[2]):
                best = cand
    if best is None:
        return ""
    return best[3]


def send_text(text):
    """上屏一句话（网页和快捷键输入条共用）。"""
    if not isinstance(text, str):
        text = str(text)
    with STATE_LOCK:
        STATE["text"] = text
        STATE["visible"] = bool(text.strip())
        STATE["seq"] += 1
        emo = detect_emotion(text)
        if emo:
            STATE["emotion"] = emo
        hist = STATE.setdefault("history", [])
        hist.append(text)
        del hist[:-40]
        broadcast()
    save_state()
    log("send:", text[:60].replace("\n", " / "))


# ---------------------------------------------------------------- Windows 窗口辅助

def find_windows(keyword):
    """按标题关键字查找可见窗口句柄。"""
    if os.name != "nt":
        return []
    try:
        user32 = ctypes.WinDLL("user32", use_last_error=True)
        enum_proc = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)
        found = []

        def callback(hwnd, _lparam):
            if not user32.IsWindowVisible(hwnd):
                return True
            length = user32.GetWindowTextLengthW(hwnd)
            if length <= 0:
                return True
            buf = ctypes.create_unicode_buffer(length + 1)
            user32.GetWindowTextW(hwnd, buf, length + 1)
            if keyword in buf.value:
                found.append(hwnd)
            return True

        user32.EnumWindows.argtypes = [enum_proc, ctypes.c_void_p]
        user32.EnumWindows.restype = ctypes.c_bool
        user32.EnumWindows(enum_proc(callback), None)
        return found
    except Exception as exc:  # pragma: no cover - 仅 Windows 生效
        log("find_windows failed:", exc)
        return []


def set_topmost(on, retries=0, delay=0.5):
    """把控制窗口设为置顶 / 取消置顶。"""
    if os.name != "nt":
        return False
    hwnds = find_windows(APP_TITLE)
    if not hwnds and retries > 0:
        time.sleep(delay)
        return set_topmost(on, retries - 1, delay)
    if not hwnds:
        return False
    try:
        user32 = ctypes.WinDLL("user32", use_last_error=True)
        user32.SetWindowPos.argtypes = [
            ctypes.c_void_p, ctypes.c_void_p,
            ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
            ctypes.c_uint,
        ]
        user32.SetWindowPos.restype = ctypes.c_bool
        insert_after = ctypes.c_void_p(-1 if on else -2)  # TOPMOST / NOTOPMOST
        flags = 0x0001 | 0x0002 | 0x0010                  # NOSIZE | NOMOVE | NOACTIVATE
        for hwnd in hwnds:
            user32.SetWindowPos(ctypes.c_void_p(hwnd), insert_after, 0, 0, 0, 0, flags)
        return True
    except Exception as exc:  # pragma: no cover
        log("set_topmost failed:", exc)
        return False


def find_browser():
    candidates = [
        os.path.join(os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)"),
                     "Microsoft", "Edge", "Application", "msedge.exe"),
        os.path.join(os.environ.get("PROGRAMFILES", r"C:\Program Files"),
                     "Microsoft", "Edge", "Application", "msedge.exe"),
        os.path.join(os.environ.get("LOCALAPPDATA", ""), "Microsoft", "Edge",
                     "Application", "msedge.exe"),
        os.path.join(os.environ.get("PROGRAMFILES", r"C:\Program Files"),
                     "Google", "Chrome", "Application", "chrome.exe"),
        os.path.join(os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)"),
                     "Google", "Chrome", "Application", "chrome.exe"),
    ]
    for path in candidates:
        if os.path.isfile(path):
            return path
    return None


def launch_app_window(url):
    """用 Edge/Chrome 的 --app 模式打开一个独立的控制窗口。"""
    exe = find_browser()
    if not exe:
        log("no Edge/Chrome found, open manually:", url)
        return False
    profile = os.path.join(
        os.environ.get("LOCALAPPDATA", os.path.expanduser("~")),
        "bili-dialog", "browser-profile",
    )
    try:
        os.makedirs(profile, exist_ok=True)
    except OSError:
        profile = None
    args = [
        exe,
        "--app=" + url,
        "--window-size=1280,870",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-sync",
        "--disable-features=Translate,msEdgeSidebarV2,msEdgeCollections",
        # 控制窗口被别的程序挡住/最小化时也不要冻结或降频：
        # 语音快捷键要靠这个页面的 JS 去录音，被节流了就按了没反应
        "--disable-background-timer-throttling",
        "--disable-backgrounding-occluded-windows",
        "--disable-renderer-backgrounding",
    ]
    if profile:
        args.append("--user-data-dir=" + profile)
    try:
        subprocess.Popen(args, close_fds=True)
        log("app window launched via", exe)
        return True
    except OSError as exc:
        log("launch failed:", exc)
        return False


def show_error(title, text):
    if os.name == "nt":
        try:
            ctypes.windll.user32.MessageBoxW(0, text, title, 0x10)
        except Exception:
            pass


# ---------------------------------------------------------------- 全局快捷键 + 快速输入条

WM_HOTKEY = 0x0312
WM_APP_RELOAD = 0x8001
HOTKEY_ID = 0xB101
VOICE_HOTKEY_ID = 0xB102
WH_MOUSE_LL = 14
WM_XBUTTONDOWN = 0x020B


class POINT(ctypes.Structure):
    _fields_ = [("x", wintypes.LONG), ("y", wintypes.LONG)]


class MSLLHOOKSTRUCT(ctypes.Structure):
    _fields_ = [
        ("pt", POINT),
        ("mouseData", wintypes.DWORD),
        ("flags", wintypes.DWORD),
        ("time", wintypes.DWORD),
        ("dwExtraInfo", ctypes.c_size_t),
    ]


HOOKPROC = ctypes.WINFUNCTYPE(ctypes.c_ssize_t, ctypes.c_int,
                              ctypes.c_ssize_t, ctypes.c_ssize_t)


class MONITORINFO(ctypes.Structure):
    _fields_ = [
        ("cbSize", wintypes.DWORD),
        ("rcMonitor", wintypes.RECT),
        ("rcWork", wintypes.RECT),
        ("dwFlags", wintypes.DWORD),
    ]


MONITORENUMPROC = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p,
                                     ctypes.POINTER(wintypes.RECT), ctypes.c_ssize_t)


def list_monitors():
    """返回所有显示器：left/top/width/height/primary。"""
    monitors = []

    def callback(hmon, _hdc, _rect, _data):
        info = MONITORINFO()
        info.cbSize = ctypes.sizeof(MONITORINFO)
        if ctypes.windll.user32.GetMonitorInfoW(hmon, ctypes.byref(info)):
            monitors.append({
                "l": info.rcMonitor.left,
                "t": info.rcMonitor.top,
                "w": info.rcMonitor.right - info.rcMonitor.left,
                "h": info.rcMonitor.bottom - info.rcMonitor.top,
                "primary": bool(info.dwFlags & 1),
            })
        return True

    try:
        user32 = ctypes.windll.user32
        user32.EnumDisplayMonitors.argtypes = [ctypes.c_void_p, ctypes.c_void_p,
                                               MONITORENUMPROC, ctypes.c_ssize_t]
        user32.EnumDisplayMonitors(None, None, MONITORENUMPROC(callback), 0)
    except Exception:
        pass
    if not monitors:
        monitors.append({
            "l": 0, "t": 0,
            "w": ctypes.windll.user32.GetSystemMetrics(0),
            "h": ctypes.windll.user32.GetSystemMetrics(1),
            "primary": True,
        })
    return monitors

QUICKBAR = None      # QuickBar 实例
HOTKEY = None        # HotkeyThread 实例


def force_foreground(hwnd):
    """把窗口强行提到前台（后台进程直接 SetForegroundWindow 常被系统拒绝）。"""
    if os.name != "nt" or not hwnd:
        return False
    try:
        user32 = ctypes.windll.user32
        kernel32 = ctypes.windll.kernel32
        if user32.GetForegroundWindow() == hwnd:
            return True
        fg = user32.GetForegroundWindow()
        cur = kernel32.GetCurrentThreadId()
        fg_tid = user32.GetWindowThreadProcessId(fg, None) if fg else 0
        attached = False
        if fg_tid and fg_tid != cur:
            attached = bool(user32.AttachThreadInput(cur, fg_tid, True))
        try:
            user32.BringWindowToTop(hwnd)
            user32.SetForegroundWindow(hwnd)
            user32.SetFocus(hwnd)
        finally:
            if attached:
                user32.AttachThreadInput(cur, fg_tid, False)
        return user32.GetForegroundWindow() == hwnd
    except Exception as exc:
        log("force_foreground failed:", exc)
        return False


class QuickBar(threading.Thread):
    """快捷键呼出的单行输入条：输入 → Enter 直接上屏。"""

    def __init__(self):
        super().__init__(daemon=True, name="quickbar")
        self.requests = queue.Queue()
        self.root = None
        self.entry = None
        self.hint = None
        self.error = None
        self.visible = False
        self.prev_hwnd = 0
        self._shown_at = 0.0
        self._auto_at = 0.0

    def show(self, text=None):
        self.requests.put(text if text else "")

    def set_text(self, text):
        """把文字放进输入条（不自动发送），并保持输入条打开。"""
        self.requests.put(("__set__", text or ""))

    def submit_current(self):
        """把当前输入条里的文字发送出去并关闭。"""
        self.requests.put("__submit__")

    def show_auto(self, text, seconds=3.0):
        """显示识别结果，几秒后自动发送（按 Esc 或开始编辑可取消）。"""
        self.requests.put(("__show_auto__", text or "", float(seconds or 3.0)))

    def has_text(self):
        try:
            return bool(self.entry and self.entry.get().strip())
        except Exception:
            return False

    def toggle(self):
        self.requests.put("__toggle__")

    def run(self):
        try:
            import tkinter as tk
        except Exception as exc:  # 没装 tk 的极端情况
            self.error = exc
            log("tkinter unavailable:", exc)
            return
        try:
            self.root = tk.Tk()
            self.root.withdraw()
            self.root.overrideredirect(True)
            self.root.attributes("-topmost", True)
            self.root.configure(bg="#0b0e14")

            box = tk.Frame(self.root, bg="#141821",
                           highlightthickness=1, highlightbackground="#3a4256")
            box.pack(fill="both", expand=True)

            tag = tk.Label(box, text="发言", bg="#141821", fg="#fb7299",
                           font=("Microsoft YaHei", 12, "bold"))
            tag.pack(side="left", padx=(16, 8))

            self.entry = tk.Entry(box, bg="#0f131b", fg="#eef2f8",
                                  insertbackground="#fb7299", relief="flat",
                                  font=("Microsoft YaHei", 16), bd=0)
            self.entry.pack(side="left", fill="both", expand=True, pady=11, padx=(0, 10))

            hint = tk.Label(box, text="Enter 发送 · Esc 取消", bg="#141821",
                            fg="#7d879b", font=("Microsoft YaHei", 10))
            hint.pack(side="right", padx=(0, 14))
            self.hint = hint

            self.entry.bind("<Return>", self._submit)
            self.entry.bind("<KeyRelease>", self._cancel_auto, add="+")
            self.entry.bind("<KP_Enter>", self._submit)
            self.root.bind("<Escape>", self._cancel)
            self.entry.bind("<Escape>", self._cancel)

            self.root.after(60, self._poll)
            self.root.mainloop()
        except Exception as exc:
            self.error = exc
            log("quickbar crashed:", repr(exc))

    def _poll(self):
        try:
            while True:
                item = self.requests.get_nowait()
                if item == "__toggle__":
                    if self.visible:
                        self.hide(True, "toggle")
                    else:
                        self._popup()
                    continue
                if item == "__submit__":
                    self._submit()
                    continue
                if isinstance(item, tuple) and item and item[0] == "__show_auto__":
                    self._popup()
                    self.entry.delete(0, "end")
                    self.entry.insert(0, item[1] or "")
                    try:
                        self._auto_at = time.time() + max(0.5, float(item[2] or 3))
                    except Exception:
                        self._auto_at = time.time() + 3
                    self.root.after(80, self._focus_entry)
                    continue
                if isinstance(item, tuple) and item and item[0] == "__set__":
                    self._popup()
                    self.entry.delete(0, "end")
                    self.entry.insert(0, item[1] or "")
                    self.root.after(80, self._focus_entry)
                    continue
                self._popup()
                if item:
                    self.entry.insert(0, item)
                    self.root.after(180, lambda: self.entry.event_generate("<Return>"))
        except queue.Empty:
            pass
        # 自动发送倒计时
        try:
            if self.visible and self._auto_at and time.time() >= self._auto_at:
                self._auto_at = 0.0
                self._submit()
        except Exception:
            pass
        try:
            self.root.after(60, self._poll)
        except Exception:
            pass

    def _popup(self):
        if not self.root:
            return
        already = False
        try:
            already = self.root.state() == "normal"
        except Exception:
            pass
        if not already:
            self.entry.delete(0, "end")
            try:
                prev = ctypes.windll.user32.GetForegroundWindow()
                if prev and prev != self.root.winfo_id():
                    self.prev_hwnd = prev
            except Exception:
                self.prev_hwnd = 0
        width, height = 780, 62
        x, y = self._bar_position(width, height)
        self.root.geometry("%dx%d+%d+%d" % (width, height, x, y))
        self.root.deiconify()
        self.root.lift()
        self.root.attributes("-topmost", True)
        self.root.update_idletasks()
        self.root.focus_force()
        self.entry.focus_force()
        hwnd = 0
        try:
            user32 = ctypes.windll.user32
            hwnd = user32.GetParent(self.root.winfo_id()) or self.root.winfo_id()
            force_foreground(hwnd)
        except Exception:
            pass
        self.root.after(90, self._focus_entry)
        self.root.after(320, self._focus_entry)
        self.root.after(650, self._check_foreground)
        self._shown_at = time.time()
        self.visible = True
        log("quick bar shown hwnd=%s" % hwnd)

    def _check_foreground(self):
        """没能拿到前台焦点时，在输入条上提示（多半是游戏以管理员权限运行）。"""
        try:
            user32 = ctypes.windll.user32
            hwnd = user32.GetParent(self.root.winfo_id()) or self.root.winfo_id()
            if user32.GetForegroundWindow() == hwnd:
                self.hint.config(text="Enter 发送 · Esc 取消", fg="#7d879b")
            else:
                self.hint.config(text="没拿到焦点 · 游戏若是管理员权限，请用「管理员启动.bat」",
                                 fg="#ff9a9a")
        except Exception:
            pass

    def _focus_entry(self):
        try:
            self.root.focus_force()
            self.entry.focus_force()
            self.entry.icursor("end")
        except Exception:
            pass

    def _bar_position(self, width, height):
        """输入条固定在主屏底部居中。"""
        monitors = list_monitors()
        primary = next((m for m in monitors if m["primary"]), monitors[0])
        x = primary["l"] + max(0, (primary["w"] - width) // 2)
        y = primary["t"] + max(0, primary["h"] - height - 150)
        return x, y

    def hide(self, restore=False, reason=""):
        VOICE_STATE["phase"] = "idle"
        VOICE_STATE["since"] = time.time()
        try:
            if not self.root:
                return
            self.root.withdraw()
            self.visible = False
            prev = self.prev_hwnd
            self.prev_hwnd = 0
            if restore and prev:
                ok = force_foreground(prev)
                log("quick bar restore prev=%s ok=%s" % (prev, ok))
            log("quick bar hidden (%s)" % reason)
        except Exception:
            pass

    def _cancel_auto(self, _event=None):
        self._auto_at = 0.0

    def _submit(self, _event=None):
        self._auto_at = 0.0
        text = self.entry.get().strip()
        self.entry.delete(0, "end")
        log("quick bar submit: %r" % text[:60])
        VOICE_STATE["phase"] = "idle"
        self.hide(True, "submit")
        if text:
            send_text(text)

    def _cancel(self, _event=None):
        self._auto_at = 0.0
        VOICE_STATE["phase"] = "idle"
        self.hide(True, "esc")


class HotkeyThread(threading.Thread):
    """全局快捷键：键盘用 RegisterHotKey，鼠标侧键用低层鼠标钩子。"""

    def __init__(self):
        super().__init__(daemon=True, name="hotkey")
        self.tid = 0
        self.hook = None
        self.proc = None
        self.user32 = None

    def apply(self):
        if self.tid:
            try:
                ctypes.windll.user32.PostThreadMessageW(self.tid, WM_APP_RELOAD, 0, 0)
            except Exception:
                pass

    def run(self):
        if os.name != "nt":
            return
        try:
            user32 = ctypes.windll.user32
            kernel32 = ctypes.windll.kernel32
            user32.RegisterHotKey.argtypes = [wintypes.HWND, ctypes.c_int,
                                              ctypes.c_uint, ctypes.c_uint]
            user32.RegisterHotKey.restype = ctypes.c_bool
            user32.GetMessageW.argtypes = [ctypes.POINTER(wintypes.MSG), wintypes.HWND,
                                           ctypes.c_uint, ctypes.c_uint]
            self.tid = kernel32.GetCurrentThreadId()
            msg = wintypes.MSG()
            user32.PeekMessageW(ctypes.byref(msg), None, 0, 0, 0)  # 先建立线程消息队列
            self._install_mouse_hook()
            self._register()
            while True:
                ret = user32.GetMessageW(ctypes.byref(msg), None, 0, 0)
                if ret <= 0:
                    break
                if msg.message == WM_HOTKEY:
                    if msg.wParam == VOICE_HOTKEY_ID:
                        trigger_voice()
                    elif QUICKBAR:
                        QUICKBAR.toggle()
                elif msg.message == WM_APP_RELOAD:
                    self._unregister()
                    self._register()
        except Exception as exc:
            log("hotkey thread failed:", repr(exc))
        finally:
            self._remove_mouse_hook()

    # ---------- 鼠标侧键 ----------

    def _install_mouse_hook(self):
        try:
            user32 = ctypes.WinDLL("user32", use_last_error=True)
            kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
            self.user32 = user32
            self.proc = HOOKPROC(self._mouse_proc)
            user32.SetWindowsHookExW.argtypes = [ctypes.c_int, HOOKPROC,
                                                 ctypes.c_void_p, wintypes.DWORD]
            user32.SetWindowsHookExW.restype = ctypes.c_void_p
            user32.CallNextHookEx.argtypes = [ctypes.c_void_p, ctypes.c_int,
                                              ctypes.c_size_t, ctypes.c_ssize_t]
            user32.CallNextHookEx.restype = ctypes.c_ssize_t
            kernel32.GetModuleHandleW.argtypes = [wintypes.LPCWSTR]
            kernel32.GetModuleHandleW.restype = ctypes.c_void_p
            hmod = kernel32.GetModuleHandleW(None)
            self.hook = user32.SetWindowsHookExW(WH_MOUSE_LL, self.proc, hmod, 0)
            if self.hook:
                log("mouse hook installed")
            else:
                log("mouse hook FAILED err=%s" % ctypes.get_last_error())
        except Exception as exc:
            log("mouse hook failed:", repr(exc))

    def _remove_mouse_hook(self):
        try:
            if self.hook:
                self.user32.UnhookWindowsHookEx(ctypes.c_void_p(self.hook))
                self.hook = None
        except Exception:
            pass

    def _mouse_proc(self, n_code, w_param, l_param):
        try:
            if n_code == 0 and w_param == WM_XBUTTONDOWN:
                info = ctypes.cast(l_param, ctypes.POINTER(MSLLHOOKSTRUCT)).contents
                button = (info.mouseData >> 16) & 0xFFFF
                if button in (1, 2) and self._on_side_button(button):
                    return 1   # 吞掉这次点击，避免同时触发浏览器前进/后退
        except Exception:
            pass
        try:
            return self.user32.CallNextHookEx(self.hook, n_code, w_param, l_param)
        except Exception:
            return 0

    def _on_side_button(self, button):
        with STATE_LOCK:
            cfg = dict(STATE.get("hotkey") or {})
            vcfg = dict(STATE.get("voiceHotkey") or {})
        if vcfg.get("capturing"):
            label = "鼠标侧键 1（后退）" if button == 1 else "鼠标侧键 2（前进）"
            with STATE_LOCK:
                STATE["voiceHotkey"] = {"enabled": True, "kind": "mouse", "mods": 0, "vk": 0,
                                        "button": button, "label": label,
                                        "capturing": False, "error": ""}
                broadcast()
            save_state()
            if HOTKEY:
                HOTKEY.apply()
            return True
        if vcfg.get("kind") == "mouse" and int(vcfg.get("button") or 0) == button:
            trigger_voice()
            return True
        if cfg.get("capturing"):
            label = "鼠标侧键 1（后退）" if button == 1 else "鼠标侧键 2（前进）"
            with STATE_LOCK:
                STATE["hotkey"] = {"enabled": True, "kind": "mouse", "mods": 0, "vk": 0,
                                   "button": button, "label": label,
                                   "capturing": False, "error": ""}
                broadcast()
            save_state()
            if HOTKEY:
                HOTKEY.apply()
            return True
        if cfg.get("kind") == "mouse" and int(cfg.get("button") or 0) == button:
            if QUICKBAR:
                QUICKBAR.toggle()
            return True
        return False

    # ---------- 键盘 ----------

    def _register(self):
        for name, hk_id in (("hotkey", HOTKEY_ID), ("voiceHotkey", VOICE_HOTKEY_ID)):
            with STATE_LOCK:
                cfg = dict(STATE.get(name) or {})
            # 鼠标侧键做主键时，键盘组合键仍然保留为备用（游戏以管理员权限运行时，
            # Windows 不允许普通权限的鼠标钩子收到点击，但系统级热键不受影响）
            kb = (cfg.get("keyFallback") or {}) if cfg.get("kind") == "mouse" else cfg
            vk = int(kb.get("vk") or 0)
            mods = int(kb.get("mods") or 0)
            if not cfg.get("enabled", True) or not vk:
                try:
                    ctypes.windll.user32.UnregisterHotKey(None, hk_id)
                except Exception:
                    pass
                continue
            ok = False
            for attempt in range(3):
                ok = ctypes.windll.user32.RegisterHotKey(None, hk_id, mods | 0x4000, vk)
                if ok:
                    break
                time.sleep(0.7)
            err = "" if ok else "注册失败，可能被别的程序占用了"
            with STATE_LOCK:
                STATE.setdefault(name, {})["error"] = err
            broadcast()
            log(name, "register:", kb.get("label") or cfg.get("label"),
                "ok" if ok else "FAILED")

    def _unregister(self):
        for hk_id in (HOTKEY_ID, VOICE_HOTKEY_ID):
            try:
                ctypes.windll.user32.UnregisterHotKey(None, hk_id)
            except Exception:
                pass


# ---------------------------------------------------------------- HTTP

TEXT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
}


GIF_NETSCAPE = b"NETSCAPE2.0"


def strip_gif_loop(data):
    """去掉 GIF 的 NETSCAPE 循环扩展块，让浏览器只播放一次。"""
    try:
        i = data.find(GIF_NETSCAPE)
        if i < 0:
            return data
        # 0x21 0xFF 0x0B 之后才是 "NETSCAPE2.0"
        start = i - 3
        if start < 0 or data[start] != 0x21 or data[start + 1] != 0xFF or data[start + 2] != 0x0B:
            return data
        j = i + len(GIF_NETSCAPE)
        n = len(data)
        while j < n:
            size = data[j]
            j += 1
            if size == 0:
                break
            j += size
        return data[:start] + data[j:]
    except Exception:
        return data


class BiliServer(ThreadingHTTPServer):
    # Windows 上 SO_REUSEADDR 会让第二个进程也绑同一端口（出现两个服务实例），必须关掉
    allow_reuse_address = False
    daemon_threads = True


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "BiliDialog/1.0"

    # ---------- 工具

    def log_message(self, fmt, *args):
        pass  # 不刷屏，需要时看 data/server.log

    def handle_error(self, request, client_address):
        """浏览器断开 SSE 时不要往日志里刷 traceback。"""
        exc = sys.exc_info()[1]
        if isinstance(exc, (BrokenPipeError, ConnectionResetError,
                            ConnectionAbortedError, OSError)):
            return
        super().handle_error(request, client_address)

    def _json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _error(self, code, message):
        self._json({"ok": False, "error": message}, code)

    def _body(self):
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            return {}
        return data if isinstance(data, dict) else {}

    def _static(self, path):
        if path in ("", "/", "/control", "/control/"):
            rel = "control.html"
        elif path in ("/overlay", "/overlay/"):
            rel = "overlay.html"
        else:
            rel = path.lstrip("/")
        root = os.path.realpath(PUBLIC_DIR)
        full = os.path.realpath(os.path.join(root, rel))
        if not (full == root or full.startswith(root + os.sep)):
            return self._error(403, "forbidden")
        # /portraits/<表情名> 不带扩展名：优先 gif，其次 png
        rel_norm = rel.replace("\\", "/")
        if not os.path.splitext(full)[1] and rel_norm.startswith("portraits/"):
            for cand in (full + ".gif", full + ".png"):
                if os.path.isfile(cand):
                    full = cand
                    break
        # /portraits/<角色>/<表情>：按情绪别名匹配 <任意前缀>_<别名>.png
        if not os.path.isfile(full) and rel_norm.startswith("portraits/"):
            parts = rel_norm.split("/")
            if len(parts) == 3:
                set_dir = os.path.join(root, "portraits", parts[1])
                emo = parts[2]
                if os.path.isdir(set_dir):
                    files = sorted(os.listdir(set_dir))
                    picked = None
                    for suf in PORTRAIT_EMOTION_ALIASES.get(emo, [emo]):
                        low_suf = "_" + suf.lower()
                        for fn in files:
                            low = fn.lower()
                            if low.endswith(low_suf + ".png") or low.endswith(low_suf + ".gif"):
                                picked = fn
                                break
                        if picked:
                            break
                    if picked:
                        cand = os.path.realpath(os.path.join(set_dir, picked))
                        if cand.startswith(root + os.sep) and os.path.isfile(cand):
                            full = cand
        if not os.path.isfile(full):
            return self._error(404, "not found")
        ext = os.path.splitext(full)[1].lower()
        ctype = TEXT_TYPES.get(ext) or "application/octet-stream"
        try:
            with open(full, "rb") as f:
                body = f.read()
        except OSError as exc:
            return self._error(500, str(exc))
        if ext == ".gif":
            body = strip_gif_loop(body)
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    # ---------- GET

    def do_GET(self):
        path = urllib.parse.unquote(urllib.parse.urlsplit(self.path).path)
        if path == "/api/state":
            return self._json(snapshot())
        if path == "/api/portrait-sets":
            sets = []
            pdir = os.path.join(PUBLIC_DIR, "portraits")
            try:
                for nm in sorted(os.listdir(pdir)):
                    if os.path.isdir(os.path.join(pdir, nm)):
                        sets.append(nm)
            except OSError:
                pass
            return self._json(sets)
        if path == "/api/defaults":
            try:
                with open(DEFAULTS_FILE, "r", encoding="utf-8") as f:
                    extra = json.load(f)
            except (OSError, ValueError):
                extra = {}
            return self._json(extra if isinstance(extra, dict) else {})
        if path == "/api/configs":
            return self._json(list_configs())
        if path == "/api/configs/get":
            q = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            name = (q.get("name") or [""])[0]
            cp = config_path(name)
            if not cp or not os.path.isfile(cp):
                return self._error(404, "没有这个配置")
            try:
                with open(cp, "r", encoding="utf-8") as f:
                    data = json.load(f)
            except (OSError, ValueError):
                return self._error(500, "配置读取失败")
            return self._json(data)
        if path == "/api/asr/status":
            try:
                import asr
                return self._json(asr.status())
            except Exception:
                return self._json({"ready": False})
        if path == "/api/events":
            return self._events()
        if path == "/favicon.ico":
            self.send_response(204)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        return self._static(path)

    # ---------- SSE

    def _events(self):
        q = queue.Queue(maxsize=64)
        with STATE_LOCK:
            initial = json.dumps(STATE, ensure_ascii=False)
            CLIENTS.add(q)
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache, no-transform")
        self.send_header("Connection", "close")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()
        self.close_connection = True
        try:
            self.wfile.write(("data: " + initial + "\n\n").encode("utf-8"))
            self.wfile.flush()
            while True:
                try:
                    payload = q.get(timeout=10)
                except queue.Empty:
                    self.wfile.write(b": ping\n\n")
                else:
                    self.wfile.write(("data: " + payload + "\n\n").encode("utf-8"))
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass
        finally:
            with STATE_LOCK:
                CLIENTS.discard(q)
            self.close_connection = True

    # ---------- POST

    def do_POST(self):
        path = urllib.parse.urlsplit(self.path).path
        body = self._body()

        if path == "/api/voice-state":
            if body.get("reset"):
                _voice_set("idle")
            else:
                rec = bool(body.get("recording"))
                if rec:
                    _voice_set("recording")
                elif VOICE_STATE.get("phase") == "recording":
                    _voice_set("waiting")
            return self._json({"ok": True, "phase": VOICE_STATE.get("phase", "idle")})

        if path == "/api/asr":
            try:
                import asr
            except Exception:
                return self._error(500, "语音识别模块不可用")
            audio = body.get("audio")
            if not isinstance(audio, str) or not audio:
                return self._error(400, "没有收到音频")
            try:
                with STATE_LOCK:
                    vo = dict(STATE.get("voice") or {})
                punct_mode = str(vo.get("punct") or "rich")
                text = asr.transcribe_b64(audio, punct_mode,
                                          bool(vo.get("punctBang", True)),
                                          bool(vo.get("punctEllipsis", True)),
                                          bool(vo.get("tilde", True)))
            except asr.NotReady as e:
                return self._error(409, str(e))
            except Exception as e:
                log("asr error: %s" % e)
                return self._error(500, "语音识别失败")
            try:
                text = apply_fix_rules(text)
                if bool(vo.get("zhOnly", True)):
                    text = apply_zh_only(text)
            except Exception:
                pass
            quick = bool(body.get("quickbar"))
            if quick:
                text = (text or "").strip()
                if text:
                    _voice_set("preview")
                    if QUICKBAR:
                        QUICKBAR.set_text(text)
                else:
                    VOICE_STATE["phase"] = "idle"
                    if QUICKBAR:
                        QUICKBAR.hide(False, "voice empty")
            log("asr:", len(text or ""), "chars", "quickbar" if quick else "")
            return self._json({"ok": True, "text": text, "quickbar": quick})

        if path == "/api/configs/save":
            name = config_name(body.get("name"))
            data = body.get("data")
            if not name:
                return self._error(400, "请填写配置名称")
            if not isinstance(data, dict):
                return self._error(400, "配置内容无效")
            cp = config_path(name)
            try:
                os.makedirs(CONFIG_DIR, exist_ok=True)
                with open(cp, "w", encoding="utf-8") as f:
                    json.dump(data, f, ensure_ascii=False, indent=2)
            except OSError:
                return self._error(500, "保存失败")
            return self._json({"ok": True, "name": name, "configs": list_configs()})

        if path == "/api/state":
            patch = {k: v for k, v in body.items() if k not in PROTECTED}
            for hk_name in ("hotkey", "voiceHotkey"):
                if isinstance(patch.get(hk_name), dict):
                    patch[hk_name].pop("error", None)   # 错误信息只由服务端维护
            with STATE_LOCK:
                before_all = {n: dict(STATE.get(n) or {}) for n in ("hotkey", "voiceHotkey")}
                deep_merge(STATE, patch)
                changed = False
                for hk_name in ("hotkey", "voiceHotkey"):
                    before = before_all[hk_name]
                    after = dict(STATE.get(hk_name) or {})
                    if any(before.get(k) != after.get(k)
                           for k in ("kind", "enabled", "mods", "vk", "button")):
                        changed = True
                        STATE[hk_name]["capturing"] = False
                        if STATE[hk_name].get("kind") == "key" and STATE[hk_name].get("vk"):
                            STATE[hk_name]["keyFallback"] = {
                                "mods": STATE[hk_name].get("mods", 0),
                                "vk": STATE[hk_name]["vk"],
                                "label": STATE[hk_name].get("label", ""),
                            }
                broadcast()
            save_state()
            if changed and HOTKEY:
                HOTKEY.apply()
            return self._json({"ok": True})

        if path == "/api/open-portraits":
            try:
                os.makedirs(PORTRAITS_DIR, exist_ok=True)
                subprocess.Popen(["explorer", PORTRAITS_DIR])
            except Exception:
                return self._error(500, "打开立绘目录失败")
            return self._json({"ok": True})

        if path == "/api/capture":
            on = bool(body.get("on"))
            target = body.get("target") or "hotkey"
            if target not in ("hotkey", "voiceHotkey"):
                target = "hotkey"
            with STATE_LOCK:
                STATE.setdefault(target, {})["capturing"] = on
                broadcast()
            return self._json({"ok": True, "capturing": on})

        if path == "/api/quick-show":
            text = str(body.get("text") or "").strip()
            try:
                secs = float(body.get("seconds") or 3)
            except (TypeError, ValueError):
                secs = 3.0
            if QUICKBAR:
                QUICKBAR.show_auto(text, secs)
            return self._json({"ok": True})
        if path == "/api/quick":
            if QUICKBAR:
                QUICKBAR.toggle()
            return self._json({"ok": True, "visible": bool(QUICKBAR and QUICKBAR.visible)})

        if path == "/api/send":
            text = body.get("text", "")
            if not isinstance(text, str):
                text = str(text)
            send_text(text)
            return self._json({"ok": True, "seq": STATE["seq"]})

        if path == "/api/clear":
            with STATE_LOCK:
                STATE["text"] = ""
                STATE["visible"] = False
                STATE["seq"] += 1
                broadcast()
            save_state()
            log("clear")
            return self._json({"ok": True})

        if path == "/api/replay":
            with STATE_LOCK:
                STATE["replayToken"] += 1
                if STATE["text"].strip():
                    STATE["visible"] = True
                broadcast()
            save_state()
            return self._json({"ok": True})

        if path == "/api/finish":
            with STATE_LOCK:
                STATE["finishToken"] += 1
                broadcast()
            save_state()
            return self._json({"ok": True})

        if path == "/api/topmost":
            on = bool(body.get("on"))
            with STATE_LOCK:
                STATE["topmost"] = on
                broadcast()
            save_state()
            threading.Thread(target=set_topmost, args=(on, 6, 0.4), daemon=True).start()
            return self._json({"ok": True, "on": on})

        if path == "/api/shutdown":
            self._json({"ok": True})
            log("shutdown requested")
            threading.Timer(0.25, lambda: os._exit(0)).start()
            return

        return self._error(404, "unknown api")


# ---------------------------------------------------------------- 入口

def main():
    global PORT, QUICKBAR, HOTKEY
    args = sys.argv[1:]
    if "--port" in args:
        try:
            PORT = int(args[args.index("--port") + 1])
        except (IndexError, ValueError):
            pass
    open_window = "--no-open" not in args

    os.makedirs(DATA_DIR, exist_ok=True)
    # pythonw 下 stderr 为 None，把未捕获异常落到日志里
    if sys.stderr is None:
        try:
            sys.stderr = open(LOG_FILE, "a", encoding="utf-8", buffering=1)
        except OSError:
            pass
    load_state()
    # 上次异常退出可能留下 capturing=True，导致鼠标侧键一直处于采集状态
    if isinstance(STATE.get("hotkey"), dict):
        STATE["hotkey"]["capturing"] = False
    if isinstance(STATE.get("voiceHotkey"), dict):
        STATE["voiceHotkey"]["capturing"] = False

    url = "http://%s:%d/" % (HOST, PORT)

    try:
        server = BiliServer((HOST, PORT), Handler)
    except OSError:
        # 端口被占用：先确认是不是自己的服务已经在跑
        log("port %d busy, probing existing service" % PORT)
        alive = False
        try:
            with urllib.request.urlopen("http://%s:%d/api/state" % (HOST, PORT), timeout=1.5) as resp:
                body = resp.read(400)
                alive = resp.status == 200 and b'"seq"' in body
        except Exception:
            alive = False
        if alive:
            log("existing service detected, opening window")
            if open_window:
                launch_app_window(url)
            return
        log("port %d is occupied by another program, cannot start" % PORT)
        if open_window:
            try:
                ctypes.windll.user32.MessageBoxW(
                    None,
                    ("端口 %d 被其他程序占用，台词上屏无法启动。\n\n"
                     "请关闭占用该端口的程序后重试；\n"
                     "如果刚关过本程序，等几秒再打开。") % PORT,
                    "台词上屏",
                    0x10,
                )
            except Exception:
                pass
        return

    server.daemon_threads = True
    log("serving at %s (overlay: %s/overlay)" % (url, url))

    # 全局快捷键 + 快捷输入条
    QUICKBAR = QuickBar()
    QUICKBAR.start()
    HOTKEY = HotkeyThread()
    HOTKEY.start()

    if open_window:
        threading.Timer(0.5, lambda: launch_app_window(url)).start()

    # 后台预热语音识别模型（不影响启动速度）
    def _asr_warmup():
        try:
            import asr
            asr.warmup()
            log("asr warmup done")
        except Exception:
            pass
    threading.Thread(target=_asr_warmup, daemon=True).start()

    if STATE.get("topmost"):
        threading.Thread(target=lambda: set_topmost(True, 25, 0.4), daemon=True).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:  # 保证 pythonw 下也能看到错误
        log("fatal:", repr(exc))
        show_error(APP_TITLE, "启动失败：\n%s" % exc)
        raise
