// The Donate page: sign in with the game account, then an order for a gem pack (a pack and a coin; the gems are the
// account's, shared by its characters) from the game server, then the exact amount and the address it answers with, and how far the payment
// is: waiting, seen, confirmed, gems delivered. Below it, the form that reports a payment problem.
// Needs assets/config.js loaded first. The game server: POST /api/login, /api/donate/account, /api/donate,
// /api/donate/report; GET /api/donate/info, /api/donate/status, /api/config.
// The order's id is kept in this browser, so the page can be closed and opened again while a payment is on its way.
(() => {
  const api = (window.HEARTWOOD_API || "").replace(/\/+$/, "");
  const $ = id => document.getElementById(id);
  const note = $("give-note"), form = $("give-form"), pay = $("pay"), error = $("give-error"), go = $("give-go"), statusLine = $("pay-status");
  if (!note || !form || !pay) return;
  // The QR pictures are of these addresses and no others: an order with another address is shown without one.
  const QR = {
    "ltc1qmmfch2ch5rwdmrjp4r9cj7889cjyjpvzax6qms": "assets/donate/qr-ltc.svg",
    "TJcqHTVgpno9v3yYKH5aaSw2PYToZmNFY3": "assets/donate/qr-tron.svg",
    "0x3BB876481fD8DB228c75745f20D6b1b03bfa220D": "assets/donate/qr-bnb.svg",
  };
  const KEY = "heartwood-donation";
  const kept = { get() { try { return localStorage.getItem(KEY) || ""; } catch (e) { return ""; } }, set(id) { try { id ? localStorage.setItem(KEY, id) : localStorage.removeItem(KEY); } catch (e) {} } };
  const number = n => Number(n).toLocaleString("en-US");
  let info = null, order = null, poll = null, tick = null, endsAt = 0;

  function say(text, failed) { note.textContent = text; note.hidden = !text; note.classList.toggle("failed", !!failed); }
  function refuse(text) { error.textContent = text; error.hidden = !text; }
  async function ask(path, options) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 20000);
    try {
      const r = await fetch(api + path, Object.assign({ cache: "no-store", signal: ctl.signal }, options));
      return { status: r.status, body: await r.json().catch(() => ({})) };
    } finally { clearTimeout(t); }
  }

  // ---- step 1: the form ----
  function pick(name, value, title, sub, tag) {
    const label = document.createElement("label"), input = document.createElement("input"), box = document.createElement("span"), b = document.createElement("b"), small = document.createElement("small");
    label.className = "pick"; input.type = "radio"; input.name = name; input.value = value; box.className = "pick-box";
    b.textContent = title; small.textContent = sub; box.append(b, small); label.append(input, box);
    if (tag) { const em = document.createElement("em"); em.className = "pick-tag"; em.textContent = tag; box.append(em); }
    return label;
  }
  // The network this page recommends, and the coin each network's own fee is paid in.
  const RECOMMENDED = "ltc", FEE_COIN = { ltc: "LTC", tron: "TRX", bnb: "BNB" };
  // ---- before the form: who is signed in ----
  // Only a signed-in game account that has a character can donate; the gems are the account's. The sign-in is the game's own:
  // email and password (POST /api/login answers a token) or Google (its ID token). The token is kept in this
  // browser until it runs out or "Sign out" is pressed; the game server checks it with every order.
  const SESSION = "heartwood-donor", CLASS = ["Warrior", "Rogue", "Priest", "Mage"], JSON_POST = { method: "POST", headers: { "Content-Type": "application/json" } };
  const session = {
    get() { try { return (JSON.parse(localStorage.getItem(SESSION) || "null") || {}).t || ""; } catch (e) { return ""; } },
    set(t) { try { t ? localStorage.setItem(SESSION, JSON.stringify({ t })) : localStorage.removeItem(SESSION); } catch (e) {} },
  };
  const signin = $("signin"), nochar = $("nochar"), signinError = $("signin-error"), signinGo = $("signin-go");
  let token = session.get(), googleAsked = false, characters = [];
  function only(panel) { for (const p of [signin, nochar, form, pay]) p.hidden = p !== panel; }
  function showSignin(why) {
    order = null; clearInterval(poll); clearInterval(tick);
    say(""); only(signin);
    signinError.textContent = why || ""; signinError.hidden = !why;
    if (!googleAsked) { googleAsked = true; offerGoogle(); }
  }
  // Google's button, when the game server has a Google client id: the same Google sign-in as the game's.
  function offerGoogle() {
    ask("/api/config").then(r => {
      const id = r.body && r.body.google_client_id; if (!id) return;
      const s = document.createElement("script"); s.src = "https://accounts.google.com/gsi/client"; s.async = true;
      s.onload = () => {
        google.accounts.id.initialize({ client_id: id, callback: answer => signedIn(answer.credential), ux_mode: "popup" });
        google.accounts.id.renderButton($("signin-google"), { theme: "filled_black", size: "large", text: "signin_with", width: 260 });
        $("signin-google-wrap").hidden = false;
      };
      document.head.appendChild(s);
    }).catch(() => {});
  }
  async function signedIn(t) { token = t; session.set(t); await enter(); }
  function signOut(why) { token = ""; session.set(""); $("signin-password").value = ""; showSignin(why || ""); }
  for (const b of document.querySelectorAll(".account-out")) b.addEventListener("click", () => signOut(""));
  $("nochar-again").addEventListener("click", () => enter());
  $("signin-form").addEventListener("submit", async e => {
    e.preventDefault();
    const email = $("signin-email").value.trim(), password = $("signin-password").value;
    const refused = text => { signinError.textContent = text; signinError.hidden = !text; };
    if (!email || !password) { refused("Type your email and your password."); return; }
    refused(""); signinGo.disabled = true;
    try {
      const r = await ask("/api/login", Object.assign({ body: JSON.stringify({ email, password }) }, JSON_POST));
      if (r.body.token) { $("signin-password").value = ""; await signedIn(r.body.token); }
      else if (r.body.pending) refused("This account's email is not verified yet. Finish creating the account on the Create account page, then sign in here.");
      else refused(r.body.error || "The game server did not answer. Please try again in a moment.");
    } catch (err) { refused("The game server could not be reached. Please try again in a moment."); }
    finally { signinGo.disabled = false; }
  });

  // Where the page goes when no order is being paid: the sign-in, "no character yet", or the form.
  async function enter() {
    order = null; clearInterval(poll); clearInterval(tick);
    if (!info) return;
    if (!info.enabled) { only(null); say("Donations are not open yet. Please check back soon."); return; }
    if (!token) { showSignin(""); return; }
    let r;
    try { r = await ask("/api/donate/account", Object.assign({ body: JSON.stringify({ token }) }, JSON_POST)); }
    catch (e) { only(null); say("The game server could not be reached. Please try again in a moment.", true); return; }
    if (r.body.signin) { signOut("Your sign-in has run out. Please sign in again."); return; }
    if (r.status !== 200 || !Array.isArray(r.body.characters)) { only(null); say(r.body.error || "The game server did not answer. Please try again in a moment.", true); return; }
    for (const el of document.querySelectorAll(".account-name")) el.textContent = r.body.account || "your account";
    characters = r.body.characters;
    if (!characters.length) { say(""); only(nochar); return; }
    showForm();
  }
  function showForm() {
    // who shares the account's gems: "Aria (level 30 Mage), Ariel (level 4 Rogue)"
    $("give-characters").textContent = characters.map(c => c.name + " (level " + c.level + (CLASS[c.class] ? " " + CLASS[c.class] : "") + ")").join(", ");
    if (!$("give-packs").children.length) {
      for (const p of info.packs) $("give-packs").append(pick("cents", p.cents, "$" + p.price, number(p.gems) + " gems", p.extra > 0 ? "+" + number(p.extra) + " extra" : ""));
      for (const n of info.networks) $("give-networks").append(pick("network", n.id, n.coin, n.name, n.id === RECOMMENDED ? "Recommended" : ""));
    }
    say(""); refuse(""); only(form);
  }
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const data = new FormData(form), cents = Number(data.get("cents") || 0), network = String(data.get("network") || "");
    if (!cents) { refuse("Choose a gem pack."); return; }
    if (!network) { refuse("Choose what to pay with."); return; }
    refuse(""); go.disabled = true;
    try {
      const r = await ask("/api/donate", Object.assign({ body: JSON.stringify({ token, cents, network }) }, JSON_POST));
      if (r.body.signin) signOut("Your sign-in has run out. Please sign in again.");
      else if (r.body.error || !r.body.id) refuse(r.body.error || "The game server did not answer. Please try again in a moment.");
      else { kept.set(r.body.id); showOrder(r.body); }
    } catch (err) { refuse("The game server could not be reached. Please try again in a moment."); }
    finally { go.disabled = false; }
  });

  // ---- step 2: the payment ----
  const clock = s => Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");
  function line(text, small, good) {
    statusLine.textContent = text; statusLine.classList.toggle("good", !!good);
    if (small) { const s = document.createElement("small"); s.textContent = small; statusLine.append(s); }
  }
  function showStatus() {
    const o = order, steps = $("pay-steps").children;
    const at = o.delivered ? 4 : o.status === "confirmed" ? 3 : o.status === "pending" ? 2 : o.status === "waiting" ? 0 : -1;
    for (let k = 0; k < steps.length; k++) { steps[k].classList.toggle("done", k < at); steps[k].classList.toggle("now", k === at); }
    const tx = o.payment ? "Transaction " + o.payment : "";
    if (o.delivered) line("Thank you! " + number(o.gems) + " gems were added to your account.", tx, true);
    else if (o.status === "confirmed") line("Payment confirmed. Your gems are being added now…", tx, true);
    else if (o.status === "pending") line("Payment seen. Waiting for the network to confirm it; this usually takes a few minutes.", tx);
    else if (o.status === "waiting") {
      const left = Math.max(0, (endsAt - Date.now()) / 1000);
      line("Waiting for your payment… " + clock(left) + " left.", "This page checks every ten seconds. You can close it and come back; the gems arrive either way.");
    }
    else line("This order ran out of time.", "Already paid? A payment that arrives within a day is still matched, and this page will show it. Otherwise start another donation.");
  }
  function showOrder(o) {
    order = o; endsAt = Date.now() + o.expires_in * 1000;
    say(""); only(pay);
    $("pay-for").textContent = "";
    const gems = document.createElement("b"); gems.textContent = number(o.gems) + " gems";
    $("pay-for").append(gems, " for the account " + o.account + " ($" + o.price + ")");
    $("pay-amount").textContent = o.amount + " " + o.coin; $("pay-amount-number").textContent = o.amount;
    $("pay-network").textContent = o.network_name; $("pay-address").textContent = o.address;
    const fee = FEE_COIN[o.network];
    $("pay-fee").textContent = "Paid on top, in " + (fee || "the network's own coin") + ". Keep a little extra " + (fee || "of it") + " in your wallet, so that the full " + o.amount + " " + o.coin + " arrives.";
    const qr = $("pay-qr");
    if (QR[o.address]) { qr.src = QR[o.address]; qr.hidden = false; } else { qr.removeAttribute("src"); qr.hidden = true; }
    showStatus();
    clearInterval(poll); clearInterval(tick);
    if (o.delivered) return;
    tick = setInterval(() => { if (order && order.status === "waiting") showStatus(); }, 1000);
    poll = setInterval(check, o.status === "expired" ? 30000 : 10000);
  }
  async function check() {
    if (!order) return;
    try {
      const r = await ask("/api/donate/status?id=" + encodeURIComponent(order.id));
      if (r.status === 404) { kept.set(""); enter(); return; }
      if (r.status !== 200 || !r.body.id) return; // the server is away for a moment: asked again at the next turn
      const changed = r.body.status !== order.status || r.body.delivered !== order.delivered;
      if (changed) showOrder(r.body); else { order = r.body; endsAt = Date.now() + r.body.expires_in * 1000; showStatus(); }
    } catch (e) {}
  }
  $("pay-new").addEventListener("click", () => {
    const unpaid = order && order.status === "waiting";
    if (unpaid && !confirm("Leave this order? If you have already sent the payment, stay on it: it shows when the payment arrives.")) return;
    kept.set(""); enter();
  });
  document.addEventListener("click", async e => {
    const button = e.target.closest("[data-copy]"); if (!button) return;
    const source = $(button.dataset.copy), text = source.textContent;
    let copied = true;
    try { await navigator.clipboard.writeText(text); }
    catch (err) {
      const hidden = source.hidden; source.hidden = false;
      const range = document.createRange(); range.selectNodeContents(source);
      const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
      try { copied = document.execCommand("copy"); } catch (e2) { copied = false; }
      source.hidden = hidden;
    }
    button.textContent = copied ? "Copied" : "Select it";
    setTimeout(() => { button.textContent = "Copy"; }, 2000);
  });

  // ---- support: the report of a payment that did not turn into gems ----
  const support = $("support-form"), supportOpen = $("support-open"), supportError = $("support-error"), supportDone = $("support-done"), supportSend = $("support-send");
  function openSupport() {
    // what is already known is filled in: a character of the signed-in account, the order on the page
    const name = $("support-name"), network = $("support-network");
    if (!name.value && characters.length) name.value = characters[0].name;
    if (order) { if (!network.value) network.value = order.network; $("support-order").value = order.id; }
    supportError.hidden = true; supportDone.hidden = true;
    support.hidden = false; supportOpen.hidden = true; supportOpen.setAttribute("aria-expanded", "true");
    support.scrollIntoView({ block: "nearest", behavior: "smooth" });
    (name.value ? $("support-tx") : name).focus({ preventScroll: true });
  }
  if (support && supportOpen) {
    supportOpen.addEventListener("click", openSupport);
    $("pay-problem").addEventListener("click", openSupport);
    support.addEventListener("submit", async e => {
      e.preventDefault();
      const data = new FormData(support), body = {};
      for (const key of ["character", "network", "transaction", "amount", "contact", "message", "order", "website"]) body[key] = String(data.get(key) || "").trim();
      const refused = text => { supportError.textContent = text; supportError.hidden = !text; };
      if (!body.character) { refused("Type your character's name."); $("support-name").focus(); return; }
      if (!body.transaction && !body.message) { refused("Paste the transaction ID of your payment, or describe what happened."); $("support-tx").focus(); return; }
      if (!api) { refused("The report cannot be sent from this page."); return; }
      refused(""); supportSend.disabled = true;
      try {
        const r = await ask("/api/donate/report", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        if (r.status === 200 && r.body.ok) {
          support.reset(); support.hidden = true; supportOpen.hidden = false; supportOpen.setAttribute("aria-expanded", "false");
          supportDone.textContent = "Thank you. Your report" + (r.body.number ? " (number " + r.body.number + ")" : "") + " was received and will be checked against the payments that came in.";
          supportDone.hidden = false;
        }
        else refused(r.body.error || "The report could not be sent. Please try again in a moment.");
      } catch (err) { refused("The game server could not be reached. Please try again in a moment."); }
      finally { supportSend.disabled = false; }
    });
  }

  // ---- start: an order this browser already has, or the form ----
  (async () => {
    if (!api) { say("Donations cannot be reached from this page.", true); return; }
    try {
      const r = await ask("/api/donate/info?page=" + encodeURIComponent(location.pathname) + "&first=0");
      if (r.status !== 200 || !Array.isArray(r.body.packs)) throw new Error("no info");
      info = r.body;
    } catch (e) { say("Donations are not open right now. Please check back later."); return; }
    $("donation-support").hidden = false;
    const id = kept.get();
    if (/^[0-9a-f]{32}$/.test(id)) {
      try {
        const r = await ask("/api/donate/status?id=" + id);
        if (r.status === 200 && r.body.id) { showOrder(r.body); return; }
        if (r.status === 404) kept.set("");
      } catch (e) {}
    }
    enter();
  })();
})();
