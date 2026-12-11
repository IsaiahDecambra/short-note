import { $ } from "./util.js";

const TILES = [
  { label: "Red Star", sym: "★", cls: "c-red" },
  { label: "Blue Circle", sym: "●", cls: "c-blue" },
  { label: "Green Triangle", sym: "▲", cls: "c-green" },
  { label: "Yellow Square", sym: "■", cls: "c-yellow" },
  { label: "Red Circle", sym: "●", cls: "c-red" },
  { label: "Blue Star", sym: "★", cls: "c-blue" },
  { label: "Green Square", sym: "■", cls: "c-green" },
  { label: "Yellow Triangle", sym: "▲", cls: "c-yellow" },
  { label: "Red Triangle", sym: "▲", cls: "c-red" }
];
const TARGETS = [1, 4, 8];
const NOTE = "2BC 5RC 9RT";

let step = 0;
let solved = false;

function tileEl(idx, mode) {
  const t = TILES[idx];
  const el = document.createElement("div");
  el.className = "tile";
  if (mode === "faces") {
    el.innerHTML = `
      <span class="tile-num">${idx + 1}</span>
      <div class="symbol ${t.cls}">${t.sym}</div>
      <div class="sym-label">${t.label}</div>
    `;
  } else {
    el.innerHTML = `<div class="tile-hidden-num">${idx + 1}</div>`;
  }
  return el;
}

function renderTargets() {
  const wrap = $("tutTargets");
  wrap.innerHTML = "";
  TARGETS.forEach((idx) => {
    const t = TILES[idx];
    const chip = document.createElement("div");
    chip.className = "target-chip";
    chip.innerHTML = `<span class="${t.cls}" style="font-size:1.15rem;">${t.sym}</span><span>${t.label}</span>`;
    wrap.appendChild(chip);
  });
}

function setFeedback(text, kind) {
  const el = $("tutFeedback");
  el.textContent = text;
  el.className = "fb-status " + (kind || "wait");
}

function renderQuizGrid(correctIdx, promptLabel) {
  const grid = $("tutGrid");
  grid.style.display = "";
  grid.innerHTML = "";
  TILES.forEach((t, idx) => {
    const el = tileEl(idx, "faces");
    el.classList.add("clickable");
    el.addEventListener("click", () => {
      if (idx === correctIdx) {
        el.classList.add("hit");
        solved = true;
        setFeedback("Correct — that is tile " + (idx + 1) + ".", "ok");
        $("btnTutNext").classList.remove("hide");
      } else {
        setFeedback("That is tile " + (idx + 1) + ", the " + t.label + ". Find the " + promptLabel + ".", "bad");
        const targetEl = grid.children[correctIdx];
        if (targetEl) targetEl.classList.add("hit");
      }
    });
    grid.appendChild(el);
  });
}

function renderHiddenGrid(onPick) {
  const grid = $("tutGrid");
  grid.style.display = "";
  grid.innerHTML = "";
  TILES.forEach((t, idx) => {
    const el = tileEl(idx, "hidden");
    if (onPick) {
      el.classList.add("clickable");
      el.addEventListener("click", () => onPick(idx, el));
    }
    grid.appendChild(el);
  });
}

