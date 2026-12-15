const WORKER_URL = "https://YOUR-WORKER-NAME.YOUR-SUBDOMAIN.workers.dev";
const STORAGE_STEPS_KEY = "scratch_builder_saved_steps";

// DOM Elements
const viewInput = document.getElementById("view-input");
const viewConfirm = document.getElementById("view-confirm");
const viewSteps = document.getElementById("view-steps");
const loadingEl = document.getElementById("loading");
const errorBox = document.getElementById("error-box");

const ideaInput = document.getElementById("idea-input");
const btnStart = document.getElementById("btn-start");

const summaryText = document.getElementById("summary-text");
const btnConfirm = document.getElementById("btn-confirm");
const clarifyInput = document.getElementById("clarify-input");
const btnClarify = document.getElementById("btn-clarify");

const stepsDateEl = document.getElementById("steps-date");
const btnNew = document.getElementById("btn-new");
const stepsContainer = document.getElementById("steps-container");

// App State
let conversation = [];
let speakingChunkIndex = null;

// --- View Helpers ---

function showView(view) {
  viewInput.classList.add("hidden");
  viewConfirm.classList.add("hidden");
  viewSteps.classList.add("hidden");
  view.classList.remove("hidden");
}

function setLoading(isLoading) {
  loadingEl.classList.toggle("hidden", !isLoading);
  btnStart.disabled = isLoading;
  btnConfirm.disabled = isLoading;
  btnClarify.disabled = isLoading;
}

function showError(message) {
  if (!message) {
    errorBox.classList.add("hidden");
    errorBox.textContent = "";
    return;
  }
  errorBox.textContent = message;
  errorBox.classList.remove("hidden");
}

// --- Cloudflare Worker Proxy Call ---

async function callAI({ contents, systemInstruction, jsonMode = false }) {
  const response = await fetch(WORKER_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contents, systemInstruction, jsonMode }),
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || "Could not reach the AI. Please try again.");
  }

  if (!data.text) {
    throw new Error("The AI sent an empty reply. Please try again.");
  }

  return data.text;
}

// --- Step 1 & 2: Summarize & Clarify ---

const SUMMARY_SYSTEM_PROMPT = `
You are helping a 3rd grader plan a game or app in Scratch.
Summarize what you think the child wants their Scratch game or app to do.
Rules:
- Use very simple English written for an 8-year-old (3rd grade reading level).
- Keep it short: 3 to 5 friendly sentences.
- Do not mention Scratch code blocks yet.
- Do not include markdown, bullet symbols, or headings.
- If the user clarifies or changes something, update your whole summary to include their changes.
`.trim();

async function askForSummary(userMessage, isFreshStart) {
  showError("");
  setLoading(true);

  if (isFreshStart) {
    conversation = [];
  }

  const updatedConversation = [
    ...conversation,
    { role: "user", parts: [{ text: userMessage }] },
  ];

  try {
    const reply = await callAI({
      contents: updatedConversation,
      systemInstruction: SUMMARY_SYSTEM_PROMPT,
      jsonMode: false,
    });

    conversation = [
      ...updatedConversation,
      { role: "model", parts: [{ text: reply }] },
    ];

    summaryText.textContent = reply;
    clarifyInput.value = "";
    showView(viewConfirm);
  } catch (err) {
    showError(err.message);
  } finally {
    setLoading(false);
  }
}

btnStart.addEventListener("click", () => {
  const idea = ideaInput.value.trim();
  if (!idea) return;
  askForSummary(idea, true);
});

btnClarify.addEventListener("click", () => {
  const note = clarifyInput.value.trim();
  if (!note) return;
  askForSummary(note, false);
});

clarifyInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    btnClarify.click();
  }
});

// --- Step 3: Generate Scratch 3.0 Blockly Steps ---

const STEPS_SYSTEM_PROMPT = `
You are a Scratch 3.0 teacher helping a 3rd grader build the game or app they just confirmed.
Turn their game idea into step-by-step instructions using real Scratch 3.0 toolbox categories (Motion, Looks, Sound, Events, Control, Sensing, Operators, Variables) and real Scratch 3.0 block syntax.

Rules:
- Split the build into 3 to 5 logical chunks (for example: Pick Your Characters, Make Your Hero Move, Add the Goal, Keep Score).
- Put 2 to 4 short, clear steps in each chunk.
- Use simple 3rd-grade language.
- Every Scratch block MUST be wrapped in double curly braces {{...}} using valid scratchblocks syntax and ending with :: category (motion, looks, sound, events, control, sensing, operators, or variables):
  * Number inputs use parentheses: {{move (10) steps :: motion}} or {{go to x: (0) y: (0) :: motion}}
  * Text inputs use square brackets (never double quotes): {{say [You win!] for (2) seconds :: looks}}
  * Dropdowns end with v inside square brackets: {{when [space v] key pressed :: events}}, {{go to [mouse-pointer v] :: motion}}
  * Hat and C blocks: {{when green flag clicked :: events}}, {{forever :: control}}, {{repeat (10) :: control}}, {{if <touching [Star v]?> then :: control}}
  * Boolean hexagons and reporter ovals: {{<touching [edge v]?> :: sensing}}, {{(pick random (1) to (10)) :: operators}}, {{change [score v] by (1) :: variables}}
- Mention which color/category in the Scratch toolbox each block comes from.
- Write steps so they sound natural when read aloud.
`.trim();

