const app = document.getElementById("app");
const nav = document.getElementById("nav");
const THEMES = { dark: ["🌌 Aurora", "#0a0a14"], light: ["🍑 Peach", "#fff1e8"], chaos: ["🦄 Chaos", "#ff7ac8"] };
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

// recent answers are reused, so switching tabs doesn't wait on the network
const cache = new Map();
let changes = 0; // answers fetched before a change are not kept

async function api(path, { method = "GET", body } = {}) {
  const reusable = method === "GET" && /^\/api\/(meals|profile|recipes|reminders|taste)/.test(path);
  const hit = reusable && cache.get(path);
  if (hit && Date.now() - hit.at < 60_000) return structuredClone(hit.data);
  const forget = () => { changes += 1; cache.clear(); };
  if (method !== "GET" && path !== "/api/taste/match") forget();
  const before = changes;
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
  const data = response.status === 204 ? null : await response.json();
  if (method !== "GET" && path !== "/api/taste/match") forget();
  else if (reusable && before === changes) cache.set(path, { at: Date.now(), data: structuredClone(data) });
  return data;
}

async function showLogin() {
  nav.hidden = true;
  if (sheet.open) sheet.close();
  const button = h("div");
  app.replaceChildren(
    h("section", { className: "login" },
      h("div", { className: "wordmark" },
        h("img", { src: "/logo.svg", alt: "", width: 68, height: 68 }),
        h("p", { className: "brand", ariaLabel: "Biteproof" }, "bite", h("em", { className: "grad" }, "proof")),
        h("span", { className: "tag" }, "free forever")),
      h("h1", {}, "eat it.", h("br"), "snap it.", h("br"), h("span", { className: "grad" }, "prove it.")),
      h("p", { className: "lead" }, "Your daily calorie number, and every bite counted against it using real USDA food data."),
      h("div", { className: "demo", ariaHidden: "true" },
        h("span", { className: "sticker one" }, "🥑"), h("span", { className: "sticker two" }, "🍜"), h("span", { className: "sticker three" }, "🌮"),
        h("div", { className: "card" },
          h("div", { className: "row" }, h("strong", {}, "🍛 Chicken biryani"), h("span", { className: "tag" }, "example")),
          h("div", { className: "total" }, h("b", {}, "520"), h("span", {}, "kcal")),
          h("div", { className: "progress" }, h("i")),
          h("div", { className: "row" }, h("span", { className: "dim" }, "1,310 left today"), h("span", { className: "proof" }, "✓ proof")))),
      h("div", { className: "ticker", ariaHidden: "true" }, h("span", {}, "biryani ✦ ramen ✦ tacos ✦ dosa ✦ sushi ✦ pasta ✦ pho ✦ burgers ✦ ".repeat(2))),
      h("ul", { className: "perks" }, [["🎯", "A daily number made for your body"], ["📸", "Snap a plate or a whole menu"], ["🔍", "Tap any number to see where it came from"]]
        .map(([icon, text]) => h("li", {}, h("span", { className: "face" }, icon), text))),
      button,
      installButton(),
      h("p", { className: "dim" }, "We store your first name, meals and recipes, plus body details if you take the quiz. Delete everything any time. ",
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

async function start(name) {
  userName = name;
  const saved = await api("/api/profile").catch(() => null);
  if (saved && !saved.profile && !localStorage.getItem("quizSkipped")) return quiz();
  await refreshAge(saved?.profile);
  home();
}

function home() {
  nav.hidden = false;
  dayOffset = 0;
  // opened by tapping a reminder
  if (location.search === "?add") return show("add");
  tab = "today";
  markTab();
  showToday().then(() => localStorage.getItem("toured") || tour());
}

// A first-time walk through the app: spotlight one thing at a time.
function tour() {
  const steps = [
    [".hero-card", "Your day", "What you have left today. Every meal you log counts against it."],
    ["nav .plus", "Log food", "Snap your plate or search by name. Save dishes you cook as recipes."],
    [".craving", "Can I have it?", "Name a craving and see how much of it fits."],
    ["nav [data-tab=menu]", "Menu X-Ray", "Eating out? Photograph the menu to see what's in each dish."],
    ["nav [data-tab=passport]", "Taste Passport", "Add dishes you love. Menus mark your likely picks, and trips get suggestions."],
    ["nav [data-tab=progress]", "Your progress", "A calendar of your days. Tap one to see what you ate and print it as a Bite Receipt."],
    [".mebtn", "Make it yours", "Change your goal or theme, and wake Bitey for reminders."],
  ].filter(([selector]) => document.querySelector(selector));
  const hole = h("div", { className: "hole" });
  const card = h("div", { className: "card tourcard", role: "dialog", ariaLabel: "App tour" });
  const overlay = h("div", { className: "tour" }, hole, card);
  const end = () => {
    localStorage.setItem("toured", "1");
    overlay.remove();
    scrollTo(0, 0);
  };
  const go = (n) => {
    const [selector, title, text] = steps[n];
    const target = document.querySelector(selector);
    if (!target) return end(); // the screen changed underneath
    target.scrollIntoView({ block: "center", behavior: "instant" });
    const box = target.getBoundingClientRect();
    Object.assign(hole.style, { left: `${box.left - 6}px`, top: `${box.top - 6}px`, width: `${box.width + 12}px`, height: `${box.height + 12}px` });
    // the card goes on whichever side of the spotlight has room
    const below = box.top + box.height / 2 < innerHeight / 2;
    card.style.top = below ? "auto" : "calc(env(safe-area-inset-top) + 16px)";
    card.style.bottom = below ? "calc(env(safe-area-inset-bottom) + 14px)" : "auto";
    const next = h("button", { className: "cta", onclick: () => (n + 1 < steps.length ? go(n + 1) : end()) }, n + 1 < steps.length ? "Next →" : "Let's go 🎉");
    card.replaceChildren(
      h("div", { className: "row" }, h("span", { className: "dim" }, `${n + 1} of ${steps.length}`), h("button", { className: "dim", onclick: end }, "Skip tour")),
      h("h2", {}, title), h("p", {}, text), next);
    next.focus({ preventScroll: true });
  };
  app.classList.remove("entering"); // measure things where they will stay
  document.body.append(overlay);
  go(0);
}

const GOAL_NAMES = {
  lose_gentle: ["🌱", "Lose weight slowly", "Eat a little less than you burn"],
  lose: ["📉", "Lose weight faster", "Eat noticeably less than you burn"],
  recomp: ["✨", "Get toned", "Lose a little fat and build muscle with strength training"],
  maintain: ["⚖️", "Stay the same weight", "Eat about what you burn"],
  perform: ["⚡", "Energy for sport", "Stay the same weight, with more protein for training"],
  gain: ["💪", "Gain muscle", "Eat a little more than you burn"],
};

// The birthday stays on this phone; only the age in years is sent.
const birthdayKey = () => `birthday:${userName}`;
function ageFrom(birthday) {
  const born = new Date(`${birthday}T00:00:00`);
  const now = new Date();
  const hadBirthday = now.getMonth() > born.getMonth() || (now.getMonth() === born.getMonth() && now.getDate() >= born.getDate());
  return now.getFullYear() - born.getFullYear() - (hadBirthday ? 0 : 1);
}

// after a birthday, the daily number follows without retaking the quiz
async function refreshAge(profile) {
  const birthday = localStorage.getItem(birthdayKey());
  if (!profile || !birthday || ageFrom(birthday) === profile.age) return;
  await api("/api/profile", { method: "PUT", body: { ...profile, age: ageFrom(birthday) } }).catch(() => {});
}

// expected weekly change, in the user's units
function pace(targets) {
  const imperial = (localStorage.getItem("units") || (navigator.language === "en-US" ? "imperial" : "metric")) === "imperial";
  if (Math.abs(targets.weekly_kg) < 0.05) return "weight stays about the same";
  const amount = Math.abs(targets.weekly_kg) * (imperial ? 2.20462 : 1);
  return `about ${amount.toFixed(1)} ${imperial ? "lb" : "kg"} ${targets.weekly_kg < 0 ? "lost" : "gained"} a week`;
}

// One question per screen; the answers make the daily number the app is built around.
function quiz(profile = null) {
  nav.hidden = true;
  let imperial = (localStorage.getItem("units") || (navigator.language === "en-US" ? "imperial" : "metric")) === "imperial";
  const answers = { ...profile };
  let step = 0;

  const skip = () => {
    localStorage.setItem("quizSkipped", "1");
    home();
  };
  const screen = (title, hint, ...content) => {
    const bar = h("i");
    bar.style.width = `${(step / steps.length) * 100}%`;
    app.replaceChildren(h("section", { className: "quiz" },
      h("div", { className: "row" },
        h("button", { className: "pill", ariaLabel: "Back", disabled: step === 0, onclick: () => { step -= 1; steps[step](); } }, "‹"),
        h("div", { className: "progress grow" }, bar),
        h("button", { className: "dim", onclick: skip }, "skip")),
      h("h1", {}, title), h("p", { className: "dim" }, hint), ...content));
    scrollTo(0, 0);
  };
  const next = () => {
    step += 1;
    if (step < steps.length) steps[step]();
    else reveal();
  };
  const pickOne = (key, title, hint, options) => () => screen(title, hint,
    h("div", { className: "choices" }, options.map(([value, icon, label, detail]) =>
      h("button", { className: answers[key] === value ? "choice on" : "choice", onclick: () => { answers[key] = value; next(); } },
        h("span", { className: "face" }, icon), h("span", {}, h("strong", {}, label), h("small", {}, detail))))));

  const bigNumber = (value, min, max, label) => h("label", { className: "bignum" },
    h("input", { type: "number", inputMode: "decimal", step: "any", min, max, required: true, value: value ?? "" }),
    h("span", {}, label));
  const askNumbers = (title, hint, fields, save, extra = []) => {
    const form = h("form", {}, ...extra, h("div", { className: "pair" }, fields), h("button", { className: "cta", type: "submit" }, "Next →"));
    form.onsubmit = (event) => {
      event.preventDefault();
      save(...fields.map((f) => Number(f.querySelector("input").value)));
    };
    screen(title, hint, form);
    fields[0].querySelector("input").focus();
  };
  const units = (redraw) => h("div", { className: "chips" }, ["imperial", "metric"].map((unit) =>
    h("button", { type: "button", className: (unit === "imperial") === imperial ? "pill on" : "pill",
      onclick: () => { imperial = unit === "imperial"; localStorage.setItem("units", unit); redraw(); } },
      unit === "imperial" ? "ft / lb" : "cm / kg")));

  const notForYou = (message) => screen("All good 💛", message,
    h("button", { className: "cta", onclick: skip }, "Continue without a target"));

  const askBirthday = () => {
    const input = h("input", { type: "date", required: true, min: "1920-01-01", max: new Date().toISOString().slice(0, 10), value: localStorage.getItem(birthdayKey()) || "", ariaLabel: "Date of birth" });
    const form = h("form", {}, h("label", { className: "bignum birthday" }, input, h("span", {}, "date of birth")),
      h("button", { className: "cta", type: "submit" }, "Next →"));
    form.onsubmit = (event) => {
      event.preventDefault();
      const age = ageFrom(input.value);
      if (age < 18) return notForYou("Calorie targets here are for adults. Growing bodies need a doctor's advice, but you can still log food.");
      if (age > 100) return toast("Check the year");
      localStorage.setItem(birthdayKey(), input.value);
      answers.age = age;
      next();
    };
    screen(`Hey ${userName}, when's your birthday?`, "Your age changes how much energy you use. The date stays on this phone.", form);
  };

  const askHeight = () => {
    const inches = answers.height_cm ? Math.round(answers.height_cm / 2.54) : null;
    const fields = imperial
      ? [bigNumber(inches && Math.floor(inches / 12), 3, 7, "feet"), bigNumber(inches === null ? null : inches % 12, 0, 11, "inches")]
      : [bigNumber(answers.height_cm && Math.round(answers.height_cm), 120, 230, "cm")];
    askNumbers("How tall are you?", "📏 A rough number is fine.", fields, (a, b) => {
      answers.height_cm = imperial ? (a * 12 + b) * 2.54 : a;
      next();
    }, [units(askHeight)]);
  };

  const askWeight = () => askNumbers("And your weight?", "Only you can see this.",
    [bigNumber(answers.weight_kg && Math.round(answers.weight_kg * (imperial ? 2.20462 : 1)),
      imperial ? 78 : 35, imperial ? 660 : 300, imperial ? "lb" : "kg")],
    (weight) => {
      answers.weight_kg = imperial ? weight / 2.20462 : weight;
      next();
    }, [units(askWeight)]);

  async function askGoal() {
    const { sex, age, height_cm, weight_kg, activity } = answers;
    const at = step;
    let options;
    try {
      options = await api("/api/profile/preview", { method: "POST", body: { sex, age, height_cm, weight_kg, activity, goal: "maintain" } });
    } catch {
      step = 0;
      return steps[0]();
    }
    if (step !== at) return;
    pickOne("goal", "What's your goal?", "Each shows your daily calories and what to expect.",
      Object.entries(GOAL_NAMES).map(([key, [icon, label, detail]]) =>
        [key, icon, label, [detail, h("em", {}, `${options[key].kcal} kcal a day · ${pace(options[key])}`)]]))();
  }

  const steps = [
    pickOne("sex", "Which body formula?", "The energy equation differs by sex.", [
      ["female", "♀️", "Female", "Uses the female equation"],
      ["male", "♂️", "Male", "Uses the male equation"],
      ["pregnant", "🤰", "Pregnant or breastfeeding", "Needs differ a lot"]]),
    askBirthday, askHeight, askWeight,
    pickOne("activity", "How much do you move?", "Count your job and your workouts.", [
      ["sedentary", "🛋️", "Mostly sitting", "Little exercise"],
      ["light", "🚶", "Lightly active", "Exercise 1–3 days a week"],
      ["moderate", "🏃", "Pretty active", "Exercise 3–5 days a week"],
      ["active", "🔥", "Very active", "Exercise 6–7 days a week"],
      ["athlete", "🏗️", "Extremely active", "Physical job plus training, or two-a-days"]]),
    askGoal,
  ];
  // the pregnancy answer ends the quiz instead of producing a number
  const sexStep = steps[0];
  steps[0] = () => {
    sexStep();
    app.querySelector(".choice:last-child").onclick = () => notForYou("Please ask your doctor or midwife for your target. You can still log everything you eat.");
  };

  async function reveal() {
    const { goal: aim, sex, age, height_cm, weight_kg, activity } = answers;
    let result;
    try {
      result = await api("/api/profile", { method: "PUT", body: { goal: aim, sex, age, height_cm, weight_kg, activity } });
    } catch {
      step = 0;
      return steps[0]();
    }
    const { targets } = result;
    const number = h("b");
    screen("Your daily number ✨", "Everything you log now counts against this.",
      h("div", { className: "hero-card reveal" },
        h("div", { className: "total" }, number), h("p", {}, "kcal a day"),
        h("p", {}, `💪 ${targets.protein_g} g protein · ⚡ ${targets.carbs_g} g carbs · 🥑 ${targets.fat_g} g fat`)),
      h("div", { className: "card facts" },
        [["At complete rest you burn", `${targets.resting_kcal} kcal`], ["With your activity", `${targets.maintenance_kcal} kcal`], ["Your pace", pace(targets)]]
          .map(([label, value]) => h("div", { className: "row" }, h("span", { className: "dim" }, label), h("strong", {}, value)))),
      h("p", { className: "dim note" }, `${targets.note} An estimate for healthy adults, not medical advice. If you have a health condition or a history of disordered eating, talk to a professional first.`),
      h("button", { className: "cta", onclick: () => { localStorage.removeItem("quizSkipped"); home(); celebrate(); } }, "Let's eat 🍽️"));
    countUp(number, targets.kcal);
  }

  steps[0]();
}

function celebrate() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const bits = ["✨", "🍓", "🥑", "🍕", "💖", "⭐"];
  for (let n = 0; n < 18; n += 1) {
    const bit = h("span", { className: "confetti", ariaHidden: "true" }, bits[n % bits.length]);
    bit.style.left = `${Math.random() * 100}vw`;
    bit.style.animationDelay = `${Math.random() * 0.25}s`;
    document.body.append(bit);
    setTimeout(() => bit.remove(), 1700);
  }
}

// A new screen fades up gently once its content arrives.
let shownTab = null;
let entering = false;
new MutationObserver(() => {
  if (!entering) return;
  app.classList.remove("entering");
  void app.offsetWidth; // restarts the animation
  app.classList.add("entering");
  entering = false;
}).observe(app, { childList: true });

function markTab() {
  if (shownTab && tab !== shownTab) entering = true;
  shownTab = tab;
  for (const b of nav.children) b.toggleAttribute("aria-current", b.dataset.tab === tab);
}

function show(next) {
  tab = next;
  markTab();
  scrollTo(0, 0); // otherwise the new screen opens wherever the last one was scrolled to
  ({ today: showToday, add: showAdd, menu: showMenu, progress: showProgress, passport: showPassport, me: showMe })[tab]();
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
  const [week, { targets, profile }] = await Promise.all([
    api(`/api/meals?start=${weekStart.toISOString()}&end=${end.toISOString()}`),
    api("/api/profile").catch(() => ({ targets: null }))]);
  if (tab !== "today") return;
  const meals = week.filter((m) => new Date(m.eaten_at) >= start);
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
  const eaten = Math.round(total("kcal"));
  const left = targets ? targets.kcal - eaten : 0;
  let middle = [h("div", { className: "total" }, number, h("span", {}, "kcal eaten")), split];
  if (targets) {
    const ring = h("div", { className: "ring" }, h("div", {}, number, h("span", {}, left >= 0 ? "kcal left" : "kcal past goal")));
    ring.style.setProperty("--done", `${Math.min(eaten / targets.kcal, 1) * 100}%`);
    middle = [ring, h("div", { className: "row" }, h("span", {}, `🍽️ ${eaten} eaten`), h("span", {}, `🎯 ${targets.kcal} goal`)),
      h("div", { className: "row" }, h("span", {}, `🥦 ${Math.round(total("fiber_g"))} of ${targets.fiber_g} g fibre`))];
  }
  const hero = h("section", { className: "hero-card" },
    h("div", { className: "row" }, h("span", {}, targets ? "your day" : "you've eaten"),
      h("span", { className: "streak" }, streak ? `🔥 ${streak >= 7 ? "7+" : streak}-day streak` : "start a streak 🔥")),
    middle,
    h("p", {}, items.length ? "Every number comes from USDA data." : "Empty plate. Let's fix that 👇"));

  app.replaceChildren(
    h("header", { className: "row" },
      h("div", {}, h("div", { className: "dim" }, `${hello} ${userName} ${wave}`), h("h1", {}, title),
        h("div", { className: "date" }, start.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" }))),
      h("div", {},
        h("button", { className: "pill", ariaLabel: "Previous day", onclick: () => move(-1) }, "‹"), " ",
        h("button", { className: "pill", ariaLabel: "Next day", disabled: dayOffset === 0, onclick: () => move(1) }, "›"), " ",
        h("button", { className: "mebtn", ariaLabel: "Me: your goal, reminders and settings", onclick: () => show("me") },
          { female: "👩", male: "👨" }[profile?.sex] || "🧑"))),
    hero,
    targets ? "" : h("button", { className: "card setup", onclick: () => quiz() }, "🎯 Take the 30-second quiz to get your daily number →"),
    snapButton(),
    h("button", { className: "banner craving", onclick: showCraving },
      h("span", { className: "big" }, "🤤"),
      h("span", {}, h("strong", {}, "Can I have it?"), h("div", {}, "Name a craving, see how much fits today"))),
    h("div", { className: "macros" }, [["protein_g", "💪"], ["carbs_g", "⚡"], ["fat_g", "🥑"]].map(([key, icon]) =>
      h("div", { className: `tile ${key}` }, h("span", {}, icon), h("b", {}, `${Math.round(total(key))}g`),
        h("small", {}, targets ? `of ${targets[key]}g ${LABELS[key].toLowerCase()}` : LABELS[key])))),
    h("h2", {}, "Quick add"),
    quickAdd(),
    h("button", { className: "banner", onclick: () => show("menu") },
      h("span", { className: "big" }, "📸"),
      h("span", {}, h("strong", {}, "Eating out?"), h("div", {}, "Scan the menu, see what's in every dish"))),
    installButton() || "",
    h("h2", {}, "Your meals"),
    meals.length ? h("button", { className: "pill receiptbtn", onclick: () => showReceipt(meals, start, targets) }, "🧾 Print my Bite Receipt") : "",
    ...(meals.length ? meals.map((meal) => mealCard(meal))
      : [h("div", { className: "card dim" }, "Nothing here yet. Tap ＋ and feed the tracker 🍜")]),
  );
  countUp(number, targets ? Math.abs(left) : eaten);
}

// The month at a glance, with the chosen day's meals underneath.
async function showProgress(selected) {
  if (!selected) {
    selected = new Date();
    selected.setHours(0, 0, 0, 0);
  }
  const { targets } = await api("/api/profile").catch(() => ({ targets: null }));
  if (tab !== "progress") return;
  const day = h("div");
  const open = async (date) => {
    selected = date;
    const end = new Date(date);
    end.setDate(end.getDate() + 1);
    const meals = await api(`/api/meals?start=${date.toISOString()}&end=${end.toISOString()}`);
    if (date !== selected) return; // another day was tapped meanwhile
    const total = Math.round(meals.flatMap((m) => m.items).reduce((s, i) => s + i.kcal, 0));
    day.replaceChildren(
      h("h2", {}, date.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })),
      h("p", { className: "dim note" }, meals.length
        ? `${total} kcal${targets ? ` of your ${targets.kcal} goal` : ""}` : "Nothing logged on this day."),
      ...meals.map((meal) => mealCard(meal, () => showProgress(date))));
  };
  const pick = (date) => open(date).then(() => day.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  const insights = h("div");
  app.replaceChildren(h("h1", {}, "Your ", h("span", { className: "grad" }, "progress")), calendar(selected, targets, pick), insights, day);
  weekReport(insights, targets);
  await open(selected);
}

// The last 7 full days (today is still being eaten) and the one thing worth changing.
async function weekReport(box, targets) {
  const end = new Date();
  end.setHours(0, 0, 0, 0);
  const back = (days) => { const date = new Date(end); date.setDate(date.getDate() - days); return date; };
  const meals = await api(`/api/meals?start=${back(14).toISOString()}&end=${end.toISOString()}`).catch(() => null);
  if (!meals) return;
  const kcalOf = (meal) => meal.items.reduce((s, i) => s + i.kcal, 0);
  const week = (first) => [...Array(7)].map((_, n) => {
    const date = back(first - n);
    const eaten = meals.filter((m) => new Date(m.eaten_at).toDateString() === date.toDateString());
    const items = eaten.flatMap((m) => m.items);
    return { date, meals: eaten, kcal: items.reduce((s, i) => s + i.kcal, 0), protein: items.reduce((s, i) => s + i.protein_g, 0) };
  });
  const days = week(7);
  const logged = days.filter((d) => d.meals.length);
  if (!logged.length) {
    return box.replaceChildren(h("section", { className: "card report" }, h("h2", {}, "How it's going"),
      h("p", { className: "dim" }, "Log a few days and your week shows up here.")));
  }
  const mean = (list, key) => list.reduce((s, d) => s + d[key], 0) / list.length;
  const kcal = Math.round(mean(logged, "kcal"));
  const protein = Math.round(mean(logged, "protein"));
  const before = week(14).filter((d) => d.meals.length);
  const change = before.length ? kcal - Math.round(mean(before, "kcal")) : null;
  const gap = targets ? kcal - targets.kcal : 0;
  const [verdict, mood] = logged.length < 4 ? ["Too early to tell", ""]
    : !targets ? ["Your week so far", ""]
    : gap > targets.kcal * 0.07 ? ["Running above your goal", "above"]
    : gap < -targets.kcal * 0.15 ? ["Well under your goal", "above"]
    : ["On track", "within"];
  const biggest = logged.flatMap((d) => d.meals).reduce((a, b) => (kcalOf(b) > kcalOf(a) ? b : a));
  const biggestName = biggest.name || biggest.items[0].name;
  const tip = logged.length < 4 ? "Log at least 4 days a week, every meal, so these numbers mean something."
    : !targets ? "Take the quiz under Me to compare your week with a daily goal."
    : mood === "above" && gap > 0 ? `Your biggest meal was ${biggestName} (${Math.round(kcalOf(biggest))} kcal). A smaller portion of it is the easiest place to start.`
    : mood === "above" ? "Check that every meal got logged. If it did, add a proper meal or snack: eating far below your number isn't the aim."
    : protein < targets.protein_g * 0.8 ? "Calories look good. Protein is low, so try eggs, yogurt, chicken, paneer or beans."
    : "Calories and protein look good. Keep doing what you're doing.";
  const top = Math.max(targets?.kcal || 0, ...days.map((d) => d.kcal));
  const bars = h("div", { className: "bars", role: "img",
    ariaLabel: days.map((d) => `${d.date.toDateString()}: ${d.meals.length ? `${Math.round(d.kcal)} kcal` : "not logged"}`).join(", ") },
  days.map((d) => {
    const bar = h("i", { className: !d.meals.length ? "" : targets && d.kcal > targets.kcal * 1.05 ? "above" : "within" });
    bar.style.height = `${Math.max(4, (d.kcal / top) * 60)}px`;
    return h("span", {}, bar, h("small", {}, d.date.toLocaleDateString(undefined, { weekday: "narrow" })));
  }));
  const stat = (value, label) => h("div", {}, h("b", {}, value), h("small", {}, label));
  box.replaceChildren(h("section", { className: "card report" },
    h("h2", {}, "How it's going"),
    h("p", { className: "dim" }, "Your last 7 days, not counting today"),
    h("p", {}, h("strong", { className: `verdict ${mood}` }, verdict)),
    bars,
    h("div", { className: "stats" },
      stat(String(kcal), targets ? `kcal · goal ${targets.kcal}` : "kcal a day"),
      stat(`${protein}g`, targets ? `protein · goal ${targets.protein_g}g` : "protein a day"),
      stat(`${logged.length}/7`, "days logged")),
    change === null || Math.abs(change) < 50 ? "" : h("p", { className: "dim" }, `${change > 0 ? "▲" : "▼"} ${Math.abs(change)} kcal a day ${change > 0 ? "more" : "less"} than the week before`),
    h("p", {}, `👉 ${tip}`)));
}

// A month of days, each with what was eaten.
function calendar(selected, targets, pick) {
  const box = h("div", { className: "card cal" });
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  let month = new Date(selected.getFullYear(), selected.getMonth(), 1);

  const draw = async () => {
    const next = new Date(month.getFullYear(), month.getMonth() + 1, 1);
    const shown = month;
    const meals = await api(`/api/meals?start=${month.toISOString()}&end=${next.toISOString()}`).catch(() => []);
    if (shown !== month) return; // the user has already moved on
    const eaten = new Map();
    for (const meal of meals) {
      const key = new Date(meal.eaten_at).getDate();
      eaten.set(key, (eaten.get(key) || 0) + meal.items.reduce((sum, i) => sum + i.kcal, 0));
    }
    const length = new Date(next - 1).getDate();
    const cells = [...Array((month.getDay() + 6) % 7)].map(() => h("span")); // weeks start on Monday
    for (let n = 1; n <= length; n += 1) {
      const day = new Date(month.getFullYear(), month.getMonth(), n);
      const kcal = Math.round(eaten.get(n) || 0);
      const state = !kcal ? "" : !targets ? "logged" : kcal <= targets.kcal * 1.05 ? "within" : "above";
      const cell = h("button", { className: `day ${state}`, disabled: day > today,
        ariaLabel: `${day.toDateString()}${kcal ? `, ${kcal} kcal` : ", nothing logged"}`,
        onclick: () => {
          selected = day;
          box.querySelector(".picked")?.classList.remove("picked");
          cell.classList.add("picked");
          pick(day);
        } },
        h("b", {}, String(n)), h("small", {}, kcal ? String(kcal) : ""));
      if (day.getTime() === selected.getTime()) cell.classList.add("picked");
      cells.push(cell);
    }
    const move = (step) => { month = new Date(month.getFullYear(), month.getMonth() + step, 1); draw(); };
    const logged = [...eaten.values()];
    box.replaceChildren(
      h("div", { className: "row" },
        h("button", { className: "pill", ariaLabel: "Previous month", onclick: () => move(-1) }, "‹"),
        h("strong", {}, month.toLocaleDateString(undefined, { month: "long", year: "numeric" })),
        h("button", { className: "pill", ariaLabel: "Next month", disabled: next > today, onclick: () => move(1) }, "›")),
      h("div", { className: "grid" }, ["M", "T", "W", "T", "F", "S", "S"].map((d) => h("span", { className: "dim" }, d)), cells),
      h("p", { className: "dim" }, logged.length
        ? `${logged.length} day${logged.length > 1 ? "s" : ""} logged · ${Math.round(logged.reduce((a, b) => a + b, 0) / logged.length)} kcal on an average logged day`
        : "Nothing logged this month yet."),
      targets && logged.length ? h("p", { className: "dim legend" }, h("i", { className: "within" }), "within goal", h("i", { className: "above" }), "above goal") : "");
  };
  draw();
  return box;
}

// phone photos are large; shrink before uploading
async function shrink(file, longest = 1600) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, longest / Math.max(bitmap.width, bitmap.height));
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
      const [data, ...more] = await Promise.all(files.map((file) => shrink(file)));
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
  const yours = new Map(); // dish -> why it is a likely favourite

  const card = (dish, best) => h("article", { className: best ? "card meal best" : "card meal" },
    yours.has(dish) && h("p", { className: "yourpick" }, `💚 Your pick · ${yours.get(dish).traits.join(", ")}, like your ${yours.get(dish).like}`),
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
        advice.replaceChildren(h("button", { className: "card setup", onclick: () => quiz() }, "Take the quiz to get a suggestion →"));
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
  const described = scan.dishes.map((d) => [d.name, d.description, ...d.items.map((i) => i.name), ...d.missing].join("; "));
  api("/api/taste/match", { method: "POST", body: { dishes: described } }).then((why) => {
    why.forEach((reason, n) => reason && yours.set(scan.dishes[n], reason));
    draw();
  }).catch(() => {});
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
    await api("/api/meals", { method: "POST", body: { items, source: "menu", name: dish.name.slice(0, 80) } });
  } catch {
    button.disabled = false;
    return;
  }
  toast("Logged ✅");
  celebrate();
}

function snapButton(label = "📸 Snap my plate") {
  const input = h("input", { type: "file", accept: "image/*", hidden: true });
  input.onchange = () => input.files[0] && scanPlate(input.files[0]);
  return h("div", {}, input,
    h("button", { className: "cta snap", onclick: () => input.click() }, label));
}

async function scanPlate(file) {
  tab = "add";
  markTab();
  const status = h("p", {}, "Looking at your plate…");
  const screen = h("div", {}, h("div", { className: "card scanning" }, h("span", { className: "big" }, "🍽️"),
    status, h("p", { className: "dim" }, "Usually about 10 seconds")));
  setTimeout(() => (status.textContent = "Matching each food to USDA data…"), 4000);
  setTimeout(() => (status.textContent = "Adding it all up…"), 9000);
  app.replaceChildren(h("h1", {}, "Your ", h("span", { className: "grad" }, "plate")), screen);
  let plateScan;
  try {
    plateScan = await api("/api/plate", { method: "POST", body: { mime_type: "image/jpeg", data: await shrink(file, 1024) } });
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
  const budget = budgetLine();
  const sum = (key, field = "grams") => items.reduce((s, i) => s + (i.per_100g[key] * (i.edited ? i.grams : i[field])) / 100, 0);
  const update = () => {
    total.replaceChildren(h("span", {}, dish.name),
      h("div", { className: "total" }, h("b", {}, String(Math.round(sum("kcal")))), h("span", {}, "kcal")),
      h("p", {}, `likely ${Math.round(sum("kcal", "grams_low"))}–${Math.round(sum("kcal", "grams_high"))} kcal · ${Math.round(sum("protein_g"))} g protein`));
    log.disabled = !items.some((i) => i.grams > 0);
    budget.show(sum("kcal"));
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
      await api("/api/meals", { method: "POST", body: { items: body, source: "photo", name: dish.name.slice(0, 80) } });
    } catch {
      log.disabled = false;
      return;
    }
    dayOffset = 0;
    toast("Logged ✅");
    show("today");
    celebrate();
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
    budget, log);
  draw();
  update();
}

// for meals saved without a name: the biggest ingredients, in short
function mealTitle(items) {
  const names = [...new Set([...items].sort((a, b) => b.kcal - a.kcal).map((i) => i.name.split(",")[0]))];
  return names.slice(0, 2).join(" + ") + (names.length > 2 ? ` + ${names.length - 2} more` : "");
}

function mealCard(meal, changed = showToday) {
  const remove = async () => {
    if (!confirm("Delete this meal?")) return;
    await api(`/api/meals/${meal.meal_id}`, { method: "DELETE" });
    changed();
  };
  const sum = (key) => Math.round(meal.items.reduce((s, i) => s + i[key], 0));
  const title = meal.name || mealTitle(meal.items);
  const time = new Date(meal.eaten_at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return h("article", { className: "card meal" },
    h("details", {},
      h("summary", {}, h("div", { className: "row" },
        h("span", { className: "face" }, emojiFor(title)),
        h("span", { className: "grow" }, h("strong", {}, title), h("div", { className: "dim" }, `${time} · ${sum("protein_g")} g protein`)),
        h("span", { className: "kcal" }, `${sum("kcal")} kcal`))),
      h("ul", {}, meal.items.map((i) =>
        h("li", {},
          h("div", { className: "row" }, h("span", {}, i.name), h("span", { className: "kcal" }, `${Math.round(i.kcal)}`)),
          h("div", { className: "dim" }, `${i.unit === "g" ? "" : `${i.amount} × ${friendly(i.unit)} · `}${Math.round(i.grams)} g `, proofButton(i.food_id, i.grams), " ",
            i.confidence !== "high" && h("span", { className: "tag" }, `${Math.round(i.grams_low)}–${Math.round(i.grams_high)} g`))))),
      thumbs(meal, title),
      h("button", { className: "dim", onclick: remove }, "🗑️ Delete meal")));
}

// "after this you'll have N left", filled in once today's numbers arrive
function budgetLine(kcal) {
  const line = h("p", { className: "budget" });
  line.show = (value) => {
    leftToday().then((left) => {
      if (!left) return;
      const after = left.kcal - Math.round(value);
      const share = left.kcal > 0 ? Math.floor((left.kcal / value) * 100) : 0;
      line.textContent = after >= 0 ? `🎯 After this: ${after} kcal left today`
        : `🎯 This is ${-after} kcal past today's goal${share >= 5 ? `. About ${share}% of it fits` : ""}`;
    }).catch(() => {});
  };
  if (kcal !== undefined) line.show(kcal);
  return line;
}

// "Can I have it?": name a craving, see how much of it fits in what's left today
function showCraving() {
  tab = "craving";
  markTab();
  const results = h("div");
  const answer = h("div");
  const input = h("input", { className: "search", type: "search", placeholder: "pizza, ice cream, samosa… 🤤", ariaLabel: "What are you craving?", maxLength: 100 });
  let timer;
  input.oninput = () => {
    clearTimeout(timer);
    answer.replaceChildren();
    timer = setTimeout(async () => {
      const query = input.value.trim();
      const foods = query ? await api(`/api/foods?q=${encodeURIComponent(query)}`) : [];
      if (query !== input.value.trim()) return;
      results.replaceChildren(...foods.slice(0, 8).map((food) =>
        h("button", { className: "card food", onclick: () => { results.replaceChildren(); verdict(answer, food); } },
          h("span", { className: "face" }, emojiFor(food.name)), h("span", { className: "grow" }, food.name))));
      if (query && !foods.length) results.replaceChildren(h("p", { className: "dim" }, "No match. Try a simpler word."));
    }, 250);
  };
  app.replaceChildren(h("h1", {}, "Can I ", h("span", { className: "grad" }, "have it?")),
    h("p", { className: "dim" }, "Search the craving, or snap it while it's in front of you."),
    input, snapButton("📸 Snap the craving"), answer, results);
  input.focus();
}

async function verdict(box, food) {
  const [portions, left] = await Promise.all([api(`/api/foods/${food.food_id}/portions`), leftToday()]);
  if (!box.isConnected) return;
  if (!left) {
    return box.replaceChildren(h("button", { className: "card setup", onclick: () => quiz() }, "Take the quiz first, so I know your budget →"));
  }
  // slices and pieces first: they are how people think about a craving
  const natural = (p) => (/slice|piece|scoop|cookie|bar/i.test(p.label) ? 0 : 1);
  const sizes = portions.filter((p) => p.unit !== "g").sort((a, b) => natural(a) - natural(b));
  if (!sizes.length) sizes.push({ unit: "g", label: "100 grams", grams: 100, step: 100 });
  let size = sizes[0];
  const card = h("div", { className: "hero-card verdict" });
  const amountOf = (count) => (size.unit === "g" ? count * 100 : count);
  const draw = () => {
    const each = (food.kcal * size.grams) / 100;
    // rounded down to a half, so the answer never overshoots the budget
    const fits = each ? Math.floor((Math.max(left.kcal, 0) / each) * 2) / 2 : 10;
    const unit = friendly(size.label);
    const [headline, detail] = left.kcal <= 0
      ? ["Today's budget is used", `Still hungry? Eat. One ${unit} is ${Math.round(each)} kcal.`]
      : fits >= 1
        ? ["Yes! 🎉", `${fits >= 10 ? "10 or more" : fits} × ${unit} fits in your ${left.kcal} kcal left.`]
        : fits > 0
          ? ["A half fits 🤏", `Half of ${unit} fits in your ${left.kcal} kcal left.`]
          : ["A few bites 🤏", `About ${Math.floor((left.kcal / each) * size.grams)} g fits in your ${left.kcal} kcal left.`];
    const have = async (count) => {
      await api("/api/meals", { method: "POST", body: { items: [{ food_id: food.food_id, amount: amountOf(count), unit: size.unit }], name: food.name.slice(0, 80) } });
      dayOffset = 0;
      toast("Logged ✅");
      show("today");
      celebrate();
    };
    card.replaceChildren(
      h("p", {}, food.name), h("h2", {}, headline), h("p", {}, detail),
      h("p", {}, `${unit} · ${Math.round(size.grams)} g · ${Math.round(each)} kcal`),
      h("div", { className: "row" },
        h("button", { className: "pill", onclick: () => have(0.5) }, "Log half"),
        h("button", { className: "pill", onclick: () => have(1) }, "Log one")));
  };
  const chips = sizes.length > 1 ? h("div", { className: "chips" }, sizes.map((option) => {
    const chip = h("button", { className: option === size ? "pill on" : "pill" }, friendly(option.label));
    chip.onclick = () => {
      size = option;
      for (const other of chips.children) other.classList.toggle("on", other === chip);
      draw();
    };
    return chip;
  })) : "";
  draw();
  box.replaceChildren(card, chips, h("p", { className: "note" }, proofButton(food.food_id, size.grams)));
  box.querySelector(".proof").onclick = () => showProof(food.food_id, size.grams);
}

// The day as a shop receipt, drawn as an image so it can be shared.
// It carries a first name (optional), meals and the day's budget: no weight or body details.
async function drawReceipt(meals, day, targets, owner) {
  const ordered = [...meals].reverse();
  const sum = (items) => Math.round(items.reduce((s, i) => s + i.kcal, 0));
  const total = sum(ordered.flatMap((m) => m.items));
  const width = 720;
  const height = 640 + ordered.length * 92 + (targets ? 100 : 0);
  const canvas = h("canvas", { width, height });
  const c = canvas.getContext("2d");
  await document.fonts.load('italic 72px "Instrument Serif"').catch(() => {});
  c.fillStyle = "#fffdf6";
  c.fillRect(0, 0, width, height);
  // torn edges
  c.fillStyle = "#14121f";
  for (let x = 0; x <= width; x += 36) {
    for (const [y, tip] of [[0, 18], [height, height - 18]]) {
      c.beginPath();
      c.moveTo(x - 18, y);
      c.lineTo(x, tip);
      c.lineTo(x + 18, y);
      c.fill();
    }
  }
  const text = (value, x, y, size = 28, align = "left", weight = "") => {
    c.font = `${weight} ${size}px ui-monospace, "SF Mono", Menlo, Consolas, monospace`;
    c.textAlign = align;
    c.fillStyle = "#14121f";
    c.fillText(value, x, y);
  };
  const rule = (y) => text("-".repeat(40), width / 2, y, 26, "center");
  c.font = 'italic 76px "Instrument Serif", Georgia, serif';
  c.textAlign = "center";
  c.fillStyle = "#14121f";
  c.fillText("biteproof", width / 2, 115);
  text(day.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" }).toUpperCase(), width / 2, 165, 24, "center");
  if (owner) text(`SERVED TO: ${owner.toUpperCase().slice(0, 28)}`, width / 2, 207, 28, "center", "bold");
  const printed = new Date().toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
  text(`printed ${printed}`, width / 2, owner ? 243 : 207, 20, "center");
  rule(290);
  let y = 345;
  for (const meal of ordered) {
    let title = (meal.name || mealTitle(meal.items)).toUpperCase();
    c.font = "bold 28px ui-monospace, Menlo, Consolas, monospace";
    while (c.measureText(title).width > 470 && title.length > 4) title = `${title.slice(0, -2)}…`;
    text(title, 50, y, 28, "left", "bold");
    text(String(sum(meal.items)), width - 50, y, 28, "right", "bold");
    const ids = meal.items.slice(0, 4).map((i) => `#${i.food_id}`).join(" ");
    text(`usda ${ids}${meal.items.length > 4 ? " …" : ""}`, 50, y + 34, 20);
    y += 92;
  }
  rule(y);
  const line = (label, value, size) => {
    y += 52;
    text(label, 50, y, size, "left", "bold");
    text(value, width - 50, y, size, "right", "bold");
  };
  line("TOTAL KCAL", String(total), 36);
  if (targets) {
    line("BUDGET", String(targets.kcal), 28);
    line(total <= targets.kcal ? "CHANGE DUE" : "EXTRA", String(Math.abs(targets.kcal - total)), 28);
  }
  y += 70;
  text("every item traced to USDA ✓", width / 2, y, 24, "center");
  y += 35;
  c.fillStyle = "#14121f";
  for (let x = 160, n = 0; x < width - 160; n += 1) {
    const bar = 3 + ((total + n * 7) % 3) * 3;
    c.fillRect(x, y, bar, 70);
    x += bar + 5;
  }
  text("biteproof.onrender.com", width / 2, y + 115, 22, "center");
  return canvas;
}

async function showReceipt(meals, day, targets) {
  const image = h("img", { className: "receipt", alt: "Your meals for the day as a receipt" });
  const action = h("div");
  const named = h("input", { type: "checkbox", checked: localStorage.getItem("receiptName") !== "off" });
  let url;
  const draw = async () => {
    const canvas = await drawReceipt(meals, day, targets, named.checked ? userName : "");
    const blob = await new Promise((done) => canvas.toBlob(done, "image/png"));
    const file = new File([blob], "bite-receipt.png", { type: "image/png" });
    URL.revokeObjectURL(url);
    url = URL.createObjectURL(blob);
    image.src = url;
    // the image is ready before the tap, as iPhones require for sharing
    action.replaceChildren(navigator.canShare?.({ files: [file] })
      ? h("button", { className: "cta", onclick: () => navigator.share({ files: [file] }).catch(() => {}) }, "Share it ↗")
      : h("a", { className: "cta linkcta", href: url, download: file.name }, "Save image ⬇"));
  };
  named.onchange = () => {
    localStorage.setItem("receiptName", named.checked ? "on" : "off");
    draw();
  };
  await draw();
  sheet.replaceChildren(
    h("div", { className: "row" }, h("h2", {}, "Bite Receipt"), h("button", { ariaLabel: "Close", onclick: () => sheet.close() }, "✕")),
    h("label", { className: "namecheck" }, named, " Show my name"), image, action);
  sheet.onclose = () => { URL.revokeObjectURL(url); sheet.onclose = null; };
  sheet.showModal();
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
  const name = h("input", { className: "search", maxLength: 80, placeholder: "name this meal (optional)", ariaLabel: "Meal name" });
  const kcal = plate.reduce((s, i) => s + i.kcal, 0);
  const log = async (event) => {
    event.target.disabled = true;
    const items = plate.map(({ food_id, amount, unit, match_score }) => ({ food_id, amount, unit, match_score }));
    try {
      await api("/api/meals", { method: "POST", body: { items, name: name.value.trim() || null } });
    } catch {
      event.target.disabled = false;
      return;
    }
    plate = [];
    dayOffset = 0;
    toast("Logged ✅");
    show("today");
    celebrate();
  };
  tray.replaceChildren(
    h("div", { className: "card meal" },
      h("strong", {}, "On your plate"),
      h("ul", {}, plate.map((item, index) =>
        h("li", { className: "row" }, h("span", {}, `${item.amount} × ${friendly(item.label)} · ${item.name}`),
          h("button", { ariaLabel: `Remove ${item.name}`, onclick: () => { plate.splice(index, 1); drawTray(tray); } }, "✕")))),
      budgetLine(kcal), name,
      h("button", { className: "cta", onclick: log }, `Log it · ${Math.round(kcal)} kcal`),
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

function targetCard() {
  const box = h("div", { className: "card" }, "Loading…");
  const draw = ({ profile, targets }) => {
    if (!targets) {
      return box.replaceChildren(h("p", {}, "No daily number yet."), h("button", { className: "cta", onclick: () => quiz() }, "🎯 Take the quiz"));
    }
    box.replaceChildren(
      h("div", { className: "total" }, h("b", {}, String(targets.kcal)), h("span", {}, "kcal a day")),
      h("p", {}, `💪 ${targets.protein_g} g protein · ⚡ ${targets.carbs_g} g carbs · 🥑 ${targets.fat_g} g fat · 🥦 ${targets.fiber_g} g fibre`),
      h("p", {}, h("strong", {}, GOAL_NAMES[profile.goal].slice(0, 2).join(" "))),
      h("p", { className: "dim" }, `${pace(targets)}. Staying the same weight takes about ${targets.maintenance_kcal} kcal. ${targets.note}`),
      h("p", { className: "dim" }, "An estimate for healthy adults, not medical advice."),
      h("button", { className: "cta", onclick: () => quiz(profile) }, "Retake the quiz"),
      h("p", {}, h("button", { className: "dim", onclick: async () => {
        await api("/api/profile", { method: "DELETE" });
        draw({ profile: null, targets: null });
      } }, "Delete my body details")));
  };
  api("/api/profile").then(draw).catch(() => (box.textContent = "Couldn't load your target."));
  return box;
}

// Bitey, the little creature that sends the reminders
const bitey = () => h("div", { className: "bitey", ariaHidden: "true" }, h("i"), h("i"), h("b"));
const DEFAULT_TIMES = { breakfast: "09:00", lunch: "13:00", dinner: "20:00" };
const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const keyBytes = (text) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function dropPushSubscription() {
  if (!pushSupported()) return;
  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  await subscription?.unsubscribe();
}

function reminderCard() {
  const box = h("div", { className: "card bitecard" }, "Loading…");
  const intro = (text) => h("div", { className: "row" }, bitey(), h("div", { className: "grow" }, h("strong", {}, "Hi, I'm Bitey"), h("p", { className: "dim" }, text)));

  const draw = async () => {
    const { public_key, slots } = await api("/api/reminders");
    if (!public_key) return box.replaceChildren(intro("I'm still hatching. Reminders aren't switched on for this app yet."));
    if (!pushSupported()) {
      return box.replaceChildren(intro(isIOS && !installed()
        ? "On iPhone, add Biteproof to your home screen and open it from there. Then I can ping you."
        : "This browser can't receive notifications."), installButton() || "");
    }
    const registration = await navigator.serviceWorker.ready;
    const on = slots && Notification.permission === "granted" && await registration.pushManager.getSubscription();
    const rows = Object.entries(DEFAULT_TIMES).map(([slot, usual]) => {
      const check = h("input", { type: "checkbox", checked: on ? slot in slots : true });
      const time = h("input", { type: "time", value: (on && slots[slot]) || usual, ariaLabel: `${slot} time` });
      return { slot, check, time, row: h("div", { className: "row slot" }, h("label", { className: "check" }, check, slot), time) };
    });
    const save = async () => {
      const chosen = Object.fromEntries(rows.filter((r) => r.check.checked && r.time.value).map((r) => [r.slot, r.time.value]));
      if (!Object.keys(chosen).length) return toast("Pick at least one meal");
      // must be asked directly from the tap, or iPhones refuse
      if (await Notification.requestPermission() !== "granted") return toast("Notifications are blocked in your settings");
      try {
        const subscription = await registration.pushManager.getSubscription()
          || await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(public_key) });
        await api("/api/reminders", { method: "PUT", body: { subscription: subscription.toJSON(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, slots: chosen } });
      } catch {
        return toast("Couldn't switch reminders on");
      }
      toast("Bitey is on it 🐣");
      celebrate();
      draw();
    };
    box.replaceChildren(
      intro(on ? "I'm awake! I stay quiet if you logged in the 30 minutes before." : "Pick your meal times and I'll nudge you. Never about how much you ate."),
      ...rows.map((r) => r.row),
      h("button", { className: "cta", onclick: save }, on ? "Save times" : "Wake up Bitey"),
      on ? h("div", { className: "row" },
        h("button", { className: "pill", onclick: async () => {
          const { sent } = await api("/api/reminders/test", { method: "POST" });
          toast(sent ? "Sent! Check your notifications" : "Couldn't send. Switch off and on again.");
        } }, "Say hi 👋"),
        h("button", { className: "dim", onclick: async () => {
          await api("/api/reminders", { method: "DELETE" });
          await dropPushSubscription();
          draw();
        } }, "Let Bitey sleep 💤")) : "");
  };
  draw().catch(() => (box.textContent = "Couldn't load reminders."));
  return box;
}

// Taste Passport: the dishes you love, used to flag likely favourites on menus
function tasteCard(changed) {
  const box = h("div", { className: "card taste" });
  const summary = h("div");
  const results = h("div", { className: "chips" });
  const input = h("input", { className: "search", type: "search", placeholder: "butter chicken, pad thai, tacos…", ariaLabel: "Find a dish you love", maxLength: 60 });
  const draw = async () => {
    const { rated, top, cuisines } = await api("/api/taste");
    const chip = (row) => h("button", { className: row.liked ? "pill on" : "pill", ariaLabel: `Remove ${row.name}`, onclick: async () => {
      await api(`/api/taste?name=${encodeURIComponent(row.name)}`, { method: "DELETE" });
      draw();
    } }, `${row.liked ? "💚" : "👎"} ${row.name} ✕`);
    summary.replaceChildren(
      h("p", { className: "dim" }, rated.length
        ? (top.length ? `You lean ${top.join(", ")}.` : "Add a dish you love.")
        : "Add 3 to 5 dishes you love. Menus will then show your likely favourites."),
      h("div", { className: "chips" }, rated.map(chip)));
    changed(rated.some((r) => r.liked), cuisines);
  };
  let timer;
  const add = async (body) => {
    await api("/api/taste", { method: "PUT", body });
    input.value = "";
    results.replaceChildren();
    draw();
  };
  // a dish we don't list: the user says what's in it
  const own = (name) => {
    const what = h("input", { className: "search", required: true, maxLength: 200, placeholder: "potato, bread, chili…", ariaLabel: `What's in ${name}?` });
    const form = h("form", { className: "own" }, h("p", { className: "dim" }, `Add “${name}” yourself. What's in it?`), what,
      h("button", { className: "pill on", type: "submit" }, "Add it 💚"));
    form.onsubmit = (event) => {
      event.preventDefault();
      const parts = what.value.split(",").map((p) => p.trim()).filter(Boolean);
      if (parts.length) add({ name: name.slice(0, 80), food_names: parts.slice(0, 20) });
    };
    return form;
  };
  input.oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const query = input.value.trim();
      const found = query ? await api(`/api/taste/dishes?q=${encodeURIComponent(query)}`) : [];
      if (query !== input.value.trim()) return;
      results.replaceChildren(...found.map((dish) => h("button", { className: "card dishchoice", onclick: () => add({ name: dish.name }) },
        h("strong", {}, `＋ ${dish.name}`), h("div", { className: "dim" }, dish.ingredients.replaceAll(";", ",")))),
      query.length > 2 && !found.some((dish) => dish.name === query.toLowerCase()) ? own(query) : "");
    }, 300);
  };
  box.append(summary, input, results);
  draw().catch(() => box.replaceChildren(h("p", { className: "dim" }, "Couldn't load your Taste Passport.")));
  return box;
}

const FLAGS = { American: "🇺🇸", Chinese: "🇨🇳", Ethiopian: "🇪🇹", French: "🇫🇷", Indian: "🇮🇳", Italian: "🇮🇹", Japanese: "🇯🇵", Korean: "🇰🇷", Mediterranean: "🌊", Mexican: "🇲🇽", Portuguese: "🇵🇹", Spanish: "🇪🇸", Thai: "🇹🇭", Turkish: "🇹🇷", Vietnamese: "🇻🇳" };

// your favourites, and what to order where you're going
function showPassport() {
  const travel = h("div");
  let shown = ""; // redraw the trip section only when favourites change what it can say
  const update = (hasLikes, cuisines) => {
    if (!hasLikes) {
      shown = "";
      return travel.replaceChildren(h("h2", {}, "✈️ Going somewhere?"), h("p", { className: "dim note" }, "Add a dish you love first, then pick a cuisine here."));
    }
    if (shown) return travel.querySelector(".pill.on")?.click(); // refresh the open list
    shown = "yes";
    travel.replaceChildren(...tripPicker(cuisines));
  };
  app.replaceChildren(
    h("h1", {}, "Taste ", h("span", { className: "grad" }, "Passport")),
    h("p", { className: "dim" }, "The dishes you love decide your picks, on menus and abroad."),
    tasteCard(update), travel);
}

// pick where you're going, see what to order there
function tripPicker(cuisines) {
  const results = h("div");
  const dishCard = (dish, why) => h("div", { className: "card meal" }, h("strong", {}, dish.name),
    h("p", { className: "yourpick" }, why), h("p", { className: "dim" }, dish.ingredients.replaceAll(";", ",")));
  const chips = cuisines.map((cuisine) => {
    const chip = h("button", { className: "pill" }, `${FLAGS[cuisine] || "🍽️"} ${cuisine}`);
    chip.onclick = async () => {
      chips.forEach((c) => c.classList.toggle("on", c === chip));
      const { love, skip } = await api(`/api/taste/travel?cuisine=${encodeURIComponent(cuisine)}`);
      if (!chip.classList.contains("on")) return; // another one was tapped meanwhile
      results.replaceChildren(
        h("h2", {}, "You'll probably love"),
        ...(love.length ? love.map((d) => dishCard(d, `💚 ${d.traits.join(", ")}${d.like ? `, like your ${d.like}` : ""}`))
          : [h("p", { className: "dim" }, "Nothing here matches yet. Add more favourites.")]),
        skip.length ? h("h2", {}, "Maybe skip") : "",
        ...skip.map((d) => dishCard(d, d.unusual.length ? `🤷 ${d.unusual.join(", ")}: not your usual` : "🤷 not much like your favourites")),
        h("p", { className: "dim note" }, "Based on taste only. Ingredients are typical ones, so ask the restaurant about allergies."));
      results.scrollIntoView({ behavior: "smooth", block: "start" });
    };
    return chip;
  });
  return [h("h2", {}, "✈️ Going somewhere?"), h("p", { className: "dim" }, "Pick the food you're about to meet."),
    h("div", { className: "chips travel" }, chips), results];
}

// thumbs on a logged meal teach the passport
function thumbs(meal, title) {
  const rate = async (liked) => {
    await api("/api/taste", { method: "PUT", body: { name: title.slice(0, 80), liked, food_names: meal.items.map((i) => i.name) } });
    toast(liked ? "Noted, you liked it 💚" : "Noted, not your thing");
  };
  return h("div", { className: "row thumbs" }, h("span", { className: "dim" }, "Did you like it?"),
    h("span", {}, h("button", { className: "pill", ariaLabel: "Liked it", onclick: () => rate(true) }, "👍"), " ",
      h("button", { className: "pill", ariaLabel: "Didn't like it", onclick: () => rate(false) }, "👎")));
}

function showMe() {
  const signOut = async () => {
    // the next person on this phone must not get your reminders
    await api("/api/reminders", { method: "DELETE" }).catch(() => {});
    await dropPushSubscription().catch(() => {});
    await api("/api/auth/logout", { method: "POST" });
    plate = [];
    scan = null;
    showLogin();
  };
  const erase = async () => {
    if (!confirm("Delete your account and every meal? This can't be undone.")) return;
    await api("/api/me", { method: "DELETE" });
    localStorage.removeItem(birthdayKey());
    plate = [];
    scan = null;
    showLogin();
  };
  app.replaceChildren(
    h("h1", {}, `yo, ${userName}`),
    h("h2", {}, "Your daily target"),
    targetCard(),
    h("h2", {}, "Reminders"),
    reminderCard(),
    h("h2", {}, "Pick your vibe"),
    h("div", { className: "chips" }, Object.entries(THEMES).map(([name, [label]]) =>
      h("button", { className: document.documentElement.dataset.theme === name ? "pill on" : "pill", onclick: () => { setTheme(name); showMe(); } }, label))),
    h("h2", {}, "Your data"),
    h("div", { className: "card" }, h("p", {}, "Your meals are private to your account. ", h("a", { href: "/privacy.html", className: "link" }, "Privacy policy")),
      h("p", { className: "dim" }, "Nutrition data: USDA FoodData Central. This app gives estimates, not medical advice.")),
    installButton(),
    h("p", {}, h("button", { className: "pill", onclick: () => { localStorage.removeItem("toured"); home(); } }, "👀 Replay the tour")),
    h("h2", {}, "Account"),
    h("button", { className: "cta", onclick: signOut }, "Sign out"),
    h("p", {}, h("button", { className: "dim", onclick: erase }, "Delete my account and data")),
  );
}

for (const button of nav.children) button.onclick = () => show(button.dataset.tab);
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js");
  navigator.serviceWorker.addEventListener("message", (event) => event.data === "add" && !nav.hidden && show("add"));
}

// A short hello, the very first time the app is opened on this device. A tap skips it.
function welcome() {
  if (localStorage.getItem("welcomed")) return;
  localStorage.setItem("welcomed", "1");
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const intro = h("div", { className: "intro", ariaHidden: "true" },
    h("img", { src: "/logo.svg", alt: "", width: 112, height: 112 }),
    h("p", { className: "brand" }, "bite", h("em", { className: "grad" }, "proof")),
    h("p", { className: "words" }, ["eat it.", "snap it.", "prove it."].map((word) => h("span", {}, word))));
  const leave = () => {
    intro.classList.add("gone");
    setTimeout(() => intro.remove(), 500);
  };
  intro.onclick = leave;
  document.body.append(intro);
  setTimeout(leave, 2600);
}

welcome();
fetch("/api/me").then(async (r) => (r.ok ? start((await r.json()).name) : showLogin())).catch(() => toast("You're offline 📡"));
