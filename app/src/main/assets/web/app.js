/* MiCine — interfaz para Fire TV (mando a distancia). Fuentes: listas M3U y Xtream Codes. */
(function () {
  'use strict';

  // ---------- utilidades ----------
  const $ = (s, r) => (r || document).querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const enc = encodeURIComponent;
  const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const store = {
    get(k, d) { try { const v = localStorage.getItem('micine:' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('micine:' + k, JSON.stringify(v)); } catch (e) { } }
  };
  const native = window.Android || null;

  let toastT;
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 2600);
  }

  // ---------- red (vía puente nativo para evitar CORS) ----------
  let seq = 0; const pending = {};
  window.__nativeDone = function (id, ok) {
    const p = pending[id]; delete pending[id]; if (!p) return;
    const body = native.take(id);
    ok ? p.res(body) : p.rej(new Error(body || 'Error de red'));
  };
  function getText(url) {
    if (native) return new Promise((res, rej) => { const id = 'r' + (++seq); pending[id] = { res, rej }; native.fetch(url, id); });
    return fetch(url).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); });
  }
  const getJSON = url => getText(url).then(t => { try { return JSON.parse(t); } catch (e) { throw new Error('Respuesta no válida del servidor'); } });

  // ---------- estado ----------
  const S = {
    sources: store.get('sources', []),
    active: store.get('active', null),
    settings: Object.assign({ liveExt: 'm3u8', start: 'live', pref: 'ES' }, store.get('settings', {})),
    lastLive: store.get('lastLive', null),
    favs: store.get('favs', []),
    recent: store.get('recent', []),
    tab: null,
    stack: [],          // vistas apiladas (detalle de peli / serie)
    provider: null,
    sel: {},            // categoría seleccionada por sección
    lastFocus: {}
  };
  const saveSources = () => { store.set('sources', S.sources); store.set('active', S.active); };
  const activeSource = () => S.sources.find(s => s.id === S.active) || null;

  // ---------- M3U ----------
  function parseM3U(text) {
    const out = []; let cur = null; let grp = '';
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i].trim(); if (!l) continue;
      if (l.startsWith('#EXTINF')) {
        let q = false, cut = -1;
        for (let j = 8; j < l.length; j++) { const c = l[j]; if (c === '"') q = !q; else if (c === ',' && !q) { cut = j; break; } }
        const head = cut >= 0 ? l.slice(0, cut) : l; const name = cut >= 0 ? l.slice(cut + 1).trim() : '';
        const a = {}; head.replace(/([\w-]+)="([^"]*)"/g, (m, k, v) => { a[k.toLowerCase()] = v; return m; });
        cur = { name: name || a['tvg-name'] || 'Sin título', logo: a['tvg-logo'] || '', group: a['group-title'] || '' };
      } else if (l.startsWith('#EXTGRP:')) { grp = l.slice(8).trim(); }
      else if (l.startsWith('#')) { continue; }
      else {
        const it = cur || { name: l.split('/').pop(), logo: '', group: '' };
        if (!it.group) it.group = grp || 'Sin categoría';
        it.url = l; out.push(it); cur = null; grp = '';
      }
    }
    return out;
  }
  const EP_RE = /^(.*?)[\s._\-:|]*\bS(\d{1,2})\s*[ .]?E(\d{1,3})\b/i;
  const EP_RE2 = /^(.*?)[\s._\-:|]*\b(\d{1,2})x(\d{1,3})\b/i;
  function classify(it) {
    const u = it.url.toLowerCase(); const g = norm(it.group);
    if (/\/series\//.test(u) || EP_RE.test(it.name) || EP_RE2.test(it.name) || /\bseries?\b|temporada|season/.test(g)) return 'series';
    if (/\/movie\//.test(u) || /pel[i]?cula|movie|film|vod|cine/.test(g) || /\.(mkv|mp4|avi)(\?|$)/.test(u)) return 'movies';
    return 'live';
  }
  function m3uProvider(src) {
    let data = null;
    function load() {
      if (data) return Promise.resolve(data);
      return getText(src.url).then(t => {
        if (!/#EXTM3U|#EXTINF/i.test(t.slice(0, 5000))) throw new Error('El enlace no parece una lista M3U');
        const items = parseM3U(t);
        data = { live: [], movies: [], series: [] };
        const shows = {};
        items.forEach((it, idx) => {
          const k = classify(it); it.id = 'm' + idx;
          if (k === 'live') { it.kind = 'live'; data.live.push(it); }
          else if (k === 'movies') { it.kind = 'movie'; data.movies.push(it); }
          else {
            const m = it.name.match(EP_RE) || it.name.match(EP_RE2);
            const show = (m && m[1].trim()) || it.group || it.name;
            const key = norm(show) + '|' + it.group;
            let s = shows[key];
            if (!s) { s = shows[key] = { id: 's' + idx, kind: 'series', name: show, logo: it.logo, group: it.group, eps: [] }; data.series.push(s); }
            s.eps.push({ title: it.name, url: it.url, logo: it.logo, season: m ? +m[2] : 1, num: m ? +m[3] : s.eps.length + 1 });
          }
        });
        return data;
      });
    }
    function cats(list) {
      const seen = new Map(); list.forEach(x => seen.set(x.group, (seen.get(x.group) || 0) + 1));
      return [{ id: '*', name: 'Todas', count: list.length }].concat([...seen].map(([g, n]) => ({ id: g, name: g, count: n })));
    }
    return {
      categories: sec => load().then(d => cats(d[sec])),
      items: (sec, cat) => load().then(d => cat === '*' ? d[sec] : d[sec].filter(x => x.group === cat)),
      seriesInfo: it => Promise.resolve({
        plot: '', cover: it.logo,
        seasons: groupSeasons(it.eps.slice().sort((a, b) => a.season - b.season || a.num - b.num))
      }),
      movieInfo: it => Promise.resolve({}),
      all: () => load()
    };
  }
  function groupSeasons(eps) {
    const m = new Map(); eps.forEach(e => { if (!m.has(e.season)) m.set(e.season, []); m.get(e.season).push(e); });
    return [...m].sort((a, b) => a[0] - b[0]).map(([n, list]) => ({ num: n, episodes: list }));
  }

  // ---------- Xtream Codes ----------
  function xtreamProvider(src) {
    const base = src.server.trim().replace(/\/+$/, '').replace(/\/player_api\.php.*$/, '');
    const u = enc(src.user), p = enc(src.pass);
    const api = `${base}/player_api.php?username=${u}&password=${p}`;
    const catAct = { live: 'get_live_categories', movies: 'get_vod_categories', series: 'get_series_categories' };
    const listAct = { live: 'get_live_streams', movies: 'get_vod_streams', series: 'get_series' };
    const cache = {};
    const cached = (k, f) => cache[k] || (cache[k] = f().catch(e => { delete cache[k]; throw e; }));
    const arr = x => Array.isArray(x) ? x : (x && typeof x === 'object' ? Object.values(x) : []);
    function map(sec, x) {
      if (sec === 'live') return { kind: 'live', id: 'l' + x.stream_id, name: x.name, logo: x.stream_icon || '', group: x.category_id,
        url: `${base}/live/${u}/${p}/${x.stream_id}.${S.settings.liveExt}`, epg: `${api}&action=get_short_epg&stream_id=${x.stream_id}&limit=4` };
      if (sec === 'movies') return { kind: 'movie', id: 'v' + x.stream_id, streamId: x.stream_id, name: x.name, logo: x.stream_icon || '', group: x.category_id,
        rating: x.rating, url: `${base}/movie/${u}/${p}/${x.stream_id}.${x.container_extension || 'mp4'}` };
      return { kind: 'series', id: 's' + x.series_id, seriesId: x.series_id, name: x.name, logo: x.cover || '', group: x.category_id,
        rating: x.rating, plot: x.plot, year: x.releaseDate || x.release_date };
    }
    return {
      check: () => getJSON(api).then(d => { if (!d || !d.user_info || d.user_info.auth === 0) throw new Error('Usuario o contraseña incorrectos'); return d; }),
      categories: sec => cached('c' + sec, () => getJSON(`${api}&action=${catAct[sec]}`).then(a =>
        [{ id: '*', name: 'Todas' }].concat(arr(a).map(c => ({ id: String(c.category_id), name: c.category_name }))))),
      items: (sec, cat) => cached('i' + sec + cat, () => getJSON(`${api}&action=${listAct[sec]}` + (cat === '*' ? '' : `&category_id=${enc(cat)}`))
        .then(a => arr(a).map(x => map(sec, x)))),
      seriesInfo: it => getJSON(`${api}&action=get_series_info&series_id=${enc(it.seriesId)}`).then(d => {
        const info = (d && d.info) || {}; const eps = [];
        const e = (d && d.episodes) || {};
        Object.keys(e).forEach(sn => arr(e[sn]).forEach(x => eps.push({
          title: x.title || ('Episodio ' + x.episode_num), season: +(x.season || sn), num: +x.episode_num || 0,
          logo: (x.info && x.info.movie_image) || '', plot: (x.info && x.info.plot) || '', duration: (x.info && x.info.duration) || '',
          url: `${base}/series/${u}/${p}/${x.id}.${x.container_extension || 'mp4'}`
        })));
        eps.sort((a, b) => a.season - b.season || a.num - b.num);
        return { plot: info.plot || it.plot || '', cover: info.cover || it.logo, year: info.releaseDate || info.year || '', genre: info.genre || '',
          rating: info.rating || it.rating || '', seasons: groupSeasons(eps) };
      }),
      movieInfo: it => getJSON(`${api}&action=get_vod_info&vod_id=${enc(it.streamId)}`).then(d => {
        const i = (d && d.info) || {};
        return { plot: i.plot || i.description || '', year: i.releasedate || i.release_date || '', genre: i.genre || '', duration: i.duration || '',
          rating: i.rating || it.rating || '', backdrop: (arr(i.backdrop_path)[0]) || '', cover: i.movie_image || it.logo };
      }).catch(() => ({})),
      all: () => Promise.all(['live', 'movies', 'series'].map(s => cached('i' + s + '*', () =>
        getJSON(`${api}&action=${listAct[s]}`).then(a => arr(a).map(x => map(s, x))))))
        .then(([live, movies, series]) => ({ live, movies, series }))
    };
  }

  function makeProvider(src) {
    if (!src) return null;
    return src.type === 'xtream' ? xtreamProvider(src) : m3uProvider(src);
  }

  // ---------- reproducción ----------
  function progressOf(url) {
    if (!native || !url) return 0;
    try { const [p, d] = native.progress(url).split(',').map(Number); return d > 0 ? Math.min(1, p / d) : 0; } catch (e) { return 0; }
  }
  function addRecent(entry) {
    S.recent = [entry].concat(S.recent.filter(r => r.key !== entry.key)).slice(0, 40);
    store.set('recent', S.recent);
  }
  // ---------- países ----------
  const CC = { ES: 'España', UK: 'Reino Unido', FR: 'Francia', DE: 'Alemania', IT: 'Italia', PT: 'Portugal', US: 'EE. UU.',
    MX: 'México', AR: 'Argentina', CO: 'Colombia', CL: 'Chile', PE: 'Perú', VE: 'Venezuela', EC: 'Ecuador', LAT: 'Latinoamérica',
    BR: 'Brasil', NL: 'Países Bajos', BE: 'Bélgica', CH: 'Suiza', AT: 'Austria', PL: 'Polonia', RO: 'Rumanía', TR: 'Turquía',
    RU: 'Rusia', GR: 'Grecia', IE: 'Irlanda', CA: 'Canadá', AU: 'Australia', IN: 'India', SE: 'Suecia', NO: 'Noruega',
    DK: 'Dinamarca', FI: 'Finlandia', AL: 'Albania', ARAB: 'Árabe', AF: 'África', CAT: 'Cataluña', EXYU: 'Ex-Yugoslavia' };
  const CC_ALIAS = { ESP: 'ES', SPA: 'ES', SP: 'ES', GB: 'UK', ENG: 'UK', GER: 'DE', USA: 'US', LATAM: 'LAT', LATINO: 'LAT', LA: 'LAT', ARA: 'ARAB', AFR: 'AF' };
  const CC_RE = /^\s*[\[|(]?\s*([A-Za-z]{2,6})\s*[\]|):\-–—•➾»✦#]+\s*/;
  const FLAG_RE = /^\s*([\u{1F1E6}-\u{1F1FF}])([\u{1F1E6}-\u{1F1FF}])\s*[|:\-–]?\s*/u;
  function detectCC(name) {
    const str = String(name || '');
    const f = str.match(FLAG_RE);
    if (f) {
      const code = String.fromCharCode(f[1].codePointAt(0) - 0x1F1E6 + 65, f[2].codePointAt(0) - 0x1F1E6 + 65);
      return { cc: CC_ALIAS[code] || code, rest: str.slice(f[0].length) };
    }
    const m = str.match(CC_RE);
    if (m && m[1] === m[1].toUpperCase()) {
      const code = CC_ALIAS[m[1]] || m[1];
      if (CC[code]) return { cc: code, rest: str.slice(m[0].length) };
    }
    return null;
  }
  const ccName = cc => cc ? (CC[cc] || cc) : 'Otros';

  // Datos de Directo: todos los canales con su país (se calcula una vez por lista)
  let liveCache = null;
  function liveData() {
    if (liveCache && liveCache.provider === S.provider) return liveCache.promise;
    const prov = S.provider;
    const promise = Promise.all([prov.categories('live'), prov.items('live', '*')]).then(([cats, all]) => {
      const byId = new Map();
      cats = cats.filter(c => c.id !== '*');
      cats.forEach(c => { const d = detectCC(c.name); c.cc = d ? d.cc : ''; c.label = d && d.rest.trim() ? d.rest.trim() : c.name; byId.set(String(c.id), c); });
      all.forEach(it => {
        const d = detectCC(it.name); const c = byId.get(String(it.group));
        it.cc = (c && c.cc) || (d && d.cc) || '';
        it.label = d && d.rest.trim() ? d.rest.trim() : it.name;
      });
      const counts = new Map(); all.forEach(it => counts.set(it.cc, (counts.get(it.cc) || 0) + 1));
      return { cats, all, counts };
    });
    promise.catch(() => { liveCache = null; });
    liveCache = { provider: prov, promise };
    return promise;
  }
  const prefFirst = (arr, ccOf) => arr.map((x, i) => [x, i]).sort((a, b) => {
    const pa = ccOf(a[0]) === S.settings.pref ? 0 : 1, pb = ccOf(b[0]) === S.settings.pref ? 0 : 1;
    return pa - pb || a[1] - b[1];
  }).map(x => x[0]);
  function countriesOf(d) {
    const list = [...d.counts.keys()];
    return list.sort((a, b) => (a === S.settings.pref ? -1 : b === S.settings.pref ? 1 : 0) || (a === '' ? 1 : b === '' ? -1 : 0) || d.counts.get(b) - d.counts.get(a));
  }
  function liveCats(d, cc) {
    const pool = cc === 'all' ? d.all : d.all.filter(it => it.cc === cc);
    const counts = new Map(), first = new Map();
    pool.forEach(it => { const g = String(it.group); counts.set(g, (counts.get(g) || 0) + 1); if (!first.has(g)) first.set(g, it.cc); });
    let list = d.cats.filter(c => counts.get(String(c.id))).map(c => ({ id: String(c.id), name: cc === 'all' ? c.name : c.label, cc: c.cc || first.get(String(c.id)), count: counts.get(String(c.id)) }));
    if (cc === 'all') list = prefFirst(list, c => c.cc);
    const out = [];
    const fv = liveFavs(); if (fv.length) out.push({ id: '__fav', name: '★ Favoritos', count: fv.length });
    out.push({ id: '*', name: cc === 'all' ? 'Todos los canales' : 'Todos · ' + ccName(cc), count: pool.length });
    return { list: out.concat(list), pool };
  }
  function liveItems(d, cc, catId) {
    if (catId === '__fav') return liveFavs();
    const { pool } = liveCats(d, cc);
    if (catId === '*') return cc === 'all' ? prefFirst(pool, x => x.cc) : pool;
    return pool.filter(it => String(it.group) === String(catId));
  }

  function liveFavs() { return S.favs.filter(f => f.kind === 'live' && (!f.src || f.src === S.active)); }
  // Canales: se pasa la lista entera al reproductor para hacer zapping con arriba/abajo
  function playLiveList(list, idx, cat) {
    const chans = list.filter(x => x.kind === 'live');
    let i = chans.indexOf(list[idx]); if (i < 0) i = 0;
    const it = chans[i]; if (!it) return;
    S.lastLive = { src: S.active, url: it.url, cat: cat == null ? null : cat, cc: S.liveCC || 'all' }; store.set('lastLive', S.lastLive);
    addRecent({ key: favKey(it), kind: 'live', name: it.label || it.name, logo: it.logo, url: it.url, epg: it.epg });
    if (native && native.setPlaylist) {
      native.setPlaylist(JSON.stringify(chans.map(c => ({ name: c.label || c.name, url: c.url, epg: c.epg || '' }))));
      native.playLive(i);
    } else play(it.url, it.name);
  }
  function play(url, title, entry, external) {
    if (entry) addRecent(entry);
    if (native) { external ? native.playExternal(url, title) : native.play(url, title); return; }
    // modo navegador (pruebas): reproductor HTML básico
    const o = $('#overlay'); o.innerHTML = `<video src="${esc(url)}" controls autoplay></video>`; o.hidden = false;
  }

  // ---------- favoritos ----------
  const favKey = it => (it.kind || '') + '|' + (it.url || it.seriesId || it.name);
  const isFav = it => S.favs.some(f => f.key === favKey(it));
  function toggleFav(it) {
    const k = favKey(it);
    if (isFav(it)) { S.favs = S.favs.filter(f => f.key !== k); toast('Quitado de Mi lista'); }
    else { S.favs.unshift(Object.assign({ key: k, src: S.active }, slim(it))); toast('Añadido a Mi lista'); }
    store.set('favs', S.favs);
  }
  function slim(it) {
    const o = {}; ['kind', 'name', 'logo', 'url', 'seriesId', 'streamId', 'group', 'rating', 'plot', 'id', 'epg', 'label', 'cc'].forEach(k => { if (it[k] != null) o[k] = it[k]; });
    if (it.eps) o.eps = it.eps; return o;
  }

  // ---------- render ----------
  const view = () => $('#view');
  function initials(n) { return esc(String(n || '?').replace(/[^\p{L}\p{N} ]/gu, '').trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase() || '?'); }
  function cardHTML(it, i, extra) {
    const img = it.logo ? `style="background-image:url('${esc(it.logo).replace(/'/g, '%27')}')"` : '';
    const badge = it.kind === 'live' ? '' : (it.rating && +it.rating > 0 ? `<span class="badge">★ ${(+it.rating).toFixed(1)}</span>` : '');
    const fav = isFav(it) ? '<span class="fav">★</span>' : '';
    return `<button class="card f" data-i="${i}">${fav}${badge}<div class="img" ${img}>${it.logo ? '' : initials(it.label || it.name)}</div>${extra || ''}<div class="t">${esc(it.label || it.name)}</div></button>`;
  }

  const PAGE = 120;
  function renderGrid(container, items, wide, onOpen, opts) {
    opts = opts || {};
    let shown = 0;
    container.className = 'grid' + (wide ? ' wide' : '');
    container.innerHTML = '';
    function more() {
      const slice = items.slice(shown, shown + PAGE);
      const btn = container.querySelector('.more'); if (btn) btn.remove();
      container.insertAdjacentHTML('beforeend', slice.map((it, k) => cardHTML(it, shown + k, opts.extra && opts.extra(it, shown + k))).join(''));
      shown += slice.length;
      if (shown < items.length) container.insertAdjacentHTML('beforeend', `<button class="more f">Cargar más (${items.length - shown} restantes)</button>`);
    }
    container.onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.classList.contains('more')) { const idx = shown; more(); const n = container.querySelector(`[data-i="${idx}"]`); n && n.focus(); return; }
      onOpen(items[+b.dataset.i], b, items, +b.dataset.i);
    };
    container._items = items;
    more();
  }

  function needSource() {
    view().innerHTML = `<div class="empty">Todavía no has añadido ninguna lista.<br>Ve a <b>Ajustes</b> y añade tu lista M3U o tu cuenta Xtream Codes.<br><br>
      <button class="btn primary f" id="goset">Ir a Ajustes</button></div>`;
    $('#goset').onclick = () => setTab('settings');
    focusFirst();
  }
  function errorBox(err, retry) {
    return `<div class="empty">No se pudo cargar: ${esc(err.message || err)}<br><br><button class="btn primary f" data-retry>Reintentar</button></div>`;
  }

  // Sección con categorías + rejilla
  function renderSection(sec) {
    if (!S.provider) return needSource();
    if (sec === 'live') return renderLive();
    const label = { live: 'Directo', movies: 'Películas', series: 'Series' }[sec];
    view().innerHTML = `<div class="split"><div class="cats" id="cats"><div class="spinner"></div></div><div class="grid-wrap" id="gw"><div id="gt" class="grid-title">${label}</div><div id="grid"></div></div></div>`;
    S.provider.categories(sec).then(cats => {
      if (S.tab !== sec) return;
      if (sec === 'live') { const fv = liveFavs(); if (fv.length) cats = [{ id: '__fav', name: '★ Favoritos', count: fv.length }].concat(cats); }
      const c = $('#cats');
      c.innerHTML = cats.map((x, i) => `<button class="cat f" data-i="${i}">${esc(x.name)}${x.count != null ? ` <small>(${x.count})</small>` : ''}</button>`).join('');
      c.onclick = e => { const b = e.target.closest('.cat'); if (!b) return; selectCat(sec, cats[+b.dataset.i], b); };
      let idx = Math.max(0, cats.findIndex(x => x.id === S.sel[sec]));
      const btn = c.children[idx];
      selectCat(sec, cats[idx], btn, true);
      btn && btn.focus();
    }).catch(err => {
      $('#cats').innerHTML = ''; $('#gw').innerHTML = errorBox(err);
      $('[data-retry]').onclick = () => { S.provider = makeProvider(activeSource()); renderSection(sec); };
      focusFirst('#gw');
    });
  }
  // Directo: filtro por país (arriba) + categorías de ese país (izquierda)
  function renderLive() {
    view().innerHTML = `<div class="livewrap"><div class="countries" id="ccs"></div><div class="split"><div class="cats" id="cats"><div class="spinner"></div></div>
      <div class="grid-wrap" id="gw"><div id="gt" class="grid-title">Directo</div><div id="grid"></div></div></div></div>`;
    liveData().then(d => {
      if (S.tab !== 'live') return;
      const countries = countriesOf(d);
      const showChips = countries.length > 1 || (countries.length === 1 && countries[0] !== '');
      if (S.liveCC == null || (S.liveCC !== 'all' && !d.counts.has(S.liveCC))) S.liveCC = d.counts.has(S.settings.pref) ? S.settings.pref : 'all';
      const ccs = $('#ccs');
      if (showChips) {
        ccs.innerHTML = [['all', 'Todos', d.all.length]].concat(countries.map(c => [c, ccName(c), d.counts.get(c)]))
          .map(([c, n, k]) => `<button class="chip f${c === S.liveCC ? ' on' : ''}" data-cc="${esc(c)}">${esc(n)} <small>${k}</small></button>`).join('');
        ccs.onclick = e => {
          const b = e.target.closest('.chip'); if (!b) return;
          S.liveCC = b.dataset.cc; S.sel.live = '*';
          ccs.querySelectorAll('.chip').forEach(x => x.classList.toggle('on', x === b));
          drawCats(true);
        };
      } else { ccs.remove(); S.liveCC = 'all'; }
      function drawCats(keepFocus) {
        const { list } = liveCats(d, S.liveCC);
        const c = $('#cats');
        c.innerHTML = list.map((x, i) => `<button class="cat f" data-i="${i}">${esc(x.name)} <small>(${x.count})</small></button>`).join('');
        c.onclick = e => { const b = e.target.closest('.cat'); if (!b) return; selectLiveCat(d, list[+b.dataset.i], b); };
        let idx = list.findIndex(x => x.id === S.sel.live);
        if (idx < 0) idx = Math.max(0, list.findIndex(x => x.id === '*'));
        selectLiveCat(d, list[idx], c.children[idx], true);
        if (!keepFocus && c.children[idx]) c.children[idx].focus();
        c.scrollTop = 0;
      }
      drawCats(false);
    }).catch(err => {
      $('#cats').innerHTML = ''; $('#gw').innerHTML = errorBox(err);
      $('[data-retry]').onclick = () => { liveCache = null; S.provider = makeProvider(activeSource()); renderLive(); };
      focusFirst('#gw');
    });
  }
  function selectLiveCat(d, cat, btn, keepFocus) {
    S.sel.live = cat.id;
    document.querySelectorAll('.cat.on').forEach(x => x.classList.remove('on'));
    btn && btn.classList.add('on');
    const items = liveItems(d, S.liveCC, cat.id);
    $('#gt').innerHTML = `${esc(cat.name)}<small>${items.length} canales</small>`;
    const grid = $('#grid');
    if (!items.length) { grid.className = ''; grid.innerHTML = '<div class="empty">No hay canales aquí.</div>'; return; }
    renderGrid(grid, items, true, (it, b, list, i) => openItem(it, b, list, i, cat.id), { extra: (it, i) => `<span class="num">${i + 1}</span>` });
    if (!keepFocus) { const f = grid.querySelector('.f'); f && f.focus(); }
    $('#gw').scrollTop = 0;
  }

  function selectCat(sec, cat, btn, keepFocus) {
    S.sel[sec] = cat.id;
    document.querySelectorAll('.cat.on').forEach(x => x.classList.remove('on'));
    btn && btn.classList.add('on');
    const grid = $('#grid'); grid.className = ''; grid.innerHTML = '<div class="spinner"></div>';
    $('#gt').innerHTML = esc(cat.name);
    const getItems = cat.id === '__fav' ? Promise.resolve(liveFavs()) : S.provider.items(sec, cat.id);
    getItems.then(items => {
      if (S.tab !== sec || S.sel[sec] !== cat.id) return;
      $('#gt').innerHTML = `${esc(cat.name)}<small>${items.length} títulos</small>`;
      if (!items.length) { grid.innerHTML = '<div class="empty">No hay nada en esta categoría.</div>'; return; }
      renderGrid(grid, items, sec === 'live', (it, b, list, i) => openItem(it, b, list, i, cat.id),
        sec === 'live' ? { extra: (it, i) => `<span class="num">${i + 1}</span>` } : undefined);
      if (!keepFocus) { const f = grid.querySelector('.f'); f && f.focus(); }
      $('#gw').scrollTop = 0;
    }).catch(err => { grid.innerHTML = errorBox(err); $('[data-retry]', grid).onclick = () => selectCat(sec, cat, btn); });
  }

  function openItem(it, b, list, idx, cat) {
    if (it.kind === 'live') {
      if (list) playLiveList(list, idx, cat); else playLiveList([it], 0, null);
    } else if (it.kind === 'movie') { pushView(() => renderMovie(it)); }
    else if (it.kind === 'series') { pushView(() => renderSeries(it)); }
    else if (it.kind === 'episode') { play(it.url, it.name, it); }
  }

  // Pila de vistas para detalle
  function pushView(fn) {
    const a = document.activeElement;
    const scrolls = [...view().querySelectorAll('.cats,.grid-wrap,.page,.scroll')].map(el => [el, el.scrollTop]);
    S.stack.push({ focus: a, tab: S.tab, scroll: snapshot(), scrolls });
    fn();
  }
  function snapshot() {
    // guardamos el DOM actual para volver sin recargar
    const frag = document.createDocumentFragment();
    while (view().firstChild) frag.appendChild(view().firstChild);
    return frag;
  }
  function popView() {
    const st = S.stack.pop(); if (!st) return false;
    view().innerHTML = ''; view().appendChild(st.scroll);
    st.scrolls.forEach(([el, y]) => { el.scrollTop = y; });
    refreshFavMarks();
    if (st.focus && document.contains(st.focus)) st.focus.focus(); else focusFirst();
    return true;
  }
  function refreshFavMarks() {
    document.querySelectorAll('.grid').forEach(g => {
      if (!g._items) return;
      g.querySelectorAll('.card').forEach(c => {
        const it = g._items[+c.dataset.i]; if (!it) return;
        const has = c.querySelector('.fav'); const fav = isFav(it);
        if (fav && !has) c.insertAdjacentHTML('afterbegin', '<span class="fav">★</span>');
        if (!fav && has) has.remove();
      });
    });
  }

  function detailShell(it, extraMeta) {
    const bg = it.logo ? `background-image:url('${esc(it.logo).replace(/'/g, '%27')}')` : '';
    return `<div class="detail"><div class="backdrop" id="bd" style="${bg}"></div>
      <div class="poster" id="poster" style="${bg}"></div>
      <div class="info"><h1>${esc(it.name)}</h1><div class="meta" id="meta">${extraMeta || ''}</div>
      <div class="plot" id="plot"></div><div class="btns" id="btns"></div><div id="more" class="scroll"></div></div></div>`;
  }
  function metaLine(i) {
    return [i.year, i.genre, i.duration, i.rating && +i.rating > 0 ? '★ ' + (+i.rating).toFixed(1) : ''].filter(Boolean).map(esc).join(' · ');
  }

  function renderMovie(it) {
    view().innerHTML = detailShell(it);
    const entry = { key: favKey(it), kind: 'movie', name: it.name, logo: it.logo, url: it.url, streamId: it.streamId };
    const prog = progressOf(it.url);
    $('#btns').innerHTML = `<button class="btn primary f" id="bplay">${prog > 0.02 ? 'Continuar' : '▶ Reproducir'}</button>
      ${prog > 0.02 ? '<button class="btn f" id="bstart">Desde el principio</button>' : ''}
      <button class="btn f" id="bfav">${isFav(it) ? '★ En Mi lista' : '☆ Añadir a Mi lista'}</button>
      ${native ? '<button class="btn f" id="bext">Reproductor externo</button>' : ''}`;
    $('#bplay').onclick = () => play(it.url, it.name, entry);
    $('#bstart') && ($('#bstart').onclick = () => { toast('Usa ⏪ en el reproductor para ir al inicio'); play(it.url, it.name, entry); });
    $('#bfav').onclick = () => { toggleFav(it); $('#bfav').textContent = isFav(it) ? '★ En Mi lista' : '☆ Añadir a Mi lista'; };
    $('#bext') && ($('#bext').onclick = () => play(it.url, it.name, entry, true));
    $('#bplay').focus();
    if (S.provider && S.provider.movieInfo && it.streamId) S.provider.movieInfo(it).then(i => {
      if (!$('#plot')) return;
      $('#plot').textContent = i.plot || ''; $('#meta').innerHTML = metaLine(i);
      if (i.cover) $('#poster').style.backgroundImage = `url('${i.cover.replace(/'/g, '%27')}')`;
      if (i.backdrop) $('#bd').style.backgroundImage = `url('${i.backdrop.replace(/'/g, '%27')}')`;
    });
  }

  function renderSeries(it) {
    view().innerHTML = detailShell(it, 'Cargando episodios…');
    $('#btns').innerHTML = `<button class="btn f" id="bfav">${isFav(it) ? '★ En Mi lista' : '☆ Añadir a Mi lista'}</button>`;
    $('#bfav').onclick = () => { toggleFav(it); $('#bfav').textContent = isFav(it) ? '★ En Mi lista' : '☆ Añadir a Mi lista'; };
    $('#bfav').focus();
    const prov = it.eps ? m3uLike(it) : S.provider;
    prov.seriesInfo(it).then(info => {
      if (!$('#more')) return;
      $('#plot').textContent = info.plot || '';
      $('#meta').innerHTML = metaLine(info) || `${info.seasons.length} temporada${info.seasons.length === 1 ? '' : 's'}`;
      if (info.cover) $('#poster').style.backgroundImage = `url('${String(info.cover).replace(/'/g, '%27')}')`;
      if (!info.seasons.length) { $('#more').innerHTML = '<div class="empty">Esta serie no tiene episodios.</div>'; return; }
      const box = $('#more');
      box.insertAdjacentHTML('beforebegin', `<div class="seasons" id="seas">${info.seasons.map((s, i) => `<button class="season f" data-i="${i}">Temporada ${s.num}</button>`).join('')}</div>`);
      // primer episodio sin terminar
      let startS = 0;
      const firstUnseen = () => {
        for (let si = 0; si < info.seasons.length; si++) for (const e of info.seasons[si].episodes) { const p = progressOf(e.url); if (p > 0.02 && p < 0.95) return [si, e]; }
        return null;
      };
      const fu = firstUnseen(); if (fu) startS = fu[0];
      const showSeason = si => {
        document.querySelectorAll('.season').forEach(b => b.classList.toggle('on', +b.dataset.i === si));
        const eps = info.seasons[si].episodes;
        box.innerHTML = eps.map((e, i) => {
          const p = progressOf(e.url);
          const th = e.logo ? `style="background-image:url('${esc(e.logo).replace(/'/g, '%27')}')"` : '';
          return `<button class="ep f" data-i="${i}"><span class="n">${e.num || i + 1}</span><span class="th" ${th}>${p > 0.02 ? `<span class="bar" style="width:${Math.round(p * 100)}%"></span>` : ''}</span>
            <span><div class="tt">${esc(e.title)}</div><div class="dd">${esc(e.duration || '')}${p >= 0.95 ? ' · Visto' : ''}</div></span></button>`;
        }).join('');
        box.onclick = ev => {
          const b = ev.target.closest('.ep'); if (!b) return; const e = eps[+b.dataset.i];
          play(e.url, it.name + ' — ' + e.title, { key: 'episode|' + e.url, kind: 'episode', name: it.name + ' — ' + e.title, logo: e.logo || it.logo, url: e.url });
        };
      };
      $('#seas').onclick = e => { const b = e.target.closest('.season'); if (b) showSeason(+b.dataset.i); };
      showSeason(startS);
      if (fu) {
        const resume = document.createElement('button'); resume.className = 'btn primary f'; resume.textContent = '▶ Continuar ' + (fu[1].title || '');
        resume.onclick = () => play(fu[1].url, it.name + ' — ' + fu[1].title, { key: 'episode|' + fu[1].url, kind: 'episode', name: it.name + ' — ' + fu[1].title, logo: fu[1].logo || it.logo, url: fu[1].url });
        $('#btns').prepend(resume); resume.focus();
      } else { const f = box.querySelector('.ep'); f && f.focus(); }
    }).catch(err => { if ($('#more')) $('#more').innerHTML = errorBox(err); });
  }
  function m3uLike(it) { return { seriesInfo: () => Promise.resolve({ plot: '', cover: it.logo, seasons: groupSeasons(it.eps.slice().sort((a, b) => a.season - b.season || a.num - b.num)) }) }; }

  // Buscar
  let searchT;
  function renderSearch() {
    if (!S.provider) return needSource();
    view().innerHTML = `<div class="page" style="padding:0"><div class="searchbar"><input class="f" id="q" placeholder="Busca una película, serie o canal…" autocomplete="off"></div>
      <div style="padding:0 1.6rem 3rem" id="res"><div class="empty">Escribe al menos 2 letras.</div></div></div>`;
    const q = $('#q');
    q.oninput = () => { clearTimeout(searchT); searchT = setTimeout(() => doSearch(q.value), 450); };
    q.onkeydown = e => { if (e.key === 'Enter') { clearTimeout(searchT); doSearch(q.value); } };
    q.focus();
  }
  function doSearch(text) {
    const res = $('#res'); if (!res) return;
    const t = norm(text).trim();
    if (t.length < 2) { res.innerHTML = '<div class="empty">Escribe al menos 2 letras.</div>'; return; }
    res.innerHTML = '<div class="spinner"></div>';
    S.provider.all().then(d => {
      if (!$('#res')) return;
      const words = t.split(/\s+/);
      const match = x => { const n = norm(x.name); return words.every(w => n.includes(w)); };
      const parts = [['Películas', d.movies.filter(match).slice(0, 60), false], ['Series', d.series.filter(match).slice(0, 60), false], ['Canales', prefFirst(d.live.filter(match), x => x.cc || (detectCC(x.name) || {}).cc).slice(0, 60), true]];
      res.innerHTML = '';
      let total = 0;
      parts.forEach(([title, items, wide]) => {
        if (!items.length) return; total += items.length;
        res.insertAdjacentHTML('beforeend', `<div class="row-title">${title}</div>`);
        const g = document.createElement('div'); res.appendChild(g); renderGrid(g, items, wide, openItem);
      });
      if (!total) res.innerHTML = '<div class="empty">Sin resultados.</div>';
    }).catch(err => { res.innerHTML = errorBox(err); });
  }

  // Mi lista
  function renderMine() {
    const recent = S.recent.filter(r => !r.src || true);
    view().innerHTML = `<div class="page" id="mine"></div>`;
    const m = $('#mine');
    const favs = S.favs;
    if (!recent.length && !favs.length) { m.innerHTML = '<div class="empty">Aquí aparecerá lo que veas y lo que marques con ★.<br>Pulsa el botón ☰ (menú) del mando sobre cualquier título para añadirlo.</div>'; return; }
    if (recent.length) {
      m.insertAdjacentHTML('beforeend', '<div class="row-title">Seguir viendo</div>'); const g = document.createElement('div'); m.appendChild(g);
      renderGrid(g, recent, false, (r, b, list, i) => r.kind === 'live' ? playLiveList(list, i, null) : play(r.url, r.name, r), { extra: r => { const p = progressOf(r.url); return p > 0.02 ? `<span class="bar" style="width:${Math.round(p * 100)}%"></span>` : ''; } });
    }
    if (favs.length) {
      m.insertAdjacentHTML('beforeend', '<div class="row-title">Mi lista</div>'); const g = document.createElement('div'); m.appendChild(g);
      renderGrid(g, favs, false, openItem);
    }
    focusFirst('#mine');
  }

  // Ajustes
  function renderSettings() {
    const rows = S.sources.map((s, i) => `<div class="srcrow ${s.id === S.active ? 'active' : ''}"><div class="nm">${esc(s.name)}<small>${s.type === 'xtream' ? 'Xtream Codes · ' + esc(s.server) : 'Lista M3U'}</small></div>
      ${s.id === S.active ? '<span style="color:var(--dim);font-size:.8rem">En uso</span>' : `<button class="btn f" data-use="${i}">Usar</button>`}
      <button class="btn f" data-del="${i}">Eliminar</button></div>`).join('');
    view().innerHTML = `<div class="page" id="set">
      <h2>Mis listas</h2>${rows || '<p class="help">Aún no hay ninguna.</p>'}
      <h2>Añadir lista</h2>
      <div class="seg" style="margin-bottom:.8rem"><button class="btn f" data-type="m3u">Enlace M3U</button><button class="btn f" data-type="xtream">Xtream Codes</button></div>
      <div class="form" id="form"></div>
      <h2>Canales</h2>
      <div class="form"><label>País preferido</label>
        <select class="f" id="prefcc">${['ES', 'LAT', 'MX', 'AR', 'CO', 'UK', 'US', 'FR', 'IT', 'DE', 'PT'].map(c => `<option value="${c}">${esc(CC[c])}</option>`).join('')}</select></div>
      <p class="help">Los canales de este país salen primero y la sección Directo se abre filtrada por él. El país se detecta por el principio del nombre (por ejemplo «ES:», «|ES|», «[ES]» o 🇪🇸).</p>
      <h2>Reproducción</h2>
      <div class="form"><label>Formato de canales en directo (Xtream)</label>
        <select class="f" id="liveext"><option value="m3u8">HLS (.m3u8) — recomendado</option><option value="ts">MPEG-TS (.ts)</option></select></div>
      <div class="form" style="margin-top:.6rem"><label>Al abrir la app</label>
        <select class="f" id="startmode"><option value="live">Ir a Directo</option><option value="resume">Poner el último canal que vi</option><option value="movies">Ir a Películas</option></select></div>
      <p class="help">Si los canales en directo no arrancan, prueba a cambiar este formato. Si una película no se reproduce, abre su ficha y usa «Reproductor externo» (necesitas VLC instalado desde la tienda de Amazon).</p>
      <h2>Datos</h2>
      <div class="btns"><button class="btn f" id="clrrec">Borrar «Seguir viendo»</button><button class="btn f" id="clrfav">Vaciar Mi lista</button></div>
      <p class="help">MiCine no incluye contenido: solo reproduce las listas que tú añades. Usa listas a las que tengas derecho de acceso.</p>
    </div>`;
    let type = 'm3u';
    const form = $('#form');
    const drawForm = () => {
      document.querySelectorAll('[data-type]').forEach(b => b.classList.toggle('primary', b.dataset.type === type));
      form.innerHTML = type === 'm3u'
        ? `<label>Nombre</label><input class="f" id="fname" placeholder="Mi lista">
           <label>Enlace (URL)</label><input class="f" id="furl" placeholder="http://…/lista.m3u" autocapitalize="off" autocomplete="off">
           <span></span><button class="btn primary f" id="fsave">Guardar y usar</button>`
        : `<label>Nombre</label><input class="f" id="fname" placeholder="Mi proveedor">
           <label>Servidor</label><input class="f" id="fserver" placeholder="http://servidor:8080" autocapitalize="off" autocomplete="off">
           <label>Usuario</label><input class="f" id="fuser" autocapitalize="off" autocomplete="off">
           <label>Contraseña</label><input class="f" id="fpass" type="password" autocomplete="off">
           <span></span><button class="btn primary f" id="fsave">Comprobar y guardar</button>`;
      $('#fsave').onclick = saveForm;
    };
    function saveForm() {
      const name = ($('#fname').value || '').trim();
      let src;
      if (type === 'm3u') {
        const url = ($('#furl').value || '').trim();
        if (!/^https?:\/\//i.test(url)) return toast('El enlace debe empezar por http:// o https://');
        src = { id: 'src' + Date.now(), type: 'm3u', name: name || 'Lista M3U', url };
      } else {
        let server = ($('#fserver').value || '').trim(); const user = ($('#fuser').value || '').trim(); const pass = ($('#fpass').value || '').trim();
        if (server && !/^https?:\/\//i.test(server)) server = 'http://' + server;
        if (!server || !user || !pass) return toast('Rellena servidor, usuario y contraseña');
        src = { id: 'src' + Date.now(), type: 'xtream', name: name || 'Xtream', server, user, pass };
      }
      const btn = $('#fsave'); btn.textContent = 'Comprobando…'; btn.disabled = true;
      const prov = makeProvider(src);
      const check = prov.check ? prov.check() : prov.categories('live');
      check.then(() => {
        S.sources.push(src); S.active = src.id; saveSources(); S.provider = prov; S.sel = {};
        updateSrcName(); toast('Lista guardada'); setTab('live');
      }).catch(err => { btn.disabled = false; btn.textContent = 'Reintentar'; toast('Error: ' + (err.message || err)); });
    }
    document.querySelectorAll('[data-type]').forEach(b => b.onclick = () => { type = b.dataset.type; drawForm(); $('#fname').focus(); });
    drawForm();
    $('#set').addEventListener('click', e => {
      const u = e.target.closest('[data-use]'), d = e.target.closest('[data-del]');
      if (u) { S.active = S.sources[+u.dataset.use].id; saveSources(); S.provider = makeProvider(activeSource()); S.sel = {}; updateSrcName(); renderSettings(); focusFirst('#set'); }
      if (d) {
        const s = S.sources[+d.dataset.del];
        if (d.dataset.confirm !== '1') { d.dataset.confirm = '1'; d.textContent = '¿Seguro?'; return; }
        S.sources = S.sources.filter(x => x !== s);
        if (S.active === s.id) { S.active = S.sources[0] ? S.sources[0].id : null; S.provider = makeProvider(activeSource()); S.sel = {}; }
        saveSources(); updateSrcName(); renderSettings(); focusFirst('#set');
      }
    });
    const le = $('#liveext'); le.value = S.settings.liveExt;
    le.onchange = () => { S.settings.liveExt = le.value; store.set('settings', S.settings); S.provider = makeProvider(activeSource()); toast('Guardado'); };
    const pc = $('#prefcc'); pc.value = S.settings.pref;
    pc.onchange = () => { S.settings.pref = pc.value; store.set('settings', S.settings); S.liveCC = null; toast('Guardado'); };
    const sm = $('#startmode'); sm.value = S.settings.start;
    sm.onchange = () => { S.settings.start = sm.value; store.set('settings', S.settings); toast('Guardado'); };
    $('#clrrec').onclick = () => { S.recent = []; store.set('recent', []); toast('Borrado'); };
    $('#clrfav').onclick = () => { S.favs = []; store.set('favs', []); toast('Mi lista vaciada'); };
  }

  function updateSrcName() { const s = activeSource(); $('#srcname').textContent = s ? s.name : ''; }

  function setTab(tab) {
    S.tab = tab; S.stack = [];
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.dataset.tab === tab));
    if (tab === 'live' || tab === 'movies' || tab === 'series') renderSection(tab);
    else if (tab === 'search') renderSearch();
    else if (tab === 'mine') renderMine();
    else renderSettings();
  }

  // ---------- navegación con el mando ----------
  function visible(el) { if (el.disabled || el.hidden) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }
  function focusables() { return [...document.querySelectorAll('.f')].filter(visible); }
  function focusFirst(scope) {
    const root = scope ? $(scope) : view(); if (!root) return;
    const el = [...root.querySelectorAll('.f')].find(visible); if (el) el.focus(); else { const t = $('.tab.on') || $('.tab'); t && t.focus(); }
  }
  const inHeader = el => !!el.closest('#top');
  function move(dir) {
    const cur = document.activeElement; let list = focusables();
    if (cur && list.includes(cur) && !inHeader(cur) && (dir === 'up' || dir === 'down')) {
      const body = list.filter(el => !inHeader(el));
      if (dir === 'up') {
        const r0 = cur.getBoundingClientRect();
        const anyAbove = body.some(el => { if (el === cur) return false; const q = el.getBoundingClientRect(); return q.bottom <= r0.top + 2 && q.left < r0.right && q.right > r0.left; });
        if (!anyAbove) { const t = $('.tab.on') || $('.tab'); t && t.focus(); return; }
      }
      list = body;
    }
    if (!cur || !list.includes(cur)) { focusFirst(); return; }
    const r = cur.getBoundingClientRect(); const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    let best = null, bd = Infinity;
    for (const el of list) {
      if (el === cur) continue;
      const q = el.getBoundingClientRect(); const x = q.left + q.width / 2, y = q.top + q.height / 2;
      let main, cross;
      if (dir === 'left') { if (q.right > r.left + 2) continue; main = r.left - q.right; cross = Math.abs(y - cy); }
      else if (dir === 'right') { if (q.left < r.right - 2) continue; main = q.left - r.right; cross = Math.abs(y - cy); }
      else if (dir === 'up') { if (q.bottom > r.top + 2) continue; main = r.top - q.bottom; cross = Math.abs(x - cx); }
      else { if (q.top < r.bottom - 2) continue; main = q.top - r.bottom; cross = Math.abs(x - cx); }
      if ((dir === 'left' || dir === 'right') && inHeader(el) !== inHeader(cur)) continue; // izq/dcha no salta entre cabecera y contenido
      let d = main + cross * 2.2;
      if (dir === 'left' || dir === 'right') {
        const overlap = q.top < r.bottom && q.bottom > r.top;
        const gap = overlap ? 0 : Math.min(Math.abs(q.top - r.bottom), Math.abs(r.top - q.bottom));
        d = main + (overlap ? 0 : 1000 + gap * 2);
      }
      if (dir === 'left' && el.classList.contains('cat') && el.classList.contains('on') && !cur.classList.contains('cat')) d -= 100000; // volver a la categoría activa
      if (d < bd) { bd = d; best = el; }
    }
    if (best) {
      if ((dir === 'left' || dir === 'right') && best.classList.contains('tab') && cur.classList.contains('tab')) { /* se cambia de pestaña al pulsar OK */ }
      best.focus({ preventScroll: true });
      best.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  document.addEventListener('keydown', e => {
    const k = e.key; const code = e.keyCode;
    const inInput = document.activeElement && /INPUT|SELECT/.test(document.activeElement.tagName);
    const dirs = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
    if (dirs[k]) {
      if (inInput && document.activeElement.tagName === 'INPUT' && (k === 'ArrowLeft' || k === 'ArrowRight')) {
        const el = document.activeElement; const atEdge = k === 'ArrowLeft' ? el.selectionStart === 0 : el.selectionEnd === el.value.length;
        if (!atEdge) return;
      }
      if (inInput && document.activeElement.tagName === 'SELECT' && !e.altKey) { /* el select nativo abre su propio diálogo con OK */ }
      e.preventDefault(); move(dirs[k]); return;
    }
    if (k === 'Enter' && !inInput) {
      const a = document.activeElement;
      if (a && a.classList.contains('tab')) { e.preventDefault(); setTab(a.dataset.tab); return; }
    }
    if (!inInput && (k === 'ContextMenu' || ((code === 82 || code === 93) && k.length !== 1))) {          // botón menú (☰) del mando
      e.preventDefault();
      const a = document.activeElement; const g = a && a.closest('.grid');
      if (a && g && g._items && a.dataset.i != null) {
        const it = g._items[+a.dataset.i]; if (it && it.kind !== 'episode') { toggleFav(it); refreshFavMarks(); }
      }
      return;
    }
    if (!native && (k === 'Escape' || (k === 'Backspace' && !inInput))) { e.preventDefault(); if (!window.appBack()) toast('(Atrás: saldría de la app)'); }
  });

  // Botón «atrás» del mando (llamado desde Android). Devuelve true si lo hemos gestionado.
  window.appBack = function () {
    const o = $('#overlay'); if (!o.hidden) { o.hidden = true; o.innerHTML = ''; return true; }
    if (S.stack.length) return popView();
    const a = document.activeElement;
    if (a && a.classList.contains('card')) { const c = $('.cat.on'); if (c) { c.focus(); return true; } }
    if (a && !a.classList.contains('tab')) { const t = $('.tab.on'); if (t) { t.focus(); return true; } }
    return false;
  };
  window.onAppResume = function () {
    if (native && native.lastLive && S.lastLive) { const u = native.lastLive(); if (u && u !== S.lastLive.url) { S.lastLive.url = u; store.set('lastLive', S.lastLive); } }
    // refresca barras de progreso al volver del reproductor
    if (S.tab === 'mine' && !S.stack.length) { renderMine(); return; }
    document.querySelectorAll('.ep').forEach(b => { /* se refrescan al reabrir */ });
  };

  // ---------- inicio ----------
  if (!activeSource() && S.sources.length) { S.active = S.sources[0].id; saveSources(); }
  S.provider = makeProvider(activeSource());
  updateSrcName();
  document.querySelectorAll('.tab').forEach(t => t.onclick = () => setTab(t.dataset.tab));
  if (!S.provider) setTab('settings');
  else {
    setTab(S.settings.start === 'movies' ? 'movies' : 'live');
    const L = S.lastLive;
    if (S.settings.start === 'resume' && L && L.src === S.active) {
      const url = (native && native.lastLive && native.lastLive()) || L.url;
      S.liveCC = L.cc || 'all';
      const src = liveData().then(d => liveItems(d, L.cc && (L.cc === 'all' || d.counts.has(L.cc)) ? L.cc : 'all', L.cat || '*'));
      src.then(items => { const i = items.findIndex(x => x.url === url); if (i >= 0) playLiveList(items, i, L.cat); }).catch(() => { });
    }
  }
  window.__micine = S; // depuración
})();