async function generateScratchSteps() {
  showError("");
  setLoading(true);

  const requestContents = [
    ...conversation,
    {
      role: "user",
      parts: [
        {
          text: "Yes, that is right! Now give me the step-by-step Scratch toolbox block instructions in chunks.",
        },
      ],
    },
  ];

  try {
    const raw = await callAI({
      contents: requestContents,
      systemInstruction: STEPS_SYSTEM_PROMPT,
      jsonMode: true,
    });

    const cleaned = raw.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
    const parsed = JSON.parse(cleaned);

    if (!Array.isArray(parsed.chunks) || parsed.chunks.length === 0) {
      throw new Error("Could not read the steps. Please try again.");
    }

    const savedPayload = {
      createdAt: new Date().toLocaleDateString(undefined, {
        year: "numeric",
        month: "long",
        day: "numeric",
      }),
      chunks: parsed.chunks,
    };

    localStorage.setItem(STORAGE_STEPS_KEY, JSON.stringify(savedPayload));
    renderSteps(savedPayload);
    showView(viewSteps);
  } catch (err) {
    showError(err.message);
  } finally {
    setLoading(false);
  }
}

btnConfirm.addEventListener("click", generateScratchSteps);

// --- Scratch 3.0 Blockly SVG Rendering ---

const CATEGORY_COLORS = {
  motion: { fill: "#4C97FF", stroke: "#3373CC" },
  looks: { fill: "#9966FF", stroke: "#774DCB" },
  sound: { fill: "#CF63CF", stroke: "#BD42BD" },
  events: { fill: "#FFBF00", stroke: "#CC9900" },
  control: { fill: "#FFAB19", stroke: "#CF8B17" },
  sensing: { fill: "#5CB1D6", stroke: "#2E8EB8" },
  operators: { fill: "#59C059", stroke: "#389438" },
  variables: { fill: "#FF8C1A", stroke: "#DB6E00" },
  custom: { fill: "#FF6680", stroke: "#FF3355" },
};

function createFallbackBlockSvg(rawCode) {
  const catMatch = rawCode.match(/::\s*([a-z]+)/i);
  const category = catMatch ? catMatch[1].toLowerCase() : "motion";
  const palette = CATEGORY_COLORS[category] || CATEGORY_COLORS.motion;
  const label = rawCode.replace(/\s*::\s*[a-z]+/gi, "").trim();

  const textWidth = Math.max(90, label.length * 8.6);
  const w = Math.round(textWidth + 28);
  const h = 38;

  // Scratch 3.0 puzzle-piece stack block path (top notch + bottom tab)
  const d = [
    `M 0 4`,
    `A 4 4 0 0 1 4 0`,
    `L 12 0 L 16 4 L 28 4 L 32 0`,
    `L ${w - 4} 0 A 4 4 0 0 1 ${w} 4`,
    `L ${w} ${h - 4} A 4 4 0 0 1 ${w - 4} ${h}`,
    `L 32 ${h} L 28 ${h + 4} L 16 ${h + 4} L 12 ${h}`,
    `L 4 ${h} A 4 4 0 0 1 0 ${h - 4}`,
    `Z`,
  ].join(" ");

  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("width", String(w + 2));
  svg.setAttribute("height", String(h + 6));
  svg.setAttribute("viewBox", `-1 -1 ${w + 2} ${h + 6}`);

  const path = document.createElementNS(svgNS, "path");
  path.setAttribute("d", d);
  path.setAttribute("fill", palette.fill);
  path.setAttribute("stroke", palette.stroke);
  path.setAttribute("stroke-width", "1.5");

  const text = document.createElementNS(svgNS, "text");
  text.setAttribute("x", "12");
  text.setAttribute("y", "24");
  text.setAttribute("fill", "#FFFFFF");
  text.setAttribute("font-family", "Helvetica Neue, Helvetica, Arial, sans-serif");
  text.setAttribute("font-size", "14");
  text.setAttribute("font-weight", "700");
  text.textContent = label;

  svg.appendChild(path);
  svg.appendChild(text);
  return svg;
}

function buildScratchBlockElement(blockCode) {
  const wrap = document.createElement("span");
  wrap.className = "scratch-svg-wrap";
  wrap.setAttribute("role", "img");
  wrap.setAttribute("aria-label", cleanBlockForSpeech(blockCode));

  if (window.scratchblocks) {
    try {
      const doc = window.scratchblocks.parse(blockCode);
      const svg = window.scratchblocks.render(doc, {
        style: "scratch3",
        scale: 0.72,
      });
      if (svg) {
        wrap.appendChild(svg);
        return wrap;
      }
    } catch {
      // Fall through to local Scratch SVG generator
    }
  }

  wrap.appendChild(createFallbackBlockSvg(blockCode));
  return wrap;
}

