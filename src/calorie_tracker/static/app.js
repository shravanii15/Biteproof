const app = document.getElementById("app");
const nav = document.getElementById("nav");
const sheet = document.getElementById("sheet");
const COLORS = { protein_g: "var(--pink)", carbs_g: "var(--sky)", fat_g: "var(--violet)" };
const LABELS = { protein_g: "Protein", carbs_g: "Carbs", fat_g: "Fat" };
// USDA's wording for "the typical amount"
const friendly = (unit) => (unit === "Quantity not specified" ? "usual amount" : unit);
let plate = []; // foods picked but not logged yet
let dayOffset = 0;
let tab = "today";
let userName = "";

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
    toast("That didn't work, try again");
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
      h("p", { className: "brand" }, "Biteproof"),
      h("h1", {}, "eat.", h("br"), "log.", h("br"), h("span", { className: "grad" }, "no guessing.")),
      h("p", { className: "dim" }, "Calories and macros from real USDA food data, not made-up AI numbers. Free."),
      button,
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

function show(next) {
  tab = next;
  for (const b of nav.children) b.toggleAttribute("aria-current", b.dataset.tab === tab);
  ({ today: showToday, add: showAdd, me: showMe })[tab]();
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
  const meals = await api(`/api/meals?start=${start.toISOString()}&end=${end.toISOString()}`);
  if (tab !== "today") return;
  const items = meals.flatMap((m) => m.items);
  const total = (key) => items.reduce((sum, i) => sum + i[key], 0);

  // the ring shows where the calories came from (4 / 4 / 9 kcal per gram)
  const energy = [total("protein_g") * 4, total("carbs_g") * 4, total("fat_g") * 9];
  const all = energy[0] + energy[1] + energy[2];
  let at = 0;
  const stops = Object.values(COLORS).map((color, i) => {
    const from = at;
    at += all ? (energy[i] / all) * 100 : 0;
    return `${color} ${from}% ${at}%`;
  });
  const ring = h("div", { className: "ring" },
    h("div", {}, h("b", {}, String(Math.round(total("kcal")))), h("div", { className: "dim" }, "kcal")));
  ring.style.background = all ? `conic-gradient(${stops.join(",")})` : "var(--card)";

  const title = dayOffset === 0 ? "Today" : dayOffset === -1 ? "Yesterday"
    : start.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  const move = (step) => { dayOffset += step; showToday(); };

  app.replaceChildren(
    h("header", { className: "row" },
      h("div", {}, h("div", { className: "dim" }, `hey ${userName} 👋`), h("h1", {}, title)),
      h("div", {},
        h("button", { className: "pill", ariaLabel: "Previous day", onclick: () => move(-1) }, "‹"), " ",
        h("button", { className: "pill", ariaLabel: "Next day", disabled: dayOffset === 0, onclick: () => move(1) }, "›"))),
    h("div", { className: "hero" }, ring),
    h("div", { className: "macros" }, Object.keys(COLORS).map((key) => {
      const dot = h("span", { className: "dot" });
      dot.style.background = COLORS[key];
      return h("div", { className: "card" }, h("b", {}, `${Math.round(total(key))}g`),
        h("span", { className: "dim" }, dot, LABELS[key]));
    })),
    h("h2", {}, "Your plates"),
    meals.length ? h("div", {}, meals.map(mealCard))
      : h("div", { className: "card dim" }, "Nothing here yet. Tap ＋ and feed the tracker 🍜"),
  );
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
        h("div", { className: "row" }, h("span", {}, i.name), h("span", { className: "kcal" }, `${Math.round(i.kcal)} kcal`)),
        h("div", { className: "dim" }, `${i.amount} × ${friendly(i.unit)} · ${Math.round(i.grams)} g · USDA #${i.food_id} `,
          i.confidence !== "high" && h("span", { className: "tag" }, `${Math.round(i.grams_low)}–${Math.round(i.grams_high)} g`))))),
  );
}

function showAdd() {
  const results = h("div");
  const tray = h("div");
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
          h("span", {}, food.name, h("div", { className: "dim" }, `USDA #${food.food_id} · per 100 g`)),
          h("span", { className: "kcal" }, `${Math.round(food.kcal)} kcal`))));
      if (query && !foods.length) results.replaceChildren(h("p", { className: "dim" }, "No match. Try a simpler word."));
    }, 250);
  };
  app.replaceChildren(h("h1", {}, "Add ", h("span", { className: "grad" }, "food")), tray, input, results);
  drawTray(tray);
  input.focus();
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
      h("button", { className: "cta", onclick: log }, `Log it · ${Math.round(plate.reduce((s, i) => s + i.kcal, 0))} kcal`)),
  );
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

function showMe() {
  const signOut = async () => {
    await api("/api/auth/logout", { method: "POST" });
    plate = [];
    showLogin();
  };
  const erase = async () => {
    if (!confirm("Delete your account and every meal? This can't be undone.")) return;
    await api("/api/me", { method: "DELETE" });
    plate = [];
    showLogin();
  };
  app.replaceChildren(
    h("h1", {}, `yo, ${userName}`),
    h("h2", {}, "Your data"),
    h("div", { className: "card" }, h("p", {}, "Your meals are private to your account. ", h("a", { href: "/privacy.html", className: "link" }, "Privacy policy")),
      h("p", { className: "dim" }, "Nutrition data: USDA FoodData Central. This app gives estimates, not medical advice.")),
    h("h2", {}, "Put it on your home screen"),
    h("div", { className: "card dim" }, "iPhone: Share → Add to Home Screen. Android: ⋮ → Add to Home screen."),
    h("h2", {}, "Account"),
    h("button", { className: "cta", onclick: signOut }, "Sign out"),
    h("p", {}, h("button", { className: "dim", onclick: erase }, "Delete my account and data")),
  );
}

for (const button of nav.children) button.onclick = () => show(button.dataset.tab);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js");

fetch("/api/me").then(async (r) => (r.ok ? start((await r.json()).name) : showLogin())).catch(() => toast("You're offline 📡"));
