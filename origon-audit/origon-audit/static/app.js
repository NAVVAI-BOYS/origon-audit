/* Origon x Navvai — The Rented Intelligence Audit
   Deterministic client side report is the backbone; AI narrative enhances it.
   Nothing renders blank if the backend is unreachable (doctrine point 13). */

"use strict";

const $ = (id) => document.getElementById(id);
const CONSULTANT = new URLSearchParams(location.search).get("mode") === "consultant";
const STORE_KEY = "origon_audit_v1";

const state = {
  lane: null,
  cur: "£",
  qIndex: 0,
  answers: {},
  rerouted: {},   // qid -> true when answered via the alternate phrasing
  gaps: [],       // qids the person could not answer even rerouted
  ai: null,
  emailSent: false,
};

function track(name, meta = {}) {
  try {
    fetch("/api/event", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, meta: Object.assign({ lane: state.lane, consultant: CONSULTANT }, meta) }),
    });
  } catch (e) { /* analytics must never break the app */ }
}

function saveState() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify({ t: Date.now(), state })); } catch (e) {}
}
function loadState() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Date.now() - parsed.t > 24 * 3600 * 1000) return null;
    if (!parsed.state || !parsed.state.lane || parsed.state.qIndex === 0) return null;
    return parsed.state;
  } catch (e) { return null; }
}

/* ---------------- Question definitions ---------------- */

const INDUSTRIES = [
  "Financial services", "Healthcare", "Insurance", "Government and public sector",
  "Manufacturing and energy", "Retail and logistics", "Legal", "Other",
];

const ENTERPRISE_QS = [
  {
    id: "industry", type: "single", text: "Which industry are you in?",
    why: "Every question after this one is read through your industry's lens: what regulators expect, what data you hold, and which workflows Origon already runs for firms like yours.",
    options: INDUSTRIES,
    notsure: { question: "Which of these sounds closest to your world?", options: ["We move money or manage risk", "We treat or insure people", "We serve citizens", "We make or move physical things", "None of these"] },
  },
  {
    id: "role", type: "single", text: "What best describes your role?",
    why: "The report speaks differently to the person who signs the cheque, the person who runs the systems, and the person who owns the outcome.",
    options: ["CEO / Managing Director", "CIO / CTO / Head of IT", "COO / Operations leader", "CFO / Finance leader", "Head of CX or contact centre", "Other leadership"],
    notsure: { question: "When AI spend gets approved, where do you sit?", options: ["I approve it", "I run the systems it touches", "I own the process it changes", "I influence but do not decide"] },
  },
  {
    id: "goal", type: "goal", text: "What is the one business goal that matters most in the next 12 months?",
    why: "Every recommendation in this report is filtered through this sentence. If a fix does not serve it, the fix does not make the plan.",
    options: ["Cut operating cost without cutting headcount", "Grow revenue in existing accounts", "Enter a new market or region", "Pass a regulatory or security bar we currently fail", "Modernise systems before they become the bottleneck"],
    notsure: { question: "If next year went perfectly, what changed?", options: ["We spend less to do the same", "We sell more", "We are somewhere new", "We stopped worrying about compliance", "Our systems stopped embarrassing us"] },
  },
  {
    id: "tools", type: "multi", text: "Which rented AI do you pay for today?",
    why: "This list becomes your exposure table in Part 3: each tool is scored on what it learns from your data and what it costs to keep.",
    options: ["ChatGPT / Copilot / Gemini seats", "Model APIs (OpenAI, Anthropic, Google)", "Cloud vendor AI services (Azure, AWS, GCP)", "AI embedded in SaaS tools we use", "None yet"],
    notsure: { question: "Where does AI show up in your bills?", options: ["Per seat subscriptions", "Usage based API invoices", "Inside our cloud bill", "Inside other software we buy", "It does not, yet"] },
  },
  {
    id: "spend", type: "number", text: "Roughly what do you spend per month on AI subscriptions and APIs, all in?",
    why: "This single figure drives the rent line in Part 2. We never invent money: the cost of renting is calculated only from what you tell us here.",
    placeholder: "e.g. 8000", unit: "per month",
    notsure: { question: "Which band is closest?", options: ["Under 2,000 a month", "2,000 to 10,000 a month", "10,000 to 50,000 a month", "Over 50,000 a month", "Genuinely no idea, and that is a finding in itself"], mapping: [1000, 6000, 30000, 75000, 0] },
  },
  {
    id: "seats", type: "number", text: "How many people in the organisation use these tools?",
    why: "Seat count tells us whether renting scales linearly with your growth, which decides how steep the rent line climbs.",
    placeholder: "e.g. 120", unit: "people",
    notsure: { question: "Which is closest?", options: ["A handful", "A team or department", "A few hundred", "Most of the organisation"], mapping: [8, 40, 300, 1000] },
  },
  {
    id: "growth", type: "single", text: "How do you expect AI usage to change over the next 12 months?",
    why: "Rented AI is metered. Your growth expectation sets the slope of the rent curve and decides where it crosses the cost of owning.",
    options: ["Stay roughly flat", "Grow by about half again", "Roughly double", "Triple or more"],
    notsure: { question: "Honestly, which sounds right?", options: ["We are still experimenting", "Every team wants access", "Leadership is pushing AI into everything"] },
  },
  {
    id: "data", type: "multi", text: "What kind of data goes into these tools today?",
    why: "This is the sovereignty question. Whatever you tick here is currently leaving the building, and Part 3 prices that exposure.",
    options: ["Customer or citizen data", "Contracts, IP and internal documents", "Financial data", "Employee data", "Nothing sensitive, we are careful"],
    notsure: { question: "When people paste things into AI tools, what are they pasting?", options: ["Emails and documents about customers", "Our own contracts and plans", "Spreadsheets with numbers in them", "Honestly, we do not know", "Nothing, we have controls"] },
  },
  {
    id: "reg", type: "multi", text: "Which obligations apply to you?",
    why: "Regulated data has rules about where it lives. Deployment options in Part 4 are filtered by what you tick here: Origon Cloud, your VPC, or on premises.",
    options: ["SOC 2 or similar audits", "HIPAA or health data rules", "GDPR or data residency law", "Government or public sector data rules", "None of these"],
    notsure: { question: "Does anyone audit where your data is stored?", options: ["Yes, formally and often", "Yes, sometimes", "Customers ask but no formal audit", "No"] },
  },
  {
    id: "cc", type: "single", text: "Do you run a contact centre or handle high volumes of customer calls?",
    why: "If yes, a dedicated voice section opens up. Voice is where private AI pays back fastest: Origon runs a debt recovery deployment doing around 70,000 calls a day.",
    options: ["Yes, in house", "Yes, outsourced to a BPO", "No"],
  },
  {
    id: "cc_calls", type: "number", text: "Roughly how many calls per day?", cond: (a) => a.cc && a.cc !== "No",
    why: "Call volume is the raw material of the voice savings calculation in Part 2. Only your figure is used.",
    placeholder: "e.g. 2000", unit: "calls per day",
    notsure: { question: "Which band?", options: ["Under 500", "500 to 2,000", "2,000 to 10,000", "More than 10,000"], mapping: [250, 1200, 6000, 15000] },
  },
  {
    id: "cc_cost", type: "number", text: "What does a handled call cost you, roughly?", cond: (a) => a.cc && a.cc !== "No",
    why: "Cost per call times automatable volume is the whole voice business case. A conservative automation share is applied and labelled as an estimate.",
    placeholder: "e.g. 4", unit: "per call",
    notsure: { question: "Which is closest?", options: ["Around 2", "Around 5", "Around 8", "More than 10", "We have never measured it"], mapping: [2, 5, 8, 12, 0] },
  },
  {
    id: "cc_langs", type: "number", text: "How many languages do you serve?", cond: (a) => a.cc && a.cc !== "No",
    why: "Every extra language multiplies staffing cost in a human centre and costs nothing extra in a private voice stack. Origon runs one service desk in 32 languages.",
    placeholder: "e.g. 3", unit: "languages",
  },
  {
    id: "breaks", type: "single", text: "Where does rented AI break for you today?",
    why: "Your sharpest pain decides which initiative ranks first in Part 5. Painkillers beat vitamins.",
    options: ["Cost is unpredictable and climbing", "Data we cannot allow to leave the building", "Latency or reliability in production", "It does not connect to our real systems", "It has not broken yet, we are early"],
    notsure: { question: "Finish the sentence: the thing that would stop us scaling AI is…", options: ["The bill", "The lawyers", "The outages", "The integration work", "Nothing yet"] },
  },
  {
    id: "hours", type: "number", text: "How many hours per week does your team lose to manual work that AI agents could take?",
    why: "This converts to recovered capacity in the 90 day plan. Freed hours are only counted as money using your own loaded cost figure, next question.",
    placeholder: "e.g. 60", unit: "hours per week",
    notsure: { question: "Which is closest?", options: ["A few hours", "A working day or two", "A full person's week", "Several people's weeks"], mapping: [5, 12, 40, 120] },
  },
  {
    id: "rate", type: "number", text: "What is the average fully loaded hourly cost of the people doing that work?",
    why: "The last input. Hours times this rate is the only way this report turns time into money: your figures, nothing invented.",
    placeholder: "e.g. 45", unit: "per hour",
    notsure: { question: "Which band?", options: ["Around 20", "Around 40", "Around 70", "Over 100"], mapping: [20, 40, 70, 110] },
  },
];

const PARTNER_QS = [
  {
    id: "firm", type: "single", text: "What kind of firm are you?",
    why: "Origon goes to market through partners who own the customer relationship and the business process. The model differs by firm type.",
    options: ["Global systems integrator or large consultancy", "Boutique consultancy", "Managed service provider", "Software company or ISV", "Agency", "Other"],
  },
  {
    id: "industries", type: "multi", text: "Which industries do you know deeply?",
    why: "Domain depth is what you bring to the partnership. Origon brings the stack; you bring the process knowledge the stack automates.",
    options: INDUSTRIES,
  },
  {
    id: "clients", type: "single", text: "How many active clients could realistically buy an AI solution from you in the next year?",
    why: "Client access scores your side of the co sell motion. Partners like HCLTech bring reach; boutiques bring depth. Both work, differently.",
    options: ["1 to 5", "5 to 20", "20 to 100", "More than 100"],
  },
  {
    id: "delivery", type: "single", text: "What does your technical delivery capacity look like?",
    why: "AgenticOS is built so partners deploy without owning infrastructure, but someone still has to run the engagement. This scores the fix size.",
    options: ["Full engineering team, we build and ship", "Solution architects, we design and configure", "Consultants, we advise and manage", "No technical delivery today"],
  },
  {
    id: "region", type: "multi", text: "Which regions do you sell into?",
    why: "Origon runs GPU clouds in Singapore, Manila, Mumbai, Frankfurt and New York. Region match decides latency, residency and which cloud serves your clients.",
    options: ["UK and Europe", "North America", "Middle East", "Southeast Asia", "India", "Other"],
  },
  {
    id: "vendors", type: "multi", text: "Which AI vendor relationships do you hold today?",
    why: "Existing hyperscaler ties are not a blocker, but vendor independence is the story you can tell clients: private AI with no third party APIs underneath.",
    options: ["Hyperscaler partnerships (Azure, AWS, GCP)", "OpenAI or Anthropic partner programmes", "Other AI vendors", "None, we are independent"],
  },
  {
    id: "goal", type: "goal", text: "What is your firm's most important commercial goal for the next 12 months?",
    why: "The partnership model in this report is shaped around this sentence, not a generic pitch.",
    options: ["Add a new revenue line", "Deepen existing client accounts", "Differentiate against bigger competitors", "Stop losing AI work to others"],
  },
  {
    id: "workflow", type: "text", text: "Describe one client workflow you would automate tomorrow if you had the stack.",
    why: "Origon's ask to partners is literally this: bring us the workflow that has to work. Your answer becomes the pilot candidate in the plan.",
    placeholder: "e.g. accounts payable processing for our manufacturing clients",
  },
];

function activeQs() {
  const qs = state.lane === "partner" ? PARTNER_QS : ENTERPRISE_QS;
  return qs.filter((q) => !q.cond || q.cond(state.answers));
}

/* ---------------- Flow engine ---------------- */

let currentSelection = null;

function show(id) {
  ["landing", "quiz", "loading", "gate", "report"].forEach((s) => $(s).classList.add("hidden"));
  $(id).classList.remove("hidden");
  window.scrollTo({ top: 0 });
}

