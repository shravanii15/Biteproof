const app = document.getElementById("app");
const nav = document.getElementById("nav");
const THEMES = { dark: ["🌙 Dark", "#0b0b12"], light: ["☀️ Light", "#fbf8ff"], chaos: ["🦄 Chaos", "#ffe94d"] };
function setTheme(name) {
  const theme = THEMES[name] ? name : "dark";
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').content = THEMES[theme][1];
  localStorage.setItem("theme", theme);
}
setTheme(localStorage.getItem("theme"));
let scan = null; // the last menu scan, kept while the app is open
let goal = "protein";
const sheet = document.getElementById("sheet");
const COLORS = { protein_g: "var(--pink)", carbs_g: "var(--sky)", fat_g: "var(--violet)" };
const LABELS = { protein_g: "Protein", carbs_g: "Carbs", fat_g: "Fat" };
// USDA's wording for "the typical amount"
const friendly = (unit) => (unit === "Quantity not specified" ? "usual amount" : unit);
let plate = []; // foods picked but not logged yet
let dayOffset = 0;
let tab = "today";
let userName = "";

// first match wins, so specific words come before general ones
const EMOJI = [["egg","🍳"],["pizza","🍕"],["burger","🍔"],["fries","🍟"],["salad","🥗"],["lettuce","🥬"],["avocado","🥑"],["banana","🍌"],["apple","🍎"],["berr","🍓"],["rice","🍚"],["bread","🍞"],["brioche","🍞"],["pasta","🍝"],["noodle","🍜"],["chicken","🍗"],["beef","🥩"],["pork","🥓"],["fish","🐟"],["salmon","🐟"],["shrimp","🍤"],["cheese","🧀"],["butter","🧈"],["milk","🥛"],["yogurt","🥛"],["coffee","☕"],["tea","🍵"],["tomato","🍅"],["potato","🥔"],["paneer","🧀"],["dal","🍲"],["soup","🍲"],["cake","🍰"],["cookie","🍪"],["chocolate","🍫"],["oil","🫒"],["sauce","🥫"],["dressing","🥫"]];
const emojiFor = (name) => (EMOJI.find(([word]) => name.toLowerCase().includes(word)) || [0, "🍽️"])[1];
const QUICK = ["egg", "banana", "coffee", "rice", "chicken breast", "bread", "milk", "apple"];

const quickAdd = () => h("div", { className: "quick" }, QUICK.map((food) =>
  h("button", { className: "pill", onclick: () => { tab = "add"; markTab(); showAdd(food); } }, `${emojiFor(food)} ${food}`)));

// counts up to the total; skipped for people who turn animations off
function countUp(el, target) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || !target) return (el.textContent = String(target));
  const began = performance.now();
  const tick = (now) => {
    const t = Math.min((now - began) / 600, 1);
    el.textContent = String(Math.round(target * (1 - (1 - t) ** 3)));
    if (t < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// Installing to the home screen
const installed = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
// other iPhone browsers and in-app views may not offer "Add to Home Screen"
const isSafari = !/CriOS|FxiOS|EdgiOS|GSA\/|FBAN|FBAV|Instagram|Line\//.test(navigator.userAgent);
let installPrompt = null; // Android and desktop Chrome hand us a real install dialog
addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installPrompt = event;
});

function installButton() {
  if (installed()) return null;
  return h("button", { className: "pill install", onclick: install }, "📲 Install Biteproof");
}

async function install() {
  if (installPrompt) {
    installPrompt.prompt();
    installPrompt = null;
    return;
  }
  const steps = !isIOS
    ? ["Open your browser's ⋮ menu.", "Tap “Install app” or “Add to Home screen”."]
    : isSafari
      ? ["Tap the Share button (square with an arrow). You may need to tap ⋯ first.", "Scroll down. Tap “View More” if you see it.", "Tap “Add to Home Screen”, then “Add”."]
      : ["Apps can only be added reliably from Safari.", "Copy the link below and paste it into Safari.", "There: Share → “Add to Home Screen”."];
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(location.origin);
      toast("Link copied ✅");
    } catch {
      toast(location.host);
    }
  };
  sheet.replaceChildren(
    h("div", { className: "row" }, h("h2", {}, "Install Biteproof"), h("button", { ariaLabel: "Close", onclick: () => sheet.close() }, "✕")),
    h("ol", { className: "steps" }, steps.map((step) => h("li", {}, step))),
    isIOS && !isSafari ? h("button", { className: "cta", onclick: copy }, "Copy link") : null,
  );
  sheet.showModal();
}

// Builds elements with textContent, so food names and user names can't inject HTML.
function h(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children.flat().filter((c) => c !== null && c !== false));
  return el;
}

function toast(message) {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove("show"), 2600);
}

async function api(path, { method = "GET", body } = {}) {
  let response;
  try {
    response = await fetch(path, {
      method,
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body && JSON.stringify(body),
    });
  } catch {
    toast("You're offline 📡");
    throw new Error("offline");
  }
  if (response.status === 401 && path !== "/api/auth/google") {
    showLogin();
    throw new Error("signed out");
  }
  if (!response.ok) {
    const detail = response.status === 429 || response.status === 503 ? (await response.json()).detail : null;
    toast(detail || (response.status === 422 ? "Check the values you entered" : "That didn't work, try again"));
    throw new Error(`${response.status} ${path}`);
  }
  return response.status === 204 ? null : response.json();
}

