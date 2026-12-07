// The website's languages: English (what the pages are written in), Brazilian Portuguese and Indonesian.
// Load this file in the <head> of every page, before any other script.
//
// Which language: "?lang=pt-br" / "?lang=id" / "?lang=en" in the address (kept for the next pages), else what the
// visitor chose with the switcher, else the first language of the browser that this site has (a visitor in Brazil or
// Indonesia whose browser asks for neither gets the country's language), else English.
//
// How a page is translated: its HTML stays English. When the page has loaded, every piece of text in it is looked
// up in the language's table (assets/lang/<language>.js: English text -> translation) and replaced; a text that is
// not in the table stays English, and the browser's console names it ("i18n: no pt-BR for ..."). Text that a script
// writes goes through HW.t("English text with {0}", value), which looks it up in the same table; so do the game
// server's own messages, which arrive in English.
//
// A text with something inside it (a link, bold words, a line break) is written in the table with numbered marks:
//   "Open the game and press <1>Play</1>."      <1>...</1>: the first element inside, with its words
//   "Open beta<1/>Windows 10 / 11"              <1/>: an element that is kept as it is (a line break, a name filled in later)
(() => {
  const NAMES = { en: "English", "pt-BR": "Português (Brasil)", id: "Bahasa Indonesia" };
  const SHORT = { en: "EN", "pt-BR": "PT", id: "ID" };
  const FILES = { "pt-BR": "pt-br", id: "id" };
  const KEY = "hwo-lang", VERSION = "1";
  const known = (code) => {
    code = String(code || "").trim().toLowerCase().replace("_", "-");
    if (code === "pt" || code.startsWith("pt-")) return "pt-BR";
    if (code === "id" || code.startsWith("id-") || code === "in" || code.startsWith("in-")) return "id";   // "in": the old code for Indonesian
    if (code === "en" || code.startsWith("en-")) return "en";
    return "";
  };
  const kept = { get() { try { return localStorage.getItem(KEY) || ""; } catch (e) { return ""; } }, set(v) { try { localStorage.setItem(KEY, v); } catch (e) {} } };

  let lang = known(new URLSearchParams(location.search).get("lang"));
  if (lang) kept.set(lang);
  else lang = known(kept.get());
  const chosen = !!lang;   // asked for in the address or with the switcher: nothing below changes it
  if (!lang) for (const code of navigator.languages || [navigator.language]) { lang = known(code); if (lang) break; }
  // The visitor's country, when the service in front of the site says it (a cookie "hwo-cc=BR" set by Cloudflare):
  // Brazil and Indonesia get their language unless the browser already asked for one of the two.
  if (!chosen && (!lang || lang === "en")) {
    let country = "";
    try { country = (document.cookie.match(/(?:^|;\s*)hwo-cc=([A-Za-z]{2})/) || [])[1] || ""; } catch (e) {}
    lang = { BR: "pt-BR", ID: "id" }[country.toUpperCase()] || lang;
  }
  if (!lang) lang = "en";

  const tables = {}, patterns = {}, missing = new Set();
  let values = null;
  // Names that are the same in every language: not looked up, not reported.
  const SAME = /^(©.*|HEARTWOOD|ONLINE FOREVER|HEARTWOOD ONLINE FOREVER|Heartwood Online Forever|Windows|Android|iOS|Discord|DANA|Indonesia)$/;
  function lookup(text) {
    if (lang === "en" || !text) return text;
    const table = tables[lang] || {};
    if (Object.prototype.hasOwnProperty.call(table, text)) return table[text];
    for (const [from, to] of patterns[lang] || []) if (from.test(text)) return text.replace(from, to);
    if (!/[A-Za-z]{2}/.test(text) || SAME.test(text)) return text;
    if (!values) values = new Set(Object.values(table));
    if (!values.has(text) && !missing.has(text)) { missing.add(text); console.warn("i18n: no " + lang + " for " + JSON.stringify(text)); }
    return text;
  }
  const fill = (text, args) => args.length ? text.replace(/\{(\d+)\}/g, (all, n) => (args[n] === undefined ? all : String(args[n]))) : text;
  const t = (text, ...args) => fill(lookup(String(text)), args);

  // ---- the page's own text ----
  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "SVG", "CODE", "TEXTAREA", "INPUT", "SELECT", "CANVAS", "IMG", "BR", "HR"]);
  const INLINE = new Set(["A", "B", "STRONG", "I", "EM", "U", "S"]);
  const wordy = (node) => node.nodeType === 3 ? /\S/.test(node.nodeValue) : node.nodeType === 1 && INLINE.has(node.tagName) && !node.children.length && /\S/.test(node.textContent);
  const done = new WeakSet();                                     // elements whose words went into their parent's text
  function translate(el) {
    const nodes = Array.from(el.childNodes);
    let first = nodes.findIndex((n) => n.nodeType === 3 && /\S/.test(n.nodeValue)), last = -1;
    if (first < 0) return;                                        // no words of its own: only its children's
    while (first > 0 && wordy(nodes[first - 1])) first--;
    for (let k = nodes.length - 1; k >= first; k--) if (wordy(nodes[k])) { last = k; break; }
    const run = nodes.slice(first, last + 1), marks = [];
    let key = "";
    for (const n of run) {
      if (n.nodeType === 3) key += n.nodeValue;
      else if (n.nodeType === 1) { marks.push(n); if (wordy(n)) done.add(n); key += wordy(n) ? "<" + marks.length + ">" + n.textContent + "</" + marks.length + ">" : "<" + marks.length + "/>"; }
    }
    const lead = /^\s/.test(key) ? " " : "", tail = /\s$/.test(key) ? " " : "";
    key = key.replace(/\s+/g, " ").trim();
    const said = lookup(key);
    if (said === key) return;
    const out = [];
    let at = 0;
    const text = (s) => { if (s) out.push(document.createTextNode(s)); };
    said.replace(/<(\d+)\/>|<(\d+)>([\s\S]*?)<\/\2>/g, (all, kept, n, words, where) => {
      text(said.slice(at, where)); at = where + all.length;
      const mark = marks[(kept || n) - 1];
      if (mark) { if (!kept) mark.textContent = words; out.push(mark); }
      return all;
    });
    text(said.slice(at));
    if (lead) out.unshift(document.createTextNode(lead));
    if (tail) out.push(document.createTextNode(tail));
    const before = run[run.length - 1].nextSibling;
    for (const n of run) if (n.parentNode === el && !out.includes(n)) el.removeChild(n);
    for (const n of out) el.insertBefore(n, before);
  }
  function walk(el) {
    if (SKIP.has(el.tagName.toUpperCase()) || el.getAttribute("translate") === "no") {
      if (el.tagName === "SELECT") for (const o of el.options) translate(o);
      attributes(el); return;
    }
    attributes(el);
    if (done.has(el)) return;
    translate(el);
    for (const child of Array.from(el.children)) walk(child);
  }
  function attributes(el) {
    for (const name of ["aria-label", "placeholder", "alt", "title"]) {
      const value = el.getAttribute(name);
      if (value) { const said = lookup(value); if (said !== value) el.setAttribute(name, said); }
    }
  }
  // The whole page, once. Every page calls HW.apply() in a <script> right after its HTML and BEFORE its own scripts:
  // a script that has already written a name or a list into the page would otherwise have its words taken for the
  // page's text. (A page that forgets the call is still translated when it has loaded.)
  let applied = false;
  const show = () => document.documentElement.classList.remove("hw-wait");
  function apply(root) {
    if (lang === "en") return;
    if (root) { walk(root); return; }
    if (applied || !document.body) return;
    applied = true;
    try { document.title = lookup(document.title); walk(document.body); } finally { show(); }
  }

  // ---- the switcher: in the navigation's right corner, or the page's top right corner where there is no navigation ----
  function choose(next) {
    kept.set(next);
    const url = new URL(location.href);
    if (url.searchParams.has("lang")) { url.searchParams.delete("lang"); location.replace(url.href); } else location.reload();
  }
  function switcher() {
    const style = document.createElement("style");
    style.textContent =
      ".hw-lang{position:relative;display:inline-flex;align-items:center;gap:6px;flex:none;padding:5px 10px;border:1px solid rgba(226,182,74,.28);border-radius:999px;" +
      "font:700 .7rem/1.4 'Cinzel',Georgia,serif;letter-spacing:.1em;color:#b7c2b4;white-space:nowrap;cursor:pointer;margin:0;text-transform:none;width:auto}" +
      ".hw-lang:hover{color:#ffe49a;border-color:#e2b64a}.hw-lang:focus-within{outline:3px solid #4fc46d;outline-offset:3px}" +
      ".hw-lang svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:1.8;flex:none}" +
      ".hw-lang select{position:absolute;inset:0;width:100%;height:100%;margin:0;padding:0;border:0;opacity:0;cursor:pointer;font-size:16px}" +
      ".hw-lang select option{color:#111;background:#fff}" +
      ".hw-lang.corner{position:fixed;top:max(10px,env(safe-area-inset-top,0px));right:10px;z-index:30;background:rgba(7,23,15,.85);font-family:inherit;font-size:12px}" +
      "@media (max-width:640px){.hw-lang{padding:4px 8px}}@media (max-width:400px){.hw-lang svg{display:none}}";
    document.head.appendChild(style);
    const label = document.createElement("label"), select = document.createElement("select"), code = document.createElement("span");
    label.className = "hw-lang"; label.setAttribute("translate", "no"); label.title = NAMES[lang];
    label.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="M2.5 12h19M12 2.5c3 3.2 3 15.8 0 19M12 2.5c-3 3.2-3 15.8 0 19"/></svg>';
    code.textContent = SHORT[lang];
    select.setAttribute("aria-label", "Language");
    for (const id of Object.keys(NAMES)) { const o = document.createElement("option"); o.value = id; o.textContent = NAMES[id]; o.lang = id; o.selected = id === lang; select.append(o); }
    select.addEventListener("change", () => choose(select.value));
    label.append(code, select);
    const nav = document.querySelector(".nav-right");
    if (nav) nav.append(label); else { label.classList.add("corner"); document.body.append(label); }
  }

  window.HW = {
    lang, names: NAMES, t, apply, choose, missing,
    add(id, table, rules) { tables[id] = Object.assign(tables[id] || {}, table); patterns[id] = (patterns[id] || []).concat(rules || []); values = null; },
  };

  document.documentElement.lang = lang;
  const ready = (run) => { if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run); else run(); };
  if (lang !== "en") {
    // The page stays unseen until its text is in the visitor's language (a moment: the table is loaded right here,
    // before the page itself), so that the English never flashes by.
    const here = document.currentScript && document.currentScript.src, base = here ? here.slice(0, here.lastIndexOf("/") + 1) : "assets/";
    const wait = document.createElement("style"); wait.textContent = "html.hw-wait body{visibility:hidden}";
    document.head.appendChild(wait); document.documentElement.classList.add("hw-wait");
    document.write('<script src="' + base + "lang/" + FILES[lang] + ".js?v=" + VERSION + '"><\/script>');
    ready(() => { try { apply(); } finally { show(); } });
    setTimeout(show, 4000);                                       // whatever happens, the page shows
  }
  ready(switcher);
})();