function renderQuestion() {
  const qs = activeQs();
  if (state.qIndex >= qs.length) return finishQuiz();
  const q = qs[state.qIndex];
  $("q-step").textContent = `Question ${state.qIndex + 1} of ${qs.length}`;
  $("progress-fill").style.width = `${(state.qIndex / qs.length) * 100}%`;
  $("q-text").textContent = q.text;
  $("q-why").textContent = "Why we ask: " + q.why;
  $("q-notsure").style.display = q.notsure ? "" : "none";
  $("q-back").style.display = state.qIndex === 0 ? "none" : "";
  const body = $("q-body");
  body.innerHTML = "";
  currentSelection = state.answers[q.id] ?? null;

  if (q.type === "single" || q.type === "goal") {
    const list = document.createElement("div");
    list.className = "opt-list";
    q.options.forEach((opt) => {
      const b = document.createElement("button");
      b.className = "opt" + (currentSelection === opt ? " selected" : "");
      b.textContent = opt;
      b.onclick = () => {
        currentSelection = opt;
        list.querySelectorAll(".opt").forEach((o) => o.classList.toggle("selected", o === b));
      };
      list.appendChild(b);
    });
    body.appendChild(list);
    if (q.type === "goal") {
      const lbl = document.createElement("p");
      lbl.className = "sub-label";
      lbl.textContent = "Or say it in your own words:";
      body.appendChild(lbl);
      body.appendChild(makeTextInput(q, (v) => { currentSelection = v; list.querySelectorAll(".opt").forEach((o) => o.classList.remove("selected")); }));
    }
  } else if (q.type === "multi") {
    const list = document.createElement("div");
    list.className = "opt-list";
    currentSelection = Array.isArray(currentSelection) ? currentSelection.slice() : [];
    q.options.forEach((opt) => {
      const b = document.createElement("button");
      b.className = "opt" + (currentSelection.includes(opt) ? " selected" : "");
      b.textContent = opt;
      b.onclick = () => {
        const i = currentSelection.indexOf(opt);
        if (i >= 0) currentSelection.splice(i, 1); else currentSelection.push(opt);
        b.classList.toggle("selected");
      };
      list.appendChild(b);
    });
    body.appendChild(list);
  } else if (q.type === "number") {
    const row = document.createElement("div");
    row.className = "num-row";
    const sym = document.createElement("span");
    sym.className = "cursym";
    sym.textContent = (q.id === "spend" || q.id === "cc_cost" || q.id === "rate") ? state.cur : "";
    const inp = document.createElement("input");
    inp.type = "number"; inp.min = "0"; inp.className = "q-input";
    inp.placeholder = q.placeholder || "";
    if (typeof currentSelection === "number") inp.value = currentSelection;
    inp.oninput = () => { currentSelection = inp.value === "" ? null : Number(inp.value); };
    const unit = document.createElement("span");
    unit.className = "sub-label"; unit.style.margin = "0"; unit.textContent = q.unit || "";
    row.append(sym, inp, unit);
    body.appendChild(row);
  } else if (q.type === "text") {
    body.appendChild(makeTextInput(q, (v) => { currentSelection = v; }));
  }
}

function makeTextInput(q, onInput) {
  const wrap = document.createElement("div");
  const ta = document.createElement("textarea");
  ta.className = "q-input";
  ta.placeholder = q.placeholder || "Type here…";
  if (typeof currentSelection === "string" && !q.options?.includes(currentSelection)) ta.value = currentSelection;
  ta.oninput = () => onInput(ta.value.trim());
  wrap.appendChild(ta);
  // browser voice input where supported
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (SR) {
    const row = document.createElement("div");
    row.className = "mic-row";
    const mic = document.createElement("button");
    mic.className = "btn small ghost"; mic.type = "button"; mic.textContent = "🎙 Speak your answer";
    mic.onclick = () => {
      const rec = new SR(); rec.lang = "en-GB";
      mic.textContent = "Listening…";
      rec.onresult = (e) => { ta.value = (ta.value + " " + e.results[0][0].transcript).trim(); onInput(ta.value); mic.textContent = "🎙 Speak your answer"; };
      rec.onerror = () => { mic.textContent = "🎙 Speak your answer"; };
      rec.start();
    };
    row.appendChild(mic);
    wrap.appendChild(row);
  }
  return wrap;
}

async function handleNotSure() {
  const q = activeQs()[state.qIndex];
  if (!q) return;
  const alreadyRerouted = state.rerouted[q.id];
  if (alreadyRerouted) {
    // second not sure: record the gap honestly and move on
    state.gaps.push(q.id);
    state.answers[q.id] = q.type === "multi" ? [] : (q.type === "number" ? 0 : "Not known");
    track("gap_recorded", { q: q.id });
    state.qIndex += 1; saveState(); renderQuestion();
    return;
  }
  state.rerouted[q.id] = true;
  $("q-notsure").textContent = "Still not sure? Skip, and we will flag it honestly";
  let reroute = q.notsure;
  // try the AI rewrite; canned fallback already in hand
  try {
    const r = await fetch("/api/reroute", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: q.text, why: q.why, answers: state.answers, lane: state.lane }),
    });
    const d = await r.json();
    if (d.ok && d.reroute?.options?.length) reroute = d.reroute;
  } catch (e) {}
  if (!reroute) reroute = { question: "Which of these feels closest?", options: q.options || ["Yes", "No", "Not sure"] };
  $("q-text").textContent = reroute.question;
  const body = $("q-body");
  body.innerHTML = "";
  const list = document.createElement("div");
  list.className = "opt-list";
  reroute.options.forEach((opt, i) => {
    const b = document.createElement("button");
    b.className = "opt"; b.textContent = opt;
    b.onclick = () => {
      if (q.type === "number" && q.notsure?.mapping) currentSelection = q.notsure.mapping[i] ?? 0;
      else if (q.type === "multi") currentSelection = [opt];
      else currentSelection = opt;
      list.querySelectorAll(".opt").forEach((o) => o.classList.toggle("selected", o === b));
    };
    list.appendChild(b);
  });
  body.appendChild(list);
  track("reroute", { q: q.id });
}

function next() {
  const q = activeQs()[state.qIndex];
  if (!q) return;
  const empty = currentSelection === null || currentSelection === "" ||
    (Array.isArray(currentSelection) && currentSelection.length === 0);
  if (empty) { $("q-next").animate([{ transform: "translateX(0)" }, { transform: "translateX(4px)" }, { transform: "translateX(0)" }], { duration: 150 }); return; }
  state.answers[q.id] = currentSelection;
  $("q-notsure").textContent = "Not sure? Ask me a different way";
  state.qIndex += 1;
  saveState();
  track("answered", { q: q.id });
  renderQuestion();
}

function back() {
  if (state.qIndex === 0) return;
  state.qIndex -= 1;
  $("q-notsure").textContent = "Not sure? Ask me a different way";
  renderQuestion();
}

/* ---------------- Finish: compute, gate, report ---------------- */

const LOADING_MSGS = [
  "Reading your answers…",
  "Pricing the rent line from your figures…",
  "Checking what leaves the building…",
  "Mapping fixes to the four layers of the stack…",
  "Building your 90 day plan…",
];

let loadTimer = null;
function startLoading() {
  show("loading");
  let i = 0;
  $("loading-msg").textContent = LOADING_MSGS[0];
  loadTimer = setInterval(() => {
    i = (i + 1) % LOADING_MSGS.length;
    $("loading-msg").textContent = LOADING_MSGS[i];
  }, 1800);
}
function stopLoading() { clearInterval(loadTimer); }

async function finishQuiz() {
  startLoading();
  track("quiz_complete");
  const computed = state.lane === "partner" ? computePartner() : computeEnterprise();
  state.computed = computed;
  // AI narrative (best effort, capped wait)
  try {
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 45000);
    const r = await fetch("/api/analyze", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lane: state.lane, answers: state.answers, computed: computed.forAI }),
      signal: ctrl.signal,
    });
    clearTimeout(to);
    const d = await r.json();
    if (d.ok) state.ai = d.sections;
  } catch (e) {}
  stopLoading();
  saveState();
  if (CONSULTANT) { renderReport(); show("report"); return; }
  // gate with teaser
  $("gate-teaser").textContent = computed.teaser;
  $("gate-teaser-sub").textContent = computed.teaserSub;
  show("gate");
  track("gate_shown");
}

/* ---------------- Deterministic computation ---------------- */

function fmt(n) {
  return state.cur + Math.round(n).toLocaleString("en-GB");
}

const GROWTH = { "Stay roughly flat": 1.0, "Grow by about half again": 1.5, "Roughly double": 2.0, "Triple or more": 3.0,
  "We are still experimenting": 1.2, "Every team wants access": 2.0, "Leadership is pushing AI into everything": 3.0 };

function computeEnterprise() {
  const a = state.answers;
  const spend = Number(a.spend) || 0;
  const g = GROWTH[a.growth] || 1.5;
  const dataOut = Array.isArray(a.data) ? a.data : [];
  const regs = Array.isArray(a.reg) ? a.reg : [];
  const tools = Array.isArray(a.tools) ? a.tools : [];
  const sensitive = dataOut.some((d) => !/Nothing sensitive/.test(d)) && dataOut.length > 0;
  const regulated = regs.length > 0 && !regs.includes("None of these");
  const hasCC = a.cc && a.cc !== "No";

  // Pillar 1: Data sovereignty
  let sov = 9, sovWhy = [];
  dataOut.forEach((d) => {
    if (/Customer/.test(d)) { sov -= 2.5; sovWhy.push("customer data leaves the building"); }
    if (/Contracts/.test(d)) { sov -= 2.5; sovWhy.push("contracts and IP leave the building"); }
    if (/Financial/.test(d)) { sov -= 2; sovWhy.push("financial data leaves the building"); }
    if (/Employee/.test(d)) { sov -= 1.5; sovWhy.push("employee data leaves the building"); }
    if (/we do not know/.test(d)) { sov -= 3; sovWhy.push("nobody knows what is being pasted in"); }
  });
  if (regulated && sensitive) { sov -= 1; sovWhy.push("and you carry formal data obligations while it happens"); }
  if (dataOut.some((d) => /Nothing sensitive|controls/.test(d)) && !sensitive) sovWhy.push("controls in place today");
  sov = clamp(sov);

  // Pillar 2: Cost control
  let cost = 8, costWhy = [];
  if (spend === 0 && !state.gaps.includes("spend")) { /* genuinely zero spend */ }
  if (state.gaps.includes("spend") || (a.breaks || "").includes("Cost")) { cost -= 3; costWhy.push("the bill is unpredictable or unknown"); }
  if (g >= 2) { cost -= 2; costWhy.push("usage set to at least double, and rented AI is metered"); }
  else if (g > 1) { cost -= 1; costWhy.push("usage growing on a metered model"); }
  if (tools.length >= 3) { cost -= 1; costWhy.push("spend spread across several vendors"); }
  cost = clamp(cost);

  // Pillar 3: Capability coverage
  let cap = 7, capWhy = [];
  if ((a.breaks || "").includes("connect")) { cap -= 3; capWhy.push("rented tools do not reach your real systems"); }
  if ((a.breaks || "").includes("Latency")) { cap -= 2; capWhy.push("latency or reliability fails in production"); }
  if (tools.includes("None yet")) { cap -= 3; capWhy.push("no AI in production yet"); }
  if (hasCC) { cap -= 1; capWhy.push("high volume voice is beyond rented chat tools"); }
  cap = clamp(cap);

  // Pillar 4: Deployment readiness
  let dep = 5, depWhy = [];
  if (/CIO|CTO|IT/.test(a.role || "")) { dep += 1.5; depWhy.push("technical leadership in the room"); }
  if (regulated) { dep += 1; depWhy.push("you already run to a compliance bar, which private deployment slots into"); }
  if (tools.length > 0 && !tools.includes("None yet")) { dep += 1.5; depWhy.push("teams already use AI daily, so adoption is not the fight"); }
  dep -= state.gaps.length * 0.5;
  if (state.gaps.length) depWhy.push(`${state.gaps.length} question(s) could not be answered, which is itself a readiness gap`);
  dep = clamp(dep);

  const pillars = [
    { name: "Data sovereignty", def: "How much of your data and IP stays under your control when AI runs.", score: sov, why: sovWhy },
    { name: "Cost control", def: "Whether your AI bill is predictable and owned, or metered by someone else.", score: cost, why: costWhy },
    { name: "Capability coverage", def: "Whether the AI you rent actually covers the work you need done.", score: cap, why: capWhy },
    { name: "Deployment readiness", def: "How prepared the organisation is to run AI on private infrastructure.", score: dep, why: depWhy },
  ];
  const weakest = pillars.reduce((m, p) => (p.score < m.score ? p : m), pillars[0]);
  const avg = pillars.reduce((s, p) => s + p.score, 0) / 4;
  const verdict = weakest.score >= 7 ? "Sovereign" : weakest.score >= 4 ? "Renting with exposure" : "Locked in and leaking";

  // Rent curve: monthly rent grows linearly at the slope you set, cumulative over 36 months
  const rentCum = [];
  let acc = 0;
  for (let t = 0; t < 36; t++) {
    const m = spend * (1 + (g - 1) * (t / 12));
    acc += m; rentCum.push(acc);
  }
  const rentYear1 = rentCum[11] || 0;

  // Voice
  let voice = null;
  if (hasCC && Number(a.cc_calls) > 0 && Number(a.cc_cost) > 0) {
    const annual = a.cc_calls * a.cc_cost * 365;
    voice = {
      calls: a.cc_calls, costPer: a.cc_cost, langs: Number(a.cc_langs) || 1,
      annualHandled: annual,
      autoShare: 0.6,
      annualSaving: annual * 0.6,
    };
  }

  // Hours money
  const hours = Number(a.hours) || 0;
  const rate = Number(a.rate) || 0;
  const monthAtStake = hours * rate * 4.33;

  const painkiller = !/not broken yet|Nothing yet/i.test(a.breaks || "");
  const fixSize = avg >= 7 ? "Small" : avg >= 5 ? "Medium" : "Large";

  // Ranking (weights 35 impact / 25 urgency / 20 readiness / 20 speed)
  const cands = [];
  cands.push(rank("Migrate inference to private infrastructure",
    "Move your model calls off metered third party APIs onto Origon's inference engine, on Origon Cloud, your VPC or your premises.",
    ["AI Runtime", "Origon Private Cloud"],
    impact(spend > 0 ? 8 : 4), (a.breaks || "").includes("Cost") ? 9 : 6, dep, 6));
  if (voice) cands.push(rank("Deploy private voice agents on call volume",
    `Automate the routine share of your ${voice.calls.toLocaleString()} daily calls on Origon's low latency voice runtime.`,
    ["AI Runtime", "AgenticOS"], 9, 8, dep, 5));
  if (sensitive) cands.push(rank("Draw the sovereign data boundary",
    "Stop sensitive data leaving the building: private models trained on your data, deployed inside your boundary.",
    ["Origon Private Cloud", "Engineering"], 8, regulated ? 9 : 7, sov < 4 ? 4 : 6, 6));
  cands.push(rank("Pilot one agent on one workflow",
    "Pick the workflow that has to work, build it on AgenticOS, prove ROI in weeks, then stack the next win.",
    ["AgenticOS", "Engineering"], 7, 6, Math.min(dep + 2, 9), 9));
  cands.sort((x, y) => y.score - x.score);

  const teaser = `Your verdict: ${verdict}.`;
  const teaserSub = spend > 0
    ? `Renting is costing you roughly ${fmt(rentYear1)} over the next 12 months on your own figures. The full report shows the crossover point where owning wins, what is leaving the building, and the 90 day plan. Unlock it below.`
    : `Your weakest pillar is ${weakest.name.toLowerCase()} at ${weakest.score.toFixed(1)}/10. The full report shows what that costs, what is leaving the building, and the 90 day plan. Unlock it below.`;

  return {
    pillars, weakest, avg, verdict, rentCum, rentYear1, g, spend, voice,
    monthAtStake, hours, rate, painkiller, fixSize, cands, dataOut, regs, tools,
    teaser, teaserSub, sensitive, regulated,
    forAI: { verdict, weakest: weakest.name, pillarScores: pillars.map((p) => `${p.name} ${p.score.toFixed(1)}`), rentYear1: Math.round(rentYear1), monthAtStake: Math.round(monthAtStake), topInitiative: cands[0].title, voiceAnnualSaving: voice ? Math.round(voice.annualSaving) : 0 },
  };
}

