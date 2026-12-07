// The Ranking page: GET /api/ranking on the game server (public, read-only; the server reads it afresh once an hour)
// and one row per character, over all classes or (a button each) the ten of one class; each character drawn from the game's own layered sheets (assets/ranking, written by the game
// repository's tools/build_ranking_assets.py). Needs assets/config.js loaded first.
//
// A character is the body, the pants, the shirt, the head and the head wear on top of each other, then the weapon
// and the shield in its hands. The worn sheets are painted in fixed base colours that are swapped for the
// character's skin, hair and eye colours and the item's dye; a head wear sheet marks in #db00ff where the hair must
// not show. The standing clip depends on the weapon (bare hands, sword or bow, polearm). A standing character has
// its mount put away, so mounts are not drawn.
(() => {
  const api = (window.HEARTWOOD_API || "").replace(/\/+$/, "");
  const T = (window.HW && HW.t) || ((s, ...a) => s.replace(/\{(\d+)\}/g, (m, n) => a[n]));
  const top = document.getElementById("rank-top"), rest = document.getElementById("rank-rest"), note = document.getElementById("rank-note");
  const tabs = document.getElementById("rank-tabs");
  if (!top || !rest || !note) return;

  const BASE = "assets/ranking/", CLASSES = ["Warrior", "Rogue", "Priest", "Mage"];
  const SLOT_BODY = 1, SLOT_HEAD = 2, SLOT_LEGS = 3, SLOT_WEAPON = 5, SLOT_SHIELD = 6, LAYER_HEADWEAR = 6, LAYER_SHIRT = 8, LAYER_PANTS = 9;
  // pixels are read as little-endian 32-bit words: 0xAABBGGRR
  const word = (hex) => { const v = parseInt(hex, 16); return ((v & 0xff) << 16) | (v & 0xff00) | (v >> 16); };
  const MARKER = word("db00ff");

  // from colour -> to colour; a colour within 1 of a base colour counts as it (the body's lightest skin is one off)
  function swaps(from, to, into = new Map()) {
    if (!to) return into;
    from.forEach((f, i) => {
      if (to[i] === undefined) return;
      const a = word(f), b = word(to[i]);
      for (const d of [0, 1, -1, 0x100, -0x100, 0x10000, -0x10000]) if (!into.has(a + d)) into.set(a + d, b);
    });
    return into;
  }

  const sheets = new Map();
  function sheet(name) {
    if (!sheets.has(name)) sheets.set(name, new Promise((done) => {
      const img = new Image();
      img.onload = () => {
        try {
          const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight;
          const ctx = c.getContext("2d", { willReadFrequently: true }); ctx.drawImage(img, 0, 0);
          done({ pixels: new Uint32Array(ctx.getImageData(0, 0, c.width, c.height).data.buffer), width: c.width });
        } catch (e) { done(null); }
      };
      img.onerror = () => done(null);                             // a sheet that is not there: the layer is left out
      img.src = BASE + encodeURIComponent(name) + ".png";
    }));
    return sheets.get(name);
  }

  // the frame a track ([[time, frame], ...]) shows at a time: a key holds until the next one
  function frameAt(keys, at) { let n = keys[0][1]; for (const [time, frame] of keys) { if (time <= at) n = frame; else break; } return n; }

  // What to draw for this look: the clip, and one canvas per frame of the body, the weapon and the shield.
  async function bake(L, look) {
    const W = L.box.width, H = L.box.height, PX = L.box.left, PY = L.box.top;
    const pick = (table, n) => table[n] || table[0];
    const skin = pick(L.skin, look.skin);
    const headColors = swaps(L.head.slice(0, 4), skin);
    swaps(L.head.slice(4, 8), pick(L.hair, look.hair_color), headColors);
    swaps(L.head.slice(8, 11), pick(L.eyes, look.eyes), headColors);
    const skinColors = swaps(L.head.slice(0, 4), skin);
    swaps(L.skinBase, skin, skinColors);

    // what shows in a slot: the wardrobe piece worn over it, else the equipment
    const shown = { [SLOT_BODY]: look.body, [SLOT_HEAD]: look.head, [SLOT_LEGS]: look.legs, [SLOT_WEAPON]: look.weapon, [SLOT_SHIELD]: look.shield };
    for (const product of look.wardrobe || []) { const it = L.items[String(product)] || L.held[String(product)]; if (it) shown[it[0]] = product; }
    const worn = (slot, layer) => {
      const it = L.items[String(shown[slot])];
      return it && it[1] === layer ? { name: it[2], colors: swaps(L.gear, L.dyes[String(it[3])]) } : null;
    };
    const held = (slot) => { const id = String(shown[slot]), h = L.held[id]; return h && h[0] === slot ? { name: id, state: h[1] } : null; };
    const pants = worn(SLOT_LEGS, LAYER_PANTS), shirt = worn(SLOT_BODY, LAYER_SHIRT), hat = look.helmet ? worn(SLOT_HEAD, LAYER_HEADWEAR) : null;
    const weapon = held(SLOT_WEAPON), shield = held(SLOT_SHIELD);
    const hairName = "hair-" + Math.max(0, Math.min(23, look.hair | 0));
    const [body, pantsPx, shirtPx, head, hatPx, weaponPx, shieldPx] = await Promise.all([
      sheet(L.body), pants && sheet(pants.name), shirt && sheet(shirt.name), sheet(hairName), hat && sheet(hat.name),
      weapon && sheet(weapon.name), shield && sheet(shield.name)]);
    if (!body) return null;
    const layers = [{ px: body, name: L.body, colors: skinColors }];
    if (pants && pantsPx) layers.push({ px: pantsPx, name: pants.name, colors: pants.colors });
    if (shirt && shirtPx) layers.push({ px: shirtPx, name: shirt.name, colors: shirt.colors });
    if (head) layers.push({ px: head, name: hairName, colors: headColors, mask: hat && hatPx ? { px: hatPx, name: hat.name } : null });
    if (hat && hatPx) layers.push({ px: hatPx, name: hat.name, colors: hat.colors, hat: true });

    // the layers' frame n on top of each other, as one canvas
    function compose(stack, n) {
      const cell = new Uint32Array(W * H), hidden = new Uint8Array(W * H);
      for (const layer of stack) {
        const f = (L.frames[layer.name] || {})[n];
        if (!f) continue;
        let masked = false;
        const m = layer.mask && (L.frames[layer.mask.name] || {})[n];
        if (m) {                                                  // the head is cut away where the head wear carries the marker
          masked = true; hidden.fill(0);
          const [mx, my, mw, mh, mdx, mdy] = m;
          for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) {
            const cx = PX + mdx + x, cy = PY + mdy + y, p = layer.mask.px.pixels[(my + y) * layer.mask.px.width + mx + x];
            if (cx >= 0 && cy >= 0 && cx < W && cy < H && p >>> 24 && (p & 0xffffff) === MARKER) hidden[cy * W + cx] = 1;
          }
        }
        const [sx, sy, w, h, dx, dy] = f;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const cx = PX + dx + x, cy = PY + dy + y;
          if (cx < 0 || cy < 0 || cx >= W || cy >= H) continue;
          const p = layer.px.pixels[(sy + y) * layer.px.width + sx + x], alpha = p >>> 24;
          if (!alpha) continue;
          const rgb = p & 0xffffff;
          if (layer.hat && rgb === MARKER) continue;
          if (masked && hidden[cy * W + cx]) continue;
          const to = layer.colors && layer.colors.get(rgb);
          cell[cy * W + cx] = ((alpha << 24) >>> 0) | (to === undefined || to === null ? rgb : to);
        }
      }
      const c = document.createElement("canvas"); c.width = W; c.height = H;
      c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(cell.buffer), W, H), 0, 0);
      return c;
    }
    const each = (keys, stack) => { const out = {}; for (const [, n] of keys) if (!out[n]) out[n] = compose(stack, n); return out; };

    // the clip of the weapon's family (its frames are numbered for that clip); bare hands otherwise
    const clip = (weapon && weaponPx && L.clips[String(weapon.state)]) || L.clips["0"];
    const parts = [{ keys: clip.body, duration: clip.duration, frames: each(clip.body, layers) }];
    if (weapon && weaponPx && clip.weapon) parts.push({ keys: clip.weapon, duration: clip.duration, frames: each(clip.weapon, [{ px: weaponPx, name: weapon.name }]) });
    if (shield && shieldPx) parts.push({ keys: L.shield.shield, duration: L.shield.duration, frames: each(L.shield.shield, [{ px: shieldPx, name: shield.name }]) });
    return parts;                                                 // in drawing order: the body, the weapon over it, the shield over both
  }

  const drawn = [];                                               // {ctx, parts, shown}: every sprite on the page
  function paint(d, seconds) {
    const now = d.parts.map((p) => frameAt(p.keys, p.duration > 0 ? seconds % p.duration : 0)), key = now.join(",");
    if (key === d.shown) return;
    d.shown = key;
    d.ctx.clearRect(0, 0, d.ctx.canvas.width, d.ctx.canvas.height);
    d.parts.forEach((p, i) => { const f = p.frames[now[i]]; if (f) d.ctx.drawImage(f, 0, 0); });
  }

  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }

  function entry(L, p, big) {
    const li = el("li", big ? "rank-card rank-" + p.rank : "rank-row");
    li.append(el("span", "rank-no", big ? "#" + p.rank : String(p.rank)));
    const canvas = el("canvas", "rank-sprite"); canvas.width = L ? L.box.width : 48; canvas.height = L ? L.box.height : 52;
    canvas.setAttribute("role", "img"); canvas.setAttribute("aria-label", T("{0}'s character", p.name));
    li.append(canvas);
    const who = el("div", "rank-who");
    who.append(el("span", "rank-name", p.name));
    if (p.guild) who.append(el("span", "rank-guild", p.guild));
    li.append(who, el("span", "rank-class", CLASSES[p.class] || ""));
    const level = el("span", "rank-level"); level.append(el("small", "", T("Level") + " "), el("b", "", String(p.level)));
    li.append(level);
    if (L) bake(L, p.look || {}).then((parts) => {
      if (!parts) return;
      const d = { ctx: canvas.getContext("2d"), parts, shown: "" }; drawn.push(d); paint(d, 0);
    }).catch(() => {});
    return li;
  }

  async function load() {
    if (!api) throw new Error("no server address");
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 10000);
    try {
      const [r, L] = await Promise.all([
        fetch(api + "/api/ranking?page=" + encodeURIComponent(location.pathname) + "&first=1", { signal: ctl.signal, cache: "no-store" }),
        fetch(BASE + "looks.json").then((x) => (x.ok ? x.json() : null)).catch(() => null),   // without it: the list, no sprites
      ]);
      if (!r.ok) throw new Error("status " + r.status);
      const answer = await r.json();
      if (!Array.isArray(answer.players)) throw new Error("no list");
      // one list at a time: all classes ("all"), or one class by its number
      const show = (which) => {
        const players = which === "all" ? answer.players : (answer.classes && answer.classes[which]) || [];
        drawn.length = 0;
        top.replaceChildren(...players.slice(0, 3).map((p) => entry(L, p, true)));
        rest.replaceChildren(...players.slice(3).map((p) => entry(L, p, false)));
        note.textContent = players.length ? T("Ranked by level, then by experience. Updated every hour.")
          : which === "all" ? T("No adventurers are ranked yet. Be the first.") : T("No {0} is ranked yet. Be the first.", CLASSES[which]);
        note.classList.remove("rank-failed");
      };
      if (tabs && answer.classes) {                               // (a server that lists no classes: the one list, no tabs)
        const buttons = [["all", T("All classes")], ...CLASSES.map((name, k) => [String(k), name])].map(([which, label]) => {
          const b = el("button", "rank-tab", label);
          b.type = "button"; b.setAttribute("aria-pressed", which === "all" ? "true" : "false");
          b.addEventListener("click", () => { buttons.forEach((o) => o.setAttribute("aria-pressed", o === b ? "true" : "false")); show(which); });
          return b;
        });
        tabs.replaceChildren(...buttons); tabs.hidden = false;
      }
      show("all");
      if (L && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
        const started = performance.now();                        // the standing clips, all characters in step
        setInterval(() => { const s = (performance.now() - started) / 1000; drawn.forEach((d) => paint(d, s)); }, 50);
      }
    } finally { clearTimeout(t); }
  }

  load().catch(() => {
    top.replaceChildren(); rest.replaceChildren(); if (tabs) tabs.hidden = true;
    note.textContent = T("The ranking cannot be reached right now. Please try again in a little while.");
    note.classList.add("rank-failed");
  });
})();