async function showLogin() {
  nav.hidden = true;
  if (sheet.open) sheet.close();
  const button = h("div");
  app.replaceChildren(
    h("section", { className: "login" },
      h("div", { className: "floaties", ariaHidden: "true" }, ["🍜", "🥑", "🍕", "🍓", "🌮"].map((e) => h("span", {}, e))),
      h("p", { className: "brand" }, "Biteproof"),
      h("h1", {}, "eat.", h("br"), "log.", h("br"), h("span", { className: "grad" }, "no guessing.")),
      h("p", { className: "dim" }, "Calories and macros from real USDA food data, not made-up AI numbers. Free."),
      button,
      installButton(),
      h("p", { className: "dim" }, "We store your first name and your meals. Delete everything any time. ",
        h("a", { href: "/privacy.html", className: "link" }, "Privacy policy")),
    ),
  );
  const { google_client_id } = await (await fetch("/api/config")).json();
  if (!google_client_id) {
    button.textContent = "Sign-in isn't set up yet (GOOGLE_CLIENT_ID is missing).";
    return;
  }
  const script = h("script", { src: "https://accounts.google.com/gsi/client" });
  script.onload = () => {
    google.accounts.id.initialize({
      client_id: google_client_id,
      callback: async ({ credential }) => {
        const me = await api("/api/auth/google", { method: "POST", body: { credential } });
        start(me.name);
      },
    });
    google.accounts.id.renderButton(button, { theme: "filled_black", shape: "pill", size: "large", width: 300 });
  };
  document.head.append(script);
}

function start(name) {
  userName = name;
  nav.hidden = false;
  show("today");
}

function markTab() {
  for (const b of nav.children) b.toggleAttribute("aria-current", b.dataset.tab === tab);
}

function show(next) {
  tab = next;
  markTab();
  ({ today: showToday, add: showAdd, menu: showMenu, me: showMe })[tab]();
}

function dayRange() {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() + dayOffset);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { start, end };
}

async function showToday() {
  const { start, end } = dayRange();
  const weekStart = new Date(start);
  weekStart.setDate(weekStart.getDate() - 6);
  const week = await api(`/api/meals?start=${weekStart.toISOString()}&end=${end.toISOString()}`);
  if (tab !== "today") return;
  const meals = week.filter((m) => new Date(m.eaten_at) >= start);
  const { targets } = await api("/api/profile").catch(() => ({ targets: null }));
  if (tab !== "today") return;
  const items = meals.flatMap((m) => m.items);
  const total = (key) => items.reduce((sum, i) => sum + i[key], 0);

  // share of calories from each macro (4 / 4 / 9 kcal per gram)
  const energy = { protein_g: total("protein_g") * 4, carbs_g: total("carbs_g") * 4, fat_g: total("fat_g") * 9 };
  const all = energy.protein_g + energy.carbs_g + energy.fat_g;

  // days in a row with something logged, ending on the day shown (or the day before)
  const logged = new Set(week.map((m) => new Date(m.eaten_at).toDateString()));
  let streak = 0;
  const cursor = new Date(start);
  if (!logged.has(cursor.toDateString())) cursor.setDate(cursor.getDate() - 1);
  while (logged.has(cursor.toDateString())) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }

  const hour = new Date().getHours();
  const [hello, wave] = hour < 5 ? ["up late", "🌙"] : hour < 12 ? ["good morning", "🌤️"] : hour < 18 ? ["good afternoon", "😎"] : ["good evening", "✨"];
  const title = dayOffset === 0 ? "Today" : dayOffset === -1 ? "Yesterday"
    : start.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  const move = (step) => { dayOffset += step; showToday(); };

  const number = h("b");
  const split = h("div", { className: "split" }, Object.keys(energy).map((key) => {
    const part = h("i");
    part.style.width = `${all ? (energy[key] / all) * 100 : 0}%`;
    part.style.background = COLORS[key];
    return part;
  }));
  // progress towards the daily target, if the user has set one
  let progress = null;
  if (targets) {
    const left = targets.kcal - Math.round(total("kcal"));
    const bar = h("i");
    bar.style.width = `${Math.min((total("kcal") / targets.kcal) * 100, 100)}%`;
    progress = h("div", {},
      h("div", { className: "progress" }, bar),
      h("div", { className: "row" }, h("span", {}, left >= 0 ? `${left} kcal left` : `${-left} kcal over`), h("span", {}, `goal ${targets.kcal}`)),
      h("p", {}, `Fibre ${Math.round(total("fiber_g"))} of ${targets.fiber_g} g`));
  }
  const hero = h("section", { className: "hero-card" },
    h("div", { className: "row" }, h("span", {}, "you've eaten"),
      h("span", { className: "streak" }, streak ? `🔥 ${streak >= 7 ? "7+" : streak}-day streak` : "start a streak 🔥")),
    h("div", { className: "total" }, number, h("span", {}, "kcal")),
    progress || split,
    h("p", {}, items.length ? `${items.length} thing${items.length > 1 ? "s" : ""} logged. Every number from USDA.` : "Empty plate. Let's fix that 👇"));

  app.replaceChildren(
    h("header", { className: "row" },
      h("div", {}, h("div", { className: "dim" }, `${hello} ${userName} ${wave}`), h("h1", {}, title)),
      h("div", {},
        h("button", { className: "pill", ariaLabel: "Previous day", onclick: () => move(-1) }, "‹"), " ",
        h("button", { className: "pill", ariaLabel: "Next day", disabled: dayOffset === 0, onclick: () => move(1) }, "›"))),
    hero,
    targets ? "" : h("button", { className: "card setup", onclick: () => show("me") }, "🎯 Set your daily calorie target →"),
    snapButton(),
    h("div", { className: "macros" }, [["protein_g", "💪"], ["carbs_g", "⚡"], ["fat_g", "🥑"]].map(([key, icon]) =>
      h("div", { className: `tile ${key}` }, h("span", {}, icon), h("b", {}, `${Math.round(total(key))}g`),
        h("small", {}, targets ? `of ${targets[key]}g ${LABELS[key].toLowerCase()}` : LABELS[key])))),
    h("h2", {}, "Quick add"),
    quickAdd(),
    h("button", { className: "banner", onclick: () => show("menu") },
      h("span", { className: "big" }, "📸"),
      h("span", {}, h("strong", {}, "Eating out?"), h("div", {}, "Scan the menu, see what's in every dish"))),
    installButton() || "",
    h("h2", {}, "Last 7 days"),
    weekChart(week, start),
    h("h2", {}, "Your plates"),
    ...(meals.length ? meals.map(mealCard)
      : [h("div", { className: "card dim" }, "Nothing here yet. Tap ＋ and feed the tracker 🍜")]),
  );
  countUp(number, Math.round(total("kcal")));
}