function clamp(n) { return Math.max(1, Math.min(10, Math.round(n * 10) / 10)); }
function impact(base) { return base; }
function rank(title, desc, layers, imp, urg, ready, speed) {
  const score = (imp * 0.35 + urg * 0.25 + ready * 0.2 + speed * 0.2);
  const band = score >= 8 ? "Exceptional fit" : score >= 6.5 ? "Strong candidate" : score >= 5 ? "Viable with preparation" : "Not yet";
  return { title, desc, layers, sub: { impact: imp, urgency: urg, readiness: ready, speed }, score: Math.round(score * 10) / 10, band };
}

function computePartner() {
  const a = state.answers;
  const inds = Array.isArray(a.industries) ? a.industries : [];
  const regions = Array.isArray(a.region) ? a.region : [];
  const vendors = Array.isArray(a.vendors) ? a.vendors : [];

  let domain = clamp(3 + inds.length * 1.5);
  const clientMap = { "1 to 5": 4, "5 to 20": 6, "20 to 100": 8, "More than 100": 9.5 };
  let access = clientMap[a.clients] || 4;
  const delMap = { "Full engineering team, we build and ship": 9, "Solution architects, we design and configure": 7.5, "Consultants, we advise and manage": 5.5, "No technical delivery today": 3 };
  let delivery = delMap[a.delivery] || 4;
  let indep = vendors.includes("None, we are independent") ? 9 : vendors.length >= 2 ? 5 : 6.5;

  const pillars = [
    { name: "Domain depth", def: "How deeply you know the industries and processes you would automate.", score: domain, why: inds.length ? [`deep in ${inds.length} industr${inds.length > 1 ? "ies" : "y"}`] : ["no named industry depth yet"] },
    { name: "Client access", def: "How many clients you can realistically take an AI offer to this year.", score: access, why: [a.clients ? `${a.clients} clients in reach` : "client base not stated"] },
    { name: "Delivery capacity", def: "Whether you can design, configure and run engagements on the stack.", score: delivery, why: [a.delivery || "not stated"] },
    { name: "Vendor independence", def: "How cleanly you can tell the private AI story without conflicts.", score: indep, why: vendors.length ? vendors : ["no existing AI vendor ties"] },
  ];
  const weakest = pillars.reduce((m, p) => (p.score < m.score ? p : m), pillars[0]);
  const avg = pillars.reduce((s, p) => s + p.score, 0) / 4;
  const verdict = weakest.score >= 7 ? "Ready to co sell" : weakest.score >= 4 ? "Build the practice first" : "Explore the fit";
  const fixSize = avg >= 7 ? "Small" : avg >= 5 ? "Medium" : "Large";

  const cands = [
    rank("Co branded AI practice on Origon's stack", "Your name and domain knowledge on the front, AgenticOS and the private cloud underneath. You keep the client relationship.", ["AgenticOS", "Engineering"], 8, 7, delivery, 6),
    rank("Referral and co sell motion", "Introduce qualified clients, Origon delivers, you take a share. Lowest lift, fastest start.", ["Engineering"], 6, 6, 9, 9),
    rank("White label a vertical agent", "Package one repeatable agent for your best industry and sell it as your product.", ["AgenticOS", "AI Runtime"], 8.5, 6, delivery > 6 ? 7 : 4, 5),
  ];
  cands.sort((x, y) => y.score - x.score);

  const teaser = `Your verdict: ${verdict}.`;
  const teaserSub = `Your strongest pillar is ${pillars.reduce((m, p) => p.score > m.score ? p : m, pillars[0]).name.toLowerCase()}; your weakest is ${weakest.name.toLowerCase()} at ${weakest.score.toFixed(1)}/10. The full report shows the partnership model that fits, what you bring against what Origon brings, and the first 90 days. Unlock it below.`;

  return { pillars, weakest, avg, verdict, fixSize, cands, teaser, teaserSub, painkiller: true,
    forAI: { verdict, weakest: weakest.name, pillarScores: pillars.map((p) => `${p.name} ${p.score.toFixed(1)}`), topInitiative: cands[0].title, workflow: a.workflow || "" } };
}

/* ---------------- Report rendering ---------------- */

const FALLBACK = {
  blind_spot: "The thing most organisations in your position miss is that every prompt a team member sends to a rented tool is a small export of institutional knowledge. Individually harmless, collectively it is your playbook, priced into someone else's model. The exposure table above shows where it is happening now, flagged by your data sovereignty pillar.",
  use_case: "The strongest first move is the one your answers already point to: take the single workflow where the pain is sharpest, build it as a private agent on AgenticOS, and run it where your data rules allow. One workflow, proven end to end, does more for internal buy in than any roadmap deck.",
  why_first: "It ranks first because it scores highest on the weighted mix of impact, urgency, readiness and speed, and because every other initiative on the list moves faster once it is done. The gap to a perfect 10 is not a criticism; it is the readiness gap the 90 day plan closes.",
  bridge_cost: "The verdict says where you stand. The next part prices what standing still costs, using only your own figures.",
  bridge_exposure: "Cost is only half the rent. The other half is what leaves the building while you pay it.",
  bridge_map: "Everything flagged so far maps to a specific layer of the stack that fixes it.",
  bridge_plan: "The map shows what fixes what. The plan puts it in order, smallest proven win first.",
};

function ai(key) { return (state.ai && state.ai[key]) || FALLBACK[key]; }
function esc(s) { const d = document.createElement("div"); d.textContent = String(s ?? ""); return d.innerHTML; }

const LAYER_LINKS = { "Engineering": "architecture, agent development, model training, production operations", "AgenticOS": "build, deploy and observe agents, 100+ integrations", "AI Runtime": "inference engine, AI datastore, real time voice", "Origon Private Cloud": "fully sovereign deployment: Origon Cloud, your VPC, or on premises" };
const LAYER_CLS = { "Engineering": "lt-eng", "AgenticOS": "lt-agentic", "AI Runtime": "lt-runtime", "Origon Private Cloud": "lt-cloud" };
function layerTag(l) { return `<span class="layer-tag ${LAYER_CLS[l] || "lt-agentic"}">${esc(l)}</span>`; }

/* per initiative sub score rationale (Protected Harbor pattern: every score carries its sentence, and the arithmetic is written out) */
const RATIONALE = {
  "Migrate inference to private infrastructure": {
    impact: "nothing shrinks a metered bill like removing the meter",
    urgency: "your own answers flagged cost as the live pain",
    readiness: "readiness follows your deployment pillar score",
    speed: "migration is weeks of engineering, not a rebuild",
  },
  "Deploy private voice agents on call volume": {
    impact: "the voice saving is the largest single figure in this report",
    urgency: "every day of routine calls handled by humans is spend you have already sized",
    readiness: "readiness follows your deployment pillar score",
    speed: "Origon's voice runtime is production proven, so the work is integration, not invention",
  },
  "Draw the sovereign data boundary": {
    impact: "it stops the leak this report priced in Part 3",
    urgency: "regulated data leaving the building is urgency by definition",
    readiness: "the score reflects how far your current controls are from a hard boundary",
    speed: "a boundary is policy plus deployment, and the deployment options already exist",
  },
  "Pilot one agent on one workflow": {
    impact: "one proven workflow moves the organisation further than any deck",
    urgency: "useful immediately, but nothing is on fire if it waits a month",
    readiness: "a scoped pilot needs less organisational readiness than a migration",
    speed: "AgenticOS demos are built in days, sometimes an afternoon",
  },
  "Co branded AI practice on Origon's stack": {
    impact: "a practice is a revenue line, not a referral fee",
    urgency: "your clients are being pitched AI by someone this quarter",
    readiness: "readiness follows your delivery capacity score",
    speed: "the stack exists; the work is packaging and the first engagement",
  },
  "Referral and co sell motion": {
    impact: "real revenue, smaller share",
    urgency: "worth starting now precisely because it costs so little to start",
    readiness: "nothing to build, so readiness is nearly a given",
    speed: "an introduction can happen this week",
  },
  "White label a vertical agent": {
    impact: "a product you own compounds; services do not",
    urgency: "the vertical window closes as competitors package first",
    readiness: "productising demands more delivery capacity than advising",
    speed: "one vertical, one agent, but productising takes real cycles",
  },
};

function rankCard(k, i) {
  const r = RATIONALE[k.title] || {};
  const maths = `(${k.sub.impact}×0.35) + (${k.sub.urgency}×0.25) + (${k.sub.readiness}×0.20) + (${k.sub.speed}×0.20) = ${k.score.toFixed(1)}`;
  const rat = `Impact is ${k.sub.impact} because ${r.impact || "of the size of the return"}. Urgency is ${k.sub.urgency} because ${r.urgency || "of how live the pain is"}. Readiness is ${k.sub.readiness} because ${r.readiness || "of what your answers say about the organisation today"}. Speed is ${k.sub.speed} because ${r.speed || "of how fast it pays"}.`;
  return `<div class="rank-card${i === 0 ? " top" : ""}">
    <div class="ph-head"><b>#${i + 1} · ${esc(k.title)}</b><span><span class="rank-score">${k.score.toFixed(1)}/10</span><span class="rank-band">${esc(k.band)}</span></span></div>
    <p style="font-size:14px;color:var(--muted)">${esc(k.desc)}</p>
    <div class="subscores"><span>Impact ${k.sub.impact}</span><span>Urgency ${k.sub.urgency}</span><span>Readiness ${k.sub.readiness}</span><span>Speed ${k.sub.speed}</span></div>
    <p class="rank-rationale">${esc(rat)}</p>
    <p class="rank-maths">Weighted: ${maths}</p>
  </div>`;
}

const PILLAR_ANCHORS = {
  "Data sovereignty": ["sensitive data flows into rented tools with no boundary and no audit trail", "nothing sensitive ever leaves infrastructure you control"],
  "Cost control": ["a metered bill nobody can state, growing with every seat and call", "a flat, owned cost that you set and that does not move when usage does"],
  "Capability coverage": ["the AI you rent cannot do the work that actually matters", "every workflow you need runs reliably, in production, at your latency bar"],
  "Deployment readiness": ["no owner, no plan, and questions in this audit you could not answer", "technical leadership, compliance discipline and daily adoption already in place"],
  "Domain depth": ["a generalist offer with no industry a client would name you for", "the firm clients in that industry call first, by name"],
  "Client access": ["no warm routes to a buyer this year", "a hundred plus accounts you could call this quarter"],
  "Delivery capacity": ["no technical delivery: advice only, someone else builds", "a full team that designs, builds and runs engagements end to end"],
  "Vendor independence": ["locked into competing stacks whose story you cannot argue against", "a clean private AI story with no conflicting vendor loyalty underneath"],
};

