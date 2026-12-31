/* Live waifu layer for Buddy Local: Iki engine (github.com/zeikar/iki), transparent background.
 * Modes:  index.html            -> chat screen (bust bottom-anchored, dark scrim so chat text stays readable)
 *         index.html?mode=bubble -> floating bubble (head/face crop, no scrim, fully transparent)
 * Android calls window.waifuSetTalking(true/false) to lip-sync with Buddy's spoken replies and
 * window.waifuTap() for a little one-shot reaction.
 */
(function () {
  'use strict';

  var params = new URLSearchParams(location.search);
  var mode = params.get('mode') === 'bubble' ? 'bubble' : 'chat';
  var talking = false;
  var mouth = 0;
  var talkPhase = 0;
  var model = null;
  var player = null;
  var motion = null;
  var view = { x: 0, y: 0, width: 1100, height: 1100 };
  var face = { x: 0.5, y: 0.45 };
  var pointer = null;
  var lastTapMotion = '';
  var smileTimer = 0;

  function report(msg) { try { document.title = String(msg); } catch (e) {} }
  function errText(e) { return e && e.message ? e.message : String(e); }
  window.onerror = function (m, s, l) { report('ERR ' + m + ' @' + l); };

  window.waifuSetTalking = function (on) {
    talking = !!on;
    if (!talking) talkPhase = 0;
  };

  window.waifuTap = function () {
    if (!motion || !model) return;
    try {
      var groups = Object.keys(model.motions || {});
      if (groups.length) {
        var pick = groups[Math.floor(Math.random() * groups.length)];
        if (groups.length > 1 && pick === lastTapMotion) pick = groups[(groups.indexOf(pick) + 1) % groups.length];
        lastTapMotion = pick;
        motion.playMotion(pick, 0);
      }
      var hasSmile = (model.expressions || []).some(function (e) { return e.id === 'smile'; });
      if (hasSmile) {
        motion.playExpression('smile');
        if (smileTimer) clearTimeout(smileTimer);
        smileTimer = setTimeout(function () {
          smileTimer = 0;
          if (!motion) return;
          try { motion.stopExpression(); } catch (e) { report('ERR tap ' + errText(e)); }
        }, 2500);
      }
    } catch (e) { report('ERR tap ' + errText(e)); }
  };

  var scrim = document.getElementById('scrim');
  var glow = document.getElementById('glow');
  if (mode !== 'bubble') {
    if (scrim) scrim.className = 'on';
    if (glow) glow.className = 'on';
  }

  if (!window.Iki || !Iki.IkiPlayer || !Iki.loadIkiModel || !Iki.IkiMotion || !Iki.StandardParameter) {
    report('ERR iki library missing');
    return;
  }

  var canvas = document.getElementById('iki');
  if (!canvas) { report('ERR canvas missing'); return; }

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  /* Where the eyes sit in the framed view, as fractions from the top-left. */
  function faceIn(m, v) {
    var irises = (m.parts || []).filter(function (p) { return /^iris_[LR]$/.test(p.id); });
    if (irises.length !== 2 || !irises[0].transform || !irises[1].transform) {
      return { x: 0.5, y: mode === 'bubble' ? 0.5 : 0.45 };
    }
    var mx = (irises[0].transform.x + irises[1].transform.x) / 2;
    var my = (irises[0].transform.y + irises[1].transform.y) / 2;
    return {
      x: 0.5 + (mx - v.x) / v.width,
      y: 0.5 - (my - v.y) / v.height
    };
  }

  function fit() {
    if (!model || !player) return;
    var W = Math.max(1, window.innerWidth || 1);
    var H = Math.max(1, window.innerHeight || 1);
    var mw = (model.canvas && model.canvas.width) || 1100;
    var mh = (model.canvas && model.canvas.height) || 1100;
    var aspect = W / H;
    if (mode === 'bubble') {
      // Square head/face crop for the floating bubble.
      var vw = mw * 0.56;
      var vh = vw / aspect;
      view = { x: 0, y: mh * 0.16, width: vw, height: vh };
    } else {
      // Portrait chat background: bust sized to the screen width, bottom-anchored.
      var vw2 = mw * 0.70;
      var vh2 = vw2 / aspect;
      var bottom = -mh / 2;
      view = { x: 0, y: bottom + vh2 / 2, width: vw2, height: vh2 };
    }
    face = faceIn(model, view);
    player.setView(view);
  }

  function gazeFromPointer() {
    if (!motion || mode === 'bubble') return;
    if (!pointer) { motion.clearGazeTarget(); return; }
    var rect = canvas.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) { motion.clearGazeTarget(); return; }
    var gx = clamp((pointer.x - rect.left - rect.width * face.x) / (rect.width / 2), -1, 1);
    var gy = clamp((rect.top + rect.height * face.y - pointer.y) / (rect.height / 2), -1, 1);
    motion.setGazeTarget(gx, gy);
  }

  function frame(now) {
    if (!motion || !player) return;
    try {
      gazeFromPointer();
      motion.update(now);
      // Lip-sync after update(), so the host's mouth wins over expressions.
      var target = 0;
      if (talking) {
        talkPhase += 0.85;
        var base = 0.22 + 0.38 * Math.abs(Math.sin(talkPhase)) + 0.20 * Math.abs(Math.sin(talkPhase * 1.9 + 0.7));
        target = Math.max(0, Math.min(1, base));
      }
      mouth += (target - mouth) * (talking ? 0.55 : 0.35);
      if (mouth < 0.001) mouth = 0;
      player.setParameter(Iki.StandardParameter.MouthOpen, mouth);
      player.renderFrame();
    } catch (e) {
      report('ERR frame ' + errText(e));
    } finally {
      requestAnimationFrame(frame);
    }
  }

  window.addEventListener('resize', fit);
  if (mode !== 'bubble') {
    window.addEventListener('pointermove', function (e) { pointer = { x: e.clientX, y: e.clientY }; });
    window.addEventListener('pointerdown', function (e) { pointer = { x: e.clientX, y: e.clientY }; });
    window.addEventListener('pointerleave', function () { pointer = null; });
    window.addEventListener('pointercancel', function () { pointer = null; });
  }

  try {
    player = new Iki.IkiPlayer(canvas);
  } catch (e) {
    report('ERR player ' + errText(e));
    return;
  }

  function loadModelText() {
    return new Promise(function (resolve, reject) {
      function viaXhr() {
        try {
          if (typeof XMLHttpRequest === 'undefined') { reject(new Error('no fetch or XHR')); return; }
          var xhr = new XMLHttpRequest();
          xhr.open('GET', 'stella.iki', true);
          xhr.onload = function () {
            if (xhr.status === 0 || (xhr.status >= 200 && xhr.status < 300)) resolve(xhr.responseText);
            else reject(new Error('xhr ' + xhr.status));
          };
          xhr.onerror = function () { reject(new Error('xhr failed')); };
          xhr.onabort = function () { reject(new Error('xhr aborted')); };
          xhr.ontimeout = function () { reject(new Error('xhr timeout')); };
          xhr.send();
        } catch (e) { reject(e); }
      }
      if (typeof fetch !== 'function') { viaXhr(); return; }
      try {
        fetch('stella.iki').then(function (r) {
          if (!r.ok) throw new Error('fetch ' + r.status);
          return r.text();
        }).then(resolve, viaXhr);
      } catch (e) { viaXhr(); }
    });
  }

  loadModelText().then(function (text) {
    var loaded = Iki.loadIkiModel(text);
    model = loaded;
    return player.load(loaded).then(function (res) { return { model: loaded, res: res }; });
  }).then(function (out) {
    model = out.model;
    var failed = out.res && out.res.failedTextures ? out.res.failedTextures : [];
    if (failed.length) { report('ERR textures ' + failed.join(',')); return; }
    fit();
    motion = new Iki.IkiMotion(
      model,
      function (id) { return player.getParameter(id); },
      function (id, value) { player.setParameter(id, value); }
    );
    frame(performance.now());
    report('waifu-ready ' + Math.round(model.canvas.width) + 'x' + Math.round(model.canvas.height));
  }).catch(function (e) {
    report('ERR load ' + errText(e));
  });
})();