function weekChart(meals, lastDay) {
  const days = [...Array(7)].map((_, n) => {
    const day = new Date(lastDay);
    day.setDate(day.getDate() - (6 - n));
    const kcal = meals.filter((m) => new Date(m.eaten_at).toDateString() === day.toDateString())
      .flatMap((m) => m.items).reduce((sum, i) => sum + i.kcal, 0);
    return { day, kcal };
  });
  const top = Math.max(...days.map((d) => d.kcal), 1);
  return h("div", { className: "card week" }, days.map(({ day, kcal }) => {
    const bar = h("i");
    bar.style.height = `${Math.round((kcal / top) * 90) + 3}px`;
    return h("div", {}, h("small", {}, kcal ? String(Math.round(kcal)) : ""), bar,
      h("span", {}, day.toLocaleDateString(undefined, { weekday: "narrow" })));
  }));
}

// phone photos are large; shrink before uploading
async function shrink(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = h("canvas", { width: Math.round(bitmap.width * scale), height: Math.round(bitmap.height * scale) });
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.85).split(",")[1];
}

function showMenu() {
  const results = h("div");
  const input = h("input", { type: "file", accept: "image/*", multiple: true, hidden: true });
  const pick = h("button", { className: "cta", onclick: () => input.click() }, scan ? "Scan another menu" : "📸 Take or choose photos");
  input.onchange = async () => {
    const files = [...input.files].slice(0, 4);
    if (!files.length) return;
    pick.disabled = true;
    results.replaceChildren(h("div", { className: "card scanning" }, h("span", { className: "big" }, "🔍"),
      h("p", {}, "Reading the menu and looking up every ingredient…"), h("p", { className: "dim" }, "A big menu can take a minute")));
    try {
      const [data, ...more] = await Promise.all(files.map(shrink));
      scan = await api("/api/menu", { method: "POST", body: { mime_type: "image/jpeg", data, more } });
    } catch {
      results.replaceChildren(h("p", { className: "dim" }, "Couldn't scan that one. Try clear, straight photos."));
      pick.disabled = false;
      return;
    }
    if (tab === "menu") showMenu();
  };
  app.replaceChildren(
    h("h1", {}, "Menu ", h("span", { className: "grad" }, "X-Ray")),
    h("p", { className: "dim" }, "Pick up to 4 photos for long menus. Estimates use USDA data for a typical serving; the restaurant's recipe may differ."),
    h("p", { className: "dim" }, "Photos go to Google's free AI, which may use them to improve its products. Photograph only the menu."),
    input, pick, results,
  );
  if (scan) drawDishes(results);
}

const middle = (dish, key) => dish.typical[key];
const GOALS = {
  day: { label: "🎯 What should I order?", sort: (a, b) => middle(b, "protein_g") - middle(a, "protein_g") },
  protein: { label: "💪 Most protein", sort: (a, b) => middle(b, "protein_g") - middle(a, "protein_g") },
  ratio: { label: "⚡ Protein per kcal", sort: (a, b) => middle(b, "protein_g") / (middle(b, "kcal") || 1) - middle(a, "protein_g") / (middle(a, "kcal") || 1) },
  light: { label: "🥗 Lightest", sort: (a, b) => middle(a, "kcal") - middle(b, "kcal") },
};