function pillarBar(p) {
  const cls = p.score < 4 ? "low" : p.score < 7 ? "mid" : "";
  const anchors = PILLAR_ANCHORS[p.name] || ["nothing in place", "fully in place"];
  return `<div class="pillar">
    <div class="p-top"><span>${esc(p.name)}</span><span class="p-score">${p.score.toFixed(1)}/10</span></div>
    <div class="p-bar"><div class="p-typical" title="Typical first pass range"></div><div class="p-fill ${cls}" style="width:${p.score * 10}%"></div></div>
    <div class="p-ruler"><span>0</span><span class="p-r-mid">4</span><span class="p-r-mid2">7</span><span>10</span></div>
    <div class="p-anchors"><span><b>1 looks like:</b> ${esc(anchors[0])}.</span><span><b>10 looks like:</b> ${esc(anchors[1])}.</span></div>
    <div class="p-def">${esc(p.def)}${p.why.length ? " Why your score: " + esc(p.why.join("; ")) + "." : ""}</div>
  </div>`;
}

function svgLineChart(series, labels, w = 640, h = 240) {
  const max = Math.max(...series.flatMap((s) => s.points), 1);
  const px = (i, n) => 56 + (i / (n - 1)) * (w - 76);
  const py = (v) => h - 30 - (v / max) * (h - 60);
  let paths = series.map((s) => {
    const d = s.points.map((v, i) => `${i ? "L" : "M"}${px(i, s.points.length).toFixed(1)},${py(v).toFixed(1)}`).join(" ");
    return `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2.5"/>`;
  }).join("");
  const grid = [0, 0.5, 1].map((f) => `<line x1="56" x2="${w - 20}" y1="${py(max * f)}" y2="${py(max * f)}" stroke="#24262B" stroke-width="1"/><text x="50" y="${py(max * f) + 4}" fill="#8A8F98" font-size="11" text-anchor="end">${fmt(max * f)}</text>`).join("");
  const xlabels = labels.map((l, i) => `<text x="${px(i, labels.length)}" y="${h - 8}" fill="#8A8F98" font-size="11" text-anchor="middle">${esc(l)}</text>`).join("");
  return `<svg viewBox="0 0 ${w} ${h}" role="img" style="width:100%;height:auto">${grid}${paths}${xlabels}</svg>`;
}


function recoveryData(c) {
  // monthly recovery ramp: manual 25/55/80% (stated planning assumptions), voice 60% share from month 3
  const vm = c.voice ? c.voice.annualSaving / 12 : 0;
  const monthly = [];
  for (let m = 1; m <= 12; m++) {
    const manual = (c.monthAtStake || 0) * (m === 1 ? 0.25 : m === 2 ? 0.55 : 0.8);
    const voice = m >= 3 ? vm : 0;
    monthly.push(manual + voice);
  }
  const cum = [];
  monthly.reduce((acc, v, i) => (cum[i] = acc + v, cum[i]), 0);
  const bleedMonthly = (c.monthAtStake || 0) + vm;
  const bleedCum = [];
  for (let m = 1; m <= 12; m++) bleedCum.push(bleedMonthly * m);
  return { monthly, cum, bleedCum, runRate: monthly[3] || monthly[monthly.length - 1], firstBack: monthly[0], yearOne: cum[11] };
}

function recoveryChart(c) {
  const d = recoveryData(c);
  if (!d.yearOne) return "";
  const pts = [0, 1, 2, 3, 5, 8, 11];
  const labels = ["Now", "Day 30", "Day 60", "Day 90", "Month 6", "Month 9", "Month 12"];
  const rec = pts.map((i) => i === 0 ? 0 : d.cum[i - 1]);
  const bleed = pts.map((i) => i === 0 ? 0 : d.bleedCum[i - 1]);
  return `
  <h3 style="margin-top:30px">When the savings start — month one, not year three</h3>
  <p>Two different savings run on two different clocks, and this chart is the fast one. The <b style="color:var(--own)">green line</b> is money recovered as the plan lands: agents take the manual work from day 30${c.voice ? ", and voice volume moves across by day 90" : ""}. The <b style="color:var(--rent)">orange line</b> is what doing nothing keeps costing over the same months. Both are built only from the working above.</p>
  <div class="steps steps-phased" style="margin-top:14px">
    <div class="step"><span class="s-val">${fmt(d.firstBack)}</span><span class="s-when">FIRST MONEY BACK · DAY 30</span><span class="s-hint">Phase 1 lands: the first agent takes the pilot workflow. 25% of the manual bleed recovered in the first month.</span></div>
    <div class="step"><span class="s-val">${fmt(d.runRate)}/mo</span><span class="s-when">RUN RATE · FROM DAY 90</span><span class="s-hint">80% of manual work recovered${c.voice ? " plus the routine share of voice volume" : ""}. This is the monthly rate the plan holds from month 4.</span></div>
    <div class="step"><span class="s-val">${fmt(d.yearOne)}</span><span class="s-when">RECOVERED IN YEAR ONE</span><span class="s-hint">The green line's total after 12 months, from your own figures at the stated conservative shares.</span></div>
    <div class="step"><span class="s-val">${fmt(d.bleedCum[11])}</span><span class="s-when">COST OF DOING NOTHING · YEAR ONE</span><span class="s-hint">The orange line's total: the same 12 months with no plan. The gap between the two lines is the decision.</span></div>
  </div>
  <div class="chart-wrap">
    <div class="chart-legend"><span><i class="lg-dot" style="background:var(--own)"></i>Cumulative money recovered as the plan lands</span><span><i class="lg-dot" style="background:var(--rent)"></i>Cumulative cost of doing nothing</span></div>
    ${svgLineChart([{ name: "bleed", color: "#E9722E", points: bleed }, { name: "rec", color: "#34A66F", points: rec }], labels)}
    <p class="chart-caption"><b>Green line:</b> manual recovery at 25%, 55% then 80% (stated planning assumptions) of your ${fmt(c.monthAtStake || 0)}/month figure${c.voice ? `, plus ${fmt(c.voice.annualSaving / 12)}/month of voice recovery from day 90` : ""} — delivered by Phases 1 to 3 in Part 5. <b>Orange line:</b> your bleed figure carried forward unchanged. Estimates, not guarantees, from your figures only.</p>
  </div>`;
}

function crossoverChart(c, invest) {
  const rentPts = [0, 5, 11, 17, 23, 29, 35].map((m) => c.rentCum[m]);
  const ownPts = rentPts.map(() => invest);
  const labels = ["Now", "6m", "12m", "18m", "24m", "30m", "36m"];
  let crossAt = c.rentCum.findIndex((v) => v >= invest);
  const crossTxt = crossAt >= 0 ? `On your figures, cumulative rent passes this investment in month ${crossAt + 1}. Every month after that, renting costs more than owning did.` : `On your figures, cumulative rent stays under this investment across 36 months. Owning is then a sovereignty and capability decision more than a cost one, and this report says so honestly.`;
  return `<div class="chart-wrap">
    <div class="chart-legend"><span><i class="lg-dot" style="background:var(--rent)"></i>Cumulative rent (your spend, your growth rate)</span><span><i class="lg-dot" style="background:var(--own)"></i>Indicative private deployment investment</span></div>
    ${svgLineChart([{ name: "rent", color: "#E9722E", points: rentPts }, { name: "own", color: "#34A66F", points: ownPts }], labels)}
    <p class="chart-caption">${crossTxt} <b>Orange line:</b> the rent figure from the working above (your stated ${fmt(c.spend)}/month growing at your stated rate), added up month by month. <b>Green line:</b> the indicative investment in owning, which is what Part 5's plan delivers; a band from Origon scoping conversations, not a quote, with run costs scoped per environment. Estimates, not guarantees.</p>
  </div>`;
}

function stepStrip(vals, labels, unit) {
  return `<div class="steps">${vals.map((v, i) => `<div class="step"><span class="s-val">${typeof v === "number" ? fmt(v) : esc(v)}${unit || ""}</span><span class="s-when">${esc(labels[i])}</span></div>`).join("")}</div>`;
}

function verdict15(c) {
  const a = state.answers;
  if (state.lane === "partner") {
    return `You hold ${a.clients ? a.clients.toLowerCase() + " clients" : "client relationships"} and real domain knowledge, but AI work is ${(a.vendors || []).includes("None, we are independent") ? "not yet a revenue line" : "running on someone else's stack and someone else's margin"}. Your weakest pillar is ${c.weakest.name.toLowerCase()} at ${c.weakest.score.toFixed(1)}/10, and the best fit model is ${c.cands[0].title.toLowerCase()} at ${c.cands[0].score.toFixed(1)}/10.`;
  }
  const bits = [];
  if (c.spend > 0) bits.push(`you are paying ${fmt(c.spend)}/month for AI you do not own, on a meter set to ${(a.growth || "grow").toLowerCase()}`);
  if (c.sensitive) bits.push(`${c.dataOut.filter((d) => !/Nothing/.test(d)).map((d) => d.toLowerCase()).join(" and ")} leave the building through those tools`);
  if (c.voice) bits.push(`your ${c.voice.calls.toLocaleString()} daily calls carry roughly ${fmt(c.voice.annualHandled)}/year in handling cost`);
  if (!bits.length) bits.push("your AI footprint is early, which makes this the cheapest moment to choose owning over renting");
  return `In plain terms: ${bits.join("; ")}. The verdict follows your weakest pillar, ${c.weakest.name.toLowerCase()} at ${c.weakest.score.toFixed(1)}/10. The next incident on that pillar sets your timeline, not you.`;
}