function renderStep() {
  solved = false;
  $("tutProgress").textContent = "Step " + (step + 1) + " of 7";
  $("tutFeedback").textContent = "";
  const choices = $("tutChoices");
  choices.innerHTML = "";
  const next = $("btnTutNext");
  next.classList.remove("hide");
  $("btnTutBack").classList.toggle("hide", step === 0);
  renderTargets();

  if (step === 0) {
    $("tutText").textContent = "You will play both roles. First you are Player 1, the Looker. Player 2, the Picker, must find 3 target tiles using only your note.";
    $("tutGrid").style.display = "none";
    $("tutTargets").style.display = "none";
    next.textContent = "Next";
  } else if (step === 1) {
    $("tutText").textContent = "Memorize all 9 tiles and their numbers. Player 2 has to find these 3 tiles:";
    $("tutTargets").style.display = "";
    const grid = $("tutGrid");
    grid.style.display = "";
    grid.innerHTML = "";
    TILES.forEach((t, idx) => grid.appendChild(tileEl(idx, "faces")));
    next.textContent = "I've memorized it";
  } else if (step === 2) {
    $("tutText").textContent = "Quick check before you write your note: click the Blue Circle.";
    $("tutTargets").style.display = "none";
    renderQuizGrid(1, "Blue Circle");
    next.classList.add("hide");
    next.textContent = "Next";
  } else if (step === 3) {
    $("tutText").textContent = "Now write your note. Tile numbers plus the first letters of the color and shape work best. Which note tells Player 2 where all 3 targets are?";
    $("tutTargets").style.display = "none";
    renderHiddenGrid(null);
    const options = [
      { text: "2BC 5RC", correct: false, why: "That only tells Player 2 about 2 of the 3 targets." },
      { text: "All the circles", correct: false, why: "One target is a triangle, not a circle. Be exact." },
      { text: NOTE, correct: true, why: "" }
    ];
    options.forEach((opt) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn btn-ghost tut-choice";
      b.textContent = opt.text;
      b.addEventListener("click", () => {
        if (opt.correct) {
          solved = true;
          setFeedback("Correct. That note fits in just " + NOTE.length + " characters.", "ok");
          next.classList.remove("hide");
        } else {
          setFeedback(opt.why, "bad");
        }
      });
      choices.appendChild(b);
    });
    next.classList.add("hide");
    next.textContent = "Next";
  } else if (step === 4) {
    $("tutText").textContent = "Now you are Player 2, the Picker. Your note says: " + NOTE + ". The 2 means tile 2 is BC — Blue Circle. Which tile is RC, the Red Circle?";
    $("tutTargets").style.display = "";
    renderHiddenGrid((idx, el) => {
      if (idx === 4) {
        el.classList.remove("clickable");
        el.classList.add("hit");
        const t = TILES[idx];
        el.innerHTML = `
          <span class="tile-num">${idx + 1}</span>
          <div class="symbol ${t.cls}">${t.sym}</div>
          <div class="sym-label">${t.label}</div>
        `;
        solved = true;
        setFeedback("Correct — tile 5 is the Red Circle.", "ok");
        next.classList.remove("hide");
      } else {
        setFeedback("Tile " + (idx + 1) + " is not the Red Circle. Check your note: RC is tile 5.", "bad");
      }
    });
    next.classList.add("hide");
    next.textContent = "Next";
  } else if (step === 5) {
    $("tutText").textContent = "One target left. Which tile is RT, the Red Triangle?";
    $("tutTargets").style.display = "";
    renderHiddenGrid((idx, el) => {
      if (idx === 8) {
        el.classList.remove("clickable");
        el.classList.add("hit");
        const t = TILES[idx];
        el.innerHTML = `
          <span class="tile-num">${idx + 1}</span>
          <div class="symbol ${t.cls}">${t.sym}</div>
          <div class="sym-label">${t.label}</div>
        `;
        solved = true;
        setFeedback("Correct — tile 9 is the Red Triangle.", "ok");
        next.classList.remove("hide");
      } else {
        setFeedback("Tile " + (idx + 1) + " is not the Red Triangle. Check your note: RT is tile 9.", "bad");
      }
    });
    next.classList.add("hide");
    next.textContent = "Next";
  } else {
    $("tutText").textContent = "All 3 targets found. That is the whole game: memorize, write a tiny note, then use it to find the targets. In a real game the grid and targets are different every round, and you swap roles each round.";
    $("tutTargets").style.display = "none";
    const grid = $("tutGrid");
    grid.style.display = "";
    grid.innerHTML = "";
    TILES.forEach((t, idx) => {
      const el = tileEl(idx, "faces");
      if (TARGETS.includes(idx)) el.classList.add("hit");
      grid.appendChild(el);
    });
    next.textContent = "Finish";
    setFeedback("Tutorial complete.", "ok");
  }
}

export function openTutorial() {
  step = 0;
  renderStep();
  $("tutorialModal").classList.remove("hide");
  document.documentElement.style.overflow = "hidden";
  $("btnCloseTutorial").focus();
}

export function closeTutorial() {
  $("tutorialModal").classList.add("hide");
  document.documentElement.style.overflow = "";
}

export function initTutorial() {
  $("btnTutorial").addEventListener("click", openTutorial);
  $("btnCloseTutorial").addEventListener("click", closeTutorial);
  $("tutorialModal").addEventListener("click", (e) => {
    if (e.target === $("tutorialModal")) closeTutorial();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("tutorialModal").classList.contains("hide")) closeTutorial();
  });
  $("btnTutBack").addEventListener("click", () => {
    if (step > 0) {
      step -= 1;
      renderStep();
    }
  });
  $("btnTutNext").addEventListener("click", () => {
    if (step >= 6) {
      closeTutorial();
      return;
    }
    step += 1;
    renderStep();
  });
}