// what is left of today's target, or null if there is no target
async function leftToday() {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  const [{ targets }, meals] = await Promise.all([
    api("/api/profile"), api(`/api/meals?start=${start.toISOString()}&end=${end.toISOString()}`)]);
  if (!targets) return null;
  const items = meals.flatMap((m) => m.items);
  const sum = (key) => items.reduce((s, i) => s + i[key], 0);
  return { kcal: Math.round(targets.kcal - sum("kcal")), protein: Math.max(0, Math.round(targets.protein_g - sum("protein_g"))) };
}

function drawDishes(results) {
  if (!scan.dishes.length) return results.replaceChildren(h("p", { className: "dim" }, "I couldn't find dishes in those photos."));
  const range = (dish, key) => `${Math.round(dish.low[key])}–${Math.round(dish.high[key])}`;
  const list = h("div");
  const advice = h("div");
  const search = h("input", { className: "search", type: "search", placeholder: "find a dish or ingredient 🔎", ariaLabel: "Search this menu" });
  let left = null;

  const card = (dish, best) => h("article", { className: best ? "card meal best" : "card meal" },
    h("details", {},
      h("summary", {}, h("strong", {}, `${best ? "🏆 " : ""}${dish.name}`),
        h("div", {}, dish.items.length
          ? [h("span", { className: "kcal" }, `${range(dish, "kcal")} kcal`), `  ·  ${range(dish, "protein_g")} g protein`]
          : h("span", { className: "dim" }, "couldn't estimate this one"))),
      h("p", { className: "dim" }, `${dish.confidence} confidence · ❓ ${dish.uncertainty}`),
      dish.tip && h("p", { className: "dim" }, `💡 ${dish.tip}`),
      h("ul", {}, dish.items.map((i) => h("li", {}, i.name,
        h("div", { className: "dim" }, `about ${Math.round(i.grams)} g `, proofButton(i.food_id, i.grams))))),
      dish.missing.length > 0 && h("p", { className: "dim" }, `Not counted (no USDA match): ${dish.missing.join(", ")}`),
      dish.items.length > 0 && h("button", { className: "pill", onclick: (e) => logDish(dish, e.target) }, "I ate this")));

  const draw = () => {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    const text = (d) => [d.name, d.description, ...d.items.map((i) => i.name)].join(" ").toLowerCase();
    let found = scan.dishes.filter((d) => words.every((w) => text(d).includes(w)));
    const estimated = found.filter((d) => d.items.length).sort(GOALS[goal].sort);
    let ordered = estimated;
    advice.replaceChildren();
    if (goal === "day") {
      if (!left) {
        advice.replaceChildren(h("button", { className: "card setup", onclick: () => show("me") }, "Set your daily target to get a suggestion →"));
      } else {
        const fits = estimated.filter((d) => d.typical.kcal <= left.kcal);
        ordered = [...fits, ...estimated.filter((d) => !fits.includes(d)).sort(GOALS.light.sort)];
        advice.replaceChildren(h("div", { className: "card" }, left.kcal > 0
          ? `You have about ${left.kcal} kcal and ${left.protein} g protein left today. ${fits.length} dish${fits.length === 1 ? "" : "es"} fit, most protein first.`
          : "You've reached today's target. It's fine to eat if you're hungry; lighter dishes are listed first."));
      }
    }
    const rest = found.filter((d) => !d.items.length);
    const best = goal !== "day" || (left && ordered[0] && ordered[0].typical.kcal <= left.kcal);
    list.replaceChildren(...ordered.map((d, n) => card(d, best && n === 0 && !words.length)), ...rest.map((d) => card(d, false)));
    if (!found.length) list.replaceChildren(h("p", { className: "dim" }, "Nothing on this menu matches that."));
  };

  const chips = h("div", { className: "chips" });
  const drawChips = () => chips.replaceChildren(...Object.entries(GOALS).map(([key, { label }]) =>
    h("button", { className: key === goal ? "pill on" : "pill", onclick: () => { goal = key; drawChips(); draw(); } }, label)));
  search.oninput = draw;
  results.replaceChildren(h("p", { className: "dim note" }, `Found ${scan.dishes.length} dishes. Missing some? Scan closer photos of those sections.`),
    search, chips, advice, list);
  drawChips();
  draw();
  leftToday().then((value) => { left = value; draw(); }).catch(() => {});
}

// Proof: where a number comes from, with the sum and a link to the source.
function proofButton(foodId, grams) {
  return h("button", { type: "button", className: "proof", onclick: () => showProof(foodId, grams) }, "✓ proof");
}

async function showProof(foodId, grams) {
  const food = await api(`/api/foods/${foodId}`);
  const source = { foundation_food: "Foundation (lab analysed)", sr_legacy_food: "SR Legacy", survey_fndds_food: "Survey (FNDDS)" }[food.data_type] || food.data_type;
  const line = (label, key, unit) => h("li", { className: "row" }, h("span", {}, label),
    h("span", {}, `${Math.round(food[key] * 10) / 10} × ${Math.round(grams)} / 100 = `, h("strong", {}, `${Math.round(food[key] * grams / 10) / 10} ${unit}`)));
  sheet.replaceChildren(
    h("div", { className: "row" }, h("h2", {}, "Proof"), h("button", { ariaLabel: "Close", onclick: () => sheet.close() }, "✕")),
    h("p", {}, food.name),
    h("p", { className: "dim" }, `USDA FoodData Central #${food.food_id} · ${source}. Values per 100 g × your grams.`),
    h("ul", { className: "proofs" }, line("Calories", "kcal", "kcal"), line("Protein", "protein_g", "g"), line("Carbs", "carbs_g", "g"), line("Fat", "fat_g", "g")),
    h("a", { className: "cta linkcta", href: `https://fdc.nal.usda.gov/food-details/${food.food_id}/nutrients`, target: "_blank", rel: "noopener" }, "Open the USDA entry ↗"),
  );
  sheet.showModal();
}

