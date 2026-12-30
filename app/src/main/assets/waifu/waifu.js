/* Live waifu layer for Buddy Local: Live2D (Cubism 2) anime girl, transparent background.
 * Modes:  index.html            -> chat screen (full figure, dark scrim so chat text stays readable)
 *         index.html?mode=bubble -> floating bubble (head/bust, no scrim, fully transparent)
 * Android calls window.waifuSetTalking(true/false) to lip-sync with Buddy's spoken replies.
 */
(function () {
  var params = new URLSearchParams(location.search);
  var mode = params.get('mode') || 'chat';
  var talking = false;
  var mouth = 0;
  var model = null;
  var mouthY = -1;
  var talkPhase = 0;

  function report(msg) { try { document.title = String(msg); } catch (e) {} }
  window.onerror = function (m, s, l) { report('ERR ' + m + ' @' + l); };

  window.waifuSetTalking = function (on) {
    talking = !!on;
    if (!talking) talkPhase = 0;
  };
  window.waifuTap = function () { // little reaction (expression/motion) if the app asks
    if (model) { try { model.motion('tap_body'); } catch (e) {} }
  };

  var scrim = document.getElementById('scrim');
  var glow = document.getElementById('glow');
  if (mode !== 'bubble') { scrim.className = 'on'; glow.className = 'on'; }

  if (!window.PIXI || !PIXI.live2d || !PIXI.live2d.Live2DModel) {
    report('ERR live2d library missing');
    return;
  }

  var app = new PIXI.Application({
    resizeTo: window,
    backgroundAlpha: 0,
    antialias: true,
    resolution: Math.min(window.devicePixelRatio || 1, 2),
    autoDensity: true,
    powerPreference: 'high-performance'
  });
  app.view.style.position = 'fixed';
  app.view.style.left = '0';
  app.view.style.top = '0';
  document.body.appendChild(app.view);

  function fit() {
    if (!model) return;
    var W = app.screen.width, H = app.screen.height;
    var mw = model.internalModel.originalWidth || model.width || 1;
    var mh = model.internalModel.originalHeight || model.height || 1;
    if (mode === 'bubble') {
      // head and shoulders filling the little round bubble
      var s = H / (mh * 0.36);
      model.scale.set(s);
      model.anchor.set(0.5, 0);
      model.position.set(W * 0.5, -mh * s * 0.035);
    } else {
      // full figure, standing at the bottom centre of the chat screen
      var s2 = Math.min((H * 1.02) / mh, (W * 1.35) / mw);
      model.scale.set(s2);
      model.anchor.set(0.5, 1);
      model.position.set(W * 0.5, H * 1.01);
    }
  }

  PIXI.live2d.Live2DModel.from('shizuku/shizuku.model.json', { autoInteract: false }).then(function (m) {
    model = m;
    app.stage.addChild(m);
    fit();
    window.addEventListener('resize', fit);
    try {
      var cm = m.internalModel.coreModel;
      mouthY = cm.getParamIndex('PARAM_MOUTH_OPEN_Y');
      m.internalModel.on('beforeModelUpdate', function () {
        if (mouthY < 0) return;
        var target = 0;
        if (talking) {
          talkPhase += 0.85;
          var base = 0.22 + 0.38 * Math.abs(Math.sin(talkPhase)) + 0.20 * Math.abs(Math.sin(talkPhase * 1.9 + 0.7));
          target = Math.max(0, Math.min(1, base));
        }
        mouth += (target - mouth) * (talking ? 0.55 : 0.35);
        try { cm.setParamFloat(mouthY, mouth); } catch (e) {}
      });
    } catch (e) { report('ERR mouth ' + e); }
    report('waifu-ready ' + Math.round(m.internalModel.originalWidth) + 'x' + Math.round(m.internalModel.originalHeight));
  }).catch(function (e) { report('ERR load ' + (e && e.message ? e.message : e)); });
})();
