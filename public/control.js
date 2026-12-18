/* 控制台逻辑：本地状态 → POST 到服务端 → SSE 广播给叠加层 */

(function () {
  'use strict';

  var DEFAULTS = {
    typing: { speed: 45, pauseEnabled: true, pause: 140 },
    showText: true,
    fit: { enabled: true, chars: 40 },
    hotkey: {
      enabled: true, kind: 'key', mods: 3, vk: 68, button: 0,
      label: 'Ctrl+Alt+D', capturing: false, error: ''
    },
    voiceHotkey: { enabled: true, kind: 'key', mods: 0, vk: 0, button: 0, label: '', capturing: false, error: '' },
    font: {
      family: 'STZhongsong', size: 44, weight: 400, italic: false,
      color: '#f2f4f8', colorAlpha: 1, letterSpacing: 1, lineHeight: 1.7, align: 'left',
      stroke: { width: 0, color: '#000000', alpha: 1 },
      shadow: { enabled: true, x: 0, y: 2, blur: 8, spread: 0, color: '#000000', alpha: 0.55 }
    },
    name: {
      show: true, text: '输入名字', surname: '输入', given: '名字', accent: '#e0505a',
      size: 75, color: '#ffffff', bg: '#fb7299', bgAlpha: 0, radius: 0
    },
    box: {
      widthPct: 84, heightPct: 26, valign: 'middle', bg: '#0b0d12', bgAlpha: 0.72, radius: 22,
      borderWidth: 2, borderColor: '#ffffff', borderAlpha: 0.14,
      padX: 44, padY: 30, opacity: 1, show: true
    },
    anchor: 'bottom-center', offsetX: 0, offsetY: 0,
    scale: 0.78,
    emotion: '平静',
    emotionRules: {
      endFirst: true,
      list: [
        { match: '。', emotion: '平静' },
        { match: '.', emotion: '平静' },
        { match: '…', emotion: '平静' },
        { match: '~', emotion: '微笑' },
        { match: '～', emotion: '微笑' },
        { match: '?', emotion: '疑惑' },
        { match: '？', emotion: '疑惑' },
        { match: '!', emotion: '惊讶' },
        { match: '！', emotion: '惊讶' }
      ]
    },
    portrait: {
      enabled: true, smartLock: false, lockAlign: 'center', side: 'left', z: -1, heightPct: 78, offsetX: 40, offsetY: 0,
      opacity: 1, fade: 220, mirror: false, hop: true
    },
    portrait2: {
      enabled: false, z: -2, heightPct: 78, offsetX: 40, offsetY: 0,
      opacity: 1, fade: 220, mirror: false, hop: true
    },
    stack: { enabled: true, max: 3, stepY: 80, stepX: 28, opacity: 0.30, duration: 320, tilt: 18, widthPct: 100, heightPct: 100, shrink: 6, fontPct: 100 },
    voice: { enabled: true, tone: 'soft', pitch: 220, timbre: 2600, volume: 0.22, every: 3, len: 90, mic: '', punct: 'rich', punctBang: true, punctEllipsis: true, tilde: true, zhOnly: true, fixRules: '', autoListen: false, autoSend: true, autoPause: 600, autoSens: 60, holdSeconds: 3 },
    historyCfg: {
      enabled: true, count: 3, anchor: 'top-left', offsetX: 40, offsetY: 40,
      widthPct: 40, maxHeightPct: 35, gap: 8, align: 'left',
      font: {
        family: 'Microsoft YaHei', size: 26, weight: 400, italic: false,
        color: '#e6ebf4', colorAlpha: 0.9, lineHeight: 1.5,
        stroke: { width: 0, color: '#000000', alpha: 1 }
      },
      box: {
        bg: '#0b0d12', bgAlpha: 0.55, radius: 14, padX: 18, padY: 12,
        borderWidth: 0, borderColor: '#ffffff', borderAlpha: 0.12, opacity: 1
      }
    }
  };

  var $ = function (id) { return document.getElementById(id); };
  var composer = $('composer');
  var state = null;
  var postTimer = null;
  var lastPostAt = 0;
  var lastSeq = -1;
  var lastVoiceToken = -1;
  var topmost = false;
  var bound = false;
  var lastSent = '';
  var overlayUrl = location.origin + '/overlay';
  var isSnap = new URLSearchParams(location.search).has('snap');

  /* ---------------- 小工具 ---------------- */

  function clone(obj) { return JSON.parse(JSON.stringify(obj)); }

  function getPath(obj, path) {
    return path.split('.').reduce(function (o, k) {
      return (o === null || o === undefined) ? undefined : o[k];
    }, obj);
  }

  function setPath(obj, path, value) {
    var keys = path.split('.');
    var node = obj;
    for (var i = 0; i < keys.length - 1; i++) {
      if (!node[keys[i]] || typeof node[keys[i]] !== 'object') node[keys[i]] = {};
      node = node[keys[i]];
    }
    node[keys[keys.length - 1]] = value;
  }

  function api(path, body) {
    return fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    }).then(function (res) {
      setOnline();
      return res;
    }).catch(function (err) {
      setOffline();
      throw err;
    });
  }

  function toast(msg) {
    var el = document.querySelector('.toast');
    if (!el) {
      el = document.createElement('div');
      el.className = 'toast';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(function () { el.classList.remove('show'); }, 1600);
  }

  function setOnline() { $('statusDot').classList.add('on'); }
  function setOffline() { $('statusDot').classList.remove('on'); }

  /* ---------------- 电子音 ---------------- */

  var audioCtx = null;

  function audio() {
    if (!audioCtx) {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      audioCtx = new Ctx();
    }
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }

  function blip(ctx, when, pitch, timbre, vol, len, tone) {
    var dur = Math.max(0.02, len);
    var f = pitch * (0.97 + Math.random() * 0.06);
    var peak = Math.max(0.0015, vol);
    var filt = ctx.createBiquadFilter();
    var master = ctx.createGain();
    var partials;

    if (tone === 'glass') {
      partials = [['sine', 1, 1], ['sine', 2.01, 0.3], ['sine', 3.03, 0.1]];
    } else if (tone === 'box') {
      partials = [['sine', 1, 1], ['triangle', 2.0, 0.18]];
    } else if (tone === 'drop') {
      partials = [['sine', 1, 1], ['sine', 2.0, 0.12]];
    } else if (tone === 'square') {
      partials = [['square', 1, 1]];
    } else {
      partials = [['triangle', 1, 1], ['sine', 2.0, 0.22]];
    }

    filt.type = (tone === 'glass') ? 'highpass' : 'lowpass';
    // 水晶音色的基频在低频，高通不能开太高，否则整串音会被滤没
    filt.frequency.setValueAtTime(
      (tone === 'glass') ? Math.max(120, f * 0.4) : Math.max(350, timbre),
      when
    );
    filt.Q.value = 0.6;

    master.gain.setValueAtTime(0.0001, when);
    master.gain.exponentialRampToValueAtTime(peak, when + 0.01);
    master.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    filt.connect(master);
    master.connect(ctx.destination);

    partials.forEach(function (pt) {
      var o = ctx.createOscillator();
      o.type = pt[0];
      var fr = f * pt[1];
      o.frequency.setValueAtTime(fr, when);
      if (tone === 'drop') {
        o.frequency.exponentialRampToValueAtTime(fr * 1.7, when + Math.min(0.04, dur * 0.5));
      } else if (tone === 'square') {
        o.frequency.exponentialRampToValueAtTime(Math.max(20, fr * 0.72), when + Math.min(0.05, dur * 0.6));
      } else {
        o.frequency.exponentialRampToValueAtTime(fr * 0.985, when + dur);
      }
      var g = ctx.createGain();
      g.gain.setValueAtTime(pt[2], when);
      o.connect(g);
      g.connect(filt);
      o.start(when);
      o.stop(when + dur + 0.03);
    });
  }

  function playVoice(text, force) {
    if (!state || !state.voice) return;
    if (!force && !state.voice.enabled) return;
    var v = state.voice;
    var chars = String(text || '').replace(/\s/g, '').length;
    if (!chars) return;
    var every = Math.max(1, Math.min(5, Math.round(Number(v.every) || 3)));
    var count = Math.min(60, Math.ceil(chars / every));
    var vol = Math.max(0, Math.min(1, Number(v.volume)));
    if (vol <= 0) return;
    var ctx = audio();
    if (!ctx) return;
    var pitch = Math.max(40, Number(v.pitch) || 220);
    var timbre = Number(v.timbre) || 2600;
    var len = Math.max(0.02, (Number(v.len) || 90) / 1000);
    var gap = Math.max(0.06, len * 0.8);
    var t0 = ctx.currentTime + 0.02;
    var tone = v.tone || 'soft';
    for (var i = 0; i < count; i++) {
      blip(ctx, t0 + i * gap, pitch, timbre, vol, len, tone);
    }
  }


  /* ---------------- 配置保存 / 加载 ---------------- */

  var CONFIG_KEYS = ['font', 'name', 'box', 'anchor', 'offsetX', 'offsetY', 'scale',
    'portrait', 'portrait2', 'portraitSet', 'stack', 'historyCfg', 'voice',
    'typing', 'fit', 'emotionRules', 'hotkey', 'showText'];

  function buildConfig() {
    var out = { _meta: { app: '台词上屏-魔女审判', version: 1, savedAt: new Date().toISOString() } };
    CONFIG_KEYS.forEach(function (k) {
      if (state && state[k] !== undefined) out[k] = clone(state[k]);
    });
    return out;
  }

  function applyConfig(cfg) {
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return false;
    var applied = 0;
    CONFIG_KEYS.forEach(function (k) {
      if (cfg[k] !== undefined) {
        state[k] = clone(cfg[k]);
        applied++;
      }
    });
    if (!applied) return false;
    syncUI();
    postState();
    return true;
  }

  var configNames = [];

  function refreshConfigList(selectName) {
    fetch('/api/configs').then(function (r) { return r.json(); }).then(function (list) {
      configNames = list || [];
      var sel = $('cfgSelect');
      if (!sel) return;
      sel.innerHTML = '';
      var o0 = document.createElement('option');
      o0.value = '';
      o0.textContent = '加载配置…';
      sel.appendChild(o0);
      (list || []).forEach(function (n) {
        var o = document.createElement('option');
        o.value = n;
        o.textContent = n;
        sel.appendChild(o);
      });
      sel.value = selectName || '';
    }).catch(function () {});
  }

  function saveConfig() {
    var d = new Date();
    var pad = function (n) { return (n < 10 ? '0' : '') + n; };
    var def = '配置-' + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes());
    var name = window.prompt('给这个配置起个名字（保存在程序目录的 configs 文件夹）', def);
    if (name === null) return;
    name = String(name).trim();
    if (!name) { toast('名称不能为空'); return; }
    if (configNames.indexOf(name) !== -1) {
      if (!window.confirm('已有同名配置「' + name + '」，要覆盖它吗？')) return;
    }
    fetch('/api/configs/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name, data: buildConfig() })
    }).then(function (r) { return r.json(); }).then(function (res) {
      if (res && res.ok) {
        toast('配置已保存：' + res.name);
        refreshConfigList(res.name);
      } else {
        toast((res && res.error) || '保存失败');
      }
    }).catch(function () { toast('保存失败：连不上服务'); });
  }

  function loadConfigByName(name) {
    if (!name) return;
    fetch('/api/configs/get?name=' + encodeURIComponent(name))
      .then(function (r) { return r.json(); })
      .then(function (cfg) {
        if (applyConfig(cfg)) toast('配置已加载：' + name);
        else toast('这个配置文件里没有可用的设置');
      })
      .catch(function () { toast('加载失败'); });
  }

  /* ---------------- 面板同步 ---------------- */

  function fmt(value, outEl) {
    if (outEl && outEl.dataset.fmt === 'pct') {
      return Math.round(Number(value) * 100) + '%';
    }
    var suffix = (outEl && outEl.dataset.suffix) || '';
    if (typeof value === 'number') {
      if (Number.isInteger(value)) return String(value) + suffix;
      return String(Math.round(value * 100) / 100) + suffix;
    }
    return String(value) + suffix;
  }

  function updateOut(path) {
    var value = getPath(state, path);
    document.querySelectorAll('output[data-for="' + path + '"]').forEach(function (o) {
      var v = o.dataset.invert ? (1 - Number(value)) : value;
      o.textContent = fmt(v, o);
    });
  }

  function syncUI() {
    document.querySelectorAll('[data-path]').forEach(function (el) {
      var value = getPath(state, el.dataset.path);
      if (value === undefined || value === null) return;
      if (el.type === 'checkbox') el.checked = !!value;
      else if (el.dataset.invert) el.value = 1 - Number(value);
      else el.value = value;
      updateOut(el.dataset.path);
    });
    setAnchorActive();
    updateFitUI();
    updateLockUI();
    renderHotkey();
    var ef = $('ruleEndFirst');
    if (ef && state.emotionRules) ef.checked = !!state.emotionRules.endFirst;
    renderRules(false);
  }

  var rulesSig = '';

  function renderRules(force) {
    var boxEl = $('ruleList');
    if (!boxEl || !state) return;
    var rules = (state.emotionRules && state.emotionRules.list) || [];
    var sig = JSON.stringify(rules);
    if (!force && sig === rulesSig) return;
    if (!force && boxEl.contains(document.activeElement)) return;
    rulesSig = sig;
    boxEl.innerHTML = '';

    rules.forEach(function (r, i) {
      var row = document.createElement('div');
      row.className = 'rule-row';

      var m = document.createElement('input');
      m.type = 'text';
      m.className = 'rule-match';
      m.placeholder = '字段，如 ！';
      m.value = r.match || '';
      m.addEventListener('input', function () {
        rules[i].match = m.value;
        rulesSig = JSON.stringify(rules);
        schedulePost();
      });

      var e = document.createElement('input');
      e.type = 'text';
      e.className = 'rule-emotion';
      e.placeholder = '表情';
      e.value = r.emotion || '';
      e.addEventListener('input', function () {
        rules[i].emotion = e.value;
        rulesSig = JSON.stringify(rules);
        schedulePost();
      });

      var wrap = document.createElement('div');
      wrap.className = 'rule-emotion-wrap';

      var caret = document.createElement('button');
      caret.type = 'button';
      caret.className = 'rule-caret';
      caret.textContent = '▾';
      caret.title = '选择表情';

      var menu = document.createElement('div');
      menu.className = 'rule-menu';
      menu.hidden = true;

      function fillMenu() {
        menu.innerHTML = '';
        var names = [];
        ['平静', '微笑', '疑惑', '惊讶'].forEach(function (name) {
          if (names.indexOf(name) < 0) names.push(name);
        });
        rules.forEach(function (rule) {
          var v = String(rule.emotion || '').trim();
          if (v && names.indexOf(v) < 0) names.push(v);
        });
        names.forEach(function (name) {
          var opt = document.createElement('button');
          opt.type = 'button';
          opt.textContent = name;
          opt.addEventListener('click', function () {
            e.value = name;
            rules[i].emotion = name;
            rulesSig = JSON.stringify(rules);
            menu.hidden = true;
            schedulePost();
          });
          menu.appendChild(opt);
        });
      }

      caret.addEventListener('click', function (ev) {
        ev.stopPropagation();
        if (!menu.hidden) {
          menu.hidden = true;
          return;
        }
        fillMenu();
        menu.hidden = false;
      });

      wrap.appendChild(e);
      wrap.appendChild(caret);
      wrap.appendChild(menu);

      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'rule-del';
      del.textContent = '×';
      del.title = '删除这条规则';
      del.addEventListener('click', function () {
        rules.splice(i, 1);
        rulesSig = '';
        renderRules(true);
        schedulePost();
      });

      row.appendChild(m);
      row.appendChild(wrap);
      row.appendChild(del);
      boxEl.appendChild(row);
    });
  }

  function updateLockUI() {
    var chk = document.querySelector('[data-path="portrait.smartLock"]');
    var row = document.getElementById('lockAlignRow');
    if (chk && row) row.hidden = !chk.checked;
  }

  function updateFitUI() {
    var on = !!(state.fit && state.fit.enabled);
    var input = document.querySelector('[data-path="font.size"]');
    var out = document.querySelector('output[data-for="font.size"]');
    if (input) input.disabled = on;
    if (out) out.textContent = on ? '自动' : fmt(state.font.size, out);
    var hint = document.getElementById('fitHint');
    if (hint && !on) hint.textContent = '开启后按对话框宽度自动计算字号';
  }

  function setAnchorActive() {
    document.querySelectorAll('.anchor-grid').forEach(function (grid) {
      var path = grid.dataset.path || 'anchor';
      grid.querySelectorAll('button').forEach(function (btn) {
        btn.classList.toggle('active', getPath(state, path) === btn.dataset.anchor);
      });
    });
  }

  /* ---------------- 提交 ---------------- */

  function schedulePost() {
    if (postTimer) clearTimeout(postTimer);
    postTimer = setTimeout(postState, 60);
  }

  function postState() {
    postTimer = null;
    if (!state) return;
    lastPostAt = Date.now();
    var payload = {};
    Object.keys(state).forEach(function (k) {
      if (k === 'seq' || k === 'replayToken' || k === 'finishToken' || k === 'history' || k === 'voiceToken') return;
      payload[k] = state[k];
    });
    api('/api/state', payload);
  }

  /* ---------------- 动作 ---------------- */

  function send() {
    var text = composer.value;
    if (!text.trim()) {
      clearBox();
      return;
    }
    state.text = text;
    state.visible = true;
    lastSent = text;
    updateRewrite();
    composer.value = '';
    updateCount();
    api('/api/send', { text: text });
  }

  function updateRewrite() {
    var btn = $('btnRewrite');
    if (btn) btn.disabled = !lastSent;
  }

  function rewriteLast() {
    if (!lastSent) return;
    composer.value = lastSent;
    updateCount();
    composer.focus();
    var n = composer.value.length;
    try { composer.setSelectionRange(n, n); } catch (e) {}
  }

  function clearBox() {
    state.text = '';
    state.visible = false;
    composer.value = '';
    updateCount();
    api('/api/clear');
    composer.focus();
  }

  /* ---------------- 绑定 ---------------- */

  function bindControls() {
    // 标题上的开关不要触发折叠
    document.querySelectorAll('summary .sum-toggle').forEach(function (el) {
      el.addEventListener('click', function (e) { e.stopPropagation(); });
    });

    document.querySelectorAll('[data-path]').forEach(function (el) {
      el.addEventListener('input', function () {
        var value;
        if (el.type === 'checkbox') value = el.checked;
        else if (el.type === 'range' || el.type === 'number') value = Number(el.value);
        else value = el.value;
        if (el.dataset.invert) value = 1 - value;

        var prev = getPath(state, el.dataset.path);
        setPath(state, el.dataset.path, value);
        updateOut(el.dataset.path);
        if (el.dataset.path === 'fit.enabled') updateFitUI();
        if (el.dataset.path === 'portrait.smartLock') updateLockUI();
        if (el.dataset.path === 'voice.autoListen') {
          if (el.checked) alStart(); else alStop();
        }
        if (el.dataset.path === 'voice.mic' && al.active) { alStop(); alStart(); }
        if (el.dataset.path === 'voice.autoSens') alShowThr();

        // 两个立绘不能选同一层级：撞了就互换
        if (el.dataset.path === 'portrait.z' || el.dataset.path === 'portrait2.z') {
          var otherPath = el.dataset.path === 'portrait.z' ? 'portrait2.z' : 'portrait.z';
          if (Number(getPath(state, otherPath)) === Number(value)) {
            setPath(state, otherPath, prev);
            document.querySelectorAll('[data-path="' + otherPath + '"]').forEach(function (o) {
              o.value = String(prev);
              updateOut(otherPath);
            });
          }
        }

        document.querySelectorAll('[data-path="' + el.dataset.path + '"]').forEach(function (other) {
          if (other !== el && other.type !== 'checkbox' && other.value !== el.value) {
            other.value = el.value;
          }
        });

        schedulePost();
      });
    });

    document.addEventListener('click', function () {
      document.querySelectorAll('.rule-menu').forEach(function (m) { m.hidden = true; });
    });

    var addRule = $('btnAddRule');
    if (addRule) {
      addRule.addEventListener('click', function () {
        if (!state.emotionRules) state.emotionRules = { endFirst: true, list: [] };
        if (!state.emotionRules.list) state.emotionRules.list = [];
        state.emotionRules.list.push({ match: '', emotion: '平静' });
        rulesSig = '';
        renderRules(true);
        schedulePost();
      });
    }

    var ef = $('ruleEndFirst');
    if (ef) {
      ef.addEventListener('change', function () {
        if (!state.emotionRules) state.emotionRules = { endFirst: true, list: [] };
        state.emotionRules.endFirst = ef.checked;
        schedulePost();
      });
    }

    document.querySelectorAll('.anchor-grid').forEach(function (grid) {
      var path = grid.dataset.path || 'anchor';
      grid.querySelectorAll('button').forEach(function (btn) {
        btn.addEventListener('click', function () {
          setPath(state, path, btn.dataset.anchor);
          setAnchorActive();
          schedulePost();
        });
      });
    });
  }

  function bindButtons() {
    $('btnSend').addEventListener('click', send);
    $('btnClear').addEventListener('click', clearBox);
    $('btnRewrite').addEventListener('click', rewriteLast);

    var bMic = $('btnMicRefresh');
    if (bMic) bMic.addEventListener('click', loadMics);

    var bVoice = $('btnVoice');
    if (bVoice) bVoice.addEventListener('click', function () { toggleVoice(false); });

    var vt = $('btnVoiceTest');
    if (vt) vt.addEventListener('click', function () { playVoice('试听一下电子音', true); });

    var bOpenP = $('btnOpenPortraits');
    if (bOpenP) bOpenP.addEventListener('click', function () {
      fetch('/api/open-portraits', { method: 'POST' }).then(function (r) { return r.json(); }).then(function (d) {
        if (!d || !d.ok) toast((d && d.error) || '打开失败');
      }).catch(function () { toast('打开失败：连不上服务'); });
    });

    var bSave = $('btnSaveCfg');
    if (bSave) bSave.addEventListener('click', saveConfig);
    var cfgSel = $('cfgSelect');
    if (cfgSel) {
      cfgSel.addEventListener('change', function () {
        var n = cfgSel.value;
        cfgSel.value = '';
        if (n) loadConfigByName(n);
      });
    }

    $('btnReplay').addEventListener('click', function () {
      api('/api/replay');
    });

    $('btnTopmost').addEventListener('click', function () {
      setTopmostUI(!topmost);
      api('/api/topmost', { on: topmost });
    });

    function showAddrModal() {
      var m = $('addrModal');
      var u = $('modalUrl');
      if (u) u.textContent = overlayUrl;
      if (m) m.hidden = false;
    }

    $('btnCopy').addEventListener('click', function () {
      var open = function () { showAddrModal(); };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(overlayUrl).then(open).catch(open);
      } else {
        open();
      }
    });

    var addrOk = $('addrOk');
    if (addrOk) addrOk.addEventListener('click', function () {
      var m = $('addrModal');
      if (m) m.hidden = true;
    });

    $('btnQuit').addEventListener('click', function () {
      if (!confirm('退出台词上屏？直播姬里的叠加层将停止更新（服务停止后画面保留最后一帧）。')) return;
      api('/api/shutdown').then(function () {
        document.body.innerHTML =
          '<div style="display:flex;align-items:center;justify-content:center;height:100vh;' +
          'color:#8b93a6;font:14px/1.6 \'Microsoft YaHei\',sans-serif">' +
          '服务已停止，可以关闭这个窗口了。</div>';
      }).catch(function () {
        document.body.innerHTML =
          '<div style="display:flex;align-items:center;justify-content:center;height:100vh;' +
          'color:#8b93a6;font:14px/1.6 \'Microsoft YaHei\',sans-serif">服务已停止。</div>';
      });
    });

    $('btnReset').addEventListener('click', function () {
      // 默认值来自服务端的 defaults.json（字体和主播名不在里面，所以会保留）
      fetch('/api/defaults')
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (d && typeof d === 'object') {
            Object.keys(d).forEach(function (k) {
              if (k === 'emotionRules') return;   // 表情规则不跟着恢复默认
              state[k] = clone(d[k]);
            });
          }
          syncUI();
          postState();
          toast('已恢复默认设置');
        })
        .catch(function () { toast('恢复失败：连不上服务'); });
    });
  }

  function setTopmostUI(on) {
    topmost = on;
    var btn = $('btnTopmost');
    btn.classList.toggle('on', on);
    btn.textContent = on ? '已置顶' : '置顶';
  }

  /* ---------------- 系统字体 ---------------- */

  var FONT_KEY = 'bili.fonts.v1';
  var fontCache = [];

  function loadFontCache() {
    try {
      var raw = JSON.parse(localStorage.getItem(FONT_KEY) || '[]');
      fontCache = Array.isArray(raw) ? raw : [];
    } catch (e) {
      fontCache = [];
    }
  }

  function saveFontCache() {
    try { localStorage.setItem(FONT_KEY, JSON.stringify(fontCache)); } catch (e) {}
  }

  function sortFonts(list) {
    try {
      return list.sort(function (a, b) { return a.localeCompare(b, 'zh-Hans-CN'); });
    } catch (e) {
      return list.sort();
    }
  }

  function fontsFromBrowser() {
    if (typeof window.queryLocalFonts !== 'function') {
      return Promise.reject(new Error('unsupported'));
    }
    return window.queryLocalFonts().then(function (faces) {
      var seen = {};
      (faces || []).forEach(function (f) {
        if (f && f.family) seen[f.family] = 1;
      });
      var list = Object.keys(seen);
      if (!list.length) throw new Error('empty');
      return list;
    });
  }

  function fontsFromServer() {
    return fetch('/fonts.json', { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('http ' + r.status);
      return r.json();
    });
  }

  function ensureFonts(force) {
    if (fontCache.length && !force) return Promise.resolve(fontCache);
    return fontsFromBrowser()
      .catch(function () { return fontsFromServer(); })
      .then(function (list) {
        fontCache = sortFonts(list);
        saveFontCache();
        return fontCache;
      })
      .catch(function () { return fontCache; });
  }

  var fontTarget = null;

  function renderFontList(query) {
    var box = $('fontList');
    var current = fontTarget ? fontTarget.value : '';
    var q = String(query || '').trim().toLowerCase();
    var list = fontCache.filter(function (n) {
      return !q || n.toLowerCase().indexOf(q) >= 0;
    });

    box.innerHTML = '';
    if (!list.length) {
      var empty = document.createElement('div');
      empty.className = 'font-empty';
      empty.textContent = fontCache.length ? '没有匹配的字体' : '还没有读取到字体';
      box.appendChild(empty);
      return;
    }

    var frag = document.createDocumentFragment();
    list.forEach(function (name) {
      var item = document.createElement('button');
      item.type = 'button';
      item.className = 'font-item' + (name === current ? ' active' : '');
      item.dataset.family = name;

      var nm = document.createElement('span');
      nm.className = 'nm';
      nm.textContent = name;
      nm.style.fontFamily = '"' + String(name).replace(/"/g, '') + '"';

      var tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = name === current ? '当前' : '';

      item.appendChild(nm);
      item.appendChild(tag);
      frag.appendChild(item);
    });
    box.appendChild(frag);
  }

  function openFontPicker(target) {
    fontTarget = target || null;
    var modal = $('fontModal');
    modal.hidden = false;
    $('fontSearch').value = '';
    $('fontMeta').textContent = '正在读取系统字体…';
    renderFontList('');
    ensureFonts(false).then(function (list) {
      $('fontMeta').textContent = list.length
        ? '共 ' + list.length + ' 个字体 · 点一下即可应用，输入可筛选'
        : '没有读取到字体，可以直接手动输入字体名';
      renderFontList($('fontSearch').value);
    });
    $('fontSearch').focus();
  }

  function closeFontPicker() {
    $('fontModal').hidden = true;
  }

  function bindFontPicker() {
    $('fontPick').addEventListener('click', function () {
      openFontPicker(document.querySelector('[data-path="font.family"]'));
    });
    $('historyFontPick').addEventListener('click', function () {
      openFontPicker(document.querySelector('[data-path="historyCfg.font.family"]'));
    });
    $('fontClose').addEventListener('click', closeFontPicker);
    $('fontModal').addEventListener('click', function (e) {
      if (e.target === $('fontModal')) closeFontPicker();
    });
    $('fontSearch').addEventListener('input', function () {
      renderFontList(this.value);
    });
    $('fontReload').addEventListener('click', function () {
      $('fontMeta').textContent = '正在重新读取…';
      ensureFonts(true).then(function (list) {
        $('fontMeta').textContent = '共 ' + list.length + ' 个字体 · 点一下即可应用，输入可筛选';
        renderFontList($('fontSearch').value);
      });
    });
    $('fontList').addEventListener('click', function (e) {
      var item = e.target.closest ? e.target.closest('.font-item') : null;
      if (!item || !fontTarget) return;
      var name = item.dataset.family;
      fontTarget.value = name;
      setPath(state, fontTarget.dataset.path, name);
      closeFontPicker();
      schedulePost();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !$('fontModal').hidden) closeFontPicker();
    });
  }

  /* ---------------- 全局快捷键 ---------------- */

  var VK_MAP = (function () {
    var m = {};
    for (var i = 0; i < 26; i++) m['Key' + String.fromCharCode(65 + i)] = 65 + i;
    for (var d = 0; d < 10; d++) {
      m['Digit' + d] = 48 + d;
      m['Numpad' + d] = 96 + d;
    }
    for (var f = 1; f <= 24; f++) m['F' + f] = 111 + f;
    var extra = {
      Space: 32, Enter: 13, Tab: 9, Backspace: 8,
      ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39,
      Home: 36, End: 35, PageUp: 33, PageDown: 34, Insert: 45, Delete: 46,
      Backquote: 192, Minus: 189, Equal: 187,
      BracketLeft: 219, BracketRight: 221, Backslash: 220,
      Semicolon: 186, Quote: 222, Comma: 188, Period: 190, Slash: 191,
      NumpadAdd: 107, NumpadSubtract: 109, NumpadMultiply: 106, NumpadDivide: 111
    };
    Object.keys(extra).forEach(function (k) { m[k] = extra[k]; });
    return m;
  })();

  var KEY_NAME = {
    Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']',
    Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
    Space: 'Space', Enter: 'Enter', Tab: 'Tab'
  };

  var recording = null;   // 'hotkey' | 'voiceHotkey' | null

  function keyName(e) {
    if (KEY_NAME[e.code]) return KEY_NAME[e.code];
    if (/^Key[A-Z]$/.test(e.code)) return e.code.slice(3);
    if (/^Digit[0-9]$/.test(e.code)) return e.code.slice(5);
    if (/^Numpad[0-9]$/.test(e.code)) return 'Num' + e.code.slice(6);
    if (/^F\d{1,2}$/.test(e.code)) return e.code;
    return e.key && e.key.length === 1 ? e.key.toUpperCase() : e.key;
  }

  function hkTargets() {
    return [
      { key: 'hotkey', btn: 'hotkeyBtn', err: 'hotkeyError' },
      { key: 'voiceHotkey', btn: 'voiceHotkeyBtn', err: 'voiceHotkeyError' }
    ];
  }

  function renderHotkey() {
    if (!state) return;
    hkTargets().forEach(function (t) {
      var btn = $(t.btn);
      if (!btn) return;
      var hk = state[t.key] || {};
      if (recording !== t.key) btn.classList.remove('recording');
      btn.textContent = hk.label || '未设置';
      var err = $(t.err);
      if (err) {
        if (hk.error) {
          err.hidden = false;
          err.textContent = hk.error;
        } else {
          err.hidden = true;
        }
      }
    });
  }

  function stopRecord() {
    if (!recording) return;
    var target = recording;
    recording = null;
    document.removeEventListener('keydown', onHotkeyKey, true);
    renderHotkey();
    api('/api/capture', { on: false, target: target });
  }

  function onHotkeyKey(e) {
    e.preventDefault();
    e.stopPropagation();

    if (e.key === 'Escape' && !e.ctrlKey && !e.altKey) {
      stopRecord();
      return;
    }

    var target = recording || 'hotkey';
    var vk = VK_MAP[e.code];
    if (!vk) return;

    var mods = (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.shiftKey ? 4 : 0) | (e.metaKey ? 8 : 0);
    var isFn = /^F\d{1,2}$/.test(e.code);
    if (!(mods & (1 | 2 | 8)) && !isFn) {
      var err = $(target === 'voiceHotkey' ? 'voiceHotkeyError' : 'hotkeyError');
      err.hidden = false;
      err.textContent = '需要含 Ctrl / Alt / Win，或直接用 F1–F12';
      return;
    }

    var parts = [];
    if (mods & 2) parts.push('Ctrl');
    if (mods & 1) parts.push('Alt');
    if (mods & 4) parts.push('Shift');
    if (mods & 8) parts.push('Win');
    parts.push(keyName(e));
    var label = parts.join('+');

    state[target] = {
      enabled: true, kind: 'key', mods: mods, vk: vk, button: 0,
      label: label, capturing: false, error: ''
    };
    hotkeyGuardUntil = Date.now() + 1200;
    recording = null;
    document.removeEventListener('keydown', onHotkeyKey, true);
    renderHotkey();
    // 先把新快捷键提交上去，再关掉“采集鼠标侧键”，否则服务端回推的旧值会把新键覆盖掉
    postState();
    api('/api/capture', { on: false, target: target });
    toast((target === 'voiceHotkey' ? '语音快捷键已设为 ' : '快捷键已设为 ') + label);
  }

  function startRecord(target) {
    target = target || 'hotkey';
    if (recording === target) { stopRecord(); return; }
    if (recording) api('/api/capture', { on: false, target: recording });
    recording = target;
    var btn = $(target === 'voiceHotkey' ? 'voiceHotkeyBtn' : 'hotkeyBtn');
    if (btn) {
      btn.classList.add('recording');
      btn.textContent = '按下组合键或鼠标侧键…';
    }
    var err = $(target === 'voiceHotkey' ? 'voiceHotkeyError' : 'hotkeyError');
    if (err) err.hidden = true;
    document.addEventListener('keydown', onHotkeyKey, true);
    api('/api/capture', { on: true, target: target });
  }

  var hotkeyGuardUntil = 0;

  function bindHotkey() {
    var b1 = $('hotkeyBtn');
    if (b1) b1.addEventListener('click', function () { startRecord('hotkey'); });
    var b2 = $('voiceHotkeyBtn');
    if (b2) b2.addEventListener('click', function () { startRecord('voiceHotkey'); });
  }

  /* ---------------- 输入框 ---------------- */

  function updateCount() {
    $('charCount').textContent = composer.value.length + ' 字';
  }




  /* ---------------- 自动监听（连续识别） ---------------- */

  var al = { active: false, stream: null, ctx: null, src: null, proc: null,
             calib: [], calibrating: false, noise: 0.008, pre: [], chunks: [],
             speech: false, silence: 0, speechMs: 0 };

  function alRms(buf) {
    var s = 0;
    for (var i = 0; i < buf.length; i++) s += buf[i] * buf[i];
    return Math.sqrt(s / buf.length);
  }

  function alMeter(rms) {
    var el = $('alMeterFill');
    if (el) el.style.width = Math.round(Math.max(0, Math.min(1, rms * 7)) * 100) + '%';
  }

  function alStatus(t) {
    var el = $('alStatus');
    if (el) el.textContent = t;
  }

  function alStop() {
    if (!al.active && !al.stream) return;
    al.active = false;
    try { if (al.proc) al.proc.disconnect(); } catch (e) {}
    try { if (al.src) al.src.disconnect(); } catch (e) {}
    try { if (al.stream) al.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
    try { if (al.ctx) al.ctx.close(); } catch (e) {}
    al.stream = null; al.ctx = null; al.proc = null; al.src = null;
    al.speech = false; al.chunks = []; al.pre = []; al.calibrating = false;
    alMeter(0);
    alStatus('自动监听：未开启');
    alShowThr();
  }

  async function alStart() {
    if (al.active) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { toast('这个浏览器不支持录音'); return; }
    var mic = (state && state.voice && state.voice.mic) || '';
    var audioC = { channelCount: 1, echoCancellation: true, noiseSuppression: true };
    if (mic) audioC.deviceId = { exact: mic };
    var st;
    try {
      st = await navigator.mediaDevices.getUserMedia({ audio: audioC });
    } catch (e) {
      if (mic) {
        try { st = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } }); }
        catch (e2) { toast('打不开麦克风：' + ((e2 && e2.message) || e2)); return; }
      } else {
        toast('打不开麦克风：' + ((e && e.message) || e));
        return;
      }
    }
    loadMics();
    var Ctx = window.AudioContext || window.webkitAudioContext;
    var ctx = new Ctx({ sampleRate: 16000 });
    if (ctx.state === 'suspended') { try { await ctx.resume(); } catch (e) {} }
    var src = ctx.createMediaStreamSource(st);
    var proc = ctx.createScriptProcessor(2048, 1, 1);
    al = { active: true, stream: st, ctx: ctx, src: src, proc: proc,
           calib: [], calibrating: true, noise: 0.008, pre: [], chunks: [],
           speech: false, silence: 0, speechMs: 0 };
    proc.onaudioprocess = function (e) { alProcess(e); };
    src.connect(proc);
    proc.connect(ctx.destination);
    alStatus('自动监听：校准底噪…');
    alShowThr();
  }

  function alThreshold() {
    var v = (state && state.voice) || {};
    var raw = v.autoSens === undefined ? 60 : Number(v.autoSens);
    var sens = Math.max(0, Math.min(100, raw));
    // 0 = 最不灵敏（高出底噪 30dB 才触发），60（默认）= 约 14dB，100 = 最灵敏（3dB）
    var marginDb = 3 + (100 - sens) * 0.27;
    var factor = Math.pow(10, marginDb / 20);
    // 灵敏度越低，需要持续更久才算开始说话（防键盘、咳嗽这类短促声）
    var onsetMs = 100 + (100 - sens) * 1.6;
    return { thr: Math.max(0.0015, al.noise) * factor, factor: factor,
             sens: sens, onsetMs: onsetMs };
  }

  function alShowThr() {
    var el = $('alThr');
    if (!el) return;
    if (!al.active || al.calibrating) { el.textContent = '当前阈值：—'; return; }
    var t = alThreshold();
    el.textContent = '当前阈值：' + (20 * Math.log10(t.thr)).toFixed(1) + ' dBFS（灵敏度 ' + Math.round(t.sens) + '）';
  }

  function alProcess(e) {
    if (!al.active) return;
    var buf = e.inputBuffer.getChannelData(0);
    var rms = alRms(buf);
    alMeter(rms);
    var frameMs = Math.round(2048 / (al.ctx ? al.ctx.sampleRate : 16000) * 1000);
    var v = (state && state.voice) || {};
    var pauseMs = Math.max(300, Number(v.autoPause) || 600);
    var sens = v.autoSens === undefined ? 60 : Number(v.autoSens);
    var copy = new Float32Array(buf.length);
    copy.set(buf);
    if (al.calibrating) {
      al.calib.push(rms);
      if (al.calib.length >= 5) {
        var sorted = al.calib.slice().sort(function (a, b) { return a - b; });
        al.noise = sorted[Math.floor(sorted.length / 2)] || 0;
        al.calibrating = false;
        alStatus('自动监听：监听中…');
        alShowThr();
      }
      return;
    }
    var tc = alThreshold();
    var thr = tc.thr;
    if (!al.speech) {
      al.pre.push(copy);
      if (al.pre.length > 12) al.pre.shift();
      // 不讲话时慢慢跟随环境底噪（上来慢、下去快，避免被一声咳嗽抬高）
      if (rms < thr) {
        al.noise = al.noise * 0.992 + rms * 0.008;
        if (rms < al.noise) al.noise = al.noise * 0.98 + rms * 0.02;
      }
      // 要连续超过阈值一小段时间才认为开始说话，短促的键盘声/咳嗽不算
      if (rms > thr) {
        al.overMs = (al.overMs || 0) + frameMs;
      } else {
        al.overMs = 0;
      }
      if (al.overMs >= tc.onsetMs) {
        al.speech = true;
        al.overMs = 0;
        al.silence = 0;
        al.speechMs = 0;
        al.chunks = al.pre.slice();
        al.pre = [];
        alStatus('自动监听：正在说话…');
      }
      return;
    }
    al.chunks.push(copy);
    al.speechMs += frameMs;
    if (rms < thr * 0.7) al.silence += frameMs; else al.silence = 0;
    if (al.silence >= pauseMs || al.speechMs >= 15000) alFinish();
  }

  function alFinish() {
    if (!al.speech) return;
    al.speech = false;
    var speechMs = al.speechMs || 0;
    var chunks = al.chunks; al.chunks = []; al.silence = 0; al.speechMs = 0; al.overMs = 0;
    var sr = al.ctx ? al.ctx.sampleRate : 16000;
    var samples = mergeFloat(chunks);
    // 真正说出来的时间太短（咳嗽、碰桌子）就不送识别
    if (speechMs < 200 || samples.length < sr * 0.2) { alStatus('自动监听：监听中…'); return; }
    var wav = encodeWav16(samples, sr);
    alStatus('自动监听：识别中…');
    api('/api/asr', { audio: bufToB64(wav) }).then(function (res) {
      return res.json().then(
        function (d) { return { httpOk: res.ok, d: d || {} }; },
        function () { return { httpOk: false, d: {} }; });
    }).then(function (r) {
      var d = r.d || {};
      var text = String(d.text || '').trim();
      if (r.httpOk && d.ok && text) {
        var v = (state && state.voice) || {};
        if (v.autoSend === false) {
          var secs = Number(v.holdSeconds) || 3;
          api('/api/quick-show', { text: text, seconds: secs });
          toast('识别结果已放进快捷输入条，' + secs + ' 秒后自动发送');
        } else {
          composer.value = text;
          updateCount();
          send();
          toast('自动发送：' + text.slice(0, 24));
        }
      }
      if (al.active) alStatus('自动监听：监听中…');
    }).catch(function () {
      if (al.active) alStatus('自动监听：监听中…');
    });
  }

  /* ---------------- 麦克风列表 ---------------- */

  function loadMics() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    navigator.mediaDevices.enumerateDevices().then(function (list) {
      var mics = list.filter(function (d) { return d.kind === 'audioinput'; });
      var sel = $('micSel');
      if (!sel) return;
      var cur = (state && state.voice && state.voice.mic) || '';
      sel.innerHTML = '';
      var o0 = document.createElement('option');
      o0.value = '';
      o0.textContent = '系统默认';
      sel.appendChild(o0);
      mics.forEach(function (d, i) {
        var o = document.createElement('option');
        o.value = d.deviceId;
        o.textContent = d.label || ('麦克风 ' + (i + 1));
        sel.appendChild(o);
      });
      sel.value = cur;
    }).catch(function () {});
  }

  /* ---------------- 语音转文字 ---------------- */

  var vr = { ctx: null, stream: null, proc: null, src: null, chunks: [], active: false };

  function voiceBtnUi(on) {
    var b = $('btnVoice');
    if (!b) return;
    b.classList.toggle('on', on);
    b.textContent = on ? '● 录音中…' : '🎤 语音';
  }

  function mergeFloat(chunks) {
    var n = 0;
    chunks.forEach(function (c) { n += c.length; });
    var out = new Float32Array(n);
    var off = 0;
    chunks.forEach(function (c) { out.set(c, off); off += c.length; });
    return out;
  }

  function encodeWav16(samples, sr) {
    var buf = new ArrayBuffer(44 + samples.length * 2);
    var v = new DataView(buf);
    function ws(o, s) { for (var i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); }
    ws(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); ws(8, 'WAVE');
    ws(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    ws(36, 'data'); v.setUint32(40, samples.length * 2, true);
    var o = 44;
    for (var i = 0; i < samples.length; i++, o += 2) {
      var s = Math.max(-1, Math.min(1, samples[i]));
      v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
    }
    return buf;
  }

  function bufToB64(ab) {
    var bytes = new Uint8Array(ab), s = '';
    for (var i = 0; i < bytes.length; i += 0x8000) {
      s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(s);
  }

  function stopVoice() {
    if (!vr.active) return;
    vr.active = false;
    var mode = vr.mode || '';
    var chunks = vr.chunks.slice();
    var sr = vr.ctx ? vr.ctx.sampleRate : 16000;
    try { vr.proc.disconnect(); } catch (e) {}
    try { vr.src.disconnect(); } catch (e) {}
    try { vr.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
    try { vr.ctx.close(); } catch (e) {}
    voiceBtnUi(false);
    var samples = mergeFloat(chunks);
    if (samples.length < 1600) { toast('说话时间太短'); return; }
    var wav = encodeWav16(samples, sr);
    api('/api/voice-state', { recording: false });
    toast('识别中…');
    api('/api/asr', { audio: bufToB64(wav), quickbar: mode === 'quickbar' }).then(function (res) {
      return res.json().then(
        function (d) { return { httpOk: res.ok, d: d || {} }; },
        function () { return { httpOk: false, d: {} }; }
      );
    }).then(function (r) {
      var d = r.d || {};
      if (r.httpOk && d.ok) {
        var text = String(d.text || '').trim();
        if (!text) { toast('没听清，再说一次'); return; }
        if (mode === 'quickbar') {
          // 文字已经放进快捷输入条，再按一下语音快捷键就发送并关闭
          toast('已识别，再按一下语音快捷键发送');
        } else {
          composer.value = (composer.value || '') + text;
          updateCount();
          composer.focus();
          toast('已识别：' + text.slice(0, 24));
        }
      } else {
        toast('识别失败：' + (d.error || '未知错误'));
      }
    }).catch(function () { toast('识别失败：连不上服务'); });
  }

  async function toggleVoice(mode) {
    if (state && state.voice && state.voice.autoListen) {
      toast('自动监听已开启，请先关掉自动监听');
      return;
    }
    if (vr.starting) return;           // 正在打开麦克风时忽略连按
    if (vr.active) { stopVoice(); return; }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { toast('这个浏览器不支持录音'); return; }
    var mic = (state && state.voice && state.voice.mic) || '';
    var audioC = { channelCount: 1, echoCancellation: true, noiseSuppression: true };
    if (mic) audioC.deviceId = { exact: mic };
    vr.starting = true;
    var st;
    try {
      st = await navigator.mediaDevices.getUserMedia({ audio: audioC });
    } catch (e) {
      if (mic) {
        // 设备可能被拔掉了，退回系统默认再试一次
        try { st = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } }); }
        catch (e2) { vr.starting = false; toast('打不开麦克风：' + ((e2 && e2.message) || e2)); return; }
      } else {
        vr.starting = false;
        toast('打不开麦克风：' + ((e && e.message) || e));
        return;
      }
    }
    if (!st) { vr.starting = false; return; }
    loadMics();
    var Ctx = window.AudioContext || window.webkitAudioContext;
    var ctx = new Ctx({ sampleRate: 16000 });
    if (ctx.state === 'suspended') { try { await ctx.resume(); } catch (e) {} }
    var src = ctx.createMediaStreamSource(st);
    var proc = ctx.createScriptProcessor(4096, 1, 1);
    var chunks = [];
    proc.onaudioprocess = function (e) { chunks.push(new Float32Array(e.inputBuffer.getChannelData(0))); };
    src.connect(proc);
    proc.connect(ctx.destination);
    vr = { ctx: ctx, stream: st, proc: proc, src: src, chunks: chunks, active: true, mode: mode || '', starting: false };
    api('/api/voice-state', { recording: true });
    voiceBtnUi(true);
    toast('开始说话，再点一次结束');
    // 最长录 60 秒，防止忘关
    setTimeout(function () { if (vr.active && vr.proc === proc) stopVoice(); }, 60000);
  }

  function bindComposer() {
    composer.addEventListener('input', updateCount);

    composer.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' || e.shiftKey) return;
      if (e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      send();
    });
  }

  /* ---------------- 预览缩放 ---------------- */

  function fitPreview() {
    var wrap = $('previewWrap');
    var frame = $('preview');
    var scale = wrap.clientWidth / 1920;
    frame.style.transform = 'scale(' + scale + ')';
  }

  /* ---------------- 启动 ---------------- */

  function loadPortraitSets() {
    fetch('/api/portrait-sets').then(function (r) { return r.json(); }).then(function (list) {
      var sel = $('portraitSetSel');
      if (!sel) return;
      var cur = (state && state.portraitSet) || '';
      sel.innerHTML = '';
      var o0 = document.createElement('option');
      o0.value = '';
      o0.textContent = '默认（不按角色）';
      sel.appendChild(o0);
      (list || []).forEach(function (n) {
        var o = document.createElement('option');
        o.value = n;
        o.textContent = n;
        sel.appendChild(o);
      });
      sel.value = cur;
    }).catch(function () {});
  }

  function boot() {
    $('overlayUrl').textContent = overlayUrl;
    syncUI();
    loadPortraitSets();
    refreshConfigList();
    loadMics();
    api('/api/voice-state', { reset: true });
    setTimeout(function () { if (state && state.voice && state.voice.autoListen) alStart(); else alShowThr(); }, 400);
    lastSent = state.text || '';
    updateRewrite();
    setTopmostUI(!!state.topmost);
    if (isSnap) {
      $('preview').src = '/overlay?preview=1&snap=1';
    }
    if (!bound) {
      bindControls();
      bindButtons();
      bindComposer();
      bindFontPicker();
      bindHotkey();
      bound = true;
    }
    updateCount();
    fitPreview();
    if (window.ResizeObserver) {
      new ResizeObserver(fitPreview).observe($('previewWrap'));
    }
    window.addEventListener('resize', fitPreview);

    if (!isSnap) {
      var es = new EventSource('/api/events');
      es.onopen = setOnline;
      es.onerror = setOffline;
      es.onmessage = function (ev) {
        setOnline();
        try {
          var d = JSON.parse(ev.data);
          if (d.text && d.text !== lastSent) {
            lastSent = d.text;
            updateRewrite();
          }
          if (state) {
            if (typeof d.text === 'string') state.text = d.text;
            if (typeof d.visible === 'boolean') state.visible = d.visible;
            if (typeof d.emotion === 'string') state.emotion = d.emotion;
          }
          if (typeof d.seq === 'number') {
            if (lastSeq < 0) {
              lastSeq = d.seq;
            } else if (d.seq !== lastSeq) {
              lastSeq = d.seq;
              if (d.text) playVoice(d.text);
            }
          }
          if (state) {
            ['hotkey', 'voiceHotkey'].forEach(function (hkKey) {
              var incoming = d[hkKey];
              if (!incoming) return;
              var local = state[hkKey] || {};
              var hkDiff = incoming.label !== local.label || incoming.kind !== local.kind;
              // 刚在本地改了键：短时间内忽略服务端回推的鼠标侧键旧值（关采集时的广播可能乱序）
              var staleMouse = hkDiff && !recording && incoming.kind === 'mouse' && Date.now() < hotkeyGuardUntil;
              if (hkDiff && !staleMouse) {
                state[hkKey] = incoming;
                if (recording === hkKey) {
                  recording = null;
                  document.removeEventListener('keydown', onHotkeyKey, true);
                }
                renderHotkey();
                toast((hkKey === 'voiceHotkey' ? '语音快捷键已设为 ' : '快捷键已设为 ') + (incoming.label || ''));
              } else if ((incoming.error || '') !== (local.error || '')) {
                state[hkKey].error = incoming.error || '';
                renderHotkey();
              }
            });
          }
          if (typeof d.voiceToken === 'number') {
            if (lastVoiceToken < 0) {
              lastVoiceToken = d.voiceToken;
            } else if (d.voiceToken !== lastVoiceToken) {
              lastVoiceToken = d.voiceToken;
              toggleVoice('quickbar');
            }
          }
          if (state && typeof d.offsetX === 'number' && Date.now() - lastPostAt > 400) {
            // 预览里拖动三个主体时，把坐标同步回面板
            state.offsetX = d.offsetX;
            state.offsetY = d.offsetY;
            if (d.historyCfg) {
              state.historyCfg.offsetX = d.historyCfg.offsetX;
              state.historyCfg.offsetY = d.historyCfg.offsetY;
            }
            if (d.portrait) {
              state.portrait.offsetX = d.portrait.offsetX;
              state.portrait.offsetY = d.portrait.offsetY;
            }
            if (d.portrait2 && state.portrait2) {
              state.portrait2.offsetX = d.portrait2.offsetX;
              state.portrait2.offsetY = d.portrait2.offsetY;
            }
            if (!(document.activeElement && document.activeElement.type === 'range')) {
              syncUI();
            }
          }
        } catch (e) {}
      };
    }
  }

  window.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || d.type !== 'bili-fit') return;
    var hint = document.getElementById('fitHint');
    if (hint) hint.textContent = '自动字号：' + d.size + 'px（每行 ' + d.chars + ' 字）';
  });

  loadFontCache();

  fetch('/api/state')
    .then(function (r) { return r.json(); })
    .then(function (data) {
      state = data;
      lastSeq = typeof data.seq === 'number' ? data.seq : -1;
      boot();
      setOnline();
    })
    .catch(function () {
      state = Object.assign({ text: '', visible: false, topmost: false }, clone(DEFAULTS));
      boot();
      setOffline();
    });
})();