async function logDish(dish, button) {
  button.disabled = true;
  const items = dish.items.map((i) => ({
    food_id: i.food_id, amount: i.grams, unit: "g", match_score: i.match_score,
    grams_low: i.grams_low, grams_high: i.grams_high,
  })).filter((i) => i.amount > 0);
  try {
    await api("/api/meals", { method: "POST", body: { items, source: "menu" } });
  } catch {
    button.disabled = false;
    return;
  }
  toast("Logged ✅");
}

function snapButton() {
  const input = h("input", { type: "file", accept: "image/*", hidden: true });
  input.onchange = () => input.files[0] && scanPlate(input.files[0]);
  return h("div", {}, input,
    h("button", { className: "cta snap", onclick: () => input.click() }, "📸 Snap my plate"));
}

async function scanPlate(file) {
  tab = "add";
  markTab();
  const screen = h("div", {}, h("div", { className: "card scanning" }, h("span", { className: "big" }, "🍽️"),
    h("p", {}, "Figuring out what's on your plate…"), h("p", { className: "dim" }, "About 15 seconds")));
  app.replaceChildren(h("h1", {}, "Your ", h("span", { className: "grad" }, "plate")), screen);
  let plateScan;
  try {
    plateScan = await api("/api/plate", { method: "POST", body: { mime_type: "image/jpeg", data: await shrink(file) } });
  } catch {
    screen.replaceChildren(h("p", { className: "dim" }, "Couldn't read that photo."), snapButton());
    return;
  }
  if (!screen.isConnected) return; // the user moved on
  const dish = plateScan.dishes[0];
  if (!dish || !(dish.items.length || dish.question)) {
    screen.replaceChildren(h("p", { className: "dim" }, "I couldn't spot food there. Try from above, in good light."), snapButton());
    return;
  }
  reviewPlate(screen, dish);
}

// The AI's amounts are a starting point: the user fixes them before logging.
function reviewPlate(screen, dish) {
  let items = dish.items.map((i) => ({ ...i, edited: false }));
  const total = h("div", { className: "hero-card" });
  const list = h("div");
  const log = h("button", { className: "cta" }, "Log it");
  const sum = (key, field = "grams") => items.reduce((s, i) => s + (i.per_100g[key] * (i.edited ? i.grams : i[field])) / 100, 0);
  const update = () => {
    total.replaceChildren(h("span", {}, dish.name),
      h("div", { className: "total" }, h("b", {}, String(Math.round(sum("kcal")))), h("span", {}, "kcal")),
      h("p", {}, `likely ${Math.round(sum("kcal", "grams_low"))}–${Math.round(sum("kcal", "grams_high"))} kcal · ${Math.round(sum("protein_g"))} g protein`));
    log.disabled = !items.some((i) => i.grams > 0);
  };
  const draw = () => {
    list.replaceChildren(...items.map((item) => {
      const grams = h("input", { className: "grams", type: "number", inputMode: "decimal", min: "0", max: "5000", value: Math.round(item.grams), ariaLabel: `Grams of ${item.name}` });
      grams.oninput = () => {
        item.grams = Math.min(Math.max(Number(grams.value) || 0, 0), 5000);
        item.edited = true;
        update();
      };
      return h("div", { className: "card food" }, h("span", { className: "face" }, emojiFor(item.name)),
        h("span", { className: "grow" }, item.name, h("div", { className: "dim" }, `USDA #${item.food_id} `, proofButton(item.food_id, item.grams))),
        grams, h("span", { className: "dim" }, "g"),
        h("button", { ariaLabel: `Remove ${item.name}`, onclick: () => { items = items.filter((i) => i !== item); draw(); update(); } }, "✕"));
    }));
  };
  log.onclick = async () => {
    log.disabled = true;
    const body = items.filter((i) => i.grams > 0).map((i) => ({
      food_id: i.food_id, amount: i.grams, unit: "g", match_score: i.match_score,
      grams_low: i.edited ? i.grams : i.grams_low, grams_high: i.edited ? i.grams : i.grams_high,
    }));
    try {
      await api("/api/meals", { method: "POST", body: { items: body, source: "photo" } });
    } catch {
      log.disabled = false;
      return;
    }
    dayOffset = 0;
    toast("Logged ✅");
    show("today");
  };
  // one question about what a photo can't show; the answer adds a USDA item
  let extra = null;
  const ask = dish.question && h("div", { className: "card ask" }, h("strong", {}, `🤔 ${dish.question.text}`));
  if (ask) {
    const chips = dish.question.options.map((option) => {
      const chip = h("button", { className: "pill", ariaPressed: "false" }, option.label);
      chip.onclick = () => {
        items = items.filter((i) => i !== extra);
        extra = option.item ? { ...option.item, edited: false } : null;
        if (extra) items.push(extra);
        chips.forEach((c) => { c.classList.toggle("on", c === chip); c.ariaPressed = String(c === chip); });
        draw();
        update();
      };
      return chip;
    });
    ask.append(h("div", { className: "chips" }, chips));
  }
  screen.replaceChildren(total, ask || "",
    h("p", { className: "dim note" }, `Check the amounts, then log. ❓ ${dish.uncertainty}`),
    list,
    dish.missing.length ? h("p", { className: "dim note" }, `Not counted (no USDA match): ${dish.missing.join(", ")}. Add it with search.`) : "",
    log);
  draw();
  update();
}

