/* 叠加层渲染 + 逐字动画
 * 直播姬的浏览器源里跑一份，控制台的预览 iframe 里也跑一份，
 * 两边都通过 SSE 拿同一份状态，所以预览就是所见即所得。
 */
(function () {
  'use strict';

  var params = new URLSearchParams(location.search);
  var isPreview = params.has('preview');
  var isSnap = params.has('snap');   // 截图/离线预览：不连 SSE，只拉一次状态

  var stage = document.getElementById('stage');
  var box = document.getElementById('box');
  var clip = document.getElementById('clip');
  var nameEl = document.getElementById('name');
  var line = document.getElementById('line');
  var hStage = document.getElementById('historyStage');
  var hPanel = document.getElementById('history');
  var world = document.getElementById('world');

  var uiScale = 1;

  function applyScale(s) {
    s = Number(s);
    if (!(s > 0.2 && s <= 1.5)) s = 1;
    uiScale = s;
    world.style.transform = 'scale(' + s + ')';
  }

  // 世界层被 scale 过，getBoundingClientRect 拿到的是屏幕坐标，这里换回布局坐标
  function worldLeft(x) {
    return window.innerWidth / 2 + (x - window.innerWidth / 2) / uiScale;
  }

  function worldTop(y) {
    return window.innerHeight + (y - window.innerHeight) / uiScale;
  }

  var PUNCT = new Set('。，、！？；：…—,.!?;:~～'.split(''));

  var ALIGN = {
    'top-left': ['flex-start', 'flex-start'],
    'top-center': ['flex-start', 'center'],
    'top-right': ['flex-start', 'flex-end'],
    'middle-left': ['center', 'flex-start'],
    'middle-center': ['center', 'center'],
    'middle-right': ['center', 'flex-end'],
    'bottom-left': ['flex-end', 'flex-start'],
    'bottom-center': ['flex-end', 'center'],
    'bottom-right': ['flex-end', 'flex-end']
  };

  var state = null;
  var spans = [];

  /* ---------------- 颜色 ---------------- */

  function hexToRgb(hex) {
    var h = String(hex || '#000000').replace('#', '').trim();
    if (h.length === 3) {
      h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    }
    h = (h + '000000').slice(0, 6);
    return {
      r: parseInt(h.slice(0, 2), 16) || 0,
      g: parseInt(h.slice(2, 4), 16) || 0,
      b: parseInt(h.slice(4, 6), 16) || 0
    };
  }

  function rgba(hex, alpha) {
    var c = hexToRgb(hex);
    var a = alpha === undefined || alpha === null ? 1 : Number(alpha);
    if (isNaN(a)) a = 1;
    return 'rgba(' + c.r + ',' + c.g + ',' + c.b + ',' + Math.max(0, Math.min(1, a)) + ')';
  }

  function fontStack(family) {
    var list = [family, 'Microsoft YaHei', 'PingFang SC', 'Noto Sans SC', 'sans-serif'];
    return list
      .filter(function (x) { return x && String(x).trim(); })
      .map(function (x) {
        x = String(x).replace(/^["']|["']$/g, '');
        return /\s/.test(x) ? '"' + x + '"' : x;
      })
      .join(', ');
  }

  /* ---------------- 按每行字数自动算字号 ---------------- */

  var measureCanvas = document.createElement('canvas');
  var measureCtx = measureCanvas.getContext('2d');

  function fitFontSize(s, chars) {
    var pad = Number(s.box.padX) || 0;
    var avail = box.clientWidth - pad * 2 - 2;   // 留 2px 余量
    if (!(avail > 40)) return Number(s.font.size) || 38;

    measureCtx.font = (s.font.italic ? 'italic ' : '') +
      (s.font.weight || 400) + ' 100px ' + fontStack(s.font.family);

    // 用「国」字做最宽情况的测量：40 个汉字放得下，其它字符一定放得下
    var w100 = measureCtx.measureText('国'.repeat(chars)).width;
    if (!w100) return Number(s.font.size) || 38;

    var spacing = Number(s.font.letterSpacing) || 0;
    var size = ((avail - chars * spacing) * 100) / w100;
    size = Math.max(8, Math.min(400, Math.floor(size)));
    return size;
  }

  /* ---------------- 样式 ---------------- */


  // 文字超出对话框高度时改为顶部对齐，避免上下都被裁掉、看起来整体偏上
  function fixVerticalAlign(s) {
    var v = s.box.valign || 'middle';
    var vj = { top: 'flex-start', middle: 'center', bottom: 'flex-end' }[v] || 'center';
    clip.style.justifyContent = vj;
    // 只有「中」在文字超高时会上下都裁掉，自动改成顶部对齐；上/下按用户的选择
    if (v === 'middle' && line.scrollHeight > clip.clientHeight + 1) {
      clip.style.justifyContent = 'flex-start';
    }
  }

  // 描边 + 阴影 -> text-shadow（描边用一圈零模糊层，CEF 也支持）
  function shadowCss(stroke, shadow) {
    var layers = [];
    var strokeW = Number(stroke && stroke.width) || 0;
    if (strokeW > 0) {
      var sColor = rgba(stroke.color, stroke.alpha);
      var sSteps = 24;
      for (var k = 0; k < sSteps; k++) {
        var sa = (Math.PI * 2 * k) / sSteps;
        layers.push((Math.cos(sa) * strokeW).toFixed(1) + 'px ' + (Math.sin(sa) * strokeW).toFixed(1) + 'px 0 ' + sColor);
      }
    }
    var sh = shadow || {};
    if (sh.enabled) {
      var shColor = rgba(sh.color, sh.alpha);
      var blur = Number(sh.blur) || 0;
      var spread = Number(sh.spread) || 0;
      var sx = Number(sh.x) || 0;
      var sy = Number(sh.y) || 0;
      if (spread > 0) {
        var steps = 20;
        for (var i = 0; i < steps; i++) {
          var ang = (Math.PI * 2 * i) / steps;
          layers.push((sx + Math.cos(ang) * spread).toFixed(1) + 'px ' + (sy + Math.sin(ang) * spread).toFixed(1) + 'px ' + blur + 'px ' + shColor);
        }
      } else {
        layers.push(sx + 'px ' + sy + 'px ' + blur + 'px ' + shColor);
      }
    }
    return layers.length ? layers.join(', ') : 'none';
  }

  function applyStyles(s) {
    var align = ALIGN[s.anchor] || ALIGN['bottom-center'];
    stage.style.alignItems = align[0];
    stage.style.justifyContent = align[1];

    var b = s.box;
    var chrome = b.show !== false;   // 关掉「对话框」只去掉底色/边框，文字继续显示
    box.style.width = b.widthPct + '%';
    box.style.height = b.heightPct + '%';
    clip.style.padding = b.padY + 'px ' + b.padX + 'px';
    box.style.background = chrome ? rgba(b.bg, b.bgAlpha) : 'transparent';
    box.style.borderRadius = chrome ? b.radius + 'px' : '0px';
    box.style.border = chrome && b.borderWidth > 0
      ? b.borderWidth + 'px solid ' + rgba(b.borderColor, b.borderAlpha)
      : 'none';
    box.style.boxShadow = chrome ? '' : 'none';
    box.style.opacity = b.opacity;
    box.style.transform = 'translate(' + s.offsetX + 'px,' + s.offsetY + 'px)';
    clip.style.justifyContent = { top: 'flex-start', middle: 'center', bottom: 'flex-end' }[b.valign] || 'center';

    var f = s.font;
    var stack = fontStack(f.family);

    var size = Number(f.size) || 38;
    var fitting = s.fit && s.fit.enabled && Number(s.fit.chars) > 0;
    if (fitting) {
      size = fitFontSize(s, Number(s.fit.chars));
    }

    line.style.fontFamily = stack;
    line.style.fontSize = size + 'px';
    line.style.fontWeight = f.weight;
    line.style.fontStyle = f.italic ? 'italic' : 'normal';
    line.style.color = rgba(f.color, f.colorAlpha);
    line.style.letterSpacing = f.letterSpacing + 'px';
    line.style.lineHeight = f.lineHeight;
    line.style.textAlign = f.align;
    line.style.display = s.showText === false ? 'none' : '';

    // 描边改用一圈零模糊的 text-shadow 来画：始终在字形外侧，
    // 不依赖 paint-order（直播姬的内核可能不支持），也不会吃掉字形
    line.style.webkitTextStroke = '0px transparent';
    line.style.paintOrder = 'stroke fill';
    line.style.textShadow = shadowCss(f.stroke, f.shadow);

    var n = s.name;
    nameEl.style.fontFamily = stack;
    nameEl.style.fontSize = n.size + 'px';
    nameEl.style.color = rgba(n.color, 1);
    nameEl.style.textShadow = shadowCss(n.stroke, n.shadow);
    nameEl.style.background = rgba(n.bg, n.bgAlpha);
    nameEl.style.borderRadius = n.radius + 'px';
    var sur = String(n.surname || '');
    var giv = String(n.given || '');
    var hasName = !!(sur || giv);
    nameEl.textContent = '';
    if (sur) {
      var surWrap = document.createElement('span');
      surWrap.className = 'n-sur';
      var s0 = document.createElement('span');
      s0.className = 'n-s0';
      s0.textContent = sur.slice(0, 1);
      s0.style.color = rgba(n.accent || '#e0505a', 1);
      surWrap.appendChild(s0);
      if (sur.length > 1) {
        var s1 = document.createElement('span');
        s1.className = 'n-s1';
        s1.textContent = sur.slice(1);
        surWrap.appendChild(s1);
      }
      nameEl.appendChild(surWrap);
      if (giv) {
        var g0 = document.createElement('span');
        g0.className = 'n-g0';
        g0.textContent = giv.slice(0, 1);
        nameEl.appendChild(g0);
        if (giv.length > 1) {
          var g1 = document.createElement('span');
          g1.className = 'n-g1';
          g1.textContent = giv.slice(1);
          nameEl.appendChild(g1);
        }
      }
    } else if (giv) {
      var s0b = document.createElement('span');
      s0b.className = 'n-s0';
      s0b.textContent = giv.slice(0, 1);
      s0b.style.color = rgba(n.accent || '#e0505a', 1);
      nameEl.appendChild(s0b);
      if (giv.length > 1) {
        var g1b = document.createElement('span');
        g1b.className = 'n-g1';
        g1b.textContent = giv.slice(1);
        nameEl.appendChild(g1b);
      }
    }
    nameEl.style.display = n.show && hasName ? 'flex' : 'none';

    // 菱形跟着首字走；正文左边缘对齐第二个字
    var baseSize = parseFloat(getComputedStyle(nameEl).fontSize) || 46;
    var dSize = Math.round(baseSize * 2.8);
    var s0El = nameEl.querySelector('.n-s0');
    var secondEl = nameEl.querySelector('.n-s1') || nameEl.querySelector('.n-g0') || nameEl.querySelector('.n-g1');
    var diamondEl = document.getElementById('mjDiamond');
    if (s0El && diamondEl && n.show && hasName) {
      nameEl.style.left = '';
      nameEl.style.top = '';
      var boxRect = box.getBoundingClientRect();
      var s0w = s0El.offsetWidth || 0;
      var dcx = 77;   // 菱形中心相对框左边的位置
      nameEl.style.left = (dcx - s0w / 2) + 'px';
      var s0Rect = s0El.getBoundingClientRect();
      // 名字底边与框顶线的距离：按字号比例（对齐游戏里的留白）
      var gap = Math.max(2, baseSize * 0.06);
      var delta = (boxRect.top - gap) - s0Rect.bottom;
      var cssTop = parseFloat(getComputedStyle(nameEl).top) || 0;
      nameEl.style.top = (cssTop + delta) + 'px';
      s0Rect = s0El.getBoundingClientRect();
      // 菱形中心比首字中心略低（游戏里菱形下半部分压在线上）
      var cy = s0Rect.top + s0Rect.height / 2 - boxRect.top + baseSize * 0.30;
      diamondEl.style.display = 'block';
      diamondEl.style.width = dSize + 'px';
      diamondEl.style.height = dSize + 'px';
      diamondEl.style.left = (dcx - dSize / 2) + 'px';
      diamondEl.style.top = (cy - dSize / 2) + 'px';
    } else if (diamondEl) {
      diamondEl.style.display = 'none';
    }
    if (secondEl && n.show && hasName) {
      var br = box.getBoundingClientRect();
      var lx = secondEl.getBoundingClientRect().left - br.left;
      clip.style.paddingLeft = Math.max(0, Math.round(lx)) + 'px';
    } else {
      clip.style.paddingLeft = (Number(b.padX) || 0) + 'px';
    }

    // 预览里把算出来的字号回传给控制台显示
    if (fitting && isPreview && window.parent !== window) {
      window.parent.postMessage(
        { type: 'bili-fit', size: size, chars: Number(s.fit.chars) }, '*'
      );
    }
  }

  /* ---------------- 逐字渲染 ---------------- */

  function clearLine() {
    line.classList.remove('play', 'done', 'hint');
    line.innerHTML = '';
    spans = [];
  }

  function renderText(text, mode) {
    clearLine();

    var frag = document.createDocumentFragment();
    Array.from(text).forEach(function (ch) {
      if (ch === '\n') {
        frag.appendChild(document.createElement('br'));
        return;
      }
      var el = document.createElement('span');
      el.className = 'ch';
      el.textContent = ch;
      frag.appendChild(el);
      spans.push({ el: el, ch: ch });
    });
    line.appendChild(frag);

    if (mode === 'done' || spans.length === 0) {
      line.classList.add('done');
      return;
    }

    var typing = state.typing || {};
    var speed = Math.max(10, Number(typing.speed) || 45);
    var pause = typing.pauseEnabled ? Math.max(0, Number(typing.pause) || 0) : 0;

    var t = 0;
    spans.forEach(function (item) {
      item.el.style.animationDelay = t + 'ms';
      t += speed;
      if (pause > 0 && PUNCT.has(item.ch)) t += pause;
    });

    // 强制一次排版，确保动画从头开始
    void line.offsetWidth;
    line.classList.add('play');
  }

  function finishNow() {
    if (!spans.length) return;
    line.classList.remove('play');
    spans.forEach(function (item) { item.el.style.animationDelay = '0ms'; });
    line.classList.add('done');
  }

  function showHint() {
    clearLine();
    line.classList.add('hint');
    line.textContent = '这里是预览 · 在下面输入台词，按 Enter 上屏';
    box.classList.remove('hidden');
  }

  /* ---------------- 历史对话 ---------------- */

  var HV = { top: 'flex-start', middle: 'center', bottom: 'flex-end' };
  var HH = { left: 'flex-start', center: 'center', right: 'flex-end' };

  function renderHistory(s) {
    var cfg = s.historyCfg || {};
    if (!cfg.enabled) {
      hStage.style.display = 'none';
      return;
    }
    hStage.style.display = 'flex';

    var parts = String(cfg.anchor || 'top-left').split('-');
    hStage.style.alignItems = HV[parts[0]] || 'flex-start';
    hStage.style.justifyContent = HH[parts[1]] || 'flex-start';
    hPanel.style.transform = 'translate(' + (Number(cfg.offsetX) || 0) + 'px,' +
      (Number(cfg.offsetY) || 0) + 'px)';

    // 当前这句已经在主对话框里，历史里就不再重复
    var list = (s.history || []).slice();
    if (s.text && list.length && list[list.length - 1] === s.text) list.pop();
    var count = Math.max(1, Math.min(10, parseInt(cfg.count, 10) || 3));
    list = list.slice(-count);

    if (!list.length) {
      hPanel.style.display = 'none';
      return;
    }

    hPanel.innerHTML = '';
    list.forEach(function (t) {
      var item = document.createElement('div');
      item.className = 'h-item';
      item.textContent = t;
      hPanel.appendChild(item);
    });

    var f = cfg.font || {};
    var bx = cfg.box || {};
    hPanel.style.display = 'flex';
    hPanel.style.width = (Number(cfg.widthPct) || 40) + '%';
    hPanel.style.maxHeight = (Number(cfg.maxHeightPct) || 35) + 'vh';
    hPanel.style.gap = (Number(cfg.gap) || 0) + 'px';
    hPanel.style.fontFamily = fontStack(f.family);
    hPanel.style.fontSize = (Number(f.size) || 26) + 'px';
    hPanel.style.fontWeight = f.weight || 400;
    hPanel.style.fontStyle = f.italic ? 'italic' : 'normal';
    hPanel.style.color = rgba(f.color, f.colorAlpha);
    hPanel.style.lineHeight = f.lineHeight || 1.5;
    hPanel.style.textAlign = cfg.align || 'left';
    hPanel.style.background = rgba(bx.bg, bx.bgAlpha);
    hPanel.style.borderRadius = (Number(bx.radius) || 0) + 'px';
    hPanel.style.padding = (Number(bx.padY) || 0) + 'px ' + (Number(bx.padX) || 0) + 'px';
    hPanel.style.border = (Number(bx.borderWidth) || 0) > 0
      ? bx.borderWidth + 'px solid ' + rgba(bx.borderColor, bx.borderAlpha)
      : 'none';
    hPanel.style.opacity = bx.opacity === undefined ? 1 : bx.opacity;

    var st = f.stroke || {};
    var sWidth = Number(st.width) || 0;
    if (sWidth > 0) {
      var sColor = rgba(st.color, st.alpha);
      var sLayers = [];
      var sSteps = 24;
      for (var si = 0; si < sSteps; si++) {
        var sa = (Math.PI * 2 * si) / sSteps;
        sLayers.push(
          (Math.cos(sa) * sWidth).toFixed(1) + 'px ' +
          (Math.sin(sa) * sWidth).toFixed(1) + 'px 0 ' + sColor
        );
      }
      hPanel.style.textShadow = sLayers.join(', ');
    } else {
      hPanel.style.textShadow = 'none';
    }
  }

  /* ---------------- 上一句堆叠 ---------------- */

  var ghostLayer = document.getElementById('ghostLayer');
  var ghosts = [];
  var stackStyleKey = '';

  function clearGhosts() {
    ghosts.forEach(function (g) {
      if (g.el.parentNode) g.el.parentNode.removeChild(g.el);
    });
    ghosts = [];
  }

  function makeGhost(text) {
    var g = box.cloneNode(true);
    g.removeAttribute('id');
    var ids = g.querySelectorAll('[id]');
    for (var i = 0; i < ids.length; i++) ids[i].removeAttribute('id');
    var l = g.querySelector('.line');
    if (l) {
      l.className = 'line done';
      l.textContent = text;
      var fp = Number((state && state.stack || {}).fontPct);
      if (isNaN(fp) || fp <= 0) fp = 100;
      var baseSize = parseFloat(l.style.fontSize) || 38;
      l.style.fontSize = (baseSize * fp / 100) + 'px';
    }
    var nm = g.querySelector('.name');
    if (nm) nm.style.display = 'none';
    g.classList.remove('hidden');
    g.style.transformOrigin = '50% 100%';

    var r = box.getBoundingClientRect();
    var bw = r.width / uiScale;
    var bh = r.height / uiScale;
    var bx = worldLeft(r.left);
    var by = worldTop(r.top);
    var cfg = (state && state.stack) || {};
    var wp = Math.max(0.2, Math.min(2, (Number(cfg.widthPct) || 100) / 100));
    var hp = Math.max(0.2, Math.min(2, (Number(cfg.heightPct) || 100) / 100));
    var gw = bw * wp;
    var gh = bh * hp;
    g.style.position = 'fixed';
    g.style.left = (bx + (bw - gw) / 2) + 'px';
    g.style.top = (by + (bh - gh) / 2) + 'px';
    g.style.width = gw + 'px';
    g.style.height = gh + 'px';
    g.style.margin = '0';
    g.style.transform = 'none';
    g.style.transition = 'none';
    g.style.pointerEvents = 'none';
    ghostLayer.appendChild(g);
    return g;
  }

  function slotStyle(el, level, cfg, animate) {
    var stepY = Number(cfg.stepY) || 0;
    var base = Number(cfg.opacity);
    if (isNaN(base)) base = 0.35;
    var dur = Math.max(0, Number(cfg.duration) || 0);
    var shrink = Number(cfg.shrink);
    if (isNaN(shrink)) shrink = 6;
    // 每层相对上一层再缩 shrink%，逐层递减
    var scale = Math.max(0.2, Math.pow(1 - shrink / 100, level));
    var tilt = Number(cfg.tilt) || 0;

    // stepX：-100 = 左边全部对齐，0 = 居中，100 = 右边全部对齐
    var align = Math.max(-100, Math.min(100, Number(cfg.stepX) || 0)) / 100;
    var r = box.getBoundingClientRect();
    var bw = r.width / uiScale;
    var bh = r.height / uiScale;
    var gw = el.offsetWidth || 0;
    var gh = el.offsetHeight || 0;
    // 基准位置每次都跟当前对话框对齐，拖动对话框时旧框一起走
    el.style.left = (worldLeft(r.left) + (bw - gw) / 2) + 'px';
    el.style.top = (worldTop(r.top) + (bh - gh) / 2) + 'px';
    var dx = align * (bw - gw * scale) / 2;

    // 越往后的层间距越小（每层 ×0.7），总和收敛，不会飞远
    var travel = 0;
    var accGap = 1;
    for (var n = 0; n < level; n++) {
      travel += stepY * accGap;
      accGap *= 0.7;
    }

    el.style.transition = (animate && dur)
      ? 'transform ' + dur + 'ms cubic-bezier(.2,.8,.3,1), opacity ' + dur + 'ms'
      : 'none';
    el.style.transform = 'translate(' + dx.toFixed(1) + 'px,' +
      (-travel) + 'px) scale(' + scale + ') rotateX(' + tilt + 'deg)';
    el.style.opacity = Math.max(0, base * Math.pow(0.72, level - 1));
  }

  function syncStack(s, animateText) {
    var cfg = s.stack || {};
    if (!cfg.enabled) {
      clearGhosts();
      stackStyleKey = '';
      return;
    }

    // 样式变了就按新样式重建，避免旧快照和新样式对不上
    var key = JSON.stringify([s.font, s.box, s.name, s.stack]);
    var styleChanged = key !== stackStyleKey;
    if (styleChanged) {
      clearGhosts();
      stackStyleKey = key;
    }

    var max = Math.max(2, Math.min(5, parseInt(cfg.max, 10) || 3));
    var list = (s.history || []).slice();
    if (s.text && list.length && list[list.length - 1] === s.text) list.pop();
    list = list.slice(-max);

    if (!list.length) {
      clearGhosts();
      return;
    }

    // 文本没变就只更新位置
    var same = ghosts.length === list.length;
    if (same) {
      for (var i = 0; i < list.length; i++) {
        if (ghosts[i].text !== list[i]) { same = false; break; }
      }
    }
    if (same && !styleChanged) {
      ghosts.forEach(function (g, i) {
        slotStyle(g.el, list.length - i, cfg, false);
      });
      return;
    }

    // 尽量保留已有的前几层（按位置对齐，重复台词也能正确分层）
    var prefix = list.slice(0, -1);
    var off = -1;
    if (!styleChanged) {
      for (var o = 0; o <= ghosts.length; o++) {
        var tail = ghosts.slice(o);
        if (tail.length !== prefix.length) continue;
        var ok = true;
        for (var k = 0; k < tail.length; k++) {
          if (tail[k].text !== prefix[k]) { ok = false; break; }
        }
        if (ok) { off = o; break; }
      }
    }

    if (off < 0) {
      clearGhosts();
      prefix.forEach(function (t) {
        ghosts.push({ el: makeGhost(t), text: t });
      });
    } else if (off > 0) {
      ghosts.splice(0, off).forEach(function (g) {
        if (g.el.parentNode) g.el.parentNode.removeChild(g.el);
      });
    }

    var last = list[list.length - 1];
    ghosts.push({ el: makeGhost(last), text: last });

    ghosts.forEach(function (g, i) {
      slotStyle(g.el, ghosts.length - i, cfg,
        animateText != null && g.text === animateText);
    });
  }

  /* ---------------- 立绘 ---------------- */

  var EMOTION_FILES = {
    calm: '平静', smile: '微笑', confused: '疑惑', surprised: '惊讶'
  };

  function emotionSrc(e) {
    // 不带扩展名：服务端会优先找 <表情名>.gif，再找 <表情名>.png；
    // 选了角色文件夹时走 /portraits/<角色>/<表情名>
    var set = (state && state.portraitSet) || '';
    var name = EMOTION_FILES[e] || e;
    return '/portraits/' + (set ? encodeURIComponent(set) + '/' : '') + encodeURIComponent(name);
  }

  ['平静', '微笑', '疑惑', '惊讶'].forEach(function (e) {
    var pre = new Image();
    pre.src = emotionSrc(e);
  });

  // 计算图片里非透明像素的左右边界，保证“贴边”是画出来的部分贴边，
  // 而不是透明留白贴边
  var bboxCache = {};
  function lockAnchor(bb, w, mode) {
    if (mode === 'left') return bb.x0 * w;
    if (mode === 'right') return bb.x1 * w;
    return (bb.x0 + bb.x1) * 0.5 * w;
  }

  function imageBox(img) {
    var key = (img.currentSrc || img.src || '').split('?')[0];
    if (bboxCache[key]) return bboxCache[key];
    var w = img.naturalWidth, h = img.naturalHeight;
    var full = { x0: 0, x1: 1 };
    if (!w || !h) return full;
    try {
      var c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      var ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0);
      var data = ctx.getImageData(0, 0, w, h).data;
      var min = w, max = -1;
      var step = Math.max(1, Math.round(w / 400));
      for (var y = 0; y < h; y += step) {
        var row = y * w * 4;
        for (var x = 0; x < w; x += step) {
          if (data[row + x * 4 + 3] > 12) {
            if (x < min) min = x;
            if (x > max) max = x;
          }
        }
      }
      var bb = max < 0 ? full : { x0: min / w, x1: (max + 1) / w };
      bboxCache[key] = bb;
      return bb;
    } catch (e) {
      return full;
    }
  }

  function createPortrait(layer, imgs, resolve) {
    var index = 0;
    var current = '';
    var seq = 0;
    var lockRef = null;

    function apply(s) {
      var p = resolve(s);
      if (!p || !p.enabled) {
        layer.style.display = 'none';
        return;
      }
      layer.style.display = 'block';
      // 0 = 对话框（CSS 里是 100），-2/-1 在下面，+1/+2 在上面
      layer.style.zIndex = String(100 + (Number(p.z) || 0) * 10);

      var h = Number(p.heightPct) || 78;
      var ox = Number(p.offsetX) || 0;
      var oy = Number(p.offsetY) || 0;
      var op = p.opacity === undefined ? 1 : Number(p.opacity);
      var fade = Math.max(0, Number(p.fade) || 0);

      // -200：立绘一半移出画面左边；600：一半移出右边
      // 整个世界层会按 state.scale 缩小，所以极端位置仍能完整落在画面内
      var t = (ox + 200) / 800;
      t = Math.max(0, Math.min(1, t));

      var emo = String(s.emotion || '平静');
      if (!emo.trim()) emo = '平静';
      var emoKey = ((s.portraitSet || '') + '|' + emo);

      imgs.forEach(function (img) {
        img.style.height = (h * 2) + 'vh';
        img.style.bottom = oy + 'px';
        img.style.right = 'auto';
        img.style.transition = 'opacity ' + fade + 'ms linear';
        img.style.transform = p.mirror ? 'scaleX(-1)' : 'none';
        var w = img.offsetWidth || 0;
        var winW = window.innerWidth;
        var centerX = t * winW;
        var left;
        if (p.smartLock) {
          var mode = p.lockAlign || 'center';
          var refKey = (s.portraitSet || '') + '|' + mode;
          if ((!lockRef || lockRef.key !== refKey) && img.dataset.emotion === emo && img.naturalWidth > 0 && w > 0) {
            lockRef = { key: refKey, bb: imageBox(img), w: w };
          }
          if (lockRef && lockRef.key === refKey && lockRef.w > 0 && img.naturalWidth > 0) {
            var refLeft = centerX - lockRef.w / 2;
            left = refLeft + lockAnchor(lockRef.bb, lockRef.w, mode) - lockAnchor(imageBox(img), w, mode);
          } else {
            left = centerX - w / 2;
          }
        } else {
          lockRef = null;
          left = centerX - w / 2;
        }
        img.style.left = left + 'px';
      });

      if (emoKey === current) {
        imgs.forEach(function (img) {
          img.style.opacity = img.dataset.active === '1' ? op : 0;
        });
        return;
      }

      var next = imgs[1 - index];
      var cur = imgs[index];
      var isSwitch = !!current;
      var hopOn = p.hop !== false;
      index = 1 - index;
      var token = ++seq;
      var fallbackUsed = false;
      next.dataset.emotion = emo;
      next.dataset.active = '1';
      if (cur) cur.dataset.active = '0';
      next.onerror = function () {
        next.onerror = null;
        if (token !== seq) return;
        // 这个角色没有对应表情：先退回同角色的「平静」
        if (emo !== '平静') {
          fallbackUsed = true;
          next.dataset.emotion = '平静';
          next.src = emotionSrc('平静') + '?t=' + token;
          return;
        }
        // 连平静都没有：这一层留空，避免继续显示上一个角色
        next.style.opacity = 0;
        next.dataset.active = '0';
        if (cur) {
          cur.style.opacity = 0;
          cur.dataset.active = '0';
        }
      };
      next.onload = function () {
        if (token !== seq) return;
        next.style.opacity = op;
        if (cur) cur.style.opacity = 0;
        if (isSwitch && hopOn && !fallbackUsed) {
          // 等淡入淡出完全结束再跳
          var hopToken = token;
          setTimeout(function () {
            if (hopToken !== seq) return;
            layer.classList.remove('hop');
            void layer.offsetWidth;
            layer.classList.add('hop');
          }, Math.max(0, fade) + 30);
        }
      };
      // 带时间戳，GIF 每次切换都从第一帧重新播放
      next.src = emotionSrc(emo) + '?t=' + token;
      current = emoKey;
    }

    imgs.forEach(function (img) {
      img.addEventListener('load', function () {
        if (state) apply(state);
      });
    });

    layer.addEventListener('animationend', function () {
      layer.classList.remove('hop');
    });

    return { apply: apply, imgs: imgs, layer: layer };
  }

  // 立绘1：完整设置
  var portrait1 = createPortrait(
    document.getElementById('portraitLayer'),
    [document.getElementById('portraitA'), document.getElementById('portraitB')],
    function (s) { return s.portrait; }
  );

  // 立绘2：外观全部跟随立绘1，只有缩放和坐标独立
  var portrait2 = createPortrait(
    document.getElementById('portraitLayer2'),
    [document.getElementById('portrait2A'), document.getElementById('portrait2B')],
    function (s) {
      var p = s.portrait || {};
      var q = s.portrait2 || {};
      return {
        enabled: !!p.enabled && !!q.enabled,
        z: q.z,
        heightPct: q.heightPct,
        offsetX: q.offsetX,
        offsetY: q.offsetY,
        opacity: q.opacity === undefined ? p.opacity : q.opacity,
        smartLock: p.smartLock,
        lockAlign: p.lockAlign,
        fade: q.fade === undefined ? p.fade : q.fade,
        mirror: q.mirror === undefined ? p.mirror : q.mirror,
        hop: q.hop === undefined ? p.hop : q.hop
      };
    }
  );

  var portraits = [portrait1, portrait2];

  function applyPortrait(s) {
    portraits.forEach(function (p) { p.apply(s); });
  }

  /* ---------------- 预览里拖动 ---------------- */

  var patchTimer = null;
  var pendingPatch = {};

  function flushPatch() {
    patchTimer = null;
    if (!Object.keys(pendingPatch).length) return;
    var body = pendingPatch;
    pendingPatch = {};
    fetch('/api/state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).catch(function () {});
  }

  function queuePatch(obj) {
    Object.keys(obj).forEach(function (k) {
      var v = obj[k];
      if (v && typeof v === 'object') {
        pendingPatch[k] = Object.assign(pendingPatch[k] || {}, v);
      } else {
        pendingPatch[k] = v;
      }
    });
    if (!patchTimer) patchTimer = setTimeout(flushPatch, 80);
  }

  function bindDrag(el, getStart, onMove) {
    var st = null;
    el.addEventListener('pointerdown', function (ev) {
      if (ev.button !== 0 || !state) return;
      ev.preventDefault();
      ev.stopPropagation();
      try { el.setPointerCapture(ev.pointerId); } catch (e) {}
      st = { x: ev.clientX, y: ev.clientY, start: getStart() };
    });
    el.addEventListener('pointermove', function (ev) {
      if (!st) return;
      onMove((ev.clientX - st.x) / uiScale, (ev.clientY - st.y) / uiScale, st.start);
    });
    var end = function (ev) {
      if (!st) return;
      st = null;
      try { el.releasePointerCapture(ev.pointerId); } catch (e) {}
      flushPatch();
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  function enableDrag() {
    document.body.classList.add('can-drag');

    // 对话框（上一句堆叠跟着一起走）
    bindDrag(box, function () {
      return { ox: Number(state.offsetX) || 0, oy: Number(state.offsetY) || 0 };
    }, function (dx, dy, s) {
      var nx = Math.round(s.ox + dx);
      var ny = Math.round(s.oy + dy);
      state.offsetX = nx;
      state.offsetY = ny;
      applyStyles(state);
      syncStack(state, null);
      queuePatch({ offsetX: nx, offsetY: ny });
    });

    // 历史记录
    bindDrag(hPanel, function () {
      var h = state.historyCfg || {};
      return { ox: Number(h.offsetX) || 0, oy: Number(h.offsetY) || 0 };
    }, function (dx, dy, s) {
      var h = state.historyCfg;
      var nx = Math.round(s.ox + dx);
      var ny = Math.round(s.oy + dy);
      h.offsetX = nx;
      h.offsetY = ny;
      renderHistory(state);
      queuePatch({ historyCfg: { offsetX: nx, offsetY: ny } });
    });

    // 立绘（两处都支持拖动，各存各的坐标）
    portraits.forEach(function (mod, idx) {
      var key = idx === 0 ? 'portrait' : 'portrait2';
      mod.imgs.forEach(function (img) {
        bindDrag(img, function () {
          var p = state[key] || {};
          return { ox: Number(p.offsetX) || 0, oy: Number(p.offsetY) || 0 };
        }, function (dx, dy, s) {
          var p = state[key];
          var w = img.offsetWidth || 1;
          var span = window.innerWidth;
          var nx = Math.max(-200, Math.min(600, s.ox + dx / span * 800));
          var ny = Math.round(s.oy - dy);
          p.offsetX = nx;
          p.offsetY = ny;
          mod.apply(state);
          var patch = {};
          patch[key] = { offsetX: nx, offsetY: ny };
          queuePatch(patch);
        });
      });
    });
  }

  /* ---------------- 状态 ---------------- */

  function onState(next) {
    var prev = state;
    state = next;
    applyScale(next.scale);
    applyStyles(next);
    renderHistory(next);
    applyPortrait(next);

    var text = String(next.text || '');
    var hasText = !!text.trim();
    var changed = !prev || prev.seq !== next.seq || prev.text !== text;

    if (changed) {
      if (!hasText) {
        clearLine();
        if (isPreview) showHint();
        else box.classList.add('hidden');
      } else {
        renderText(text, prev ? 'play' : 'done');
      }
    }

    if (prev && hasText) {
      if (next.finishToken !== prev.finishToken) finishNow();
      if (next.replayToken !== prev.replayToken) renderText(text, 'play');
    }

    if (hasText) {
      box.classList.toggle('hidden', !next.visible);
    } else if (!isPreview) {
      box.classList.add('hidden');
    }

    fixVerticalAlign(next);
    syncStack(next, prev ? prev.text : null);
  }

  /* ---------------- 连接 ---------------- */

  if (isPreview) enableDrag();

  // 画面尺寸变化时重算（主要影响自动字号和堆叠位置）
  window.addEventListener('resize', function () {
    if (!state) return;
    applyStyles(state);
    applyPortrait(state);
    clearGhosts();
    syncStack(state, null);
  });

  if (!isSnap) {
    var es = new EventSource('/api/events');
    es.onmessage = function (ev) {
      var data;
      try {
        data = JSON.parse(ev.data);
      } catch (err) {
        return;
      }
      onState(data);
    };
  }

  // 初次载入（以及 snap 模式）拉一次当前状态
  fetch('/api/state')
    .then(function (r) { return r.json(); })
    .then(function (data) { if (!state) onState(data); })
    .catch(function () {});
})();