function renderReport() {
  const c = state.computed;
  const a = state.answers;
  const isPartner = state.lane === "partner";
  const goalTxt = a.goal || "Not stated";
  const r = $("report");

  const badgeStrip = `
    <div class="badge-strip">
      <div class="badge"><span class="b-label">Type of problem</span><span class="b-val">${c.painkiller ? "Painkiller" : "Vitamin"}</span><span class="b-hint">${c.painkiller ? "It is costing you now. Not insurance: an active, monthly cost." : "Insurance for later. Nothing is bleeding yet, and this report says so."}</span></div>
      <div class="badge"><span class="b-label">${isPartner ? "Best fit model" : "Rent, next 12 months"}</span><span class="b-val">${isPartner ? (c.cands[0].score.toFixed(1) + "/10") : (c.spend ? fmt(c.rentYear1) : "—")}</span><span class="b-hint">${isPartner ? "Score of your strongest partnership model. 8+ is exceptional fit." : (c.spend ? "Your stated spend, projected 12 months at your stated growth rate. Not our number, yours." : "You could not state a spend figure. That is itself a finding, unpacked in Part 2.")}</span></div>
      <div class="badge"><span class="b-label">Readiness</span><span class="b-val">${Math.round(c.avg * 10)}%</span><span class="b-hint">Average of your four pillar scores below. 100% does not exist; 70%+ is strong.</span></div>
      <div class="badge"><span class="b-label">Verdict</span><span class="b-val">${esc(c.verdict)}</span><span class="b-hint">Follows your weakest pillar (${esc(c.weakest.name)}, ${c.weakest.score.toFixed(1)}/10), never your average. Scale in Part 1.</span></div>
      <div class="badge"><span class="b-label">Fix size</span><span class="b-val">${esc(c.fixSize)}</span><span class="b-hint">Small = weeks of focused work · Medium = about a quarter · Large = a phased programme. Yours: ${esc(c.fixSize.toLowerCase())}.</span></div>
    </div>`;

  const bands = isPartner
    ? [["Explore the fit", "under 4", "a conversation, not a contract, is the next step"], ["Build the practice first", "4 to 6.9", "one capability gap to close, then go"], ["Ready to co sell", "7+", "firms here start with live deals"]]
    : [["Locked in and leaking", "under 4", "the meter and the exposure both compound monthly"], ["Renting with exposure", "4 to 6.9", "working today, leaking value and data as you scale"], ["Sovereign", "7+", "data, cost and deployment under your control"]];
  const activeIdx = c.weakest.score < 4 ? 0 : c.weakest.score < 7 ? 1 : 2;
  const gapPts = activeIdx === 0 ? (4 - c.weakest.score).toFixed(1) : activeIdx === 1 ? (7 - c.weakest.score).toFixed(1) : null;
  const scale = `<div class="verdict-scale"><div class="scale-track">${bands.map((b, i) =>
    `<div class="scale-band${i === activeIdx ? " active" : ""}"><span><b>${esc(b[0])}</b> · ${esc(b[1])} · ${esc(b[2])}</span>${i === activeIdx ? `<span class="you-marker">YOU · ${esc(c.weakest.name)} ${c.weakest.score.toFixed(1)}/10</span>` : ""}</div>`).join("")}</div>
    <p class="band-desc">The rule is printed so the verdict is computed, not vibed: it follows your weakest pillar, because a stack is only as sovereign as its most exposed layer. ${gapPts ? `You are ${gapPts} points on your weakest pillar from ${esc(bands[activeIdx + 1][0])}.` : ""} A 10 does not exist. The gap to 10 is the readiness gap the plan below closes.</p></div>`;

  /* Part 2 cost components (Protected Harbor pattern: component cards + how we computed it) */
  let costCards = "", workingBlock = "", mitigateBlock = "";
  if (!isPartner && c.spend > 0) {
    const growEnd = c.spend * c.g;
    const totalMonthly = (c.rentYear1 / 12) + (c.monthAtStake || 0);
    workingBlock = `
    <div class="working">
      <div class="w-head">How the numbers are built — every step shown</div>
      <ul class="w-list">
        <li><b>We asked:</b> what do you spend per month on AI subscriptions and APIs? <b>You said:</b> <span class="trace-answer">"${fmt(c.spend)}"</span>. <b>Read as:</b> your rent today, per month.</li>
        <li><b>We asked:</b> how will usage change over 12 months? <b>You said:</b> <span class="trace-answer">"${esc(a.growth || "estimate")}"</span>. <b>Read as:</b> the bill climbing steadily from ${fmt(c.spend)}/month now to ${fmt(growEnd)}/month by month 12.</li>
        <li><b>So rent, next 12 months</b> = each month's bill added up as it climbs from ${fmt(c.spend)} to ${fmt(growEnd)} = <b>${fmt(c.rentYear1)}</b>. On average that is ${fmt(c.rentYear1 / 12)}/month.</li>
        ${c.hours && c.rate ? `<li><b>We asked:</b> hours per week lost to manual work agents could take, and the loaded hourly cost of those people. <b>You said:</b> <span class="trace-answer">"${c.hours} hours"</span> and <span class="trace-answer">"${fmt(c.rate)}/hour"</span>.</li>
        <li><b>So manual work cost</b> = ${c.hours} hours × ${fmt(c.rate)} × 4.33 weeks in a month = <b>${fmt(c.monthAtStake)}/month</b>.</li>` : ""}
        <li><b>Total bleed</b> = rent per month ${fmt(c.rentYear1 / 12)} + manual work ${fmt(c.monthAtStake || 0)} = <b>${fmt(totalMonthly)}/month</b>. This is the number the plan in Part 5 recovers against.</li>
      </ul>
      <p class="fineprint">Every figure above starts from an answer you typed. Nothing was invented; change the inputs and the outputs change. Estimates, not guarantees.</p>
    </div>`;
    costCards = `<div class="cost-cards">
      <div class="cost-card"><span class="c-val">${fmt(c.rentYear1)}</span><span class="c-label">Rent, next 12 months — the first sum above</span></div>
      <div class="cost-card"><span class="c-val">${c.monthAtStake ? fmt(c.monthAtStake) : "—"}</span><span class="c-label">Manual work cost per month — the second sum above</span></div>
      <div class="cost-card total"><span class="c-val">${fmt(totalMonthly)}</span><span class="c-label">Total estimated bleed per month — the number Part 5 recovers against</span></div>
    </div>`;
    mitigateBlock = `
    <h3 style="margin-top:30px">How Origon removes this spend — line by line</h3>
    <p>Each cost above exists for a specific reason, so each has a specific fix. This table takes every cost line, names what Origon changes, and points to the phase of the plan that delivers it.</p>
    <table class="rpt-table"><tr><th>The cost line</th><th>Why it exists today</th><th>What Origon changes</th><th>What happens to the money</th></tr>
      <tr><td><b>Rent: ${fmt(c.rentYear1)}/year</b><span class="flag-tag">AND CLIMBING AT YOUR STATED RATE</span></td><td style="font-size:13px;color:var(--muted)">You pay per seat and per API call, so the bill grows every time usage grows. The meter belongs to someone else.</td><td style="font-size:13px;color:var(--muted)">${layerTag("AI Runtime")} ${layerTag("Origon Private Cloud")}<span class="flag-tag" style="margin-top:6px">Your model calls move onto Origon's own inference engine on infrastructure you control. The meter is removed, not renegotiated.</span></td><td style="font-size:13px;color:var(--muted)">Becomes a fixed platform cost that does not move when usage doubles. The green line on the chart below is that investment; after the crossover month, this line item is recovered every month. Delivered in Phase 3.</td></tr>
      ${c.monthAtStake ? `<tr><td><b>Manual work: ${fmt(c.monthAtStake)}/month</b><span class="flag-tag">${c.hours} HOURS A WEEK, YOUR FIGURE</span></td><td style="font-size:13px;color:var(--muted)">People are doing routine work by hand that agents could take, and their hours cost ${fmt(c.rate)} each, your figure.</td><td style="font-size:13px;color:var(--muted)">${layerTag("AgenticOS")} ${layerTag("Engineering")}<span class="flag-tag" style="margin-top:6px">Agents built on AgenticOS take the routine share, workflow by workflow, starting with the top ranked initiative.</span></td><td style="font-size:13px;color:var(--muted)">Comes back in stages as each phase lands: 25% by day 30 (${fmt(c.monthAtStake * 0.25)}/month), 55% by day 60, 80% by day 90 (${fmt(c.monthAtStake * 0.8)}/month). Stated planning assumptions applied to your own figure. Delivered in Phases 1 to 3.</td></tr>` : ""}
      ${c.voice ? `<tr><td><b>Voice handling: ${fmt(c.voice.annualHandled)}/year</b><span class="flag-tag">${c.voice.calls.toLocaleString()} CALLS/DAY × ${fmt(c.voice.costPer)}, YOUR FIGURES</span></td><td style="font-size:13px;color:var(--muted)">Every call is handled by a person at ${fmt(c.voice.costPer)} a call, and volume does not fall just because it is expensive.</td><td style="font-size:13px;color:var(--muted)">${layerTag("AI Runtime")} ${layerTag("AgenticOS")}<span class="flag-tag" style="margin-top:6px">Private voice agents take the routine 60% of volume (stated conservative share) on the runtime already carrying 70,000 calls a day elsewhere.</span></td><td style="font-size:13px;color:var(--muted)">Roughly ${fmt(c.voice.annualSaving)}/year recovered at the stated share. Moves across in Phase 3.</td></tr>` : ""}
    </table>
    <p class="fineprint">The honest caveat: owning is an investment, shown as the green line below, so the rent line item is not free from day one. It is recovered from the crossover month onwards, and the chart shows exactly when that is on your figures.</p>`;
  }

  /* Part 3 */
  let exposure = "";
  if (!isPartner) {
    const risky = c.sensitive;
    const rows = (c.tools.length && !c.tools.includes("None yet") ? c.tools : ["No rented AI yet"]).map((t) => {
      const learns = t === "No rented AI yet" ? "Nothing today, which protects you and holds you back in equal measure" :
        c.dataOut.filter((d) => !/Nothing/.test(d)).join(", ") || "Whatever your teams paste in";
      const risk = t === "No rented AI yet" ? "low" : risky ? (c.regulated ? "high" : "med") : "low";
      const label = risk === "high" ? "HIGH RISK" : risk === "med" ? "MEDIUM RISK" : "LOW RISK";
      const closes = t === "No rented AI yet" ? "Start owned: first workflow on private infrastructure, so this table never fills up" : risk === "high" ? "Sovereign boundary: same capability, deployed in your VPC or on premises where your obligations require" : risk === "med" ? "Private inference: move the workload onto owned infrastructure before an obligation attaches" : "A one page data policy keeps this low as usage grows";
      return `<tr><td>${esc(t)}</td><td>${esc(learns)}</td><td><span class="risk-pill risk-${risk}">${label}</span></td><td style="font-size:13px;color:var(--muted)">${esc(closes)}</td></tr>`;
    }).join("");
    const toolCount = c.tools.filter((t) => t !== "None yet").length;
    const overallRisk = !toolCount ? "low" : risky ? (c.regulated ? "high" : "med") : "low";
    const overallLabel = overallRisk === "high" ? "HIGH" : overallRisk === "med" ? "MEDIUM" : "LOW";
    const glanceTxt = !toolCount
      ? "No rented AI in use yet, so nothing is leaving the building today. Your exposure is low, and your opportunity is to never let this table fill up."
      : overallRisk === "high"
        ? `${toolCount} rented tool${toolCount > 1 ? "s" : ""} see ${c.dataOut.filter((d) => !/Nothing/.test(d)).map((d) => d.toLowerCase()).join(" and ")}, while you carry formal obligations (${c.regs.filter((x) => x !== "None of these").join(", ")}) for exactly that data. That combination is the definition of high exposure.`
        : overallRisk === "med"
          ? `${toolCount} rented tool${toolCount > 1 ? "s" : ""} see sensitive data. No formal obligation makes it a breach today, which is why this is medium and not high, but the data is still training and pricing someone else's model.`
          : `${toolCount} rented tool${toolCount > 1 ? "s" : ""} in use, but your answers say nothing sensitive goes in. Low exposure, provided that discipline holds as usage grows.`;
    exposure = `
    <div class="rpt-part"><div class="part-head"><span class="part-num">3</span><h2>The exposure: what leaves the building</h2></div>
      <p>Plainly: every prompt, file and call sent to a rented AI tool travels outside your boundary to someone else's servers. This part shows which of your tools that applies to, what data your answers say goes with it, and how serious that is.</p>
      <div class="glance ${overallRisk}"><div class="glance-head"><span class="risk-pill risk-${overallRisk}">${overallLabel} EXPOSURE</span><b>At a glance</b></div><p>${esc(glanceTxt)}</p></div>
      <div class="legend"><b>Reading the table:</b> each row is one rented tool you pay for. Column two is what your own answers say goes into it. Column three rates it: <b>HIGH</b> means sensitive data is leaving while you carry formal obligations for it · <b>MEDIUM</b> means sensitive data is leaving with no obligation attached, yet · <b>LOW</b> means nothing sensitive goes in. Column four names the fix, detailed in Part 4.</div>
      <table class="rpt-table"><tr><th>Rented tool you pay for</th><th>What your answers say it sees</th><th>How serious</th><th>What closes it</th></tr>${rows}</table>
      ${c.regulated ? `<p class="fineprint">You ticked formal obligations (${esc(c.regs.filter((x) => x !== "None of these").join(", "))}). Origon's deployment boundary is built for exactly this, which is why Part 4 routes regulated workloads to your VPC or premises.</p>` : ""}
      <div class="callout red"><h3>The blind spot — the one thing you're not seeing</h3><p>Every report names one risk the reader did not raise themselves. This is yours.</p><p style="margin-top:8px">${esc(ai("blind_spot"))}</p></div>
      <div class="callout"><h3>The Frankenstein check — connected systems, or bolted on limbs?</h3><p>Our name for what happens when tools get bolted on one at a time until nothing talks to anything: ${c.tools.filter((t) => t !== "None yet").length || "several"} rented sources, separate bills, separate data flows, no single accountable design. The question is not just can you connect another tool, but should you. A private stack connects systems instead of adding limbs: one runtime, one datastore, one deployment boundary. Flagged by your capability coverage pillar (${c.pillars[2].score.toFixed(1)}/10).</p></div>
    </div>
    <p class="bridge">${esc(ai("bridge_map"))}</p>`;
  } else {
    exposure = `
    <div class="rpt-part"><div class="part-head"><span class="part-num">3</span><h2>What you bring, what Origon brings</h2></div>
      <table class="rpt-table"><tr><th>You bring</th><th>Origon brings</th></tr>
      <tr><td>The client relationship and trust already earned</td><td>The full stack: Engineering, AgenticOS, AI Runtime, Origon Private Cloud</td></tr>
      <tr><td>Business process knowledge in ${esc((a.industries || []).join(", ") || "your industries")}</td><td>Own inference engine, speech engines and datastore, no third party APIs underneath</td></tr>
      <tr><td>The workflow that has to work${a.workflow ? `: <span class="trace-answer">"${esc(a.workflow)}"</span>` : ""}</td><td>Deployment where the client's rules require: Origon Cloud, their VPC, or on premises</td></tr>
      <tr><td>Delivery: ${esc(a.delivery || "your engagement model")}</td><td>GPU clouds in Singapore, Manila, Mumbai, Frankfurt and New York; 99.999% uptime and sub 100ms latency, contractual</td></tr></table>
      <div class="callout red"><h3>The blind spot — the one thing you're not seeing</h3><p>${esc(ai("blind_spot"))}</p></div>
    </div>
    <p class="bridge">${esc(ai("bridge_map"))}</p>`;
  }

  const PRACTICE = {
    "Migrate inference to private infrastructure": "Origon moves your model calls off metered third party APIs onto its own inference engine, so the same prompts run at the same quality with the meter and the data flow removed.",
    "Deploy private voice agents on call volume": "Origon's voice runtime takes the routine share of your daily calls, in every language you serve, on infrastructure already carrying 70,000 calls a day elsewhere.",
    "Draw the sovereign data boundary": "Origon deploys models inside your boundary (your VPC or premises), so the data your obligations cover never travels to a third party again.",
    "Pilot one agent on one workflow": "Origon builds one working agent on AgenticOS against your real process, proves it end to end in weeks, and hands you the internal win that funds the rest.",
    "Co branded AI practice on Origon's stack": "Your brand and your client relationship on the front; Origon's engineers, AgenticOS and private cloud doing the delivery behind it.",
    "Referral and co sell motion": "You make the introduction, Origon runs the engagement, you take a share, and your client gets private AI without you building a team first.",
    "White label a vertical agent": "Origon productises one repeatable agent for your best industry under your name, so you sell a product with margins instead of hours.",
  };
  const mapRows = c.cands.slice(0, 4).map((k) => {
    const flag = k.sub.readiness <= 5 ? "Deployment readiness" : c.weakest.name;
    return `<tr><td>${esc(k.title)}<span class="flag-tag">FLAGGED IN PART 1: ${esc(flag.toUpperCase())}</span></td><td>${k.layers.map(layerTag).join(" ")}<span class="flag-tag">${k.layers.map((l) => esc(LAYER_LINKS[l])).join(" · ")}</span></td><td style="font-size:13px;color:var(--muted)">${esc(PRACTICE[k.title] || "Scoped in the working session")}</td></tr>`;
  }).join("");

  const goalCard = `<div class="goal-card">"${esc(goalTxt)}"<span class="g-note">Your 12 month goal, in your words. Every phase below is filtered through this. If a step does not serve it, it did not make the plan.</span></div>`;

  const phases = isPartner ? [
    { days: "PHASE 1 · DAYS 0 TO 30", effort: "LIGHT EFFORT", title: "Scope the workflow that has to work", layers: ["Engineering"], body: `Joint scoping on ${a.workflow ? `your named workflow: "${a.workflow}"` : "your best candidate client workflow"}. Output: a signed pilot definition and the client it lands with.`, rec: "" },
    { days: "PHASE 2 · DAYS 30 TO 60", effort: "MODERATE EFFORT", title: "Build the demo on AgenticOS", layers: ["AgenticOS", "AI Runtime"], body: "Working agent on real (sanitised) process data. Origon builds demos in days, sometimes an afternoon; your team is trained alongside so the capability transfers.", rec: "" },
    { days: "PHASE 3 · DAYS 60 TO 90", effort: "MODERATE EFFORT", title: "Co sell to the first three clients", layers: ["Origon Private Cloud"], body: "Take the working demo to your shortlist. First deployment lands in the environment their rules require. Commercials on a shared model, your relationship stays yours.", rec: "" },
  ] : [
    { days: "PHASE 1 · DAYS 0 TO 30", effort: "MODERATE EFFORT", title: "Pilot the top ranked initiative", layers: c.cands[0].layers, body: `${c.cands[0].desc} Start with one workflow, prove it end to end.`, rec: c.monthAtStake ? `≈ ${fmt(c.monthAtStake * 0.25)}/month recovered (est., from your own figures) · cumulative recovery 25%` : "" },
    { days: "PHASE 2 · DAYS 30 TO 60", effort: "HEAVY EFFORT", title: "Productionise and connect", layers: ["Engineering", "AI Runtime"], body: "Easy to build, hard to productionise: this phase does the hard part. Integrations into your real systems, monitoring, and the reliability bar production demands.", rec: c.monthAtStake ? `≈ ${fmt(c.monthAtStake * 0.55)}/month recovered (est.) · cumulative recovery 55%` : "" },
    { days: "PHASE 3 · DAYS 60 TO 90", effort: "MODERATE EFFORT", title: "Scale behind your own boundary", layers: ["Origon Private Cloud", "AgenticOS"], body: `Second and third workflows onto the same stack.${c.voice ? " Voice volume moves across here: the routine share of your daily calls onto the private voice runtime." : ""} By day 90 the meter belongs to you.`, rec: c.monthAtStake ? `≈ ${fmt(c.monthAtStake * 0.8)}/month recovered (est.) · cumulative recovery 80%` : "" },
  ];
  const phaseHtml = phases.map((p) => `<div class="phase"><div class="ph-head"><div><b>${esc(p.title)}</b><span class="effort-tag">${esc(p.effort)}</span></div><span class="ph-days">${esc(p.days)}</span></div><p style="font-size:14.5px;color:var(--dim)">${esc(p.body)}</p><div class="doneby">Done by: ${p.layers.map(layerTag).join(" ")}</div>${p.rec ? `<div class="ph-recover">▲ ${esc(p.rec)}</div>` : ""}</div>`).join("");

  /* prose TODAY / DAY 90 (Protected Harbor pattern: paragraphs, not bullets) */
  const todayProse = isPartner
    ? `Today you are a ${(a.firm || "firm").toLowerCase()} with real depth in ${esc((a.industries || []).join(" and ") || "your industries")} and ${a.clients ? a.clients.toLowerCase() + " clients" : "a live client base"} who trust you with their processes. When those clients ask about AI, the answer is currently ${(a.vendors || []).length && !(a.vendors || []).includes("None, we are independent") ? "built on vendor stacks you do not control and margins you do not set" : "slideware, because there is no stack behind the advice"}. Your goal is to ${esc((a.goal || "grow").toLowerCase())}, and right now every AI conversation in your accounts is an opening someone else can take.`
    : `Today you are running ${c.spend ? fmt(c.spend) + " a month of rented AI" : "an early AI footprint"} across ${c.tools.filter((t) => t !== "None yet").length || "no"} sources, with usage set to ${esc((a.growth || "grow").toLowerCase())}. ${c.sensitive ? "Sensitive data goes into tools you do not control, " + (c.regulated ? "while you carry formal obligations for exactly that data. " : "with no boundary drawn. ") : "Your data controls are holding, for now. "}${c.voice ? `Your contact centre handles ${c.voice.calls.toLocaleString()} calls a day at ${fmt(c.voice.costPer)} each. ` : ""}${c.hours ? `Your team loses ${c.hours} hours a week to manual work agents could take. ` : ""}Your goal is to ${esc((goalTxt).toLowerCase())}, and the meter you do not own is in the way.`;

  const day90Prose = isPartner
    ? `By day 90 you have a working agent demo you own the story for, built on your named workflow and running on infrastructure your clients' rules allow. Your first deployments are in client environments, commercials are on a shared model, and the relationship stays yours. When a client asks about AI, the answer is a practice, not a pitch.`
    : `By day 90 your first workflow runs on private infrastructure and the boundary is drawn: what is yours stays yours. ${c.monthAtStake ? `Roughly ${fmt(c.monthAtStake * 0.8)}/month of the manual bleed is recovered on your own figures (est.). ` : ""}${c.voice ? "The routine share of your call volume is moving onto the private voice runtime. " : ""}Recovery times, costs and data flows are measured numbers, not estimates, and the meter belongs to you.`;

  const stateCards = `<div class="state-cards">
    <div class="state-card"><span class="s-kicker">TODAY · CURRENT STATE</span><p>${todayProse}</p></div>
    <div class="state-card future"><span class="s-kicker">DAY 90 · FUTURE STATE</span><p>${day90Prose}</p></div>
  </div>`;

  /* why now */
  const whyNow = isPartner
    ? `<div class="callout"><h3>Why now — why this is within reach</h3><p>You already hold the two things Origon cannot buy: the client relationships and the process knowledge. The stack, the GPU clouds and the deployment options already exist and are carrying production load today. The gap is not capability on either side. It is that the two halves have not been put together yet, and that is a 90 day exercise, not a year long one.</p></div>`
    : `<div class="callout"><h3>Why now — why this is within reach</h3><p>${c.tools.length && !c.tools.includes("None yet") ? "Your teams already use AI daily, so adoption is not the fight; ownership is." : "You are early, which means no migration debt and no habits to unwind."} ${c.regulated ? "You already run to a compliance bar, and private deployment slots into that discipline rather than fighting it. " : ""}The stack you would move to is not a roadmap: Origon's inference engine, voice runtime and private cloud carry production load today at 99.999% uptime. The gap is not technology. It is a decision and a 90 day sequence, and the sequence is below.</p></div>`;

  const rankHtml = c.cands.map(rankCard).join("");
  const trace = traceRows();

  /* wider picture: published research + production proof, sources named */
  const wider = isPartner
    ? `<div class="wider">
        <div class="wider-stat"><span class="w-val">70,000</span><span class="w-label">calls a day handled by one Origon voice deployment</span><span class="w-src">SOURCE · ORIGON PRODUCTION DEPLOYMENTS</span></div>
        <div class="wider-stat"><span class="w-val">32</span><span class="w-label">languages on one European service desk, one stack</span><span class="w-src">SOURCE · ORIGON PRODUCTION DEPLOYMENTS</span></div>
        <div class="wider-stat"><span class="w-val">Partner led</span><span class="w-label">Origon's GTM already runs through partners including HCLTech, ITC Infotech, Regenesis and Raft</span><span class="w-src">SOURCE · ORIGON PARTNER PROGRAMME</span></div>
      </div><p class="fineprint">Production figures and named partners, not generated numbers.</p>`
    : `<div class="wider">
        <div class="wider-stat"><span class="w-val">$4.88M</span><span class="w-label">Average total cost of a data breach in 2024</span><span class="w-src">SOURCE · IBM, COST OF A DATA BREACH REPORT 2024</span></div>
        <div class="wider-stat"><span class="w-val">70,000</span><span class="w-label">calls a day on one Origon private voice deployment</span><span class="w-src">SOURCE · ORIGON PRODUCTION DEPLOYMENTS</span></div>
        <div class="wider-stat"><span class="w-val">99.999%</span><span class="w-label">uptime, contractual, because the whole path is owned</span><span class="w-src">SOURCE · ORIGON SERVICE COMMITMENTS</span></div>
      </div><p class="fineprint">Published research and production figures, not generated numbers.</p>`;

  const voiceBlock = c.voice ? `
    <h3 style="margin-top:26px">The voice line item</h3>
    <p>You handle ~${c.voice.calls.toLocaleString()} calls a day at ${fmt(c.voice.costPer)} each${c.voice.langs > 1 ? `, across ${c.voice.langs} languages` : ""}. That is roughly <b>${fmt(c.voice.annualHandled)}</b> a year in handled call cost, from your figures. Applying a conservative 60% automation share for routine volume (est.), private voice agents recover about <b style="color:var(--own)">${fmt(c.voice.annualSaving)}/year</b>${c.voice.langs > 1 ? ", and every extra language costs the stack nothing where it costs a human centre a hiring plan" : ""}.</p>
    <div class="working"><div class="w-head">The voice working, step by step</div><ul class="w-list">
      <li><b>You said:</b> <span class="trace-answer">"${c.voice.calls.toLocaleString()} calls a day"</span> at <span class="trace-answer">"${fmt(c.voice.costPer)} a call"</span>.</li>
      <li><b>Cost of handling those calls</b> = ${c.voice.calls.toLocaleString()} × ${fmt(c.voice.costPer)} × 365 days = <b>${fmt(c.voice.annualHandled)}/year</b>.</li>
      <li><b>One stated assumption:</b> private voice agents take the routine 60% of volume, a deliberately conservative share.</li>
      <li><b>So the recoverable amount</b> = ${fmt(c.voice.annualHandled)} × 60% = <b>${fmt(c.voice.annualSaving)}/year</b>.</li>
    </ul></div>` : "";

  const declineStrips = (!isPartner && c.monthAtStake) ? `
    <h3 style="margin-top:30px">The 90 day decline curve — each drop is a phase of the plan landing</h3>
    <p>This strip is the manual work figure from the working above (${fmt(c.monthAtStake)}/month), and what is still being lost at each checkpoint as the plan in Part 5 lands. The drops are not projections from thin air: each one is a named phase doing a specific thing.</p>
    <div class="steps steps-phased">
      <div class="step"><span class="s-val">${fmt(c.monthAtStake)}</span><span class="s-when">TODAY</span><span class="s-hint">The bleed as you sized it: ${c.hours} hours a week at ${fmt(c.rate)}/hour. Nothing recovered yet.</span></div>
      <div class="step"><span class="s-val">${fmt(c.monthAtStake * 0.75)}</span><span class="s-when">DAY 30 · PHASE 1 LANDS</span><span class="s-hint">The first agent takes the pilot workflow on AgenticOS. 25% of the manual hours come back.</span></div>
      <div class="step"><span class="s-val">${fmt(c.monthAtStake * 0.45)}</span><span class="s-when">DAY 60 · PHASE 2 LANDS</span><span class="s-hint">The agent is productionised and connected to your real systems. Cumulative recovery reaches 55%.</span></div>
      <div class="step"><span class="s-val">${fmt(c.monthAtStake * 0.2)}</span><span class="s-when">DAY 90 · PHASE 3 LANDS</span><span class="s-hint">Second and third workflows on the same stack, behind your boundary. Cumulative recovery reaches 80%.</span></div>
    </div>
    <p class="fineprint">The percentages (25%, 55%, 80%) are stated planning assumptions, deliberately conservative, applied to your own figure. Estimates, not guarantees. The phases themselves are laid out in full in Part 5.</p>` : "";

  r.innerHTML = `
    <p class="eyebrow">The Rented Intelligence Audit · ${isPartner ? "Partner Fit" : "Rent vs Own"} report</p>
    <h1 style="font-size:44px">${esc(c.verdict)}</h1>

    <div class="verdict15"><span class="v-kicker">Your verdict in 15 seconds</span><p>${verdict15(c)}</p></div>

    ${badgeStrip}

    <div class="howfits"><strong>How this report fits together.</strong> <b>1 The verdict:</b> your position scored across four pillars, and where you sit on the scale. <b>2 ${isPartner ? "The models" : "The cost"}:</b> ${isPartner ? "the partnership models ranked, with the maths shown" : "what the gaps stay costing you every month, in your own figures"}. <b>3 ${isPartner ? "The exchange" : "The exposure"}:</b> ${isPartner ? "what each side brings" : "the specific risks your answers point at, including the one you have not named"}. <b>4 The map:</b> every challenge matched to the layer of the stack accountable for fixing it. <b>5 The plan:</b> one initiative first, the maths behind choosing it, and 90 days sequenced. <b>6 The receipts:</b> where every answer you gave went, so you can check our working.</div>

    <div class="rpt-part"><div class="part-head"><span class="part-num">1</span><h2>The verdict</h2></div>
      <p>Where you stand today, scored 0 to 10 from your answers across four pillars. The verdict follows your weakest pillar, because a stack is only as sovereign as its most exposed layer.</p>
      ${scale}
      <div class="legend"><b>How to read the four scores below.</b> Each pillar runs 0 to 10, and each bar states what a 1 and a 10 look like so you have something to compare against. The shaded band on every bar marks 4 to 7, where most organisations land on a first pass: below the band is a live gap, inside it is normal with known holes, above it is genuinely strong. Under 4 is red, 4 to 6.9 amber, 7+ green.</div>
      <div class="pillars">${c.pillars.map(pillarBar).join("")}</div>
    </div>
    <p class="bridge">${esc(ai("bridge_cost"))}</p>

    <div class="rpt-part"><div class="part-head"><span class="part-num">2</span><h2>${isPartner ? "The models, and the maths" : "The cost"}</h2></div>
      ${isPartner ? `<p>Every candidate model is scored on the weighted mix: Impact 35% · Urgency 25% · Readiness 20% · Speed 20%. Bands: 8+ Exceptional fit · 6.5 to 8 Strong candidate · 5 to 6.5 Viable with preparation · under 5 Not yet. A 10 does not exist.</p>${rankHtml}<div class="callout"><h3>Why #1 wins</h3><p>${esc(ai("why_first"))}</p></div>`
      : (c.spend > 0 ? `
      <div class="callout"><h3>Part 2 in one sentence</h3><p>You are paying twice: once in <b>rent</b> for AI you do not own (a bill that grows with usage), and once in <b>hours</b> for manual work that agents could do. Origon removes the first by taking you off the meter and onto owned infrastructure, and recovers the second by putting agents on the work, phase by phase. The rest of this part shows the working for both numbers, then exactly how each one gets removed.</p></div>
      ${workingBlock}
      ${costCards}
      ${voiceBlock}
      ${mitigateBlock}
      ${recoveryChart(c)}
      <h3 style="margin-top:30px">The second clock — when owning the stack outright pays for itself</h3>
      <p>The chart above is the fast clock: recovery that starts in month one. This one is the slow clock, and it is deliberately honest: the structural decision to own your infrastructure instead of renting it. The <b style="color:var(--rent)">orange line</b> is the rent figure from the working above added up month by month as it climbs. The <b style="color:var(--own)">green line</b> is the indicative investment in owning. Where they cross is when the rent line item itself is fully recovered — and the recovery on the fast clock above is flowing the whole time you get there, which is what pays for the journey.</p>
      <div id="invest-row" class="currency-row" style="margin:18px 0 4px"><span>Compare against an indicative private deployment investment:</span></div>
      <div id="crossover-holder"></div>` : `<p>You told us your AI spend is effectively zero or unknown today. That is not a gap in this report; it is a finding. Metered AI spend that nobody can state is the first thing a cost control function fixes, and it is why your cost control pillar reads ${c.pillars[1].score.toFixed(1)}/10.</p>${voiceBlock}`)}
      ${declineStrips}
    </div>
    <p class="bridge">${esc(ai("bridge_exposure"))}</p>

    ${exposure}

    <div class="rpt-part"><div class="part-head"><span class="part-num">4</span><h2>The map: every challenge matched to its fix</h2></div>
      <p>This part does one thing: it takes each challenge surfaced in Parts 1 to 3 and matches it to the specific layer of Origon's stack accountable for fixing it. Problem on the left, owner of the fix in the middle, and what that fix actually looks like in practice on the right. A report that names pain without naming the mapped fix wastes your time; this is the map, and the tag under each challenge shows which Part 1 pillar flagged it, so you can trace challenge, score and fix in one line.</p>
      <table class="rpt-table"><tr><th>The challenge, from your answers</th><th>Which layer owns the fix</th><th>What that looks like in practice</th></tr>${mapRows}</table>
      <div class="callout"><h3>The first workflow</h3><p>${esc(ai("use_case"))}</p></div>
    </div>
    <p class="bridge">${esc(ai("bridge_plan"))}</p>

    <div class="rpt-part"><div class="part-head"><span class="part-num">5</span><h2>The plan</h2></div>
      <p>One initiative first, the maths behind choosing it, and your first 90 days. The first fix takes the biggest bite, then diminishing returns to done.</p>
      ${!isPartner ? `<div class="callout"><h3>The focus — one initiative, not four</h3><p><b>${esc(c.cands[0].title)}.</b> ${esc(c.cands[0].desc)} See ranking item one for the scored rationale.</p></div>
      <h3 style="margin-top:24px">The ranking, and the maths</h3>
      <p class="fineprint" style="margin-bottom:12px">Weights: Impact 35% · Urgency 25% · Readiness 20% · Speed 20%. Bands: 8+ Exceptional fit · 6.5 to 8 Strong candidate · 5 to 6.5 Viable with preparation · under 5 Not yet. A 10 does not exist; the gap to 10 is the readiness gap this plan closes.</p>
      ${rankHtml}<div class="callout"><h3>Why #1 wins</h3><p>${esc(ai("why_first"))}</p></div>` : ""}
      ${whyNow}
      ${goalCard}
      ${stateCards}
      ${phaseHtml}
      <div class="callout"><h3>Start small — the two week version</h3><p>The smallest version of phase one that proves the whole approach: a two week scoped pilot on the top initiative. Small enough to say yes to this week, real enough to prove ROI, and the win that arms you internally for everything above. Start small, stack wins.</p></div>
    </div>

    <div class="rpt-part"><div class="part-head"><span class="part-num">6</span><h2>The receipts</h2></div>
      <p>Every answer you gave changed something in this report. Here is the trace, plus the published figures behind the stakes. Nothing you told us was decorative.</p>
      <table class="rpt-table"><tr><th>Your answer</th><th>Where it went</th></tr>${trace}</table>
      ${state.gaps.length ? `<p class="fineprint">Honestly flagged: ${state.gaps.length} question(s) could not be answered even rephrased (${state.gaps.join(", ")}). These reduced your readiness score rather than being silently guessed.</p>` : ""}
      <h3 style="margin-top:26px">The wider picture — you're not imagining the stakes</h3>
      ${wider}
      <h3 style="margin-top:26px">Appendix: how to read this report</h3>
      <dl class="glossary">
        <dt>The six parts</dt><dd>Part 1 scores you, Part 2 ${isPartner ? "ranks the models" : "prices the gaps"}, Part 3 names the ${isPartner ? "exchange" : "risks"}, Part 4 maps every challenge to its fix, Part 5 sequences the fixes, and Part 6 shows the working.</dd>
        <dt>The verdict</dt><dd>${isPartner ? "Ready to co sell (weakest pillar 7+), Build the practice first (4 to 6.9), Explore the fit (under 4)." : "Sovereign (weakest pillar 7+), Renting with exposure (4 to 6.9), Locked in and leaking (under 4)."} Computed from your weakest pillar, never averaged up.</dd>
        <dt>The four pillars</dt><dd>${c.pillars.map((p) => esc(p.name)).join("; ")}. Each scored 0 to 10 from your answers. Readiness % is simply their average.</dd>
        <dt>Painkiller vs vitamin</dt><dd>Whether this is a wound bleeding now or insurance for later. It sets the honest urgency, in either direction.</dd>
        <dt>The blind spot</dt><dd>The one risk your answers point at that you did not name yourself.</dd>
        <dt>The Frankenstein check</dt><dd>Whether systems work as one design or as parts bolted on over time.</dd>
        ${!isPartner ? `<dt>Cost figures</dt><dd>Computed only from the figures you provided: stated monthly spend grown at your stated rate; stated hours × stated rate; stated calls × stated cost per call × a stated conservative automation share. Estimates, not guarantees.</dd>` : ""}
        <dt>Ranking scores</dt><dd>Weighted 35 Impact / 25 Urgency / 20 Readiness / 20 Speed, out of 10, arithmetic shown per item. A 10 does not exist; the gap to 10 is the readiness gap the plan closes.</dd>
        <dt>Recovery percentages</dt><dd>Conservative, cumulative estimates of how much of the monthly bleed each phase recovers, applied to your own figure.</dd>
        <dt>The four layers</dt><dd>Engineering (${LAYER_LINKS["Engineering"]}); AgenticOS (${LAYER_LINKS["AgenticOS"]}); AI Runtime (${LAYER_LINKS["AI Runtime"]}); Origon Private Cloud (${LAYER_LINKS["Origon Private Cloud"]}).</dd>
      </dl>
    </div>

    <div class="cta-block">
      <h2>A free working session, not a sales call</h2>
      <p class="lede" style="margin:8px auto 0;max-width:560px">Current state on one side of the whiteboard, day 90 on the other${!isPartner && c.spend ? `, and the ${fmt((c.rentYear1 / 12) + (c.monthAtStake || 0))}/month between them` : ""}. Bring business leaders, not just IT: this is a business conversation with engineering underneath.</p>
      <div class="cta-actions">
        <a class="btn" href="${window.CALENDLY_URL}" target="_blank" rel="noopener" onclick="track('cta_book')">Book the working session</a>
        <button class="btn ghost" id="btn-email">Email me this report</button>
        <button class="btn ghost" id="btn-print">Download one pager</button>
        <button class="btn ghost" id="btn-wa">Share summary on WhatsApp</button>
        <button class="btn ghost" id="btn-again">Start again</button>
      </div>
      <p class="sent-note ${state.emailSent ? "" : "hidden"}" id="sent-note">✓ A copy of this report is on its way to ${esc((state.lead && state.lead.email) || "your inbox")}.</p>
      <p class="honesty">Prepared by Navvai for Origon. This report was generated from the answers provided, scored against the methodology in the appendix. It is honest by design: if it says you are in good shape, you are. Where your answers exposed a weakness, the report says so, even where that costs the sale. Forward it freely; the appendix travels with it. Estimates are conservative, from your figures only, and are not guarantees.</p>
    </div>`;

  if (!isPartner && c.spend > 0) {
    const row = $("invest-row");
    const holder = $("crossover-holder");
    if (row && holder) {
      const bands2 = [250000, 500000, 1000000];
      bands2.forEach((b, i) => {
        const chip = document.createElement("button");
        chip.className = "chip" + (i === 1 ? " active" : "");
        chip.textContent = fmt(b);
        chip.onclick = () => { row.querySelectorAll(".chip").forEach((x) => x.classList.remove("active")); chip.classList.add("active"); holder.innerHTML = crossoverChart(c, b); track("invest_band", { band: b }); };
        row.appendChild(chip);
      });
      holder.innerHTML = crossoverChart(c, 500000);
    }
  }

  $("btn-email").onclick = emailReport;
  $("btn-print").onclick = printOnePager;
  $("btn-wa").onclick = shareWhatsApp;
  $("btn-again").onclick = () => { localStorage.removeItem(STORE_KEY); location.href = location.pathname + (CONSULTANT ? "?mode=consultant" : ""); };
  track("report_rendered", { verdict: c.verdict });
}

function traceRows() {
  const qs = state.lane === "partner" ? PARTNER_QS : ENTERPRISE_QS;
  const effects = {
    industry: "Set the lens for every pillar and the compliance routing in Part 4",
    role: "Tuned who the plan speaks to and raised deployment readiness where technical leadership is present",
    goal: "Quoted verbatim in Part 5; every phase filtered through it",
    tools: "Became the rows of the exposure table in Part 3 and the Frankenstein check input",
    spend: "Drives the rent line and cost cards in Part 2; nothing else prices it",
    seats: "Set how steeply renting scales with adoption",
    growth: "Set the slope of the rent curve and the crossover month",
    data: "Scored the data sovereignty pillar and filled the exposure column",
    reg: "Routed deployment options (Origon Cloud, VPC, on premises) and sharpened exposure ratings",
    cc: "Opened or closed the voice section",
    cc_calls: "Raw volume in the voice saving calculation, arithmetic shown in Part 2",
    cc_cost: "Multiplied against volume for the annual handled call cost",
    cc_langs: "Weighted the multilingual argument in the voice section",
    breaks: "Decided painkiller vs vitamin and pushed the matching initiative up the ranking",
    hours: "Sized the money at stake per month and the decline strip",
    rate: "Converted lost hours to money; the only way time became money here",
    firm: "Shaped which partnership models were candidates",
    industries: "Scored domain depth and named your side of the exchange table",
    clients: "Scored client access",
    delivery: "Scored delivery capacity and sized the fix",
    region: "Matched you to Origon's five GPU cloud locations",
    vendors: "Scored vendor independence and the story you can tell clients",
    workflow: "Became the named pilot in phase one of the plan",
  };
  return qs.filter((q) => state.answers[q.id] !== undefined).map((q) => {
    let v = state.answers[q.id];
    if (Array.isArray(v)) v = v.join(", ") || "None";
    if (["spend", "cc_cost", "rate"].includes(q.id) && typeof state.answers[q.id] === "number") v = fmt(state.answers[q.id]);
    return `<tr><td><span class="trace-answer">"${esc(v)}"</span><span class="flag-tag">${esc(q.text)}</span></td><td><span class="trace-arrow">→</span>${esc(effects[q.id] || "Fed the analysis")}</td></tr>`;
  }).join("");
}

/* ---------------- Prism motif (Origon homepage signature) ---------------- */

function drawPrism(svgId, w, h, opts) {
  const svg = document.getElementById(svgId);
  if (!svg) return;
  const colors = ["#E9722E", "#3B82F6", "#34A66F", "#38BDF8"];
  let seed = 42;
  const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
  const apex = { x: w * (opts.apexX || 0.62), y: h / 2 };
  let dots = "";
  const n = opts.dots || 220;
  for (let i = 0; i < n; i++) {
    const depth = rnd(); // 0 far left, 1 near apex
    const x = apex.x - depth * w * 0.55 - rnd() * 20;
    const spreadY = (1 - (x / apex.x)) * h * 0.52;
    const y = apex.y + (rnd() - 0.5) * 2 * spreadY;
    if (x < 4 || y < 4 || y > h - 4) continue;
    const c = colors[Math.floor(rnd() * 4)];
    const s = 2.2 + rnd() * 2.2;
    const op = 0.35 + rnd() * 0.65;
    const dur = (2 + rnd() * 3).toFixed(1);
    dots += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${s.toFixed(1)}" height="${s.toFixed(1)}" rx="1" fill="${c}" opacity="${op.toFixed(2)}">${opts.animate ? `<animate attributeName="opacity" values="${op.toFixed(2)};${(op * 0.25).toFixed(2)};${op.toFixed(2)}" dur="${dur}s" repeatCount="indefinite"/>` : ""}</rect>`;
  }
  let lines = "", labels = "";
  if (opts.labels) {
    const names = [["Engineering", colors[0]], ["AgenticOS", colors[1]], ["AI Runtime", colors[2]], ["Origon Private Cloud", colors[3]]];
    names.forEach((nm, i) => {
      const ty = h * (0.14 + i * 0.24);
      const midX = apex.x + (w - apex.x) * 0.45;
      lines += `<path d="M${apex.x},${apex.y} L${midX},${ty} L${w - 6},${ty}" fill="none" stroke="${nm[1]}" stroke-width="1.4" opacity="0.85"/>`;
      labels += `<text x="${w - 6}" y="${ty - 7}" fill="#fff" font-size="12.5" font-weight="600" text-anchor="end" font-family="Inter,sans-serif">${nm[0]}</text>`;
    });
    lines += `<line x1="${apex.x}" y1="${h * 0.06}" x2="${apex.x}" y2="${h * 0.94}" stroke="#3A3D44" stroke-width="1"/>`;
  }
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  svg.innerHTML = dots + lines + labels;
}

