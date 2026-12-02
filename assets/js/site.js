/* DressFlow project page: section navigation (dark over the stage, light over the paper), looping hero clip, reveal on scroll, copy button. No dependencies. */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var io = 'IntersectionObserver' in window;

  /* reveal on scroll */
  var revealEls = $$('.reveal');
  if (io && !reduce) {
    var ro = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('is-in'); ro.unobserve(e.target); } });
    }, { rootMargin: '0px 0px -6% 0px', threshold: 0.05 });
    revealEls.forEach(function (el) { ro.observe(el); });
  } else revealEls.forEach(function (el) { el.classList.add('is-in'); });

  /* hero clip: smaller file on narrow screens; plays only while visible */
  var hero = $('#heroVideo');
  if (hero) hero.src = (window.innerWidth <= 900 ? hero.dataset.srcNarrow : hero.dataset.srcWide);
  var autos = $$('video[data-auto]');
  autos.forEach(function (v) { v.muted = true; if (reduce) v.controls = true; });
  if (!reduce && io) {
    var vo = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        var v = e.target;
        if (e.isIntersecting) { var p = v.play(); if (p && p.catch) p.catch(function () { v.controls = true; }); }
        else v.pause();
      });
    }, { threshold: 0.2 });
    autos.forEach(function (v) { vo.observe(v); });
  }
  /* the demo video pauses when scrolled away */
  var film = $('#filmVideo');
  if (film && io) new IntersectionObserver(function (es) { if (!es[0].isIntersecting && !film.paused && !document.fullscreenElement) film.pause(); }, { threshold: 0.05 }).observe(film);

  /* navigation: mark the section in view */
  (function () {
    var secs = $$('[data-nav]'), links = {};
    $$('#navLinks a').forEach(function (a) { links[a.getAttribute('href').slice(1)] = a; });
    if (!secs.length) return;
    var cur = null, nav = $('.nav'), fade = $('#fade');
    function update() {
      /* the bar turns light once the middle of the fade zone has passed under it */
      if (nav && fade) { var fr = fade.getBoundingClientRect(); nav.classList.toggle('nav--light', fr.top + fr.height * 0.5 < nav.offsetHeight); }
      var probe = window.innerHeight * 0.35, now = null;
      secs.forEach(function (s) { if (s.getBoundingClientRect().top <= probe) now = s.id; });
      if (now === cur) return; cur = now;
      Object.keys(links).forEach(function (k) {
        if (k === now) {
          links[k].setAttribute('aria-current', 'true');
          var ul = $('#navLinks'), a = links[k].getBoundingClientRect(), u = ul.getBoundingClientRect();   // keep the current link visible in the scrolling link row (phones)
          if (a.left < u.left || a.right > u.right) ul.scrollLeft += (a.left + a.width / 2) - (u.left + u.width / 2);
        }
        else links[k].removeAttribute('aria-current');
      });
    }
    window.addEventListener('scroll', update, { passive: true }); window.addEventListener('resize', update); update();
  })();

  /* copy BibTeX */
  (function () {
    var b = $('#copyBib'), pre = $('#bib'); if (!b || !pre) return;
    b.addEventListener('click', function () {
      var text = pre.textContent, done = function () { b.textContent = 'Copied'; setTimeout(function () { b.textContent = 'Copy'; }, 1600); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback); else fallback();
      function fallback() {
        var r = document.createRange(); r.selectNodeContents(pre); var s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
        try { document.execCommand('copy'); done(); } catch (e) {}
      }
    });
  })();
})();
