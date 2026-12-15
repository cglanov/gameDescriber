const MODEL = "gemini-2.5-flash";
const STORAGE_STEPS_KEY = "scratch_builder_saved_steps";
const STORAGE_API_KEY = "scratch_builder_api_key";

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

const btnOpenKey = document.getElementById("btn-open-key");
const keyModal = document.getElementById("key-modal");
const keyInput = document.getElementById("key-input");
const btnSaveKey = document.getElementById("btn-save-key");
const btnCancelKey = document.getElementById("btn-cancel-key");

// App State
let conversation = [];
let pendingAction = null;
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

// --- API Key Handling ---

function getApiKey() {
  return localStorage.getItem(STORAGE_API_KEY) || "";
}

function openKeyModal(afterSave = null) {
  pendingAction = afterSave;
  keyInput.value = getApiKey();
  keyModal.classList.remove("hidden");
  keyInput.focus();
}

function closeKeyModal() {
  keyModal.classList.add("hidden");
  pendingAction = null;
}

btnOpenKey.addEventListener("click", () => openKeyModal());
btnCancelKey.addEventListener("click", closeKeyModal);

btnSaveKey.addEventListener("click", () => {
  const key = keyInput.value.trim();
  if (!key) return;
  localStorage.setItem(STORAGE_API_KEY, key);
  const next = pendingAction;
  closeKeyModal();
  if (next) next();
});

// --- Gemini API Call ---

async function callGemini({ contents, systemInstruction, jsonMode = false }) {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new Error("NO_KEY");
  }

  const body = {
    contents,
    systemInstruction: {
      parts: [{ text: systemInstruction }]
    }
  };

  if (jsonMode) {
    body.generationConfig = {
      responseMimeType: "application/json"
    };
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    const msg = errData?.error?.message || "Could not reach the AI. Check your API key.";
    throw new Error(msg);
  }

  const data = await response.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) {
    throw new Error("The AI sent an empty reply. Please try again.");
  }
  return text.trim();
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
  if (!getApiKey()) {
    openKeyModal(() => askForSummary(userMessage, isFreshStart));
    return;
  }

  showError("");
  setLoading(true);

  if (isFreshStart) {
    conversation = [];
  }

  const updatedConversation = [
    ...conversation,
    { role: "user", parts: [{ text: userMessage }] }
  ];

  try {
    const reply = await callGemini({
      contents: updatedConversation,
      systemInstruction: SUMMARY_SYSTEM_PROMPT,
      jsonMode: false
    });

    conversation = [
      ...updatedConversation,
      { role: "model", parts: [{ text: reply }] }
    ];

    summaryText.textContent = reply;
    clarifyInput.value = "";
    showView(viewConfirm);
  } catch (err) {
    if (err.message === "NO_KEY") {
      openKeyModal(() => askForSummary(userMessage, isFreshStart));
    } else {
      showError(err.message);
    }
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

// --- Step 3: Generate Scratch Block Steps ---

const STEPS_SYSTEM_PROMPT = `
You are a Scratch 3.0 teacher helping a 3rd grader build the game or app they just confirmed.
Turn their game idea into step-by-step instructions using real Scratch 3.0 toolbox categories (Motion, Looks, Sound, Events, Control, Sensing, Operators, Variables) and real Scratch block names.

Return ONLY valid JSON with this exact structure:
{
  "chunks": [
    {
      "title": "Short chunk title",
      "steps": [
        "Step 1 text...",
        "Step 2 text..."
      ]
    }
  ]
}

Rules:
- Split the build into 3 to 6 logical chunks (for example: Pick Your Characters, Make Your Hero Move, Add the Goal, Keep Score).
- Put 2 to 5 short, clear steps in each chunk.
- Use simple 3rd-grade language.
- Wrap exact Scratch block names in square brackets, like [when green flag clicked], [forever], or [move 10 steps].
- Mention which color/category in the Scratch toolbox each block comes from.
- Write steps so they sound natural when read aloud by text-to-speech.
`.trim();

async function generateScratchSteps() {
  if (!getApiKey()) {
    openKeyModal(generateScratchSteps);
    return;
  }

  showError("");
  setLoading(true);

  const requestContents = [
    ...conversation,
    {
      role: "user",
      parts: [
        {
          text: "Yes, that is right! Now give me the step-by-step Scratch toolbox block instructions in chunks."
        }
      ]
    }
  ];

  try {
    const raw = await callGemini({
      contents: requestContents,
      systemInstruction: STEPS_SYSTEM_PROMPT,
      jsonMode: true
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
        day: "numeric"
      }),
      chunks: parsed.chunks
    };

    localStorage.setItem(STORAGE_STEPS_KEY, JSON.stringify(savedPayload));
    renderSteps(savedPayload);
    showView(viewSteps);
  } catch (err) {
    if (err.message === "NO_KEY") {
      openKeyModal(generateScratchSteps);
    } else {
      showError(err.message);
    }
  } finally {
    setLoading(false);
  }
}

btnConfirm.addEventListener("click", generateScratchSteps);

// --- Render Steps & Read Aloud ---

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}

function formatStepHtml(stepText) {
  const safe = escapeHtml(stepText);
  return safe.replace(/\[([^\]]+)\]/g, '<span class="scratch-block">$1</span>');
}

function stripBracketsForSpeech(text) {
  return text.replace(/\[([^\]]+)\]/g, "$1");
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
    ...chunk.steps.map((step, i) => `Step ${i + 1}. ${stripBracketsForSpeech(step)}`)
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
      li.innerHTML = formatStepHtml(step);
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
