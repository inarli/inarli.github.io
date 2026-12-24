/*
 * Tema (açık/karanlık) düğmesi + kış kar efekti.
 *
 * Kar, tek bir sabit <canvas> üzerinde çizilir; karlar seçili kutuların
 * (arama, yazılar, yorumlar, sayfalama) üst kenarına ve ekranın altına
 * düşüp birikir. Zemin tutunca kardan adamlar büyür. Yığınlar üst sınıra
 * ulaşınca durur; hiçbir şey erimez.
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

	// Zemin ve kardan adamlar
	var GROUND_GAIN = 0.5;   // bir tanenin zemine kattığı yükseklik (yarıçap çarpanı)
	var GROUND_SPREAD = 6;   // tanenin yayıldığı sütun sayısı (her yöne)
	var GROUND_READY = 4;    // kardan adam için gereken ortalama kar (px)
	var MAX_SNOWMEN = 3;
	var BUILD_S = 14;        // bir kardan adamın tamamlanma süresi (saniye)
	var SCARVES = ['#d64545', '#1abc9c', '#3f7fd1', '#e0912f'];

	var canvas, ctx, raf = 0, running = false;
	var W = 0, H = 0, dpr = 1;
	var flakes = [], surfaces = [], visible = [];
	var ground = null, snowmen = [];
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
		resetGround();
		queueMeasure();
	}

	// Zemin, ekranın altına sabit bir yüzeydir. Yalnızca yükseklik değiştiyse
	// (mobilde adres çubuğu gizlenince) mevcut kar ve kardan adamlar korunur.
	function resetGround() {
		var n = Math.ceil(W / COL) + 1;
		if (ground && ground.width === W) return;
		var max = W <= 768 ? 10 : 18, cap = new Float32Array(n);
		for (var c = 0; c < n; c++) cap[c] = max * (0.75 + 0.15 * Math.sin(c * 0.11) + 0.1 * Math.sin(c * 0.37));
		ground = { width: W, x: 0, w: n * COL, cols: new Float32Array(n), cap: cap };
		// Genişlik değişince yeniden yerleştir, tamamlanma durumlarını koru.
		var old = snowmen;
		snowmen = placeSnowmen();
		for (var i = 0; i < snowmen.length && i < old.length; i++) snowmen[i].built = old[i].built;
	}

	// Kardan adamlar okumayı engellemesin: içerik sütununun iki yanındaki boşluğa
	// yerleşir. Dar ekranda boşluk olmadığından tek ve küçük bir tane çıkar.
	function placeSnowmen() {
		var vw = root.clientWidth, spots = [], gap = 76;
		if (vw <= 768) {
			spots.push(vw - 78);
		} else {
			var content = document.querySelector('.the-content').getBoundingClientRect();
			var toggles = document.querySelector('.site-toggles').getBoundingClientRect();
			var ranges = [[toggles.right + 40, content.left - 36], [content.right + 36, vw - 130]];
			ranges.forEach(function (r) {
				for (var x = r[0]; x <= r[1]; x += gap) spots.push(x + rand(0, Math.min(16, r[1] - x)));
			});
			spots.sort(function () { return Math.random() - 0.5; });
		}
		var hue = Math.floor(rand(0, SCARVES.length));
		return spots.slice(0, MAX_SNOWMEN).map(function (x, i) {
			return {
				x: x, built: 0,
				size: vw <= 768 ? 0.7 : rand(0.85, 1.15),
				dir: Math.random() < 0.5 ? -1 : 1,
				topHat: Math.random() < 0.6,
				color: SCARVES[(hue + i) % SCARVES.length]
			};
		});
	}

	// Zeminde tane geniş bir alana yayılır; sivri tepecikler yerine yumuşak örtü oluşur.
	function landOnGround(i, r) {
		var g = ground.cols;
		for (var k = Math.max(0, i - GROUND_SPREAD); k <= Math.min(g.length - 1, i + GROUND_SPREAD); k++) {
			g[k] = Math.min(ground.cap[k], g[k] + r * GROUND_GAIN * (1 - Math.abs(k - i) / (GROUND_SPREAD + 1)));
		}
	}

	// Zemin yeterince karla kaplanınca kardan adamları sırayla tamamlar.
	function buildSnowmen(dt) {
		for (var i = 0; i < snowmen.length; i++) {
			if (snowmen[i].built >= 1) continue;
			var sum = 0, g = ground.cols;
			for (var c = 0; c < g.length; c++) sum += g[c];
			if (sum / g.length >= GROUND_READY) snowmen[i].built = Math.min(1, snowmen[i].built + dt / BUILD_S);
			return;
		}
	}

	function ease(t) { t = Math.max(0, Math.min(1, t)); return t * (2 - t); }

	function drawSnowman(m, dark) {
		if (m.built <= 0) return;
		var col = Math.max(0, Math.min(ground.cols.length - 1, Math.floor(m.x / COL)));
		var r1 = 17 * ease(m.built / 0.35), r2 = 12.5 * ease((m.built - 0.3) / 0.3), r3 = 9 * ease((m.built - 0.55) / 0.25);
		var y1 = -r1 * 0.85, y2 = y1 - r1 * 0.8 - r2 * 0.6, y3 = y2 - r2 * 0.75 - r3 * 0.65;

		ctx.save();
		// Kara hafifçe gömülür; zemin inceyken de ekranın altından taşmadan yere oturur.
		ctx.translate(m.x, H - Math.max(ground.cols[col] - 3, 3.5 * m.size));
		ctx.scale(m.size * m.dir, m.size);

		ctx.fillStyle = dark ? '#e8eef5' : '#fff';
		ctx.strokeStyle = 'rgba(110,140,170,0.6)';
		ctx.lineWidth = 1;
		[[y1, r1], [y2, r2], [y3, r3]].forEach(function (b) {
			if (b[1] <= 0) return;
			ctx.beginPath(); ctx.arc(0, b[0], b[1], 0, 6.283); ctx.fill(); ctx.stroke();
		});

		// Gövde bitince kollar, yüz, atkı ve şapka belirir.
		var detail = ease((m.built - 0.8) / 0.2);
		if (detail > 0) {
			ctx.globalAlpha = detail;
			ctx.lineCap = 'round';
			ctx.strokeStyle = '#7a5230'; ctx.lineWidth = 1.6;
			ctx.beginPath();
			ctx.moveTo(-r2 * 0.85, y2 - 1); ctx.lineTo(-r2 - 11, y2 - 9);
			ctx.moveTo(-r2 - 7, y2 - 6.5); ctx.lineTo(-r2 - 8, y2 - 12);
			ctx.moveTo(r2 * 0.85, y2 - 1); ctx.lineTo(r2 + 11, y2 - 5);
			ctx.moveTo(r2 + 7, y2 - 3.5); ctx.lineTo(r2 + 11, y2);
			ctx.stroke();

			ctx.fillStyle = '#2b3038';
			ctx.beginPath();
			[[-1.5, y3 - 2, 1.2], [4.5, y3 - 2, 1.2], [2, y2 - 1, 1.2], [2, y2 + 5, 1.2]].forEach(function (d) {
				ctx.moveTo(d[0] + d[2], d[1]); ctx.arc(d[0], d[1], d[2], 0, 6.283);
			});
			ctx.fill();

			ctx.fillStyle = '#f08a24';
			ctx.beginPath(); ctx.moveTo(1.5, y3); ctx.lineTo(12, y3 + 2); ctx.lineTo(1.5, y3 + 3.2); ctx.closePath(); ctx.fill();

			var neck = y3 + r3 * 0.82;
			ctx.strokeStyle = m.color; ctx.lineWidth = 4;
			ctx.beginPath(); ctx.moveTo(-7, neck); ctx.quadraticCurveTo(0, neck + 3.5, 7, neck);
			ctx.moveTo(-4, neck + 2); ctx.lineTo(-6, neck + 11); ctx.stroke();

			var hatY = y3 - r3 * 0.7;
			if (m.topHat) {
				ctx.fillStyle = dark ? '#59636f' : '#2b3038';
				ctx.fillRect(-9.5, hatY - 1, 19, 2.6);
				ctx.fillRect(-6, hatY - 11, 12, 11);
				ctx.fillStyle = m.color; ctx.fillRect(-6, hatY - 4, 12, 2.6);
			} else {
				ctx.fillStyle = m.color;
				ctx.beginPath(); ctx.arc(0, hatY + 1, 7.6, Math.PI, 0); ctx.closePath(); ctx.fill();
				ctx.beginPath(); ctx.arc(0, hatY - 7.5, 2.6, 0, 6.283); ctx.fill();
			}
		}
		ctx.restore();
	}

	// Yığını geçerli path'e ekler.
	function tracePile(s, top) {
		ctx.moveTo(s.x, top);
		for (var k = 0; k < s.cols.length; k++) ctx.lineTo(s.x + k * COL + COL / 2, top - s.cols[k]);
		ctx.lineTo(s.x + s.w, top);
		ctx.closePath();
	}

	function paintPiles(dark) {
		ctx.fillStyle = dark ? '#e8eef5' : '#fff';
		ctx.fill();
		if (!dark) { ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(110,140,170,0.45)'; ctx.stroke(); }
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

		buildSnowmen(dt);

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
			var gc = Math.floor(f.x / COL), floorY = H - (ground.cols[gc] || 0);
			if (f.y + f.r >= floorY) {
				landOnGround(gc, f.r);
				makeFlake(f, false);
			}
			if (f.x < -10) f.x += W + 20; else if (f.x > W + 10) f.x -= W + 20;

			ctx.moveTo(f.x + f.r, f.y);
			ctx.arc(f.x, f.y, f.r, 0, 6.283);
		}
		ctx.fillStyle = dark ? 'rgba(255,255,255,0.85)' : '#fff';
		ctx.fill();
		if (!dark) { ctx.lineWidth = 0.8; ctx.strokeStyle = 'rgba(110,140,170,0.55)'; ctx.stroke(); }

		// Birikmiş kar
		if (visible.length) {
			ctx.beginPath();
			for (var p = 0; p < visible.length; p++) tracePile(visible[p], visible[p].top - sy);
			paintPiles(dark);
		}
		for (var q = 0; q < snowmen.length; q++) drawSnowman(snowmen[q], dark);
		ctx.beginPath();
		tracePile(ground, H);
		paintPiles(dark);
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
		ground = null; snowmen = [];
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
