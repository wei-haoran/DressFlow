/* DressFlow project page: method comparison viewer.
   One atlas video per case (one tile per method, same frames, same camera); tracks are drawn on top from the
   per-frame 3D positions, with the same maths as the original comparison viewer:
   pinhole projection, centripetal Catmull-Rom trails (alpha 0.5), newest segment opaque, oldest at 0.6.
   Playback is seek-driven, so every drawn frame is exact. No dependencies. */
(function () {
  'use strict';
  var root = document.getElementById('cmp'), IDX = window.DFCompareIndex;
  if (!root || !IDX) return;

  var LABEL = { ours: 'DressFlow (ours)', textured: 'DressFlow (ours), textured', SeqAvatar: 'SeqAvatar', GauSTAR: 'GauSTAR', TrackerSplat: 'TrackerSplat', GT: 'Ground truth' };
  var ORDER = ['TrackerSplat', 'SeqAvatar', 'GauSTAR', 'ours', 'GT'];
  var TRACKS_FROM = {}; IDX.methods.forEach(function (m) { TRACKS_FROM[m.key] = m.tracks_from; });
  var DEF = IDX.default_tracks;                     // trail 4, line 3 px, point 4 px, 500 tracks, curve, 8 sub-steps, oldest opacity 0.6
  var BASE = 'assets/compare/';

  var S = { clip: IDX.clips[0].id, mode: 'split', split: 0.5, trail: DEF.trail, speed: 1, textured: false, a: 'ours', b: 'SeqAvatar', playing: false, t: 0 };
  var CLIPS = {}, pending = {}, cur = null, panels = [], token = 0, visible = false, wantPlay = true, started = false;

  /* ---------------------------------------------------------------- data */
  function hexbuf(s) { var n = s.length >> 1, u = new Uint8Array(n); for (var i = 0, j = 0; i < n; i++, j += 2) { var a = s.charCodeAt(j), b = s.charCodeAt(j + 1); u[i] = ((a > 57 ? a - 87 : a - 48) << 4) | (b > 57 ? b - 87 : b - 48); } return u.buffer; }
  window.DFCompare = {
    add: function (o) {
      var buf = hexbuf(o.bin_hex), L = o.layout; delete o.bin_hex;
      o.KC = new Float32Array(buf, L.KC[0], L.KC[1] >> 2); o.G = new Float32Array(buf, L.G[0], L.G[1] >> 2); o.cols = new Uint8Array(buf, L.cols[0], L.cols[1]);
      Object.keys(o.tracks).forEach(function (k) {
        var m = o.tracks[k], q = new Uint16Array(buf, L['XS_' + k][0], L['XS_' + k][1] >> 1), X = new Float32Array(q.length);
        for (var i = 0; i < q.length; i++) { var c = i % 3; X[i] = q[i] === 65535 ? NaN : m.min[c] + q[i] * m.scale[c]; }
        m.XS = X;
        m.front = new Uint8Array(buf, L['front_' + k][0], L['front_' + k][1]);
        m.vis = new Uint8Array(buf, L['vis_' + k][0], L['vis_' + k][1]);
        m.hvis = new Uint8Array(buf, L['hvis_' + k][0], L['hvis_' + k][1]);
      });
      CLIPS[o.id] = o; (pending[o.id] || []).forEach(function (f) { f(o); }); delete pending[o.id];
    }
  };
  function loadClip(id) {
    return new Promise(function (res, rej) {
      if (CLIPS[id]) return res(CLIPS[id]);
      var first = !pending[id]; (pending[id] = pending[id] || []).push(res);
      if (!first) return;
      var s = document.createElement('script'); s.src = BASE + id + '.js';
      s.onerror = function () { delete pending[id]; rej(new Error('Cannot load ' + s.src)); };
      document.head.appendChild(s);
    });
  }
  function bit(a, k) { return (a[k >> 3] >> (7 - (k & 7))) & 1; }

  /* ---------------------------------------------------------------- DOM */
  function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; }
  function chip(text, title) { var b = el('button', 'chip', text); b.type = 'button'; b.setAttribute('aria-pressed', 'false'); if (title) b.title = title; return b; }

  root.tabIndex = 0;
  var bar1 = el('div', 'cmp__bar'), bar2 = el('div', 'cmp__bar'), stage = el('div', 'cmp__stage'), grid = el('div', 'cmp__grid'), msg = el('div', 'cmp__msg', 'Loading the comparison'), foot = el('div', 'cmp__foot');
  var vid = document.createElement('video'); vid.muted = true; vid.playsInline = true; vid.setAttribute('playsinline', ''); vid.preload = 'auto'; vid.style.display = 'none';
  stage.appendChild(grid); stage.appendChild(msg); root.appendChild(bar1); root.appendChild(bar2); root.appendChild(stage); root.appendChild(foot); root.appendChild(vid);

  // cases
  var gReal = el('div', 'cmp__grp', '<span>Real clips</span>'), gSyn = el('div', 'cmp__grp', '<span>BEDLAM2</span>'), caseBtns = {};
  IDX.clips.forEach(function (c) {
    var b = chip((c.case < 10 ? '0' : '') + c.case + ' · ' + c.id, 'Case ' + c.case + ': ' + c.id + ', ' + c.dataset);
    b.addEventListener('click', function () { setClip(c.id); });
    caseBtns[c.id] = b; (c.group === 'real' ? gReal : gSyn).appendChild(b);
  });
  bar1.appendChild(gReal); bar1.appendChild(gSyn);

  // modes
  var gMode = el('div', 'cmp__grp', '<span>View</span>'), modeBtns = {};
  [['split', 'Split'], ['tracks', 'Tracks'], ['clean', 'Geometry'], ['ab', 'A | B']].forEach(function (m) {
    var b = chip(m[1]); b.addEventListener('click', function () { S.mode = m[0]; build(); }); modeBtns[m[0]] = b; gMode.appendChild(b);
  });
  var gAB = el('div', 'cmp__grp', '<span>A</span>'), selA = el('select'), selB = el('select'), spanB = el('span', '', 'B');
  selA.setAttribute('aria-label', 'Method A, left of the line'); selB.setAttribute('aria-label', 'Method B, right of the line');
  gAB.appendChild(selA); gAB.appendChild(spanB); gAB.appendChild(selB);
  selA.addEventListener('change', function () { S.a = selA.value; build(); }); selB.addEventListener('change', function () { S.b = selB.value; build(); });
  var gTrail = el('div', 'cmp__grp', '<span>Trail</span>'), trailBtns = {};
  [0, 2, 4, 8].forEach(function (n) { var b = chip(String(n), n + ' frames back'); b.addEventListener('click', function () { S.trail = n; sync(); draw(); }); trailBtns[n] = b; gTrail.appendChild(b); });
  var gTex = el('div', 'cmp__grp'), texBtn = chip('Textured', 'Show the textured DressFlow render (real clips)');
  texBtn.addEventListener('click', function () { S.textured = !S.textured; build(); }); gTex.appendChild(texBtn);
  bar2.appendChild(gMode); bar2.appendChild(gAB); bar2.appendChild(gTrail); bar2.appendChild(gTex);

  // transport
  function icon(d) { return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + d + '"/></svg>'; }
  var IC = { play: 'M6 4l14 8-14 8z', pause: 'M6 4h4v16H6zM14 4h4v16h-4z', prev: 'M6 5h2v14H6zM20 5v14l-10-7z', next: 'M16 5h2v14h-2zM4 5l10 7-10 7z' };
  var bPlay = el('button', 'ctl__btn', icon(IC.play)), bPrev = el('button', 'ctl__btn', icon(IC.prev)), bNext = el('button', 'ctl__btn', icon(IC.next));
  bPlay.type = bPrev.type = bNext.type = 'button'; bPlay.setAttribute('aria-label', 'Play'); bPrev.setAttribute('aria-label', 'Previous frame'); bNext.setAttribute('aria-label', 'Next frame');
  var frameLbl = el('span', 'cmp__frame', 'FRAME —'), scrub = el('input', 'scrub'); scrub.type = 'range'; scrub.min = 0; scrub.max = 46; scrub.step = 1; scrub.value = 0; scrub.setAttribute('aria-label', 'Frame');
  var gSpeed = el('div', 'cmp__grp', '<span>Speed</span>'), speedBtns = {};
  [0.5, 1, 2].forEach(function (v) { var b = chip(v + '×'); b.addEventListener('click', function () { S.speed = v; sync(); }); speedBtns[v] = b; gSpeed.appendChild(b); });
  foot.appendChild(bPrev); foot.appendChild(bPlay); foot.appendChild(bNext); foot.appendChild(frameLbl); foot.appendChild(scrub); foot.appendChild(gSpeed);
  bPlay.addEventListener('click', function () { wantPlay = !S.playing; if (S.playing) pause(); else play(); });
  bPrev.addEventListener('click', function () { wantPlay = false; pause(); show(S.t - 1); });
  bNext.addEventListener('click', function () { wantPlay = false; pause(); show(S.t + 1); });
  scrub.addEventListener('input', function () { wantPlay = false; pause(); show(+scrub.value); });
  root.addEventListener('keydown', function (e) {
    if (e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT') return;
    if (e.key === ' ' || e.code === 'Space') { if (e.target.tagName === 'BUTTON') return; e.preventDefault(); bPlay.click(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); bPrev.click(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); bNext.click(); }
  });

  function sync() {
    Object.keys(caseBtns).forEach(function (k) { caseBtns[k].setAttribute('aria-pressed', String(k === S.clip)); });
    Object.keys(modeBtns).forEach(function (k) { modeBtns[k].setAttribute('aria-pressed', String(k === S.mode)); });
    Object.keys(trailBtns).forEach(function (k) { trailBtns[k].setAttribute('aria-pressed', String(+k === S.trail)); trailBtns[k].disabled = S.mode === 'clean'; });
    Object.keys(speedBtns).forEach(function (k) { speedBtns[k].setAttribute('aria-pressed', String(+k === S.speed)); });
    gAB.style.display = S.mode === 'ab' ? '' : 'none';
    var hasTex = !!(cur && cur.tiles.textured);
    texBtn.disabled = !hasTex; texBtn.setAttribute('aria-pressed', String(hasTex && S.textured));
    bPlay.innerHTML = icon(S.playing ? IC.pause : IC.play); bPlay.setAttribute('aria-label', S.playing ? 'Pause' : 'Play');
  }

  /* ---------------------------------------------------------------- panels */
  function keysFor(clip) { return ORDER.filter(function (k) { return clip.tiles[k]; }); }
  function tileKey(clip, k) { return (k === 'ours' && S.textured && clip.tiles.textured) ? 'textured' : k; }
  function build() {
    if (!cur) { sync(); return; }
    var clip = cur, keys = keysFor(clip);
    [selA, selB].forEach(function (sel, i) {
      var want = i ? S.b : S.a; sel.innerHTML = '';
      keys.forEach(function (k) { var o = el('option', '', LABEL[k]); o.value = k; sel.appendChild(o); });
      if (keys.indexOf(want) < 0) { want = keys[i ? 1 : 0]; if (i) S.b = want; else S.a = want; }
      sel.value = want;
    });
    grid.innerHTML = ''; panels = [];
    var list = S.mode === 'ab' ? [{ ab: true }] : keys.map(function (k) { return { key: k }; });
    grid.classList.toggle('is-ab', S.mode === 'ab'); grid.style.setProperty('--cols', list.length);
    grid.style.setProperty('--abw', Math.round(Math.min(620, 0.62 * window.innerHeight * clip.crop[2] / clip.crop[3])) + 'px');
    list.forEach(function (P) {
      var d = el('div', 'panel'), hd = el('div', 'panel__head'), bx = el('div', 'panel__box'), c = document.createElement('canvas');
      c.setAttribute('role', 'img'); d.appendChild(hd); d.appendChild(bx); bx.appendChild(c);
      if (P.ab) {
        c.setAttribute('aria-label', LABEL[S.a] + ' left of the line, ' + LABEL[S.b] + ' right of it');
        hd.appendChild(el('span', 'panel__name' + (S.a === 'ours' ? ' is-ours' : ''), 'A · ' + LABEL[tileKey(clip, S.a)]));
        hd.appendChild(el('span', 'panel__name' + (S.b === 'ours' ? ' is-ours' : ''), 'B · ' + LABEL[tileKey(clip, S.b)]));
      } else {
        c.setAttribute('aria-label', LABEL[P.key] + ', case ' + clip.id);
        hd.appendChild(el('span', 'panel__name' + (P.key === 'ours' ? ' is-ours' : ''), LABEL[tileKey(clip, P.key)]));
      }
      d = bx;
      if (S.mode === 'split' || S.mode === 'ab') {
        P.line = el('div', 'panel__line'); d.appendChild(P.line);
        if (S.mode === 'split') { P.tags = el('div', 'panel__tags', '<span class="l">Geometry</span><span class="r">+ tracks</span>'); d.appendChild(P.tags); }
        d.addEventListener('pointerdown', function (e) { try { d.setPointerCapture(e.pointerId); } catch (err) {} P.drag = true; move(e, d); });
        d.addEventListener('pointermove', function (e) { if (P.drag) move(e, d); });
        d.addEventListener('pointerup', function () { P.drag = false; }); d.addEventListener('pointercancel', function () { P.drag = false; });
      } else d.style.cursor = 'default';
      P.el = d; P.c = c; P.ctx = c.getContext('2d'); grid.appendChild(d.parentNode); panels.push(P);
    });
    size(); sync(); draw();
  }
  function move(e, d) { var r = d.getBoundingClientRect(); S.split = Math.min(0.98, Math.max(0.02, (e.clientX - r.left) / r.width)); draw(); }
  function size() {
    if (!cur) return;
    var cr = cur.crop, dpr = Math.min(2, window.devicePixelRatio || 1);
    panels.forEach(function (P) {
      var w = Math.max(40, Math.round(P.el.clientWidth * dpr)), h = Math.round(w * cr[3] / cr[2]);
      if (P.c.width !== w || P.c.height !== h) { P.c.width = w; P.c.height = h; }
    });
  }
  var rz; window.addEventListener('resize', function () { clearTimeout(rz); rz = setTimeout(function () { size(); draw(); }, 80); });

  /* ---------------------------------------------------------------- drawing */
  function draw() {
    if (!cur || vid.readyState < 2) return;
    var clip = cur, t = S.t, cr = clip.crop;
    panels.forEach(function (P) {
      var ctx = P.ctx, W = P.c.width, H = P.c.height, xs = S.split * W;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
      if (P.ab) {
        part(ctx, clip, t, S.a, W, H, 0, xs, true, 0);
        part(ctx, clip, t, S.b, W, H, xs, W, true, xs);
      } else part(ctx, clip, t, P.key, W, H, 0, W, S.mode !== 'clean', S.mode === 'split' ? xs : 0);
      if (P.line) P.line.style.left = (S.split * 100) + '%';
      if (P.tags) {
        var l = P.tags.firstChild, r = P.tags.lastChild;
        l.style.right = ((1 - S.split) * 100) + '%'; l.style.marginRight = '14px'; l.style.display = S.split > 0.3 ? '' : 'none';
        r.style.left = (S.split * 100) + '%'; r.style.marginLeft = '14px'; r.style.display = S.split < 0.7 ? '' : 'none';
      }
    });
    var name = String(clip.names[t]).replace(/_img$/, '');
    frameLbl.textContent = 'FRAME ' + name + ' · ' + (t + 1 < 10 ? '0' : '') + (t + 1) + '/' + clip.T;
    scrub.value = t; scrub.style.setProperty('--p', (100 * t / (clip.T - 1)) + '%');
  }
  // one method inside the horizontal range [x0, x1] of a panel; tracks only right of tx0
  function part(ctx, clip, t, key, W, H, x0, x1, tracks, tx0) {
    var tk = tileKey(clip, key), tile = clip.tiles[tk], cr = clip.crop; if (!tile || x1 <= x0) return;
    ctx.save(); ctx.beginPath(); ctx.rect(x0, 0, x1 - x0, H); ctx.clip();
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(vid, tile[0], tile[1], cr[2], cr[3], 0, 0, W, H);
    var src = TRACKS_FROM[tk] || TRACKS_FROM[key], M = clip.tracks[src];
    if (tracks && M) {
      var s = W / cr[2], X = { s: s, ox: -s * cr[0], oy: -s * cr[1] }, vr = clip.valid, a = Math.max(x0, tx0);
      if (a < x1) {
        ctx.beginPath(); ctx.rect(X.ox + s * vr[0], X.oy + s * vr[1], s * (vr[2] - vr[0]), s * (vr[3] - vr[1])); ctx.clip();   // tracks only inside the valid image area
        ctx.beginPath(); ctx.rect(a, 0, x1 - a, H); ctx.clip();
        drawTracks(ctx, clip, M, t, X);
      }
    }
    ctx.restore();
  }
  // centripetal Catmull-Rom (alpha 0.5) between Q1 (f = 0) and Q2 (f = 1)
  function cmr(Q0, Q1, Q2, Q3, f, out) {
    var d = function (A, B) { return Math.sqrt(Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2])) + 1e-6; };
    var k01 = d(Q0, Q1), k12 = d(Q1, Q2), k23 = d(Q2, Q3), u1 = k01, u2 = u1 + k12, u3 = u2 + k23, u = u1 + f * k12;
    for (var c = 0; c < 3; c++) {
      var A1 = ((u1 - u) * Q0[c] + u * Q1[c]) / u1, A2 = ((u2 - u) * Q1[c] + (u - u1) * Q2[c]) / k12, A3 = ((u3 - u) * Q2[c] + (u - u2) * Q3[c]) / k23;
      var B1 = ((u2 - u) * A1 + u * A2) / u2, B2 = ((u3 - u) * A2 + (u - u1) * A3) / (u3 - u1);
      out[c] = ((u2 - u) * B1 + (u - u1) * B2) / k12;
    }
    return out;
  }
  function drawTracks(ctx, clip, M, t, X) {
    var N = clip.N, NC = Math.min(N, DEF.count | 0), NG = clip.NG, LK1 = clip.LK + 1, T = clip.T;
    var tl = Math.max(0, Math.min(clip.LK, S.trail | 0)), L = Math.min(tl, t);
    var G = clip.G, KC = clip.KC, XS = M.XS, cols = clip.cols;
    var fx = KC[t * 4], fy = KC[t * 4 + 1], cx = KC[t * 4 + 2], cy = KC[t * 4 + 3];
    var nsub = Math.max(2, Math.min(16, Math.round(DEF.csub || 8))), lmin = (typeof DEF.lmin === 'number') ? DEF.lmin : 1;
    var J0 = -1, J1 = L + 1, NJ = J1 - J0 + 1;                 // j = steps back; j = -1 (next frame) and L + 1 only shape the curve
    var Y = new Float64Array(NJ * 3), OK = new Uint8Array(NJ), Hh = new Uint8Array(L + 1);
    var Q0 = [0, 0, 0], Q1 = [0, 0, 0], Q2 = [0, 0, 0], Q3 = [0, 0, 0], P = [0, 0, 0];
    var px = function (y0, y1, y2) { return [X.ox + X.s * (fx * y0 / y2 + cx + 0.5), X.oy + X.s * (fy * y1 / y2 + cy + 0.5)]; };
    var getY = function (j, out) { var k = (j - J0) * 3; out[0] = Y[k]; out[1] = Y[k + 1]; out[2] = Y[k + 2]; return out; };
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    ctx.lineWidth = Math.max(1.1 * dpr, DEF.line_px * X.s); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    var Lr = Math.max(1, tl), i, j, k, c, q, e, s, a;
    for (i = 0; i < NC; i++) {
      if (!bit(M.front, t * N + i)) continue;
      if (L >= 1) {
        for (j = J0; j <= J1; j++) {
          k = j - J0; var tt = t - j;
          if (tt < 0 || tt >= T) { OK[k] = 0; continue; }
          var jg = Math.max(0, Math.min(NG - 1, j));               // the next frame uses the current frame's transform
          var g = (t * NG + jg) * 12, x = tt * N * 3 + i * 3, X0 = XS[x], X1 = XS[x + 1], X2 = XS[x + 2];
          Y[k * 3] = G[g] * X0 + G[g + 1] * X1 + G[g + 2] * X2 + G[g + 3]; Y[k * 3 + 1] = G[g + 4] * X0 + G[g + 5] * X1 + G[g + 6] * X2 + G[g + 7];
          Y[k * 3 + 2] = G[g + 8] * X0 + G[g + 9] * X1 + G[g + 10] * X2 + G[g + 11]; OK[k] = 1;
        }
        for (j = 0; j <= L; j++) Hh[j] = bit(M.hvis, (t * LK1 + j) * N + i);
        var r = cols[i * 3], gg = cols[i * 3 + 1], b = cols[i * 3 + 2];
        j = 0;
        while (j <= L) {                       // runs of visible history points (j = 0 newest)
          if (!Hh[j]) { j++; continue; }
          e = j; while (e + 1 <= L && Hh[e + 1]) e++;
          if (e > j) {
            for (q = j + 1; q <= e; q++) {     // segment from j = q (older) to j = q - 1 (newer)
              var al = lmin + (1 - lmin) * (Lr - q + 0.5) / Lr;
              ctx.strokeStyle = 'rgba(' + r + ',' + gg + ',' + b + ',' + Math.max(0, Math.min(1, al)).toFixed(3) + ')';
              ctx.beginPath();
              getY(q, Q1); getY(q - 1, Q2);
              if (q + 1 <= J1 && OK[q + 1 - J0]) getY(q + 1, Q0); else for (c = 0; c < 3; c++) Q0[c] = 2 * Q1[c] - Q2[c];
              if (q - 2 >= J0 && OK[q - 2 - J0]) getY(q - 2, Q3); else for (c = 0; c < 3; c++) Q3[c] = 2 * Q2[c] - Q1[c];
              for (s = 0; s <= nsub; s++) {
                if (s === 0) { a = px(Q1[0], Q1[1], Q1[2]); ctx.moveTo(a[0], a[1]); continue; }
                if (s === nsub) { a = px(Q2[0], Q2[1], Q2[2]); ctx.lineTo(a[0], a[1]); continue; }
                cmr(Q0, Q1, Q2, Q3, s / nsub, P); a = px(P[0], P[1], P[2]); ctx.lineTo(a[0], a[1]);
              }
              ctx.stroke();
            }
          }
          j = e + 1;
        }
      }
    }
    var pr = Math.max(1.3 * dpr, DEF.point_px * X.s), g0 = t * NG * 12;
    for (i = 0; i < NC; i++) {
      if (!bit(M.vis, t * N + i)) continue;
      var xi = t * N * 3 + i * 3, A0 = XS[xi], A1 = XS[xi + 1], A2 = XS[xi + 2];
      var y0 = G[g0] * A0 + G[g0 + 1] * A1 + G[g0 + 2] * A2 + G[g0 + 3], y1 = G[g0 + 4] * A0 + G[g0 + 5] * A1 + G[g0 + 6] * A2 + G[g0 + 7],
          y2 = G[g0 + 8] * A0 + G[g0 + 9] * A1 + G[g0 + 10] * A2 + G[g0 + 11];
      var u = fx * y0 / y2 + cx, v = fy * y1 / y2 + cy;
      ctx.fillStyle = 'rgb(' + cols[i * 3] + ',' + cols[i * 3 + 1] + ',' + cols[i * 3 + 2] + ')';
      ctx.beginPath(); ctx.arc(X.ox + X.s * (u + 0.5), X.oy + X.s * (v + 0.5), pr, 0, 2 * Math.PI); ctx.fill();   // u, v: pixel-index coordinates
    }
  }

  /* ---------------------------------------------------------------- playback (seek-driven) */
  function once(target, ev, ms) { return new Promise(function (res) { var done = false, f = function () { if (done) return; done = true; target.removeEventListener(ev, f); res(); }; target.addEventListener(ev, f); setTimeout(f, ms); }); }
  function seek(t) {
    var target = (t + 0.5) / cur.atlas_fps;
    if (Math.abs(vid.currentTime - target) < 1e-3 && vid.readyState >= 2 && !vid.seeking) return Promise.resolve();
    var p = once(vid, 'seeked', 3000); vid.currentTime = target; return p;
  }
  var busy = false, queued = null;
  function show(t) {                         // frame t, wrapped; coalesces requests while a seek is running
    if (!cur) return Promise.resolve();
    t = ((t % cur.T) + cur.T) % cur.T;
    if (busy) { queued = t; return Promise.resolve(); }
    busy = true; var my = token;
    return seek(t).then(function () {
      busy = false; if (my !== token) return;
      S.t = t; draw();
      if (queued !== null) { var q = queued; queued = null; return show(q); }
    });
  }
  function play() {
    if (!cur || S.playing) return;
    S.playing = true; sync(); var my = token;
    (function loop() {
      if (!S.playing || my !== token) return;
      var t0 = performance.now();
      show(S.t + 1).then(function () {
        if (!S.playing || my !== token) return;
        setTimeout(loop, Math.max(0, 1000 / (cur.fps * S.speed) - (performance.now() - t0)));
      });
    })();
  }
  function pause() { if (S.playing) { S.playing = false; sync(); } }

  function setClip(id) {
    var my = ++token; pause(); busy = false; queued = null;
    S.clip = id; msg.hidden = false; msg.textContent = 'Loading case ' + id; sync();
    return loadClip(id).then(function (clip) {
      if (my !== token) return;
      cur = clip; S.t = 0; scrub.max = clip.T - 1;
      vid.src = BASE + clip.video; vid.load();
      return once(vid, 'loadeddata', 15000).then(function () {
        if (my !== token) return;
        build();
        return show(0).then(function () { if (my !== token) return; msg.hidden = true; root.setAttribute('data-ready', id); if (visible && wantPlay && !reduce) play(); });
      });
    }).catch(function (e) { msg.hidden = false; msg.textContent = 'Could not load case ' + id; if (window.console) console.error(e); });
  }

  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  sync();
  function start() { if (started) return; started = true; setClip(S.clip); }
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (es) { if (es[0].isIntersecting) start(); }, { rootMargin: '600px 0px' }).observe(root);
    new IntersectionObserver(function (es) {
      visible = es[0].isIntersecting;
      if (!visible) pause(); else if (cur && wantPlay && !reduce && msg.hidden) play();
    }, { threshold: 0.15 }).observe(root);
  } else { visible = true; start(); }
  window.DFViewer = { state: S, setClip: setClip, show: show, play: play, pause: pause, setMode: function (m) { S.mode = m; build(); } };
})();