/* ---------------- Gate, email, share, print ---------------- */

function emailSummaryHtml() {
  const c = state.computed;
  return `<div style="border:1px solid #333;border-radius:10px;padding:18px;margin:14px 0">
    <p><b>Verdict:</b> ${esc(c.verdict)} (weakest pillar: ${esc(c.weakest.name)} ${c.weakest.score.toFixed(1)}/10)</p>
    <p><b>Pillars:</b> ${c.pillars.map((p) => `${esc(p.name)} ${p.score.toFixed(1)}/10`).join(" · ")}</p>
    ${c.rentYear1 ? `<p><b>Cost of renting, next 12 months (your figures):</b> ${fmt(c.rentYear1)}</p>` : ""}
    ${c.voice ? `<p><b>Voice saving potential:</b> ~${fmt(c.voice.annualSaving)}/year (est., 60% of routine volume)</p>` : ""}
    ${c.monthAtStake ? `<p><b>Manual work at stake:</b> ~${fmt(c.monthAtStake)}/month (your hours × your rate)</p>` : ""}
    <p><b>First move:</b> ${esc(c.cands[0].title)} — ${esc(c.cands[0].band)} (${c.cands[0].score.toFixed(1)}/10)</p>
    <p style="font-size:12px;color:#888">How to read: the verdict follows the weakest pillar; est. figures apply stated conservative percentages to the reader's own inputs; a 10/10 does not exist and the gap to 10 is the readiness gap the 90 day plan closes.</p>
  </div>`;
}

