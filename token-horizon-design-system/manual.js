"use strict";
// Local, deterministic component specimens. No network, account or analytics calls.
function showIcons(id, names) {
  const grid = document.getElementById(id);
  for (const name of names) {
    const label = name[0].toUpperCase() + name.slice(1).replaceAll("-", " ");
    const link = document.createElement("a");
    link.className = "icon-cell";
    link.href = "assets/icons/" + name + ".svg";
    link.download = name + ".svg";
    link.setAttribute("aria-label", "Download " + label + " SVG");
    link.innerHTML = `<img src="${link.href}" width="32" height="32" alt=""><span>${label}</span>`;
    grid.append(link);
  }
}
showIcons("sky-icons", ["rings", "eclipse", "constellation", "crescent", "twin-stars", "galaxy", "horizon-chart", "meteor", "orbit"]);
showIcons("icon-grid", ["notch", "widgets", "crew", "share", "usage", "leaderboard", "models", "limits", "traces", "sessions", "engine", "settings", "privacy", "sign-in", "connect", "invite", "about", "close"]);

function showPalette() {
  const colors = getComputedStyle(document.body);
  const swatches = ["canvas", "surface", "rule", "muted", "ink", "action"].map(name => {
    const value = colors.getPropertyValue("--th-" + name).trim();
    const swatch = document.createElement("div");
    swatch.style.background = value;
    swatch.style.color = ["muted", "ink", "action"].includes(name) ? "var(--th-canvas)" : "var(--th-ink)";
    swatch.innerHTML = `<span>${name}</span><code>${value.toUpperCase()}</code>`;
    return swatch;
  });
  document.querySelector(".palette").replaceChildren(...swatches);
}
showPalette();

const actionDemo = document.querySelector("#icon-action-demo");
actionDemo.innerHTML = [
  ["rankings", "Rankings", "Compare all-time token totals from published team profiles."],
  ["analytics", "Analytics", "Explore team comparisons, daily usage and the all-time provider mix."],
  ["crew", "Your crew", "Manage the membership your account belongs to. This is separate from public usage."],
  ["invite", "Invite friends", "Create an invitation for people to join your crew after signing in."],
  ["about", "About teams", "Learn how members choose what usage to publish."]
].map(([icon, label, description]) => TokenHorizonActions.render({ icon, label, description })).join("");
actionDemo.addEventListener("click", event => {
  const action = event.target.closest("[data-icon-action]");
  if (action) document.querySelector("#icon-action-status").textContent = action.getAttribute("aria-label") + " selected. This is a local component example.";
});
const themeButton = document.querySelector("#theme");
themeButton.addEventListener("click", () => {
  const dark = document.body.dataset.theme !== "dark";
  document.body.dataset.theme = dark ? "dark" : "light";
  showPalette();
  themeButton.textContent = dark ? "Light mode" : "Dark mode";
});
const periods = {
  day: { total: 24.8, count: 24, label: "today", unit: "Hour", caption: "Illustrative hourly tokens, millions" },
  week: { total: 148.6, count: 7, label: "this week", unit: "Day", caption: "Illustrative daily tokens, millions" },
  month: { total: 612.4, count: 30, label: "this month", unit: "Day", caption: "Illustrative daily tokens, millions" }
};
function renderPeriod(key) {
  const period = periods[key];
  const weights = Array.from({ length: period.count }, (_, i) => 8 + ((i * 13 + i * i * 3) % 31));
  const sum = weights.reduce((a, b) => a + b, 0);
  let remaining = Math.round(period.total * 100);
  const samples = weights.map((w, i) => {
    const total = i === weights.length - 1 ? remaining : Math.round(period.total * 100 * w / sum);
    remaining -= total;
    const input = Math.round(total * (.6 + (i % 4) * .04));
    return { total, input, output: total - input };
  });
  const chart = document.querySelector("#sample-chart");
  chart.replaceChildren();
  const max = Math.max(...samples.map(s => s.total));
  const rows = document.querySelector("#chart-rows");
  rows.replaceChildren();
  samples.forEach((s, i) => {
    const bar = document.createElement("span");
    bar.className = "bar";
    bar.style.height = (s.total / max * 100) + "%";
    bar.setAttribute("aria-hidden", "true");
    const input = document.createElement("i");
    input.style.height = (s.input / s.total * 100) + "%";
    const output = document.createElement("b");
    output.style.height = (s.output / s.total * 100) + "%";
    bar.append(input, output);
    chart.append(bar);
    const row = document.createElement("tr");
    [period.unit + " " + (i + 1), (s.input / 100).toFixed(2), (s.output / 100).toFixed(2)].forEach((value, col) => {
      const cell = document.createElement(col === 0 ? "th" : "td");
      if (col === 0) cell.scope = "row";
      cell.textContent = value;
      row.append(cell);
    });
    rows.append(row);
  });
  document.querySelector("#sample-total").textContent = period.total + "M";
  document.querySelector("#sample-period").textContent = "tokens " + period.label;
  document.querySelector("#chart-caption").textContent = period.caption;
  chart.setAttribute("aria-label", "Sample token use: " + period.total + " million tokens " + period.label + ". Exact sample values are available in the adjacent table.");
  document.querySelectorAll("[data-period]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.period === key)));
}
document.querySelectorAll("[data-period]").forEach(button => button.addEventListener("click", () => renderPeriod(button.dataset.period)));
renderPeriod("day");
document.querySelector(".small-link").addEventListener("click", () => {
  document.querySelector("#chart-data").open = true;
});
const action = document.querySelector("#sample-action");
const actionStatus = document.querySelector("#action-status");
action.addEventListener("click", () => {
  action.textContent = "Preview complete";
  action.disabled = true;
  actionStatus.textContent = "Success state previewed. No data was sent.";
});
document.querySelector("#sample-reset").addEventListener("click", () => {
  action.textContent = "Preview action";
  action.disabled = false;
  actionStatus.textContent = "Ready to preview. No account is connected.";
});
const notch = document.querySelector("#notch-demo");
const reduce = document.querySelector("#reduce-motion");
const motionStatus = document.querySelector("#motion-status");
const systemReduced = window.matchMedia("(prefers-reduced-motion: reduce)");
for (let i = 0; i < 24; i++) {
  const bar = document.createElement("span");
  bar.style.height = (18 + (i * 17 + i * i * 3) % 77) + "%";
  document.querySelector(".notch-bars").append(bar);
}
function updateReduced() {
  const reduced = reduce.checked || systemReduced.matches;
  document.body.dataset.reduced = String(reduced);
  if (reduced) {
    notch.classList.remove("play");
    motionStatus.textContent = "Reduced motion: the open state appears immediately.";
  } else {
    motionStatus.textContent = "Ready. Opening settles in 420 ms.";
  }
}
reduce.addEventListener("change", updateReduced);
systemReduced.addEventListener("change", updateReduced);
document.querySelector("#replay").addEventListener("click", () => {
  updateReduced();
  if (document.body.dataset.reduced === "true") return;
  notch.classList.remove("play");
  void notch.offsetWidth;
  notch.classList.add("play");
  motionStatus.textContent = "Opening from the screen edge.";
});
notch.addEventListener("animationend", event => {
  if (event.target === notch) motionStatus.textContent = "Open. Motion has settled.";
});
updateReduced();
