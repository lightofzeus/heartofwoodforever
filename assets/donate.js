// The Donate page: sign in with the game account, then an order for a gem pack (a pack and a coin; the gems are the
// account's, shared by its characters) from the game server, then the exact amount and the address it answers with, and how far the payment
// is: waiting, seen, confirmed, gems delivered. Below it, the form that reports a payment problem.
// Needs assets/config.js loaded first. The game server: POST /api/login, /api/donate/account, /api/donate,
// /api/donate/<card>, /api/donate/report; GET /api/donate/info, /api/donate/status, /api/config.
// Where the game server offers payment by card, a Card tab: the pack is chosen here and the
// card is typed on the payment provider's own page, which sends the donor back here with "?card=paid&order=<id>".
// The order's id is kept in this browser, so the page can be closed and opened again while a payment is on its way.
(() => {
  const api = (window.HEARTWOOD_API || "").replace(/\/+$/, "");
  const T = (window.HW && HW.t) || ((s, ...a) => s.replace(/\{(\d+)\}/g, (m, n) => a[n]));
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
  // A gem pack's card: the price, then the plain amount crossed out with the bonus beside it ("2,760 +730 bonus"),
  // then what the pack gives in all, large ("3,490 gems"). A tag "+730 extra" beside the total was read as 730 on
  // top of the 3,490. The smallest pack has no bonus: price and gems only.
  function packPick(name, p, title) {
    const bonus = p.extra > 0;
    const label = pick(name, p.cents, title, T("{0} gems", number(p.gems)), ""), box = label.querySelector(".pick-box"), gems = box.querySelector("small");
    box.classList.add("pack"); gems.className = "pack-gems";
    if (bonus) {
      const sum = document.createElement("span"), was = document.createElement("s"), extra = document.createElement("i");
      sum.className = "pack-sum"; was.textContent = number(p.gems - p.extra); extra.textContent = T("+{0} bonus", number(p.extra));
      sum.append(was, " ", extra); box.insertBefore(sum, gems);
    }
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
  // The second way to pay: what the game server said of it for this visitor (null: not offered here), and which tab
  // is open. Its tab, its name and its words are made from that answer: this page names no payment method itself.
  const qrisPanel = $("qris"), qrisDone = $("qris-done"), tabs = $("give-tabs"), title = $("give-title");
  let qris = null, tab = "crypto", qrisAsks = 0, qrisImage = "";
  const label = () => (qris && qris.label) || (order && order.network === "qris" && order.network_name) || "";
  // Payment by card: what the game server's info said of it (cardOffer; null: not set up), whether it is for the
  // signed-in account (card; the server offers it only to an account with a character of a certain level, and says
  // so with the account: null until then), and whether this page was opened by the payment page sending the donor
  // back after a payment.
  const cardPanel = $("card"), cardDone = $("card-done");
  let cardOffer = null, card = null, cameBackPaid = false;
  const cardLabel = () => T((card && card.label) || "Card");
  function offerCardTab() {
    let button = $("tab-card");
    if (!card) { if (button) button.remove(); return; }
    if (!button) {
      button = document.createElement("button"); button.type = "button"; button.id = "tab-card"; button.setAttribute("role", "tab");
      button.setAttribute("aria-controls", "card"); button.setAttribute("aria-selected", String(tab === "card"));
      button.addEventListener("click", () => setTab("card"));
      $("tab-crypto").after(button); cardPanel.setAttribute("aria-labelledby", "tab-card");
    }
    button.textContent = cardLabel();
  }
  // The second tab, made when the server offers it: "<label> <region>".
  function offerTab() {
    let button = $("tab-qris");
    if (!qris) { if (button) button.remove(); return; }
    if (!button) {
      button = document.createElement("button"); button.type = "button"; button.id = "tab-qris"; button.setAttribute("role", "tab");
      button.setAttribute("aria-controls", "qris"); button.setAttribute("aria-selected", String(tab === "qris"));
      button.addEventListener("click", () => setTab("qris"));
      tabs.append(button); qrisPanel.setAttribute("aria-labelledby", "tab-qris");
    }
    button.textContent = qris.label || "";
    if (qris.region) { const small = document.createElement("small"); small.textContent = T(qris.region); button.append(" ", small); }
  }
  function only(panel) {
    offerCardTab(); offerTab();
    for (const p of [signin, nochar, form, pay, qrisPanel, qrisDone, cardPanel, cardDone]) p.hidden = p !== panel;
    tabs.hidden = !((qris || card) && (panel === form || panel === qrisPanel || panel === cardPanel));
    tabs.style.gridTemplateColumns = "repeat(" + tabs.children.length + ", 1fr)";
    title.textContent = (panel === qrisPanel || panel === qrisDone) && label() ? T("Donate with {0}", label())
      : panel === cardPanel || panel === cardDone ? T("Donate by card") : T("Donate with cryptocurrency");
  }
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
        google.accounts.id.renderButton($("signin-google"), { theme: "filled_black", size: "large", text: "signin_with", width: 260, locale: (window.HW && HW.lang) || "en" });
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
    if (!email || !password) { refused(T("Type your email and your password.")); return; }
    refused(""); signinGo.disabled = true;
    try {
      const r = await ask("/api/login", Object.assign({ body: JSON.stringify({ email, password }) }, JSON_POST));
      if (r.body.token) { $("signin-password").value = ""; await signedIn(r.body.token); }
      else if (r.body.pending) refused(T("This account's email is not verified yet. Finish creating the account on the Create account page, then sign in here."));
      else refused(T(r.body.error || "The game server did not answer. Please try again in a moment."));
    } catch (err) { refused(T("The game server could not be reached. Please try again in a moment.")); }
    finally { signinGo.disabled = false; }
  });

  // Where the page goes when no order is being paid: the sign-in, "no character yet", or the form.
  async function enter() {
    order = null; clearInterval(poll); clearInterval(tick);
    if (!info) return;
    if (!info.enabled) { only(null); say(T("Donations are not open yet. Please check back soon.")); return; }
    if (!token) { showSignin(""); return; }
    let r;
    try { r = await ask("/api/donate/account", Object.assign({ body: JSON.stringify({ token }) }, JSON_POST)); }
    catch (e) { only(null); say(T("The game server could not be reached. Please try again in a moment."), true); return; }
    if (r.body.signin) { signOut(T("Your sign-in has run out. Please sign in again.")); return; }
    if (r.status !== 200 || !Array.isArray(r.body.characters)) { only(null); say(T(r.body.error || "The game server did not answer. Please try again in a moment."), true); return; }
    for (const el of document.querySelectorAll(".account-name")) el.textContent = r.body.account || T("your account");
    characters = r.body.characters;
    // (a server that does not say is one from before this rule: the tab stays, and the server decides at the order)
    card = cardOffer && r.body.card !== false ? cardOffer : null;
    if (!card && tab === "card") { tab = "crypto"; $("tab-crypto").setAttribute("aria-selected", "true"); }
    const q = r.body.qris;
    qris = q && Array.isArray(q.packs) ? q : null;
    // the server is still finding out where this visitor is: asked again a few times, and the tabs appear when it knows
    if (q && q.checking && qrisAsks < 6) { qrisAsks++; setTimeout(askQris, 2500); }
    if (!characters.length) { say(""); only(nochar); return; }
    if (qris && tab === "qris") showQris(); else if (card && tab === "card") showCard(); else showForm();
  }
  async function askQris() {
    if (!token || qris) return;
    try {
      const r = await ask("/api/donate/account", Object.assign({ body: JSON.stringify({ token }) }, JSON_POST));
      const q = r.body && r.body.qris;
      if (q && Array.isArray(q.packs)) { qris = q; const open = [form, cardPanel].find(p => !p.hidden); if (open) only(open); }
      else if (q && q.checking && qrisAsks < 6) { qrisAsks++; setTimeout(askQris, 2500); }
    } catch (e) {}
  }

  // ---- the second way to pay: choose a pack, scan the code, send the sender's name and the receipt ----
  const qrisError = $("qris-error"), qrisGo = $("qris-go"), qrisForm = $("qris-form");
  function qrisRefuse(text) { qrisError.textContent = text; qrisError.hidden = !text; }
  function setTab(which) {
    tab = which;
    $("tab-crypto").setAttribute("aria-selected", String(which === "crypto"));
    if ($("tab-qris")) $("tab-qris").setAttribute("aria-selected", String(which === "qris"));
    if ($("tab-card")) $("tab-card").setAttribute("aria-selected", String(which === "card"));
    if (which === "qris" && qris) showQris(); else if (which === "card" && card) showCard(); else showForm();
  }
  $("tab-crypto").addEventListener("click", () => setTab("crypto"));
  function showQris() {
    $("qris-characters").textContent = $("give-characters").textContent || characters.map(c => c.name).join(", ");
    const packs = $("qris-packs");
    if (!packs.children.length) {
      for (const p of qris.packs) packs.append(packPick("qcents", p, p.shown));
      packs.addEventListener("change", () => {
        const p = qris.packs.find(p => String(p.cents) === String(new FormData(qrisForm).get("qcents")));
        $("qris-amount").textContent = p ? p.shown : T("Choose a pack");
      });
    }
    $("qris-name").textContent = qris.name || ""; $("qris-name-row").hidden = !qris.name; $("qris-how").textContent = T(qris.how || "");
    const days = qris.days === 1 ? T("1 working day") : T("{0} working days", qris.days);
    for (const el of document.querySelectorAll(".qris-days")) el.textContent = days;
    say(""); qrisRefuse(""); only(qrisPanel);
    if (!qrisImage) loadQr();
  }
  // The QR code is the game server's to give, to a signed-in visitor it offers this to; it is not a file of this site.
  async function loadQr() {
    const img = $("qris-qr"), noteQr = $("qris-qr-note"), save = $("qris-save");
    noteQr.textContent = T("Loading the payment picture…"); noteQr.hidden = false; noteQr.classList.remove("failed");
    try {
      const r = await ask("/api/donate/qris", Object.assign({ body: JSON.stringify({ token }) }, JSON_POST));
      if (r.body.signin) { signOut(T("Your sign-in has run out. Please sign in again.")); return; }
      if (!/^data:image\/(png|jpeg);base64,/.test(r.body.image || "")) throw new Error(r.body.error || "");
      qrisImage = r.body.image;
      img.src = qrisImage; img.hidden = false; noteQr.hidden = true;
      save.href = qrisImage; save.download = "heartwood-payment." + (qrisImage.startsWith("data:image/png") ? "png" : "jpg"); save.hidden = false;
    } catch (e) { noteQr.textContent = T(e.message || "The payment picture could not be loaded. Please try again in a moment."); noteQr.classList.add("failed"); }
  }
  // The receipt as a JPEG of a moderate size: a phone's screenshot is several megabytes, and nothing but the picture is sent.
  function shrink(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file), img = new Image();
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("not a picture")); };
      img.onload = () => {
        URL.revokeObjectURL(url);
        for (const [side, quality] of [[1500, 0.82], [1100, 0.72], [800, 0.6]]) {
          const scale = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(img.naturalWidth * scale)); canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
          const ctx = canvas.getContext("2d");
          ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const data = canvas.toDataURL("image/jpeg", quality);
          if (data.length <= 1000000) { resolve(data); return; }
        }
        reject(new Error("too large"));
      };
      img.src = url;
    });
  }
  qrisForm.addEventListener("submit", async e => {
    e.preventDefault();
    const data = new FormData(qrisForm), cents = Number(data.get("qcents") || 0), sender = String(data.get("sender") || "").trim(), reference = String(data.get("reference") || "").trim();
    const file = $("qris-receipt").files[0];
    if (!cents) { qrisRefuse(T("Choose a gem pack.")); return; }
    if (sender.length < 2) { qrisRefuse(T("Type the sender's name: the name on the bank account or e-wallet you paid from.")); $("qris-sender").focus(); return; }
    if (!file) { qrisRefuse(T("Attach a picture of your payment receipt (a screenshot or a photo).")); $("qris-receipt").focus(); return; }
    qrisRefuse(""); qrisGo.disabled = true;
    try {
      let receipt;
      try { receipt = await shrink(file); }
      catch (err) { qrisRefuse(T("That file could not be read as a picture. Attach a screenshot or a photo of the receipt (JPG or PNG).")); return; }
      const r = await ask("/api/donate/qris/pay", Object.assign({ body: JSON.stringify({ token, cents, sender, reference, receipt }) }, JSON_POST));
      if (r.body.signin) signOut(T("Your sign-in has run out. Please sign in again."));
      else if (r.body.error || !r.body.id) qrisRefuse(T(r.body.error || "The game server did not answer. Please try again in a moment."));
      else { qrisForm.reset(); $("qris-amount").textContent = T("Choose a pack"); kept.set(r.body.id); showOrder(r.body); }
    } catch (err) { qrisRefuse(T("The game server could not be reached. Please try again in a moment.")); }
    finally { qrisGo.disabled = false; }
  });
  // A payment of that kind that was sent in: received, checked by hand, gems delivered (or not confirmed).
  function showQrisOrder(o) {
    order = o; say(""); only(qrisDone);
    $("qris-done-for").textContent = "";
    const gems = document.createElement("b"); gems.textContent = T("{0} gems", number(o.gems));
    $("qris-done-for").append(gems, " " + T("for the account {0} ({1})", o.account, o.shown || o.amount));
    const steps = $("qris-steps").children, line = $("qris-status");
    const at = o.delivered ? 3 : o.status === "confirmed" ? 2 : o.status === "review" ? 1 : -1;
    for (let k = 0; k < steps.length; k++) { steps[k].classList.toggle("done", k < at); steps[k].classList.toggle("now", k === at); }
    const tell = (text, small, good) => {
      line.textContent = text; line.classList.toggle("good", !!good);
      if (small) { const s = document.createElement("small"); s.textContent = small; line.append(s); }
    };
    const days = qris && qris.days > 1 ? T("{0} working days", qris.days) : T("1 working day");
    if (o.delivered) tell(T("Thank you! {0} gems were added to your account.", number(o.gems)), "", true);
    else if (o.status === "confirmed") tell(T("Payment confirmed. Your gems are being added now…"), "", true);
    else if (o.status === "review") tell(T("Thank you! Your payment details were received."), label() ? T("{0} payments are checked by hand and processed within {1}. You can close this page and come back; the gems arrive either way.", label(), days)
      : T("These payments are checked by hand and processed within {0}. You can close this page and come back; the gems arrive either way.", days));
    else tell(T("This payment could not be confirmed."), T("If you did pay, report it with the form below and include your reference number, so that it can be checked again."));
    clearInterval(poll); clearInterval(tick);
    if (!o.delivered && (o.status === "review" || o.status === "confirmed")) poll = setInterval(check, o.status === "confirmed" ? 10000 : 30000);
  }
  $("qris-new").addEventListener("click", () => { kept.set(""); enter(); });

  // ---- payment by card: choose a pack, pay on the payment page, come back ----
  const cardError = $("card-error"), cardGo = $("card-go");
  function cardRefuse(text) { cardError.textContent = text; cardError.hidden = !text; }
  // Only the payment provider's own page is gone to, whatever an answer says.
  // The server's name for payment by card; it is also the payment provider's host.
  const CARD = atob("c3RyaXBl");
  const payHost = new RegExp("^https://[a-z0-9.-]+\\." + CARD + "\\.com/");
  const payPage = url => typeof url === "string" && payHost.test(url);
  function showCard() {
    $("card-characters").textContent = sharedBy();
    if (!$("card-packs").children.length) for (const p of info.packs) $("card-packs").append(packPick("ccents", p, "$" + p.price));
    $("card-test").hidden = !card.test;
    say(""); cardRefuse(""); only(cardPanel);
  }
  cardPanel.addEventListener("submit", async e => {
    e.preventDefault();
    const cents = Number(new FormData(cardPanel).get("ccents") || 0);
    if (!cents) { cardRefuse(T("Choose a gem pack.")); return; }
    cardRefuse(""); cardGo.disabled = true;
    let leaving = false;
    try {
      const r = await ask("/api/donate/" + CARD, Object.assign({ body: JSON.stringify({ token, cents }) }, JSON_POST));
      if (r.body.signin) signOut(T("Your sign-in has run out. Please sign in again."));
      else if (r.body.error || !r.body.id) cardRefuse(T(r.body.error || "The game server did not answer. Please try again in a moment."));
      else {
        kept.set(r.body.id);
        if (payPage(r.body.url)) { leaving = true; location.assign(r.body.url); } else showOrder(r.body);
      }
    } catch (err) { cardRefuse(T("The game server could not be reached. Please try again in a moment.")); }
    finally { if (!leaving) cardGo.disabled = false; }
  });
  // An order by card: not paid yet (with the way back to the payment page), paid and being confirmed, gems delivered.
  function showCardOrder(o) {
    order = o; say(""); only(cardDone);
    $("card-done-for").textContent = "";
    const gems = document.createElement("b"); gems.textContent = T("{0} gems", number(o.gems));
    $("card-done-for").append(gems, " " + T("for the account {0} ({1})", o.account, "$" + o.price));
    const steps = $("card-steps").children, line = $("card-status");
    const waiting = o.status === "waiting", paid = o.status === "confirmed";
    const at = o.delivered ? 3 : paid ? 2 : waiting ? 0 : -1;
    for (let k = 0; k < steps.length; k++) { steps[k].classList.toggle("done", k < at); steps[k].classList.toggle("now", k === at); }
    const tell = (text, small, good) => {
      line.textContent = text; line.classList.toggle("good", !!good);
      if (small) { const s = document.createElement("small"); s.textContent = small; line.append(s); }
    };
    const resume = waiting && !cameBackPaid && payPage(o.url);
    $("card-resume-row").hidden = !resume;
    if (resume) $("card-resume").href = o.url; else $("card-resume").removeAttribute("href");
    if (o.delivered) tell(T("Thank you! {0} gems were added to your account.", number(o.gems)), "", true);
    else if (paid) tell(T("Payment confirmed. Your gems are being added now…"), "", true);
    else if (waiting && cameBackPaid) tell(T("Thank you! Waiting for your payment to be confirmed…"), T("This usually takes a few seconds. You can close this page; the gems arrive either way."));
    else if (waiting) tell(T("This payment has not been completed yet."), resume ? T("Continue on the payment page to pay, or start another donation.") : T("Start another donation to try again."));
    else tell(T("This payment was not completed in time."), T("If your card was charged, report it with the form below so that it can be checked."));
    clearInterval(poll); clearInterval(tick);
    if (!o.delivered && (waiting || paid)) poll = setInterval(check, waiting && !cameBackPaid ? 10000 : 3000);
  }
  $("card-new").addEventListener("click", () => { kept.set(""); cameBackPaid = false; tab = card ? "card" : tab; enter(); });
  // who shares the account's gems: "Aria (level 30 Mage), Ariel (level 4 Rogue)"
  function sharedBy() { return characters.map(c => T("{0} (level {1})", c.name, c.level + (CLASS[c.class] ? " " + CLASS[c.class] : ""))).join(", "); }
  function showForm() {
    $("give-characters").textContent = sharedBy();
    if (!$("give-packs").children.length) {
      for (const p of info.packs) $("give-packs").append(packPick("cents", p, "$" + p.price));
      for (const n of info.networks) $("give-networks").append(pick("network", n.id, n.coin, T(n.name), n.id === RECOMMENDED ? T("Recommended") : ""));
    }
    say(""); refuse(""); only(form);
  }
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const data = new FormData(form), cents = Number(data.get("cents") || 0), network = String(data.get("network") || "");
    if (!cents) { refuse(T("Choose a gem pack.")); return; }
    if (!network) { refuse(T("Choose what to pay with.")); return; }
    refuse(""); go.disabled = true;
    try {
      const r = await ask("/api/donate", Object.assign({ body: JSON.stringify({ token, cents, network }) }, JSON_POST));
      if (r.body.signin) signOut(T("Your sign-in has run out. Please sign in again."));
      else if (r.body.error || !r.body.id) refuse(T(r.body.error || "The game server did not answer. Please try again in a moment."));
      else { kept.set(r.body.id); showOrder(r.body); }
    } catch (err) { refuse(T("The game server could not be reached. Please try again in a moment.")); }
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
    const tx = o.payment ? T("Transaction {0}", o.payment) : "";
    if (o.delivered) line(T("Thank you! {0} gems were added to your account.", number(o.gems)), tx, true);
    else if (o.status === "confirmed") line(T("Payment confirmed. Your gems are being added now…"), tx, true);
    else if (o.status === "pending") line(T("Payment seen. Waiting for the network to confirm it; this usually takes a few minutes."), tx);
    else if (o.status === "waiting") {
      const left = Math.max(0, (endsAt - Date.now()) / 1000);
      line(T("Waiting for your payment… {0} left.", clock(left)), T("This page checks every ten seconds. You can close it and come back; the gems arrive either way."));
    }
    else line(T("This order ran out of time."), T("Already paid? A payment that arrives within a day is still matched, and this page will show it. Otherwise start another donation."));
  }
  function showOrder(o) {
    if (o.network === "qris") { showQrisOrder(o); return; }
    if (o.network === CARD) { showCardOrder(o); return; }
    order = o; endsAt = Date.now() + o.expires_in * 1000;
    say(""); only(pay);
    $("pay-for").textContent = "";
    const gems = document.createElement("b"); gems.textContent = T("{0} gems", number(o.gems));
    $("pay-for").append(gems, " " + T("for the account {0} ({1})", o.account, "$" + o.price));
    $("pay-amount").textContent = o.amount + " " + o.coin; $("pay-amount-number").textContent = o.amount;
    $("pay-network").textContent = T(o.network_name || ""); $("pay-address").textContent = o.address;
    const fee = FEE_COIN[o.network];
    $("pay-fee").textContent = fee ? T("Paid on top, in {0}. Keep a little extra {0} in your wallet, so that the full {1} arrives.", fee, o.amount + " " + o.coin)
      : T("Paid on top, in the network's own coin. Keep a little extra of it in your wallet, so that the full {0} arrives.", o.amount + " " + o.coin);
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
      if (changed || r.body.network === "qris" || r.body.network === CARD) showOrder(r.body); else { order = r.body; endsAt = Date.now() + r.body.expires_in * 1000; showStatus(); }
    } catch (e) {}
  }
  $("pay-new").addEventListener("click", () => {
    const unpaid = order && order.status === "waiting";
    if (unpaid && !confirm(T("Leave this order? If you have already sent the payment, stay on it: it shows when the payment arrives."))) return;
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
    button.textContent = copied ? T("Copied") : T("Select it");
    setTimeout(() => { button.textContent = T("Copy"); }, 2000);
  });

  // ---- support: the report of a payment that did not turn into gems ----
  const support = $("support-form"), supportOpen = $("support-open"), supportError = $("support-error"), supportDone = $("support-done"), supportSend = $("support-send");
  function openSupport() {
    // what is already known is filled in: a character of the signed-in account, the order on the page
    const name = $("support-name"), network = $("support-network");
    if (!name.value && characters.length) name.value = characters[0].name;
    // the second way to pay is listed only where it is offered, or for a payment of that kind this page is showing
    if ((qris || (order && order.network === "qris")) && !network.querySelector('option[value="qris"]')) {
      const option = document.createElement("option"); option.value = "qris"; option.textContent = label(); network.append(option);
    }
    if ((card || (order && order.network === CARD)) && !network.querySelector('option[value="' + CARD + '"]')) {
      const option = document.createElement("option"); option.value = CARD; option.textContent = cardLabel(); network.append(option);
    }
    if (order) { if (!network.value) network.value = order.network; $("support-order").value = order.id; }
    supportError.hidden = true; supportDone.hidden = true;
    support.hidden = false; supportOpen.hidden = true; supportOpen.setAttribute("aria-expanded", "true");
    support.scrollIntoView({ block: "nearest", behavior: "smooth" });
    (name.value ? $("support-tx") : name).focus({ preventScroll: true });
  }
  if (support && supportOpen) {
    supportOpen.addEventListener("click", openSupport);
    $("pay-problem").addEventListener("click", openSupport);
    $("qris-problem").addEventListener("click", openSupport);
    $("card-problem").addEventListener("click", openSupport);
    support.addEventListener("submit", async e => {
      e.preventDefault();
      const data = new FormData(support), body = {};
      for (const key of ["character", "network", "transaction", "amount", "contact", "message", "order", "website"]) body[key] = String(data.get(key) || "").trim();
      const refused = text => { supportError.textContent = text; supportError.hidden = !text; };
      if (!body.character) { refused(T("Type your character's name.")); $("support-name").focus(); return; }
      if (!body.transaction && !body.message) { refused(T("Paste the transaction ID of your payment, or describe what happened.")); $("support-tx").focus(); return; }
      if (!api) { refused(T("The report cannot be sent from this page.")); return; }
      refused(""); supportSend.disabled = true;
      try {
        const r = await ask("/api/donate/report", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        if (r.status === 200 && r.body.ok) {
          support.reset(); support.hidden = true; supportOpen.hidden = false; supportOpen.setAttribute("aria-expanded", "false");
          supportDone.textContent = r.body.number ? T("Thank you. Your report (number {0}) was received and will be checked against the payments that came in.", r.body.number)
            : T("Thank you. Your report was received and will be checked against the payments that came in.");
          supportDone.hidden = false;
        }
        else refused(T(r.body.error || "The report could not be sent. Please try again in a moment."));
      } catch (err) { refused(T("The game server could not be reached. Please try again in a moment.")); }
      finally { supportSend.disabled = false; }
    });
  }

  // ---- start: an order this browser already has, or the form ----
  (async () => {
    if (!api) { say(T("Donations cannot be reached from this page."), true); return; }
    try {
      const r = await ask("/api/donate/info?page=" + encodeURIComponent(location.pathname) + "&first=0");
      if (r.status !== 200 || !Array.isArray(r.body.packs)) throw new Error("no info");
      info = r.body;
    } catch (e) { say(T("Donations are not open right now. Please check back later.")); return; }
    $("donation-support").hidden = false;
    cardOffer = info.enabled && info[CARD] ? info[CARD] : null;
    // sent back by the payment page: "?card=paid&order=<id>" after a payment, "?card=cancelled&order=<id>" without one.
    // The order is the one to show (also in another browser than the one that started it), and the address is tidied.
    const back = new URLSearchParams(location.search), came = back.get("card"), cameOrder = back.get("order") || "";
    if (came === "paid" || came === "cancelled") {
      if (/^[0-9a-f]{32}$/.test(cameOrder)) kept.set(cameOrder);
      cameBackPaid = came === "paid"; tab = "card";
      try { history.replaceState(null, "", location.pathname); } catch (e) {}
    }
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