function mealCard(meal) {
  const remove = async () => {
    if (!confirm("Delete this meal?")) return;
    await api(`/api/meals/${meal.meal_id}`, { method: "DELETE" });
    showToday();
  };
  return h("article", { className: "card meal" },
    h("div", { className: "row" },
      h("strong", {}, new Date(meal.eaten_at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })),
      h("button", { className: "dim", ariaLabel: "Delete meal", onclick: remove }, "🗑️")),
    h("ul", {}, meal.items.map((i) =>
      h("li", {},
        h("div", { className: "row" }, h("span", {}, `${emojiFor(i.name)} ${i.name}`), h("span", { className: "kcal" }, `${Math.round(i.kcal)} kcal`)),
        h("div", { className: "dim" }, `${i.unit === "g" ? "" : `${i.amount} × ${friendly(i.unit)} · `}${Math.round(i.grams)} g · USDA #${i.food_id} `, proofButton(i.food_id, i.grams), " ",
          i.confidence !== "high" && h("span", { className: "tag" }, `${Math.round(i.grams_low)}–${Math.round(i.grams_high)} g`))))),
  );
}

function showAdd(initial = "") {
  const results = h("div");
  const tray = h("div");
  const recipeBox = h("div");
  const input = h("input", { className: "search", type: "search", placeholder: "what did you eat? 🍳", ariaLabel: "Search foods", maxLength: 100 });
  let timer;
  input.oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const query = input.value.trim();
      const foods = query ? await api(`/api/foods?q=${encodeURIComponent(query)}`) : [];
      if (query !== input.value.trim()) return; // an older, slower answer
      results.replaceChildren(...foods.map((food) =>
        h("button", { className: "card food", onclick: () => openPortion(food, () => drawTray(tray)) },
          h("span", { className: "face" }, emojiFor(food.name)),
          h("span", { className: "grow" }, food.name, h("div", { className: "dim" }, `USDA #${food.food_id} · per 100 g`)),
          h("span", { className: "kcal" }, `${Math.round(food.kcal)} kcal`))));
      if (query && !foods.length) results.replaceChildren(h("p", { className: "dim" }, "No match. Try a simpler word."));
    }, 250);
  };
  app.replaceChildren(h("h1", {}, "Add ", h("span", { className: "grad" }, "food")), snapButton(), tray, input, quickAdd(), results, recipeBox);
  drawTray(tray);
  drawRecipes(recipeBox);
  if (initial) {
    input.value = initial;
    input.oninput();
  } else {
    input.focus();
  }
}

function drawTray(tray) {
  if (!plate.length) return tray.replaceChildren();
  const log = async (event) => {
    event.target.disabled = true;
    const items = plate.map(({ food_id, amount, unit, match_score }) => ({ food_id, amount, unit, match_score }));
    try {
      await api("/api/meals", { method: "POST", body: { items } });
    } catch {
      event.target.disabled = false;
      return;
    }
    plate = [];
    dayOffset = 0;
    toast("Logged ✅");
    show("today");
  };
  tray.replaceChildren(
    h("div", { className: "card meal" },
      h("strong", {}, "On your plate"),
      h("ul", {}, plate.map((item, index) =>
        h("li", { className: "row" }, h("span", {}, `${item.amount} × ${friendly(item.label)} · ${item.name}`),
          h("button", { ariaLabel: `Remove ${item.name}`, onclick: () => { plate.splice(index, 1); drawTray(tray); } }, "✕")))),
      h("button", { className: "cta", onclick: log }, `Log it · ${Math.round(plate.reduce((s, i) => s + i.kcal, 0))} kcal`),
      h("p", {}, h("button", { className: "pill", onclick: saveAsRecipe }, "💾 Save as a recipe"))),
  );
}

// Build the whole batch on the plate, then say how many servings it makes.
function saveAsRecipe() {
  const name = h("input", { required: true, maxLength: 80, placeholder: "Mum's chicken curry" });
  const servings = h("input", { type: "number", inputMode: "decimal", min: "0.5", max: "100", step: "any", value: 4, required: true });
  const form = h("form", { className: "form" },
    h("label", {}, "Name", name), h("label", {}, "The whole batch makes how many servings?", servings),
    h("button", { className: "cta", type: "submit" }, "Save recipe"));
  form.onsubmit = async (event) => {
    event.preventDefault();
    const items = plate.map(({ food_id, amount, unit }) => ({ food_id, amount, unit }));
    await api("/api/recipes", { method: "POST", body: { name: name.value, servings: Number(servings.value), items } });
    plate = [];
    sheet.close();
    toast("Recipe saved 💾");
    showAdd();
  };
  sheet.replaceChildren(
    h("div", { className: "row" }, h("h2", {}, "Save recipe"), h("button", { ariaLabel: "Close", onclick: () => sheet.close() }, "✕")), form);
  sheet.showModal();
}

