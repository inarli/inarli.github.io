/*
 * Tema (açık/karanlık) düğmesi + kış kar efekti.
 *
 * Kar, tek bir sabit <canvas> üzerinde çizilir; karlar seçili kutuların
 * (arama, yazılar, yorumlar, sayfalama) üst kenarına düşüp birikir.
 * Kaynak dostu olsun diye:
 *  - kar tanesi sayısı ekran alanına göre sınırlı (en çok 110),
 *  - kaydırma yokken ~30 fps, her karede tek path ile çizim,
 *  - kutu konumları her karede değil, yalnızca boyut değişince ölçülür,
 *  - sekme gizliyken rAF zaten durur; "hareketi azalt" tercihinde
 *    varsayılan kapalıdır; kapatılınca canvas tamamen kaldırılır.
 */
(function () {
	'use strict';

	var root = document.documentElement;
	var store = {
		get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
		set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
	};

	/* ---------- Tema ---------- */
	var themeBtn = document.getElementById('theme-toggle');
	var darkQuery = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null;

	function applyTheme(t) {
		root.setAttribute('data-theme', t);
		if (themeBtn) themeBtn.setAttribute('aria-pressed', String(t === 'dark'));
	}
	applyTheme(root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');

	if (themeBtn) {
		themeBtn.addEventListener('click', function () {
			var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
			store.set('theme', next);
			applyTheme(next);
		});
	}
	// Kullanıcı elle seçmediyse işletim sistemi temasını takip et.
	if (darkQuery && darkQuery.addEventListener) {
		darkQuery.addEventListener('change', function (e) {
			if (!store.get('theme')) applyTheme(e.matches ? 'dark' : 'light');
		});
	}

	/* ---------- Kar ---------- */
	var WINTER_MONTHS = [11, 0, 1]; // Aralık, Ocak, Şubat
	var snowBtn = document.getElementById('snow-toggle');
	if (!snowBtn || WINTER_MONTHS.indexOf(new Date().getMonth()) === -1) return;
	snowBtn.hidden = false;

	var SURFACES = '.the-content .search, .the-content .post, .the-content .comments, .pagination .previous, .pagination .next';
	var COL = 6;          // birikme sütun genişliği (px)
	var MAX_PILE = 14;    // en fazla kar yüksekliği (px)
	var LAND_CHANCE = 0.65;
	var FRAME_MS = 1000 / 30;

	var canvas, ctx, raf = 0, running = false;
	var W = 0, H = 0, dpr = 1;
	var flakes = [], surfaces = [], visible = [];
	var lastT = 0, lastScrollY = -1, measureQueued = false, ro = null;

	function rand(a, b) { return a + Math.random() * (b - a); }

	function makeFlake(f, anywhere) {
		f = f || {};
		f.r = rand(0.8, 3.2);
		f.x = rand(0, W);
		f.y = anywhere ? rand(-H, H) : rand(-40, -f.r);
		f.vy = 18 + f.r * rand(12, 18);     // büyük taneler daha hızlı (yakında)
		f.sway = rand(0.4, 1.4);
		f.amp = rand(6, 22);
		f.phase = rand(0, 6.283);
		f.lands = f.r > 1.3 && Math.random() < LAND_CHANCE;
		return f;
	}

	function resize() {
		dpr = Math.min(window.devicePixelRatio || 1, 1.5);
		W = window.innerWidth; H = window.innerHeight;
		canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		var n = Math.max(25, Math.min(110, Math.round(W * H / 14000)));
		while (flakes.length < n) flakes.push(makeFlake(null, true));
		flakes.length = n;
		queueMeasure();
	}

	// Kutuları belge koordinatlarında ölçer; mevcut birikmeyi korur.
	function measure() {
		measureQueued = false;
		if (!running) return;
		var sy = window.scrollY, els = document.querySelectorAll(SURFACES), next = [];
		for (var i = 0; i < els.length; i++) {
			var el = els[i], rc = el.getBoundingClientRect();
			if (rc.width < COL * 3 || rc.height === 0) continue;
			var n = Math.floor(rc.width / COL), old = null;
			for (var j = 0; j < surfaces.length; j++) if (surfaces[j].el === el) { old = surfaces[j]; break; }
			var cols = old && old.cols.length === n ? old.cols : new Float32Array(n);
			var cap = new Float32Array(n);
			for (var c = 0; c < n; c++) {
				var edge = Math.min(c, n - 1 - c);  // kenarlara doğru incelsin
				cap[c] = MAX_PILE * Math.min(1, (edge + 0.5) / 4) * (0.8 + 0.2 * Math.sin(c * 0.9 + i));
			}
			next.push({ el: el, x: rc.left + (rc.width - n * COL) / 2, top: rc.top + sy, w: n * COL, cols: cols, cap: cap });
		}
		surfaces = next;
		lastScrollY = -1; // görünür listeyi yenile
	}

	function queueMeasure() {
		if (measureQueued) return;
		measureQueued = true;
		requestAnimationFrame(measure);
	}

	function updateVisible(sy) {
		visible.length = 0;
		for (var i = 0; i < surfaces.length; i++) {
			var t = surfaces[i].top - sy;
			if (t > -MAX_PILE && t < H + MAX_PILE) visible.push(surfaces[i]);
		}
	}

	function land(s, x, r) {
		var cols = s.cols, n = cols.length, i = Math.floor((x - s.x) / COL);
		if (i < 0 || i >= n) return false;
		if (cols[i] >= s.cap[i]) return false; // dolu: tane yoluna devam eder
		var add = r * 1.2;
		cols[i] = Math.min(s.cap[i], cols[i] + add);
		if (i > 0) cols[i - 1] = Math.min(s.cap[i - 1], cols[i - 1] + add * 0.5);
		if (i < n - 1) cols[i + 1] = Math.min(s.cap[i + 1], cols[i + 1] + add * 0.5);
		// Yerel düzleştirme: dik yığınları komşulara kaydır.
		for (var k = Math.max(1, i - 3); k < Math.min(n - 1, i + 4); k++) {
			var d = cols[k] - cols[k - 1];
			if (d > 2) { cols[k] -= d * 0.3; cols[k - 1] += d * 0.3; }
			d = cols[k] - cols[k + 1];
			if (d > 2) { cols[k] -= d * 0.3; cols[k + 1] += d * 0.3; }
		}
		return true;
	}

	function frame(now) {
		raf = requestAnimationFrame(frame);
		var sy = window.scrollY, scrolled = sy !== lastScrollY;
		// Kaydırma yoksa ~30 fps yeter; kaydırırken yığınlar içerikle birlikte gitsin diye her kare.
		if (!scrolled && now - lastT < FRAME_MS - 2) return;
		var dt = Math.min(0.1, (now - lastT) / 1000 || 0);
		lastT = now;
		if (scrolled) { updateVisible(sy); lastScrollY = sy; }

		var wind = Math.sin(now / 7000) * 10;
		ctx.clearRect(0, 0, W, H);

		var dark = root.getAttribute('data-theme') === 'dark';
		ctx.beginPath();
		for (var i = 0; i < flakes.length; i++) {
			var f = flakes[i], prevY = f.y;
			f.phase += f.sway * dt;
			f.y += f.vy * dt;
			f.x += (wind + Math.cos(f.phase) * f.amp * 0.6) * dt;

			if (f.lands) {
				for (var v = 0; v < visible.length; v++) {
					var s = visible[v];
					if (f.x < s.x || f.x >= s.x + s.w) continue;
					var c = Math.floor((f.x - s.x) / COL);
					var lineY = s.top - sy - s.cols[c];
					if (prevY + f.r <= lineY && f.y + f.r >= lineY && land(s, f.x, f.r)) { makeFlake(f, false); break; }
				}
			}
			if (f.y - f.r > H) makeFlake(f, false);
			if (f.x < -10) f.x += W + 20; else if (f.x > W + 10) f.x -= W + 20;

			ctx.moveTo(f.x + f.r, f.y);
			ctx.arc(f.x, f.y, f.r, 0, 6.283);
		}
		ctx.fillStyle = dark ? 'rgba(255,255,255,0.85)' : '#fff';
		ctx.fill();
		if (!dark) { ctx.lineWidth = 0.8; ctx.strokeStyle = 'rgba(110,140,170,0.55)'; ctx.stroke(); }

		// Birikmiş kar
		ctx.beginPath();
		var any = false;
		for (var p = 0; p < visible.length; p++) {
			var sf = visible[p], top = sf.top - sy, cl = sf.cols;
			ctx.moveTo(sf.x, top);
			for (var k = 0; k < cl.length; k++) ctx.lineTo(sf.x + k * COL + COL / 2, top - cl[k]);
			ctx.lineTo(sf.x + sf.w, top);
			ctx.closePath();
			any = true;
		}
		if (any) {
			ctx.fillStyle = dark ? '#e8eef5' : '#fff';
			ctx.fill();
			if (!dark) { ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(110,140,170,0.45)'; ctx.stroke(); }
		}
	}

	function onResize() { if (running) resize(); }

	function start() {
		if (running) return;
		running = true;
		canvas = document.createElement('canvas');
		canvas.id = 'snow-canvas';
		canvas.setAttribute('aria-hidden', 'true');
		document.body.appendChild(canvas);
		ctx = canvas.getContext('2d');
		resize();
		measure();
		if (window.ResizeObserver) { ro = new ResizeObserver(queueMeasure); ro.observe(document.body); }
		lastT = performance.now();
		raf = requestAnimationFrame(frame);
	}

	function stop() {
		if (!running) return;
		running = false;
		cancelAnimationFrame(raf);
		if (ro) { ro.disconnect(); ro = null; }
		canvas.parentNode.removeChild(canvas);
		canvas = ctx = null;
		flakes = []; surfaces = []; visible = [];
	}

	function setSnow(on) {
		snowBtn.setAttribute('aria-pressed', String(on));
		on ? start() : stop();
	}

	window.addEventListener('resize', onResize, { passive: true });
	window.addEventListener('load', function () { if (running) queueMeasure(); });
	snowBtn.addEventListener('click', function () {
		var on = !running;
		store.set('snow', on ? 'on' : 'off');
		setSnow(on);
	});

	var saved = store.get('snow');
	var reduceMotion = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
	setSnow(saved ? saved === 'on' : !reduceMotion);
})();