async function unlockGate() {
  const first = $("g-first").value.trim();
  const last = $("g-last").value.trim();
  const company = $("g-company").value.trim();
  const email = $("g-email").value.trim();
  if (!first || !last || !company || !/.+@.+\..+/.test(email)) {
    $("g-unlock").textContent = "All four fields are required";
    setTimeout(() => { $("g-unlock").textContent = "Unlock my full report"; }, 1600);
    return;
  }
  $("g-unlock").disabled = true;
  $("g-unlock").textContent = "Unlocking…";
  state.lead = { first_name: first, last_name: last, company, email };
  try {
    const r = await fetch("/api/lead", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        first_name: first, last_name: last, company, email,
        role: state.answers.role || state.answers.firm || "",
        industry: state.answers.industry || (state.answers.industries || []).join("; "),
        lane: state.lane, headline: state.computed.teaser, verdict: state.computed.verdict,
        report_html: emailSummaryHtml(),
      }),
    });
    const d = await r.json();
    state.emailSent = !!d.emailed;
  } catch (e) { state.emailSent = false; }
  track("gate_unlocked");
  saveState();
  renderReport();
  show("report");
}

function emailReport() {
  const btn = $("btn-email");
  if (state.lead && state.emailSent !== undefined) {
    // resend attempt through backend; mailto fallback
    fetch("/api/lead", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.assign({}, state.lead, {
        lane: state.lane, verdict: state.computed.verdict, headline: state.computed.teaser,
        role: state.answers.role || "", industry: state.answers.industry || "",
        report_html: emailSummaryHtml(),
      })),
    }).then((r) => r.json()).then((d) => {
      if (d.emailed) { btn.textContent = "Sent ✓"; $("sent-note").classList.remove("hidden"); }
      else mailtoFallback();
    }).catch(mailtoFallback);
  } else mailtoFallback();
  track("email_report");
}