async function drawRecipes(box) {
  const recipes = await api("/api/recipes").catch(() => []);
  if (!recipes.length) {
    return box.replaceChildren(h("p", { className: "dim note" }, "Cook often? Add all the ingredients to your plate, then “Save as a recipe”."));
  }
  box.replaceChildren(h("h2", {}, "My recipes"), ...recipes.map((recipe) =>
    h("div", { className: "card food" },
      h("span", { className: "face" }, emojiFor(recipe.name)),
      h("span", { className: "grow" }, recipe.name,
        h("div", { className: "dim" }, `${Math.round(recipe.per_serving.kcal)} kcal · ${Math.round(recipe.per_serving.protein_g)} g protein per serving`)),
      h("button", { className: "pill on", onclick: async () => {
        await api(`/api/recipes/${recipe.recipe_id}/log`, { method: "POST" });
        dayOffset = 0;
        toast("Logged 1 serving ✅");
        show("today");
      } }, "Log"),
      h("button", { ariaLabel: `Delete ${recipe.name}`, onclick: async () => {
        if (!confirm(`Delete the recipe “${recipe.name}”?`)) return;
        await api(`/api/recipes/${recipe.recipe_id}`, { method: "DELETE" });
        drawRecipes(box);
      } }, "✕"))));
}

async function openPortion(food, added) {
  const portions = await api(`/api/foods/${food.food_id}/portions`);
  let chosen = portions[0];
  const amount = h("input", { className: "amount", type: "number", inputMode: "decimal", min: "0.1", step: "any", value: chosen.unit === "g" ? 100 : 1, ariaLabel: "Amount" });
  const preview = h("p", { className: "grad" });
  const add = h("button", { className: "cta" }, "Add to plate");
  const grams = () => Number(amount.value) * chosen.grams;
  const update = () => {
    const ok = Number(amount.value) > 0 && Number(amount.value) <= 10000;
    add.disabled = !ok;
    preview.textContent = ok
      ? `≈ ${Math.round((food.kcal * grams()) / 100)} kcal · ${Math.round((food.protein_g * grams()) / 100)} g protein · ${Math.round(grams())} g`
      : "Enter an amount";
  };
  const chips = portions.map((p) => {
    const chip = h("button", { className: "pill", ariaPressed: "false" }, p.unit === "g" ? "grams" : `${friendly(p.label)} · ${Math.round(p.grams)} g`);
    chip.onclick = () => {
      if ((p.unit === "g") !== (chosen.unit === "g")) amount.value = p.unit === "g" ? 100 : 1;
      chosen = p;
      chips.forEach((c) => { c.classList.toggle("on", c === chip); c.ariaPressed = String(c === chip); });
      update();
    };
    return chip;
  });
  const step = (direction) => {
    const size = chosen.unit === "g" ? 10 : 0.5;
    amount.value = Math.max(size, Number(amount.value) + direction * size);
    update();
  };
  amount.oninput = update;
  add.onclick = () => {
    plate.push({
      food_id: food.food_id, name: food.name, amount: Number(amount.value), unit: chosen.unit,
      label: chosen.label, match_score: food.score, kcal: (food.kcal * grams()) / 100,
    });
    sheet.close();
    added();
    toast("On the plate 🍽️");
  };
  sheet.replaceChildren(
    h("div", { className: "row" }, h("h2", {}, food.name), h("button", { ariaLabel: "Close", onclick: () => sheet.close() }, "✕")),
    h("div", { className: "chips" }, chips),
    h("div", { className: "row" },
      h("button", { className: "step", ariaLabel: "Less", onclick: () => step(-1) }, "−"), amount,
      h("button", { className: "step", ariaLabel: "More", onclick: () => step(1) }, "＋")),
    preview, add,
  );
  chips[0].click();
  sheet.showModal();
}

