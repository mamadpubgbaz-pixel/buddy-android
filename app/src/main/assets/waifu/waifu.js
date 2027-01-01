/* Full-body interactive waifu layer for Buddy Local: Iki engine (github.com/zeikar/iki), transparent background.
 * Modes:  index.html?size=small|medium|large|full -> chat screen (full body behind the chat, dark scrim, touch zones)
 *         index.html?mode=bubble                  -> floating bubble (small full body, no scrim, fully transparent)
 * Android calls window.waifuSetTalking / waifuTap / waifuReact / waifuAction / waifuSetMood / waifuSetScale /
 * waifuTouch, and reads the document title ('waifu-ready 1100x3692') for headless checks.
 * ?test=blush|hug|kiss|touch|talk|react runs self-checks and leaves the result in the document title.
 */
(function () {
  'use strict';

  var params = new URLSearchParams(location.search);
  var mode = params.get('mode') === 'bubble' ? 'bubble' : 'chat';
  var SIZES = { small: 0.55, medium: 0.75, large: 0.92, full: 1.0 };
  var size = SIZES[params.get('size')] ? params.get('size') : 'medium';
  var modelFile = (params.get('model') || 'waifu.iki').replace(/[^A-Za-z0-9_.-]/g, '');
  if (!modelFile) modelFile = 'waifu.iki';
  var testKind = params.get('test') || '';
  var testMode = !!testKind;
  var testNow = 1000000;

  var talking = false;
  var mouth = 0;
  var talkPhase = 0;
  var model = null;
  var player = null;
  var motion = null;
  var view = { x: 0, y: 0, width: 1100, height: 3692 };
  var face = { x: 0.5, y: 0.3 };
  var modelFace = { x: 0, y: 1377 };
  var figBounds = { top: 1706, bottom: -1684, centre: 11 };
  var pointer = null;
  var lastTapMotion = '';
  var smileTimer = 0;
  var reactionTimer = 0;
  var mood = 'idle';
  var scaleOverride = 0;
  var bigBusyUntil = 0;
  var fxLayer = null;
  var reactionSeq = 0;
  var currentReaction = '';
  var pendingReaction = '';
  var patCount = 0;
  var cheekCount = 0;
  var ready = false;

  function report(msg) { try { document.title = String(msg); } catch (e) {} }
  function errText(e) { return e && e.message ? e.message : String(e); }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  window.onerror = function (m, s, l) { report('ERR ' + m + ' @' + l); };

  var scrim = document.getElementById('scrim');
  var glow = document.getElementById('glow');
  fxLayer = document.getElementById('fx');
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

  /* ------------------------------------------------------------------ custom expressions & motions
   * Injected into the loaded model BEFORE new IkiMotion() (the engine copies model.expressions / model.motions there).
   * Only parameters the model actually declares are kept, so a swapped model with a smaller rig still loads. */
  var EXPRS = {
    blush: {
      desc: 'Strong visible blush with a shy, pleased smile.',
      fadeIn: 0.25, fadeOut: 0.35,
      params: [
        ['ParamCheek', 1, 'overwrite'],
        ['ParamEyeLSmile', 0.8, 'add'], ['ParamEyeRSmile', 0.8, 'add'],
        ['ParamEyeBallX', -0.5, 'add'],
        ['ParamAngleZ', 6, 'add'],
        ['ParamMouthForm', 0.4, 'add'],
        ['ParamMouthWidth', -0.3, 'add']
      ]
    },
    hug_face: {
      desc: 'Warm hug look: eyes gently closed, strong blush, leaning in.',
      fadeIn: 0.2, fadeOut: 0.35,
      params: [
        ['ParamEyeLOpen', 0.2, 'multiply'], ['ParamEyeROpen', 0.2, 'multiply'],
        ['ParamEyeLSmile', 1, 'add'], ['ParamEyeRSmile', 1, 'add'],
        ['ParamCheek', 1, 'overwrite'],
        ['ParamMouthForm', 0.6, 'add'],
        ['ParamAngleY', -5, 'add']
      ]
    },
    kiss_face: {
      desc: 'Kiss look: eyes closed, puckered little mouth, strong blush.',
      fadeIn: 0.2, fadeOut: 0.35,
      params: [
        ['ParamEyeLOpen', 0, 'multiply'], ['ParamEyeROpen', 0, 'multiply'],
        ['ParamEyeLSmile', 1, 'add'], ['ParamEyeRSmile', 1, 'add'],
        ['ParamMouthForm', -0.3, 'add'],
        ['ParamMouthWidth', -0.9, 'add'],
        ['ParamCheek', 1, 'overwrite'],
        ['ParamAngleZ', 5, 'add']
      ]
    },
    pout: {
      desc: 'Pouting with eyes aside: sulking, playfully offended, wanting to be coaxed.',
      fadeIn: 0.25, fadeOut: 0.35,
      params: [
        ['ParamMouthForm', -0.8, 'add'],
        ['ParamEyeBallX', 0.8, 'add'],
        ['ParamAngleZ', -6, 'add'],
        ['ParamBrowLAngle', -0.5, 'add'],
        ['ParamBrowRAngle', 0.5, 'add']
      ]
    },
    adore: {
      desc: 'Adoring, sparkling eyes with a rosy blush.',
      fadeIn: 0.25, fadeOut: 0.35,
      params: [
        ['ParamCheek', 1, 'overwrite'],
        ['ParamEyeLSmile', 1, 'add'], ['ParamEyeRSmile', 1, 'add'],
        ['ParamEyeLForm', 0.5, 'add'], ['ParamEyeRForm', 0.5, 'add'],
        ['ParamAngleZ', 7, 'add'],
        ['ParamMouthForm', 0.7, 'add'],
        ['ParamMouthWidth', 0.2, 'add']
      ]
    },
    happy_shy: {
      desc: 'Shy and happy: soft smiling eyes, blush, looking a little away.',
      fadeIn: 0.25, fadeOut: 0.35,
      params: [
        ['ParamCheek', 1, 'overwrite'],
        ['ParamEyeLOpen', 0.45, 'multiply'], ['ParamEyeROpen', 0.45, 'multiply'],
        ['ParamEyeLSmile', 1, 'add'], ['ParamEyeRSmile', 1, 'add'],
        ['ParamEyeBallY', -0.4, 'add'],
        ['ParamAngleZ', 5, 'add'],
        ['ParamMouthForm', 0.5, 'add']
      ]
    },
    annoyed_turn: {
      desc: 'Annoyed, turning the face away with a flat sideways look.',
      fadeIn: 0.2, fadeOut: 0.35,
      params: [
        ['ParamAngleX', -12, 'add'], ['ParamBodyAngleX', -6, 'add'],
        ['ParamEyeLForm', -1, 'add'], ['ParamEyeRForm', -1, 'add'],
        ['ParamMouthForm', -0.7, 'add'],
        ['ParamBrowLAngle', -0.4, 'add'], ['ParamBrowRAngle', 0.4, 'add'],
        ['ParamAngleZ', -4, 'add']
      ]
    }
  };

  var MOTIONS = {
    Hug: {
      desc: 'Open-armed hug: arms raised and drawn in, leaning forward with a warm blush.',
      duration: 2.4, fadeIn: 0.15, fadeOut: 0.35,
      curves: [
        ['ParamArmL', [[0, 0], [0.55, 18], [1.75, 18], [2.4, 0]]],
        ['ParamArmR', [[0, 0], [0.55, 18], [1.75, 18], [2.4, 0]]],
        ['ParamElbowL', [[0, 0], [0.55, 55], [1.75, 55], [2.4, 0]]],
        ['ParamElbowR', [[0, 0], [0.55, 55], [1.75, 55], [2.4, 0]]],
        ['ParamArmPoseL', [[0, 0], [0.5, 1], [1.8, 1], [2.4, 0]]],
        ['ParamArmPoseR', [[0, 0], [0.5, 1], [1.8, 1], [2.4, 0]]],
        ['ParamArmPoseAngleL', [[0, 0], [0.55, -10], [1.75, -10], [2.4, 0]]],
        ['ParamArmPoseAngleR', [[0, 0], [0.55, -10], [1.75, -10], [2.4, 0]]],
        ['ParamBodyAngleY', [[0, 0], [0.55, -6], [1.75, -6], [2.4, 0]]],
        ['ParamAngleY', [[0, 0], [0.55, -6], [1.75, -6], [2.4, 0]]]
      ]
    },
    Kiss: {
      desc: 'Blowing a kiss: leaning in, hands raised, blushing.',
      duration: 2.2, fadeIn: 0.2, fadeOut: 0.4,
      curves: [
        ['ParamBodyAngleY', [[0, 0], [0.5, -8], [1.6, -8], [2.2, 0]]],
        ['ParamAngleY', [[0, 0], [0.5, -10], [1.6, -10], [2.2, 0]]],
        ['ParamAngleZ', [[0, 0], [0.5, 4], [1.6, 4], [2.2, 0]]],
        ['ParamArmPoseL', [[0, 0], [0.45, 0.9], [1.65, 0.9], [2.2, 0]]],
        ['ParamArmPoseR', [[0, 0], [0.45, 0.9], [1.65, 0.9], [2.2, 0]]],
        ['ParamElbowL', [[0, 0], [0.45, 45], [1.65, 45], [2.2, 0]]],
        ['ParamElbowR', [[0, 0], [0.45, 45], [1.65, 45], [2.2, 0]]],
        ['ParamCheek', [[0, 0], [0.45, 1], [1.65, 1], [2.2, 0]]]
      ]
    },
    PatHead: {
      desc: 'A happy little head tilt and sway when patted.',
      duration: 0.9, fadeIn: 0.1, fadeOut: 0.2,
      curves: [
        ['ParamAngleZ', [[0, 0], [0.25, 5], [0.55, -4], [0.9, 0]]],
        ['ParamAngleY', [[0, 0], [0.2, -4], [0.6, -2], [0.9, 0]]]
      ]
    },
    CheekPoke: {
      desc: 'A flinch and turn away when a cheek is poked.',
      duration: 0.8, fadeIn: 0.08, fadeOut: 0.2,
      curves: [
        ['ParamAngleX', [[0, 0], [0.18, 8], [0.45, -6], [0.8, 0]]],
        ['ParamAngleZ', [[0, 0], [0.18, -6], [0.45, 4], [0.8, 0]]]
      ]
    },
    HoldHand: {
      desc: 'Holding a hand: one arm raised gently, head tilting.',
      duration: 1.5, fadeIn: 0.15, fadeOut: 0.3,
      curves: [
        ['ParamArmPoseR', [[0, 0], [0.4, 1], [1.1, 1], [1.5, 0]]],
        ['ParamElbowR', [[0, 0], [0.4, 35], [1.1, 35], [1.5, 0]]],
        ['ParamAngleZ', [[0, 0], [0.4, 6], [1.1, 4], [1.5, 0]]]
      ]
    },
    Dance: {
      desc: 'A happy little sway and arm dance.',
      duration: 2.4, fadeIn: 0.15, fadeOut: 0.35,
      curves: [
        ['ParamBodyAngleZ', [[0, 0], [0.4, 8], [1.0, -8], [1.6, 8], [2.1, -5], [2.4, 0]]],
        ['ParamArmL', [[0, 0], [0.4, 20], [1.0, 6], [1.6, 20], [2.1, 5], [2.4, 0]]],
        ['ParamArmR', [[0, 0], [0.4, 20], [1.0, 6], [1.6, 20], [2.1, 5], [2.4, 0]]],
        ['ParamElbowL', [[0, 0], [0.4, 45], [1.0, 15], [1.6, 45], [2.1, 10], [2.4, 0]]],
        ['ParamElbowR', [[0, 0], [0.4, 45], [1.0, 15], [1.6, 45], [2.1, 10], [2.4, 0]]],
        ['ParamAngleZ', [[0, 0], [0.4, 6], [1.0, -6], [1.6, 6], [2.1, -4], [2.4, 0]]]
      ]
    }
  };

  function injectAnimations(m) {
    var declared = {};
    (m.parameters || []).forEach(function (p) { if (p && p.id) declared[p.id] = true; });
    if (!Array.isArray(m.expressions)) m.expressions = [];
    if (!m.motions || typeof m.motions !== 'object') m.motions = {};
    var haveExpr = {}, haveMotion = {};
    m.expressions.forEach(function (e) { if (e && e.id) haveExpr[e.id] = true; });
    Object.keys(m.motions).forEach(function (g) { haveMotion[g] = true; });

    Object.keys(EXPRS).forEach(function (id) {
      if (haveExpr[id]) return;
      var spec = EXPRS[id];
      var out = [], seen = {};
      spec.params.forEach(function (row) {
        var pid = row[0];
        if (!declared[pid] || seen[pid]) return;
        seen[pid] = true;
        out.push({ parameter: pid, value: row[1], blend: row[2] || 'add' });
      });
      if (!out.length) return;
      var ex = { id: id, description: spec.desc, parameters: out };
      if (typeof spec.fadeIn === 'number') ex.fadeIn = spec.fadeIn;
      if (typeof spec.fadeOut === 'number') ex.fadeOut = spec.fadeOut;
      m.expressions.push(ex);
    });

    Object.keys(MOTIONS).forEach(function (group) {
      if (haveMotion[group]) return;
      var spec = MOTIONS[group];
      var curves = [], seen = {};
      spec.curves.forEach(function (row) {
        var pid = row[0];
        if (!declared[pid] || seen[pid]) return;
        seen[pid] = true;
        curves.push({ parameter: pid, keys: row[1].map(function (k) { return [k[0], k[1]]; }) });
      });
      if (!curves.length) return;
      var clip = { description: spec.desc, duration: spec.duration, curves: curves };
      if (typeof spec.fadeIn === 'number') clip.fadeIn = spec.fadeIn;
      if (typeof spec.fadeOut === 'number') clip.fadeOut = spec.fadeOut;
      m.motions[group] = [clip];
    });
  }

  /* ------------------------------------------------------------------ reactions */
  var REACTIONS = {
    hug: { expr: 'hug_face', motion: 'Hug', holdMs: 3200, busyMs: 2300, fx: 'heart' },
    kiss: { expr: 'kiss_face', motion: 'Kiss', holdMs: 3200, busyMs: 2100, fx: 'kiss' },
    blush: { expr: 'blush', motion: '', holdMs: 2600, fx: 'heart' },
    shy: { expr: 'happy_shy', motion: 'Tilt', holdMs: 2600 },
    smile: { expr: 'smile', motion: '', holdMs: 2400 },
    laugh: { expr: 'laugh', motion: 'Giggle', holdMs: 2400 },
    wink: { expr: 'wink', motion: 'Wink', holdMs: 1800 },
    pout: { expr: 'pout', motion: 'TurnAway', holdMs: 2800 },
    angry: { expr: 'angry', motion: 'Shake', holdMs: 2400 },
    sad: { expr: 'sad', motion: 'Droop', holdMs: 3000 },
    surprised: { expr: 'surprised', motion: 'Flinch', holdMs: 1800 },
    nervous: { expr: 'nervous', motion: 'Tilt', holdMs: 2400 },
    relieved: { expr: 'relieved', motion: 'Nod', holdMs: 2400 },
    smug: { expr: 'smug', motion: '', holdMs: 2400 },
    unimpressed: { expr: 'unimpressed', motion: 'TurnAway', holdMs: 2600 },
    wave: { expr: 'smile', motion: 'Wave', holdMs: 2400 },
    dance: { expr: 'smile', motion: 'Dance', fx: 'heart', holdMs: 2800 },
    nod: { expr: '', motion: 'Nod', holdMs: 300 },
    shake: { expr: '', motion: 'Shake', holdMs: 300 },
    tilt: { expr: '', motion: 'Tilt', holdMs: 300 },
    flinch: { expr: '', motion: 'Flinch', holdMs: 300 },
    // touch reactions (one per body zone)
    tap_head: { expr: 'smile', motion: 'PatHead', fx: 'heart', holdMs: 1600 },
    tap_cheek: { expr: 'surprised', motion: 'CheekPoke', holdMs: 1500 },
    tap_eye: { expr: 'happy_shy', motion: 'Wink', holdMs: 1900 },
    tap_mouth: { expr: 'blush', motion: 'Flinch', fx: 'heart', holdMs: 2000 },
    tap_arm: { expr: 'adore', motion: 'HoldHand', fx: 'heart', holdMs: 2400 },
    tap_hand: { expr: 'happy_shy', motion: 'HoldHand', fx: 'heart', holdMs: 2400 },
    tap_torso: { expr: 'shy', motion: 'Tilt', holdMs: 1800 },
    tap_legs: { expr: 'pout', motion: 'Flinch', holdMs: 1800 }
  };

  var TOUCH_REACTION = {
    head: 'tap_head',
    cheek: 'tap_cheek',
    eye: 'tap_eye',
    mouth: 'tap_mouth',
    arm: 'tap_arm',
    hand: 'tap_hand',
    torso: 'tap_torso',
    legs: 'tap_legs'
  };

  function hasExpr(id) {
    return !!(model && Array.isArray(model.expressions) && model.expressions.some(function (e) { return e && e.id === id; }));
  }
  function hasMotion(group) {
    return !!(model && model.motions && Array.isArray(model.motions[group]) && model.motions[group].length);
  }

  function showFx(kind) {
    if (!fxLayer) return;
    while (fxLayer.childNodes.length > 10) fxLayer.removeChild(fxLayer.firstChild);
    var W = Math.max(1, window.innerWidth || 1), H = Math.max(1, window.innerHeight || 1);
    var count = kind === 'kiss' ? 4 : 3;
    for (var i = 0; i < count; i++) {
      var el = document.createElement('span');
      var lead = (i === 0);
      if (kind === 'kiss' && lead) {
        el.className = 'kiss';
        el.textContent = '💋';
      } else {
        el.className = lead ? 'heart' : 'heart small';
        el.textContent = '♥';
      }
      var dx = (Math.random() - 0.5) * 0.5 * W;
      var dy = (Math.random() - 0.5) * 0.16 * H;
      el.style.left = (50 + (dx / W) * 100).toFixed(1) + '%';
      el.style.top = (58 + (dy / H) * 100).toFixed(1) + '%';
      el.style.animationDelay = (i * 90) + 'ms';
      fxLayer.appendChild(el);
      (function (node, ms) {
        setTimeout(function () { if (node.parentNode) node.parentNode.removeChild(node); }, ms);
      })(el, 1900 + i * 90);
    }
  }

  function applyMood() {
    if (!motion) return;
    try {
      var loop = mood === 'thinking' ? 'Thinking' : mood === 'listening' ? 'Listening' : 'Idle';
      motion.setLoop(loop);
    } catch (e) { report('ERR mood ' + errText(e)); }
  }

  window.waifuSetMood = function (state) {
    var s = String(state || 'idle').toLowerCase();
    mood = (s === 'thinking' || s === 'listening') ? s : 'idle';
    applyMood();
  };

  window.waifuReact = function (name) {
    var key = String(name == null ? '' : name).toLowerCase().replace(/[^a-z_]/g, '');
    if (!key) return null;
    if (key === 'idle' || key === 'listening' || key === 'thinking') {
      window.waifuSetMood(key);
      return key;
    }
    if (!REACTIONS[key]) key = 'smile';
    if (!motion) { pendingReaction = key; return key; }
    var now = performance.now();
    var big = (key === 'hug' || key === 'kiss');
    var active = null;
    try { active = motion.activeMotion(); } catch (e) {}
    var bigPlaying = (active && (active.group === 'Hug' || active.group === 'Kiss')) || now < bigBusyUntil;
    if (bigPlaying && !big) return key; // (a weaker reaction does not cut into a hug or kiss)
    var spec = REACTIONS[key];
    try {
      var seq = ++reactionSeq;
      currentReaction = key;
      pendingReaction = '';
      if (reactionTimer) { clearTimeout(reactionTimer); reactionTimer = 0; }
      if (smileTimer) { clearTimeout(smileTimer); smileTimer = 0; }
      if (big) bigBusyUntil = now + (spec.busyMs || 2200);
      var expr = spec.expr && hasExpr(spec.expr) ? spec.expr : '';
      if (expr) motion.playExpression(expr);
      else if (spec.expr === '') motion.stopExpression();
      if (spec.motion && hasMotion(spec.motion)) motion.playMotion(spec.motion, 0);
      if (spec.fx) showFx(spec.fx);
      if (expr) {
        var hold = spec.holdMs || 2400;
        reactionTimer = setTimeout(function () {
          reactionTimer = 0;
          if (seq !== reactionSeq || !motion) return;
          try { motion.stopExpression(); } catch (e) { report('ERR react ' + errText(e)); }
        }, hold);
      }
    } catch (e) {
      report('ERR react ' + errText(e));
    }
    return key;
  };

  window.waifuAction = function (name) { return window.waifuReact(name); };

  window.waifuSetTalking = function (on) {
    talking = !!on;
    if (!talking) talkPhase = 0;
  };

  var GENTLE = ['Bounce', 'Giggle', 'Nod', 'Tilt', 'Wink', 'Wave', 'Bow', 'Swaying'];

  window.waifuTap = function () {
    if (!motion || !model) return;
    var now = performance.now();
    var active = null;
    try { active = motion.activeMotion(); } catch (e) {}
    if (now < bigBusyUntil || (active && (active.group === 'Hug' || active.group === 'Kiss'))) return; // (never interrupts a hug or kiss)
    try {
      var groups = GENTLE.filter(function (g) { return hasMotion(g); });
      if (!groups.length) groups = Object.keys(model.motions || {}).filter(function (g) { return hasMotion(g); });
      if (groups.length) {
        var pick = groups[Math.floor(Math.random() * groups.length)];
        if (groups.length > 1 && pick === lastTapMotion) pick = groups[(groups.indexOf(pick) + 1) % groups.length];
        lastTapMotion = pick;
        motion.playMotion(pick, 0);
      }
      if (hasExpr('smile')) {
        var seq = ++reactionSeq;
        currentReaction = 'tap';
        if (reactionTimer) { clearTimeout(reactionTimer); reactionTimer = 0; }
        motion.playExpression('smile');
        if (smileTimer) clearTimeout(smileTimer);
        smileTimer = setTimeout(function () {
          smileTimer = 0;
          if (seq !== reactionSeq || !motion) return;
          try { motion.stopExpression(); } catch (e) { report('ERR tap ' + errText(e)); }
        }, 2500);
      }
    } catch (e) { report('ERR tap ' + errText(e)); }
  };

  /* ------------------------------------------------------------------ framing */
  function figureBounds(m) {
    var top = -Infinity, bottom = Infinity, left = Infinity, right = -Infinity;
    (m.parts || []).forEach(function (p) {
      if (!p || !p.transform) return;
      var y = p.transform.y || 0, x = p.transform.x || 0, h = p.height || 0, w = p.width || 0;
      top = Math.max(top, y + h / 2);
      bottom = Math.min(bottom, y - h / 2);
      left = Math.min(left, x - w / 2);
      right = Math.max(right, x + w / 2);
    });
    if (!isFinite(top) || !isFinite(bottom) || !isFinite(left) || !isFinite(right) || top <= bottom) {
      var mh = (m.canvas && m.canvas.height) || 3692, mw = (m.canvas && m.canvas.width) || 1100;
      return { top: mh / 2, bottom: -mh / 2, left: -mw / 2, right: mw / 2, centre: 0 };
    }
    return { top: top, bottom: bottom, left: left, right: right, centre: (top + bottom) / 2 };
  }

  function irisMid(m) {
    var irises = (m.parts || []).filter(function (p) { return p && /^iris_[LR]$/.test(p.id) && p.transform; });
    if (irises.length !== 2) return null;
    return { x: (irises[0].transform.x + irises[1].transform.x) / 2, y: (irises[0].transform.y + irises[1].transform.y) / 2 };
  }

  function faceIn(m, v) {
    var mid = irisMid(m);
    if (!mid) return { x: 0.5, y: mode === 'bubble' ? 0.5 : 0.3 };
    return {
      x: 0.5 + (mid.x - v.x) / v.width,
      y: 0.5 - (mid.y - v.y) / v.height
    };
  }

  function fit() {
    if (!model || !player) return;
    var W = Math.max(1, window.innerWidth || 1);
    var H = Math.max(1, window.innerHeight || 1);
    var mw = (model.canvas && model.canvas.width) || 1100;
    var mh = (model.canvas && model.canvas.height) || 3692;
    var modelW = mw * 1.12;
    var modelH = mh * 1.02; // (room for raised arms / Wave)
    var f = scaleOverride || (mode === 'bubble' && !params.get('size') ? 0.95 : (SIZES[size] || 0.75));
    // (scale the height to f, but never narrower than the figure: head to toe stays in frame at every size)
    var viewH = Math.max(modelH / f, modelW * H / W);
    var viewW = viewH * W / H;
    if (mode === 'bubble') {
      view = { x: 0, y: figBounds.centre, width: viewW, height: viewH };
    } else {
      view = { x: 0, y: -mh / 2 + viewH / 2 - mh * 0.015, width: viewW, height: viewH };
    }
    face = faceIn(model, view);
    try { player.setView(view); } catch (e) { report('ERR view ' + errText(e)); }
  }

  window.waifuSetScale = function (f) {
    var n = Number(f);
    if (!isFinite(n)) return;
    scaleOverride = clamp(n, 0.35, 1.25);
    fit();
  };

  /* ------------------------------------------------------------------ touch zones */
  function canvasSize() {
    return {
      w: Math.max(1, canvas.clientWidth || window.innerWidth || 1),
      h: Math.max(1, canvas.clientHeight || window.innerHeight || 1)
    };
  }

  function modelPoint(x, y) {
    var cs = canvasSize();
    return {
      x: view.x + (x / cs.w - 0.5) * view.width,
      y: view.y - (y / cs.h - 0.5) * view.height
    };
  }

  function hipY() {
    return figBounds.bottom + 0.42 * (figBounds.top - figBounds.bottom);
  }

  function geoZone(x, y) {
    var cs = canvasSize();
    if (!(x >= 0 && x <= cs.w && y >= 0 && y <= cs.h)) return 'none';
    var p = modelPoint(x, y);
    var fx = modelFace.x, fy = modelFace.y;
    var dx = p.x - fx, dy = fy - p.y; // (dy > 0 is below the eye line)
    var ax = Math.abs(dx);
    if (p.y > figBounds.top + 130 || p.y < figBounds.bottom - 40 || ax > 450) return 'none';
    // head, hair and face features
    if (dy >= -370 && dy <= 215 && ax <= 245) {
      if (dy >= 95 && dy <= 170 && ax <= 48) return 'mouth';
      if (dy >= -40 && dy <= 40 && ax >= 35 && ax <= 155) return 'eye';
      if (dy >= 22 && dy <= 115 && ax >= 55 && ax <= 180) return 'cheek';
      return 'head';
    }
    // arms and hands hanging at the sides
    if (ax >= 205 && p.y <= figBounds.top - 180 && p.y >= figBounds.bottom + 80) {
      if (ax <= 340 && dy >= 420 && dy <= 1380) return 'hand';
      return 'arm';
    }
    if (ax <= 330) {
      if (p.y < hipY()) return 'legs';
      return 'torso';
    }
    return 'none';
  }

  function zoneOf(part, x, y) {
    if (part && typeof part === 'string') {
      if (/^blush_/.test(part)) return 'cheek';
      if (/^(iris|eye|lash)/.test(part)) return 'eye';
      if (/^(mouth_|lip_)/.test(part)) return 'mouth';
      if (/^forearm_pose_/.test(part)) return 'hand';
      if (/^(arm_|elbow_|forearm_)/.test(part)) return 'arm';
      if (/^(hair_|nose$|brow_)/.test(part)) return 'head';
      if (/^face$/.test(part)) return geoZone(x, y); // (the face mesh covers the mouth too: let the geometry pick the feature)
      if (/^body$/.test(part)) {
        var p = modelPoint(x, y);
        return p.y < hipY() ? 'legs' : 'torso';
      }
    }
    return geoZone(x, y);
  }

  window.waifuTouch = function (x, y) {
    if (!player || !motion || !model) return 'none';
    var px = Number(x), py = Number(y);
    if (!isFinite(px) || !isFinite(py)) return 'none';
    var cs = canvasSize();
    if (!(px >= 0 && px <= cs.w && py >= 0 && py <= cs.h)) return 'none';
    var part;
    try { if (typeof player.hitTest === 'function') part = player.hitTest(px, py); } catch (e) { part = undefined; }
    var zone = zoneOf(part, px, py);
    if (zone === 'none') return zone;
    var react = TOUCH_REACTION[zone];
    if (zone === 'head') {
      patCount++;
      cheekCount = 0;
      if (patCount >= 3) { patCount = 0; react = 'hug'; } // (she initiates a hug on the third pat)
    } else if (zone === 'cheek') {
      cheekCount++;
      patCount = 0;
      if (cheekCount >= 3) { cheekCount = 0; react = 'kiss'; } // (a kiss on the third cheek touch)
    } else {
      patCount = 0;
      cheekCount = 0;
    }
    if (react) window.waifuReact(react);
    return zone;
  };

  /** Model-space point -> CSS pixels in the canvas (for tests). */
  function toScreen(mx, my) {
    var cs = canvasSize();
    return {
      x: (0.5 + (mx - view.x) / view.width) * cs.w,
      y: (0.5 - (my - view.y) / view.height) * cs.h
    };
  }

  /* ------------------------------------------------------------------ gaze & frame loop */
  function gazeFromPointer() {
    if (!motion || mode === 'bubble') return;
    if (!pointer) { motion.clearGazeTarget(); return; }
    var rect = canvas.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) { motion.clearGazeTarget(); return; }
    var gx = clamp((pointer.x - rect.left - rect.width * face.x) / (rect.width / 2), -1, 1);
    var gy = clamp((rect.top + rect.height * face.y - pointer.y) / (rect.height / 2), -1, 1);
    motion.setGazeTarget(gx, gy);
  }

  function applyMouth() {
    // Everything the host owns is written AFTER update(), so it wins over expressions and clips:
    // lip-sync on ParamMouthOpenY.
    var target = 0;
    if (talking) {
      talkPhase += 0.85;
      var base = 0.22 + 0.38 * Math.abs(Math.sin(talkPhase)) + 0.20 * Math.abs(Math.sin(talkPhase * 1.9 + 0.7));
      target = Math.max(0, Math.min(1, base));
    }
    mouth += (target - mouth) * (talking ? 0.55 : 0.35);
    if (mouth < 0.001) mouth = 0;
    player.setParameter(Iki.StandardParameter.MouthOpen, mouth);
  }

  /** Deterministic stepping for ?test= (rAF frame rate in software-rendered headless Chromium is too slow/unsteady). */
  function advance(seconds) {
    var steps = Math.max(1, Math.round(seconds * 50));
    for (var i = 0; i < steps; i++) {
      testNow += 20;
      motion.update(testNow);
      applyMouth();
    }
    player.renderFrame();
  }

  function frame(now) {
    if (!motion || !player) return;
    try {
      if (!testMode) {
        gazeFromPointer();
        motion.update(now);
        applyMouth();
      }
      player.renderFrame();
    } catch (e) {
      report('ERR frame ' + errText(e));
    } finally {
      requestAnimationFrame(frame);
    }
  }

  window.addEventListener('resize', function () { fit(); });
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

  /* ------------------------------------------------------------------ model loading (sync XHR first, then fetch) */
  function syncXhr(url) {
    var xhr = new XMLHttpRequest();
    xhr.open('GET', url, false); // (file:// under headless virtual time: async fetch can stall; sync XHR is proven)
    xhr.send();
    if (xhr.status === 0 || (xhr.status >= 200 && xhr.status < 300)) return xhr.responseText;
    throw new Error('xhr ' + xhr.status);
  }

  function fetchAsync(url) {
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('fetch ' + r.status);
      return r.text();
    });
  }

  function loadModelText(url) {
    return new Promise(function (resolve, reject) {
      if (location.protocol !== 'file:' && typeof fetch === 'function') {
        fetchAsync(url).then(resolve, function () {
          try { resolve(syncXhr(url)); } catch (e) { reject(e); }
        });
        return;
      }
      try {
        resolve(syncXhr(url));
      } catch (e1) {
        if (typeof fetch === 'function') fetchAsync(url).then(resolve, function () { reject(e1); });
        else reject(e1);
      }
    });
  }

  /* ------------------------------------------------------------------ self tests (?test=...) */
  function runTest(kind) {
    var results = [];
    function pass(name, ok, extra) {
      results.push((ok ? 'PASS ' : 'FAIL ') + name + (extra !== undefined && extra !== null ? '(' + extra + ')' : ''));
    }
    function finish() {
      var bad = results.filter(function (r) { return r.indexOf('FAIL') === 0; });
      report('TEST ' + kind + ' ' + (bad.length ? 'FAILED ' : 'OK ') + results.join(' '));
    }
    function gp(id) {
      try { return player.getParameter(id); } catch (e) { return NaN; }
    }
    function activeGroup() {
      try { var a = motion.activeMotion(); return a ? a.group : ''; } catch (e) { return ''; }
    }
    function activeLoop() {
      try { return motion.activeLoop(); } catch (e) { return ''; }
    }
    if (kind === 'blush') {
      window.waifuReact('blush');
      advance(1.0);
      pass('cheek', gp('ParamCheek') >= 0.9, gp('ParamCheek'));
      pass('smileEyes', gp('ParamEyeLSmile') >= 0.5, gp('ParamEyeLSmile'));
      finish();
    } else if (kind === 'hug') {
      window.waifuReact('hug');
      var fxHug = !!(fxLayer && fxLayer.querySelector('.heart'));
      advance(0.9);
      pass('motion', activeGroup() === 'Hug', activeGroup());
      pass('cheek', gp('ParamCheek') >= 0.9, gp('ParamCheek'));
      pass('armUp', gp('ParamArmL') > 4, gp('ParamArmL'));
      pass('fx', fxHug);
      window.waifuReact('angry'); // (a weaker reaction while the hug plays: ignored)
      advance(0.1);
      pass('busyGuard', gp('ParamEyeLForm') > -0.3, gp('ParamEyeLForm'));
      finish();
    } else if (kind === 'kiss') {
      window.waifuReact('kiss');
      var fxKiss = !!(fxLayer && fxLayer.querySelector('.kiss'));
      advance(0.9);
      pass('motion', activeGroup() === 'Kiss', activeGroup());
      pass('cheek', gp('ParamCheek') >= 0.9, gp('ParamCheek'));
      pass('elbow', gp('ParamElbowL') > 5, gp('ParamElbowL'));
      pass('fx', fxKiss);
      finish();
    } else if (kind === 'touch') {
      var zones = [
        ['head', 0, 1580, function () { return gp('ParamEyeLSmile') >= 0.5; }, 'smile'],
        ['cheek', -107, 1329, function () { return gp('ParamBrowLY') >= 0.6; }, 'surprised'],
        ['eye', 84, 1377, function () { return gp('ParamCheek') >= 0.9 && gp('ParamEyeLSmile') >= 0.5; }, 'happy_shy'],
        ['mouth', 0, 1253, function () { return gp('ParamMouthWidth') <= -0.15; }, 'blush'],
        ['arm', 420, 300, function () { return gp('ParamEyeLForm') >= 0.3 && gp('ParamCheek') >= 0.9; }, 'adore'],
        ['torso', 0, 800, function () { return gp('ParamMouthX') <= -0.15; }, 'shy'],
        ['legs', 0, -1100, function () { return gp('ParamEyeBallX') >= 0.4; }, 'pout']
      ];
      for (var i = 0; i < zones.length; i++) {
        var z = zones[i];
        var pt = toScreen(z[1], z[2]);
        var got = window.waifuTouch(pt.x, pt.y);
        var zoneOk = got === z[0] || (z[0] === 'arm' && got === 'hand');
        advance(0.62);
        pass(z[0], zoneOk && z[3](), got + ',' + z[4]);
      }
      var none = window.waifuTouch(1, 1);
      pass('none', none === 'none', none);
      finish();
    } else if (kind === 'talk') {
      var samples = [];
      window.waifuSetTalking(true);
      for (var n = 0; n < 10; n++) {
        advance(0.11);
        samples.push(gp('ParamMouthOpenY'));
      }
      var mx = Math.max.apply(null, samples), mn = Math.min.apply(null, samples);
      pass('mouthMoves', mx > 0.15 && (mx - mn) > 0.08, mx.toFixed(2) + '..' + mn.toFixed(2));
      window.waifuSetTalking(false);
      advance(1.1);
      pass('mouthCloses', gp('ParamMouthOpenY') < 0.05, gp('ParamMouthOpenY'));
      var beforeW = view.width;
      window.waifuTap();
      window.waifuSetScale(0.8);
      pass('scale', view.width !== beforeW && view.width > 0, Math.round(view.width));
      advance(0.2);
      pass('tapMotion', activeGroup() !== '', activeGroup());
      finish();
    } else if (kind === 'react') {
      window.waifuReact('angry');
      advance(0.7);
      pass('angry', gp('ParamEyeLForm') <= -0.5 && gp('ParamMouthForm') <= -0.4, gp('ParamEyeLForm') + ',' + gp('ParamMouthForm'));
      window.waifuReact('unimpressed');
      advance(0.7);
      pass('unimpressed', gp('ParamEyeLOpen') <= 0.65, gp('ParamEyeLOpen'));
      window.waifuReact('laugh');
      advance(0.7);
      pass('laugh', gp('ParamEyeLOpen') <= 0.15 && gp('ParamEyeLSmile') >= 0.5, gp('ParamEyeLOpen') + ',' + gp('ParamEyeLSmile'));
      window.waifuSetMood('thinking');
      advance(0.3);
      pass('thinkingLoop', activeLoop() === 'Thinking', activeLoop());
      window.waifuSetMood('idle');
      advance(0.3);
      pass('idleLoop', activeLoop() === 'Idle', activeLoop());
      finish();
    } else {
      report('TEST ' + kind + ' UNKNOWN');
    }
  }

  /* ------------------------------------------------------------------ load */
  loadModelText(modelFile).then(function (text) {
    var loaded = Iki.loadIkiModel(text);
    injectAnimations(loaded); // (before new IkiMotion: the engine copies expressions/motions in its constructor)
    model = loaded;
    return player.load(loaded).then(function (res) { return { model: loaded, res: res }; });
  }).then(function (out) {
    model = out.model;
    var failed = out.res && out.res.failedTextures ? out.res.failedTextures : [];
    if (failed.length) { report('ERR textures ' + failed.join(',')); return; }
    figBounds = figureBounds(model);
    var mid = irisMid(model);
    if (mid) modelFace = mid;
    fit();
    motion = new Iki.IkiMotion(
      model,
      function (id) { return player.getParameter(id); },
      function (id, value) { player.setParameter(id, value); }
    );
    ready = true;
    applyMood();
    if (pendingReaction) {
      var pr = pendingReaction;
      pendingReaction = '';
      window.waifuReact(pr);
    }
    frame(performance.now());
    report('waifu-ready ' + Math.round(model.canvas.width) + 'x' + Math.round(model.canvas.height));
    if (testKind) { motion.update(testNow); setTimeout(function () { runTest(testKind); }, 250); }
  }).catch(function (e) {
    report('ERR load ' + errText(e));
  });
})();