function renderStepContent(li, stepText) {
  li.innerHTML = "";
  // Supports {{block code :: category}} and legacy [block code] from earlier saves
  const tokenRegex = /\{\{([\s\S]+?)\}\}|\[([^\]]+)\]/g;
  let lastIndex = 0;
  let match;

  while ((match = tokenRegex.exec(stepText)) !== null) {
    if (match.index > lastIndex) {
      li.appendChild(
        document.createTextNode(stepText.slice(lastIndex, match.index))
      );
    }
    const blockCode = (match[1] || match[2]).trim();
    li.appendChild(buildScratchBlockElement(blockCode));
    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < stepText.length) {
    li.appendChild(document.createTextNode(stepText.slice(lastIndex)));
  }
}

// --- Read Aloud (Text-to-Speech) ---

function cleanBlockForSpeech(blockCode) {
  return blockCode
    .replace(/\s*::\s*[a-z]+/gi, "")
    .replace(/\[([^\]]+?)\s+v\]/g, "$1")
    .replace(/[\[\]()<>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanStepForSpeech(stepText) {
  return stepText
    .replace(/\{\{([\s\S]+?)\}\}/g, (_, code) => cleanBlockForSpeech(code))
    .replace(/\[([^\]]+)\]/g, (_, code) => cleanBlockForSpeech(code));
}

function stopSpeech() {
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
  speakingChunkIndex = null;
  updateSpeakButtons();
}

function updateSpeakButtons() {
  const buttons = stepsContainer.querySelectorAll(".btn-speak");
  buttons.forEach((btn) => {
    const idx = Number(btn.dataset.chunkIndex);
    if (idx === speakingChunkIndex) {
      btn.textContent = "⏹ Stop";
      btn.classList.remove("btn-purple");
      btn.classList.add("btn-orange");
    } else {
      btn.textContent = "🔊 Read Aloud";
      btn.classList.remove("btn-orange");
      btn.classList.add("btn-purple");
    }
  });
}

function toggleReadChunk(chunk, index) {
  if (!("speechSynthesis" in window)) {
    showError("Read aloud is not supported in this browser.");
    return;
  }

  if (speakingChunkIndex === index) {
    stopSpeech();
    return;
  }

  window.speechSynthesis.cancel();

  const spokenParts = [
    chunk.title,
    ...chunk.steps.map(
      (step, i) => `Step ${i + 1}. ${cleanStepForSpeech(step)}`
    ),
  ];

  const utterance = new SpeechSynthesisUtterance(spokenParts.join(". "));
  utterance.rate = 0.92;
  utterance.onend = () => {
    speakingChunkIndex = null;
    updateSpeakButtons();
  };
  utterance.onerror = () => {
    speakingChunkIndex = null;
    updateSpeakButtons();
  };

  speakingChunkIndex = index;
  updateSpeakButtons();
  window.speechSynthesis.speak(utterance);
}

function renderSteps(data) {
  stopSpeech();
  stepsDateEl.textContent = data.createdAt;
  stepsContainer.innerHTML = "";

  data.chunks.forEach((chunk, index) => {
    const card = document.createElement("article");
    card.className = "card";

    const header = document.createElement("div");
    header.className = "chunk-header";

    const title = document.createElement("h2");
    title.className = "chunk-title";
    title.textContent = `${index + 1}. ${chunk.title}`;

    const speakBtn = document.createElement("button");
    speakBtn.type = "button";
    speakBtn.className = "btn btn-purple btn-speak";
    speakBtn.dataset.chunkIndex = String(index);
    speakBtn.textContent = "🔊 Read Aloud";
    speakBtn.addEventListener("click", () => toggleReadChunk(chunk, index));

    header.appendChild(title);
    header.appendChild(speakBtn);

    const list = document.createElement("ol");
    list.className = "step-list";

    chunk.steps.forEach((step) => {
      const li = document.createElement("li");
      renderStepContent(li, step);
      list.appendChild(li);
    });

    card.appendChild(header);
    card.appendChild(list);
    stepsContainer.appendChild(card);
  });
}

// --- Clear Steps & Start Over ---

btnNew.addEventListener("click", () => {
  if (!window.confirm("Clear these steps and make a new game?")) return;
  stopSpeech();
  localStorage.removeItem(STORAGE_STEPS_KEY);
  conversation = [];
  ideaInput.value = "";
  clarifyInput.value = "";
  showError("");
  showView(viewInput);
});

// --- Load Saved Steps on Startup ---

(function init() {
  const saved = localStorage.getItem(STORAGE_STEPS_KEY);
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      if (parsed && Array.isArray(parsed.chunks) && parsed.chunks.length > 0) {
        renderSteps(parsed);
        showView(viewSteps);
        return;
      }
    } catch {
      localStorage.removeItem(STORAGE_STEPS_KEY);
    }
  }
  showView(viewInput);
})();