// Stored in metric; shown in whichever units the user prefers.
function targetForm() {
  const box = h("div", { className: "card form" }, "Loading…");
  let imperial = (localStorage.getItem("units") || (navigator.language === "en-US" ? "imperial" : "metric")) === "imperial";

  const draw = ({ profile, targets }) => {
    const number = (label, value, min, max) => {
      const input = h("input", { type: "number", inputMode: "decimal", step: "any", min, max, required: true, value: value ?? "" });
      return [h("label", {}, label, input), input];
    };
    const choice = (label, options, value) => {
      const select = h("select", { required: true }, h("option", { value: "", disabled: true }, "Choose"),
        Object.entries(options).map(([key, text]) => h("option", { value: key }, text)));
      select.value = value || "";
      return [h("label", {}, label, select), select];
    };
    const inches = profile ? Math.round(profile.height_cm / 2.54) : null;
    const [sexRow, sex] = choice("Sex (for the energy formula)", { female: "Female", male: "Male" }, profile?.sex);
    const [ageRow, age] = number("Age (18+)", profile?.age, 18, 100);
    const [feetRow, feet] = number("Height: feet", inches && Math.floor(inches / 12), 3, 7);
    const [inchRow, inch] = number("inches", inches === null ? null : inches % 12, 0, 11);
    const [cmRow, cm] = number("Height (cm)", profile && Math.round(profile.height_cm), 120, 230);
    const [weightRow, weight] = number(imperial ? "Weight (lb)" : "Weight (kg)",
      profile && Math.round(profile.weight_kg * (imperial ? 2.20462 : 1)), imperial ? 78 : 35, imperial ? 660 : 300);
    const [activityRow, activity] = choice("How active are you?", { sedentary: "Mostly sitting", light: "Exercise 1–3 days a week", moderate: "Exercise 3–5 days a week", active: "Exercise 6–7 days a week" }, profile?.activity);
    const [goalRow, goalPick] = choice("Goal", { maintain: "Stay where I am", lose: "Lose slowly", gain: "Gain slowly" }, profile?.goal);
    const pregnant = h("input", { type: "checkbox" });

    const form = h("form", {},
      h("div", { className: "chips" }, ["imperial", "metric"].map((unit) =>
        h("button", { type: "button", className: (unit === "imperial") === imperial ? "pill on" : "pill",
          onclick: () => { imperial = unit === "imperial"; localStorage.setItem("units", unit); draw({ profile, targets }); } },
          unit === "imperial" ? "ft / lb" : "cm / kg"))),
      sexRow, ageRow,
      imperial ? h("div", { className: "pair" }, feetRow, inchRow) : cmRow,
      weightRow, activityRow, goalRow,
      h("label", { className: "check" }, pregnant, "I'm pregnant or breastfeeding"),
      h("button", { className: "cta", type: "submit" }, targets ? "Update my target" : "Get my target"));

    form.onsubmit = async (event) => {
      event.preventDefault();
      if (pregnant.checked) return toast("Please ask your doctor or midwife for your target");
      const body = {
        sex: sex.value, age: Math.round(Number(age.value)), activity: activity.value, goal: goalPick.value,
        height_cm: imperial ? (Number(feet.value) * 12 + Number(inch.value)) * 2.54 : Number(cm.value),
        weight_kg: imperial ? Number(weight.value) / 2.20462 : Number(weight.value),
      };
      try {
        draw(await api("/api/profile", { method: "PUT", body }));
        toast("Target saved 🎯");
      } catch {
        /* api() already showed a message */
      }
    };

    const remove = async () => {
      await api("/api/profile", { method: "DELETE" });
      draw({ profile: null, targets: null });
    };
    box.replaceChildren(
      targets ? h("div", { className: "result" },
        h("div", { className: "total" }, h("b", {}, String(targets.kcal)), h("span", {}, "kcal a day")),
        h("p", {}, `💪 ${targets.protein_g} g protein · ⚡ ${targets.carbs_g} g carbs · 🥑 ${targets.fat_g} g fat · 🥦 ${targets.fiber_g} g fibre`),
        h("p", { className: "dim" }, `Staying the same weight takes about ${targets.maintenance_kcal} kcal. ${targets.note}`)) : "",
      form,
      h("p", { className: "dim" }, "An estimate for healthy adults, not medical advice. If you have a health condition or a history of disordered eating, talk to a professional first."),
      targets ? h("button", { className: "dim", onclick: remove }, "Delete my body details") : "");
  };

  api("/api/profile").then(draw).catch(() => (box.textContent = "Couldn't load your target."));
  return box;
}

function showMe() {
  const signOut = async () => {
    await api("/api/auth/logout", { method: "POST" });
    plate = [];
    scan = null;
    showLogin();
  };
  const erase = async () => {
    if (!confirm("Delete your account and every meal? This can't be undone.")) return;
    await api("/api/me", { method: "DELETE" });
    plate = [];
    scan = null;
    showLogin();
  };
  app.replaceChildren(
    h("h1", {}, `yo, ${userName}`),
    h("h2", {}, "Your daily target"),
    targetForm(),
    h("h2", {}, "Pick your vibe"),
    h("div", { className: "chips" }, Object.entries(THEMES).map(([name, [label]]) =>
      h("button", { className: document.documentElement.dataset.theme === name ? "pill on" : "pill", onclick: () => { setTheme(name); showMe(); } }, label))),
    h("h2", {}, "Your data"),
    h("div", { className: "card" }, h("p", {}, "Your meals are private to your account. ", h("a", { href: "/privacy.html", className: "link" }, "Privacy policy")),
      h("p", { className: "dim" }, "Nutrition data: USDA FoodData Central. This app gives estimates, not medical advice.")),
    installButton(),
    h("h2", {}, "Account"),
    h("button", { className: "cta", onclick: signOut }, "Sign out"),
    h("p", {}, h("button", { className: "dim", onclick: erase }, "Delete my account and data")),
  );
}

for (const button of nav.children) button.onclick = () => show(button.dataset.tab);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js");

fetch("/api/me").then(async (r) => (r.ok ? start((await r.json()).name) : showLogin())).catch(() => toast("You're offline 📡"));
