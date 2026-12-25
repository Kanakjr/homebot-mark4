const $ = (q, el = document) => el.querySelector(q);
const all = (q, el = document) => [...el.querySelectorAll(q)];

/* The sidebar: the time, and on a phone a menu */
function clock() {
  const now = new Date();
  $("#clock").textContent = now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).replace(/\s?[AP]M$/i, "");
  $("#date").textContent = now.toLocaleDateString("en", { weekday: "long", month: "long", day: "numeric" });
}
clock(); setInterval(clock, 5000);
function menu(open) { $("#nav").classList.toggle("open", open); $("#menu").setAttribute("aria-expanded", open); }
$("#menu").addEventListener("click", () => menu(!$("#nav").classList.contains("open")));
$("#nav").addEventListener("click", (e) => e.target.closest("a") && menu(false));
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && $("#nav").classList.contains("open")) { menu(false); $("#menu").focus(); } });

/* The room: the app's own light layers */
function room() {
  const colours = { Candle: ["#FF9434"], Warm: ["#FFB760"], White: ["#FFDCAE"], Daylight: ["#D3E2FF"], Ember: ["#FF2A12", "#FF6A10"], Sunset: ["#FF7A1A", "#FF2E7A"], Rose: ["#FF2E7A", "#FF7AB0"], Violet: ["#9A3CFF", "#4A5CFF"], Ocean: ["#1E6BFF", "#17D4F0"], Forest: ["#1FD968", "#14C9B0"] };
  const modes = { bright: [100, 100, true, "Warm"], study: [40, 100, true, "Warm"], relax: [30, 40, false, "Candle"], movie: [10, 0, false, "Candle"], goodnight: [0, 0, false, null] };
  const at = { bed: [36.5, 37], table: [48, 27], corner: [79, 38] };     // where each lamp is in the picture, in percent
  const now = { bed: 100, table: 35, corner: false, colour: "Warm", mode: null };
  const box = $("#room");
  $("#colours").innerHTML = Object.entries(colours).map(([n, [c]]) => `<button style="--c:${c}" data-colour="${n}">${n}</button>`).join("");

  function draw() {
    for (const id of ["bed", "table"]) {
      const input = $("#" + id), text = now[id] ? now[id] + "%" : "Off";
      input.value = now[id]; input.style.setProperty("--v", now[id] + "%"); input.setAttribute("aria-valuetext", text);
      $("small", input.previousElementSibling).textContent = text; $(`[data-tag=${id}] span`).textContent = text;
      const layer = $(".lit." + id), pair = colours[now.colour];
      layer.style.setProperty("--on", now[id] ? (now[id] / 100) ** 0.7 : 0);
      const tint = pair[id === "table" ? pair.length - 1 : 0];
      layer.style.setProperty("--tint", tint); input.style.setProperty("--lamp", tint);
    }
    $(".lit.corner").style.setProperty("--on", now.corner ? 1 : 0);
    $("#corner").setAttribute("aria-checked", now.corner);
    $("#corner-name small").textContent = $("[data-tag=corner] span").textContent = now.corner ? "On" : "Off";
    const on = [now.bed, now.table, now.corner].filter(Boolean).length;
    $("#status").textContent = ["All lamps off", "One lamp on", "Two lamps on", "All three lamps on"][on]; $("[data-page=lights] small").textContent = on ? on + " on" : "Off";
    all("[data-colour]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.colour === now.colour));
    all("[data-mode]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.mode === now.mode));
  }
  /* The picture is cropped to fill the card, so the labels follow the same crop. */
  function place() {
    const w = box.clientWidth, h = box.clientHeight, scale = Math.max(w / 1600, h / 1136), left = (w - 1600 * scale) / 2, top = (h - 1136 * scale) * 0.42;
    for (const [id, [x, y]] of Object.entries(at)) {
      const tag = $(`[data-tag=${id}]`), half = tag.offsetWidth / 2 + 8;
      tag.style.left = Math.min(w - half, Math.max(half, left + (x / 100) * 1600 * scale)) + "px";
      tag.style.top = Math.max(44, top + (y / 100) * 1136 * scale - 8) + "px";
    }
  }
  const change = (what) => { Object.assign(now, { mode: null }, what); draw(); place(); };
  for (const id of ["bed", "table"]) $("#" + id).addEventListener("input", (e) => change({ [id]: +e.target.value }));
  $("#corner").addEventListener("click", () => change({ corner: !now.corner }));
  $("#off").addEventListener("click", () => change({ bed: 0, table: 0, corner: false }));
  $("#colours").addEventListener("click", (e) => { const c = e.target.dataset.colour; if (c) change({ colour: c, bed: now.bed || 40, table: now.table || 40, corner: ["White", "Daylight"].includes(c) && now.corner }); });
  $(".modes").addEventListener("click", (e) => {
    const id = e.target.closest("button")?.dataset.mode; if (!id) return;
    const [bed, table, corner, colour] = modes[id]; change({ bed, table, corner, colour: colour ?? now.colour, mode: id });
  });
  new ResizeObserver(place).observe(box);
  draw(); place();
}

/* The talk: three questions, with readings, pictures and films from a real home on 25 December 2026 */
function talk() {
  const days = [["Sat", 1.1, 1.4], ["Sun", 1.3, 1.8], ["Mon", 1.1, 1.7], ["Tue", 0.9, 1.4], ["Wed", 0.8, 1.0], ["Thu", 1.2, 1.1], ["Fri", 0.9, 0.7]];
  const shelf = ["Criminal Minds", "Panchayat", "Ramayana: Rise of a Legend", "Ali Baba Aur 40 Bhoot"];
  const answers = {
    print: ["Yes, it’s finished. A small figure in a red jacket and blue trousers is standing on the plate.", "print",
      `<div class="grow"><div><img class="ghost" src="img/figure.webp" alt=""><img class="made" src="img/figure.webp" alt="3D model of the figure being printed"><i></i></div><p><b id="grown">0%</b><span id="state">Printing</span></p></div>
       <figure><img src="img/plate.webp" alt="The finished figure on the printer’s plate, seen by the bedroom camera"><figcaption>Bedroom Cam</figcaption></figure>
       <dl><div><dt>Body</dt><dd>1 h 32 min</dd></div><div><dt>Filament</dt><dd>16 g</dd></div></dl>`],
    power: ["Seven units so far, a fifth less than the week before. That is about fifty-four rupees.", "",
      `<h3>Desk and workstation, 7 days</h3><p class="big">7.2 <small>units, ₹54</small></p><div class="bars">${days.map(([d, v, was]) => `<span>${v.toFixed(1)}<b><i class="was" style="--h:${was * 78}"></i><i style="--h:${v * 78}"></i></b>${d}</span>`).join("")}</div><p class="muted key">Grey is the same day, a week before</p>`],
    watch: ["You left Home Alone paused, and it is Christmas. Or start something new from your shelf.", "watch",
      `<img class="film" src="img/film.webp" alt="Home Alone, paused with 103 minutes left"><h3>For you tonight</h3><div class="shelf">${shelf.map((name, i) => `<img src="img/poster-${i + 1}.webp" alt="${name}">`).join("")}</div>`],
  };
  let run = 0;
  /* The print grows layer by layer, as on the Printer page */
  function grow() {
    const me = ++run, box = $(".grow"), start = performance.now(), still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const step = (t) => {
      if (me !== run || !box.isConnected) return;
      const done = still ? 1 : Math.min(1, (t - start) / 3600);
      box.style.setProperty("--done", done); $("#grown").textContent = Math.round(done * 100) + "%";
      if (done < 1) return requestAnimationFrame(step);
      $("#state").textContent = "Finished"; $("#said").textContent = answers.print[0]; $("#answer").classList.add("done");
    };
    requestAnimationFrame(step);
  }
  function ask(id) {
    const button = $(`[data-ask=${id}]`), [said, look, html] = answers[id], card = $("#answer");
    $("#asked").textContent = button.textContent; $("#said").textContent = said;
    card.className = "answer " + look; card.innerHTML = html; void card.offsetWidth; card.classList.add("in");
    all("[data-ask]").forEach((b) => b.setAttribute("aria-pressed", b === button));
    if (id === "print") { $("#said").textContent = "Let me look through the camera."; grow(); }
  }
  all("[data-ask]").forEach((b) => b.addEventListener("click", () => ask(b.dataset.ask)));
  ask("print");
  new IntersectionObserver((seen, eye) => { if (seen[0].isIntersecting) { eye.disconnect(); if ($(".grow")) ask("print"); } }, { threshold: 0.5 }).observe($(".talk"));
  const face = $(".face"), eyes = $("#eyes");
  addEventListener("pointermove", (e) => {
    const r = face.getBoundingClientRect(), x = e.clientX - r.left - r.width / 2, y = e.clientY - r.top - r.height / 2, far = Math.max(1, Math.hypot(x, y)), by = Math.min(20, far / 14);
    eyes.style.transform = `translate(${(x / far) * by}px, ${(y / far) * by}px)`;
  }, { passive: true });
}

/* One page at a time, as in the app. Without this script they simply follow each other. */
function pages() {
  const views = all(".view");
  function show(moved) {
    const target = document.getElementById(location.hash.slice(1)), view = target?.closest(".view") ?? views[0];
    views.forEach((v) => { v.hidden = v !== view; });
    all("[data-page]").forEach((a) => { if (a.dataset.page === view.id) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
    if (target && target !== view) target.scrollIntoView(); else if (moved) scrollTo({ top: 0, behavior: "instant" });
  }
  addEventListener("hashchange", () => show(true)); show(false);
}

if ($("#room")) {
  pages(); room(); talk();
  $("#copy").addEventListener("click", async (e) => {
    const text = $("#commands").textContent.replace(/\s+# .*/g, "");
    try { await navigator.clipboard.writeText(text); e.target.textContent = "Copied"; } catch { e.target.textContent = "Select it"; }
    setTimeout(() => { e.target.textContent = "Copy"; }, 1800);
  });
}