function mailtoFallback() {
  const c = state.computed;
  const body = encodeURIComponent(
    `My Rented Intelligence Audit result\n\nVerdict: ${c.verdict}\nWeakest pillar: ${c.weakest.name} ${c.weakest.score.toFixed(1)}/10\n` +
    (c.rentYear1 ? `Cost of renting next 12 months (my figures): ${fmt(c.rentYear1)}\n` : "") +
    `First move: ${c.cands[0].title}\n\nI would like to book the free working session.`
  );
  location.href = `mailto:info@navvai.com?subject=${encodeURIComponent("Rented Intelligence Audit — " + c.verdict)}&body=${body}`;
}

function shareWhatsApp() {
  const c = state.computed;
  const txt = encodeURIComponent(
    `Our Rented Intelligence Audit verdict: ${c.verdict}. ` +
    (c.rentYear1 ? `Renting AI is costing us ~${fmt(c.rentYear1)} over the next 12 months on our own figures. ` : "") +
    `Weakest pillar: ${c.weakest.name} (${c.weakest.score.toFixed(1)}/10). First move: ${c.cands[0].title}. ${location.origin}`
  );
  window.open(`https://wa.me/?text=${txt}`, "_blank");
  track("share_whatsapp");
}

function printOnePager() {
  const c = state.computed;
  const w = window.open("", "_blank");
  w.document.write(`<html><head><title>Rented Intelligence Audit — one pager</title>
  <style>body{font-family:Arial,sans-serif;color:#111;max-width:720px;margin:24px auto;line-height:1.5}
  h1{font-size:22px}h2{font-size:15px;margin-top:18px;border-bottom:1px solid #ccc;padding-bottom:4px}
  .bar{height:8px;background:#eee;border-radius:4px;margin:4px 0 10px}.fill{height:8px;border-radius:4px;background:#B8860B}
  .small{font-size:11px;color:#555}table{width:100%;border-collapse:collapse;font-size:12px}td,th{border-bottom:1px solid #ddd;text-align:left;padding:5px}</style></head><body>
  <h1>The Rented Intelligence Audit — ${esc(c.verdict)}</h1>
  <p class="small">Prepared by Navvai for Origon · ${new Date().toLocaleDateString("en-GB")} · ${esc((state.lead && state.lead.company) || "")}</p>
  <h2>Pillars (verdict follows the weakest)</h2>
  ${c.pillars.map((p) => `<div><b>${esc(p.name)}</b> ${p.score.toFixed(1)}/10<div class="bar"><div class="fill" style="width:${p.score * 10}%"></div></div></div>`).join("")}
  ${c.rentYear1 ? `<h2>Cost of renting</h2><p>${fmt(c.rentYear1)} over the next 12 months, ${fmt(c.rentCum[35])} over three years, from stated spend of ${fmt(c.spend)}/month grown at the stated rate.</p>` : ""}
  ${c.voice ? `<h2>Voice</h2><p>~${fmt(c.voice.annualSaving)}/year recoverable (est., 60% of routine volume across ${c.voice.calls.toLocaleString()} calls/day at ${fmt(c.voice.costPer)}).</p>` : ""}
  <h2>First move</h2><p><b>${esc(c.cands[0].title)}</b> — ${esc(c.cands[0].band)} (${c.cands[0].score.toFixed(1)}/10). ${esc(c.cands[0].desc)}</p>
  <h2>90 days</h2><p>Pilot the top initiative → productionise and connect → scale behind your own boundary. Two week scoped pilot first: start small, stack wins.</p>
  <h2>How to read this page</h2>
  <p class="small">Verdict bands: ${state.lane === "partner" ? "Ready to co sell (7+), Build the practice first (4 to 6.9), Explore the fit (under 4)" : "Sovereign (7+), Renting with exposure (4 to 6.9), Locked in and leaking (under 4)"}, from the weakest pillar. Est. figures apply stated conservative percentages to the reader's own inputs; estimates, not guarantees. A 10/10 does not exist; the gap to 10 is the readiness gap the plan closes. Questions: info@navvai.com</p>
  <script>window.print()<\/script></body></html>`);
  w.document.close();
  track("one_pager");
}

/* ---------------- Boot ---------------- */

document.querySelectorAll(".lane-card").forEach((b) => {
  b.onclick = () => {
    state.lane = b.dataset.lane;
    state.qIndex = 0; state.answers = {}; state.gaps = []; state.rerouted = {};
    track("lane_selected");
    show("quiz");
    renderQuestion();
    saveState();
  };
});
document.querySelectorAll(".chip.cur").forEach((b) => {
  b.onclick = () => {
    document.querySelectorAll(".chip.cur").forEach((x) => x.classList.remove("active"));
    b.classList.add("active");
    state.cur = b.dataset.cur;
  };
});
$("q-next").onclick = next;
$("q-back").onclick = back;
$("q-notsure").onclick = handleNotSure;
$("g-unlock").onclick = unlockGate;

// resume on refresh (deployed sessions only)
const prior = loadState();
if (prior && !CONSULTANT) {
  $("resume-banner").classList.remove("hidden");
  $("resume-yes").onclick = () => {
    Object.assign(state, prior);
    $("resume-banner").classList.add("hidden");
    // restore currency chip
    document.querySelectorAll(".chip.cur").forEach((x) => x.classList.toggle("active", x.dataset.cur === state.cur));
    show("quiz"); renderQuestion();
  };
  $("resume-no").onclick = () => { localStorage.removeItem(STORE_KEY); $("resume-banner").classList.add("hidden"); };
}

drawPrism("prism", 420, 360, { labels: true, animate: true, dots: 240, apexX: 0.6 });
drawPrism("prism-load", 220, 140, { labels: false, animate: true, dots: 90, apexX: 0.85 });

track("page_view");
