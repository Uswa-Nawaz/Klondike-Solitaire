// Klondike Solitaire - the web page's JavaScript.
//
// This file contains NO game rules and keeps NO copy of the game.
// It does three things:
//   1. Load Python (Pyodide) and the engine files into the browser.
//   2. Draw the table from bridge.get_state() (the render function).
//   3. Turn taps, drags and double-taps into bridge calls, then draw the
//      table again.
// The only things it remembers are display-only: which card is selected
// (like selected_card_id in the desktop version's table_view.py) and,
// while a finger or mouse button is down, the press or drag in progress.

// ---------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------

// The Python files Pyodide needs, relative to this page (web/index.html).
// The engine is downloaded from src/, so there is only ONE copy of the rules.
const PYTHON_FILES = [
  "../src/data_structures.py",
  "../src/card.py",
  "../src/game.py",
  "bridge.py",
];

// "︎" asks for the plain text symbol, so phones don't draw emoji hearts.
const SUIT_SYMBOLS = {
  hearts: "♥︎",
  diamonds: "♦︎",
  clubs: "♣︎",
  spades: "♠︎",
};

// How much of a covered card shows in a column (as a part of the card height),
// the same values as the desktop version.
const FACE_DOWN_GAP = 0.11;
const FACE_UP_GAP = 0.23;
const WASTE_FAN_GAP = 0.28; // Draw 3 sideways overlap (part of the card width)

const HINT = "Drag a card, or click it and then click where it should go. Double-click sends a card to a foundation.";
const MESSAGE_DURATION_MS = 3000;

// A press becomes a drag only after the pointer moves this far (pixels).
// Fingers wobble more than mice, so touch gets a bigger allowance.
const DRAG_THRESHOLD_MOUSE = 6;
const DRAG_THRESHOLD_TOUCH = 10;

// Tapping the selected card again within this time sends it to a foundation.
const DOUBLE_TAP_MS = 350;

// ---------------------------------------------------------------------
// Page elements and the small amount of page state
// ---------------------------------------------------------------------

const table = document.getElementById("table");
const messageBar = document.getElementById("message-bar");
const playButton = document.getElementById("play-button");
const loadStatus = document.getElementById("load-status");
const undoButton = document.getElementById("undo-button");
const redoButton = document.getElementById("redo-button");

let bridge = null;      // the Python bridge module, once Pyodide has loaded it
let selected = null;    // the selected card: { cardId: "7H", pile: "tableau_2", time: ... }, or null
let press = null;       // the mouse button / finger that is down right now, or null
let drag = null;        // the cards being dragged right now, or null
let messageTimer = null;

// =====================================================================
// 1. Loading Python
// =====================================================================

async function startPython() {
  try {
    // loadPyodide comes from the <script> tag in index.html. If that
    // download failed, it does not exist and we jump to "catch".
    const pyodide = await loadPyodide();

    // Copy each .py file into Pyodide's own (in-memory) folder, where
    // Python's "import" can find it.
    for (const path of PYTHON_FILES) {
      const response = await fetch(path, { cache: "no-cache" });
      if (!response.ok) {
        throw new Error(`Could not download ${path} (status ${response.status})`);
      }
      const fileName = path.split("/").pop(); // ../src/game.py -> game.py
      pyodide.FS.writeFile(fileName, await response.text());
    }

    bridge = pyodide.pyimport("bridge"); // a normal Python import
    playButton.disabled = false;
    playButton.textContent = "Play";
    loadStatus.hidden = true;
  } catch (error) {
    console.error(error);
    playButton.textContent = "Unavailable";
    loadStatus.textContent = "Couldn't load Python — check your connection";
    loadStatus.classList.add("error");
  }
}

// Every call into Python goes through here. If Python raises an error,
// the player sees a friendly message and the page keeps working.
// Returns the call's result, or null if it failed.
function callBridge(action) {
  if (bridge === null) {
    return null;
  }
  try {
    return action();
  } catch (error) {
    console.error(error);
    showMessage("Something went wrong — please try that again.", true);
    return null;
  }
}

function getState() {
  return callBridge(() => JSON.parse(bridge.get_state()));
}

// =====================================================================
// 2. Drawing the table
// =====================================================================

// Rebuild the whole table from a fresh state. 52 cards are quick to
// redraw, and drawing everything from scratch means the page can never
// show an old position.
function render() {
  const state = getState();
  if (state === null) {
    return;
  }

  // Top row: stock, waste, an empty space, then the four foundations.
  const topRow = makeElement("div", "top-row");
  topRow.append(
    makeStock(state.stock_count),
    makeWaste(state.waste, state.draw_count),
    makeElement("div", "pile-space"),
  );
  state.foundations.forEach((cards, number) => {
    topRow.append(makeFoundation(cards, number));
  });

  // Bottom row: the seven columns.
  const tableauRow = makeElement("div", "tableau-row");
  const columns = [];
  state.tableau.forEach((cards, number) => {
    const column = makeSlot(`tableau_${number}`, "column");
    addCards(column, cards, `tableau_${number}`);
    tableauRow.append(column);
    columns.push({ element: column, cards: cards });
  });

  table.replaceChildren(topRow, tableauRow); // swap the old table for the new one

  // Card positions in a column depend on how tall the column is on this
  // screen, so they are set after the table is on the page.
  for (const column of columns) {
    positionColumnCards(column.element, column.cards);
  }

  undoButton.disabled = !state.can_undo;
  redoButton.disabled = !state.can_redo;

  if (state.is_won) {
    selected = null;
    showScreen("win");
  }
}

function makeStock(stockCount) {
  const slot = makeSlot("stock", "stock");
  if (stockCount > 0) {
    slot.append(makeCard({ face_up: false }, "stock"));
    slot.append(makeElement("span", "badge", String(stockCount)));
  } else {
    slot.append(makeElement("span", "slot-mark", "↻")); // "turn the waste over"
  }
  return slot;
}

function makeWaste(wasteCards, drawCount) {
  const slot = makeSlot("waste", "waste");
  // Only the last drawn cards are shown, fanned out to the right.
  const visible = wasteCards.slice(-drawCount);
  visible.forEach((card, index) => {
    const element = makeCard(card, "waste");
    element.style.left = `calc(var(--card-w) * ${index * WASTE_FAN_GAP})`;
    markIfSelected(element, card.id === selectedCardId());
    slot.append(element);
  });
  return slot;
}

function makeFoundation(cards, number) {
  const pileName = `foundation_${number}`;
  const slot = makeSlot(pileName, "foundation");
  if (cards.length === 0) {
    slot.append(makeElement("span", "slot-mark", "A"));
  } else {
    const top = cards[cards.length - 1]; // only the top card is visible
    const element = makeCard(top, pileName);
    markIfSelected(element, top.id === selectedCardId());
    slot.append(element);
  }
  return slot;
}

// Add a column's cards. Once the selected card is reached, it and every
// card on top of it are outlined: that is the run that would move.
function addCards(column, cards, pileName) {
  let highlighting = false;
  for (const card of cards) {
    if (card.face_up && card.id === selectedCardId()) {
      highlighting = true;
    }
    const element = makeCard(card, pileName);
    markIfSelected(element, highlighting);
    column.append(element);
  }
}

// Each card's distance from the top of its column, in card heights.
// Tall columns are squeezed to fit, like card_positions() in table_view.py.
function positionColumnCards(column, cards) {
  const gaps = [];
  for (const card of cards.slice(0, -1)) {
    gaps.push(card.face_up ? FACE_UP_GAP : FACE_DOWN_GAP);
  }
  const total = gaps.reduce((sum, gap) => sum + gap, 0);

  const cardHeight = column.offsetWidth * 1.4;
  const available = (column.clientHeight - cardHeight) / cardHeight;
  let scale = 1;
  if (total > available && available > 0) {
    scale = available / total;
  }

  const cardElements = column.querySelectorAll(".card");
  let y = 0;
  cardElements.forEach((element, index) => {
    element.style.top = `calc(var(--card-h) * ${y})`;
    if (index < gaps.length) {
      y += gaps[index] * scale;
    }
  });
}

// An empty place on the table. data-pile tells the click handler which pile it is.
function makeSlot(pileName, extraClass) {
  const slot = makeElement("div", `pile ${extraClass}`);
  slot.dataset.pile = pileName;
  return slot;
}

// One card. Face-down cards come from the bridge without an id,
// so they can only be drawn as a card back.
function makeCard(card, pileName) {
  const element = makeElement("div", "card");
  element.dataset.pile = pileName;
  if (!card.face_up) {
    element.classList.add("back");
    return element;
  }

  element.dataset.cardId = card.id;
  element.classList.add(card.colour); // "red" or "black" sets the text colour
  const symbol = SUIT_SYMBOLS[card.suit];
  element.append(makeElement("span", "corner top", card.label + symbol));
  element.append(makeElement("span", "corner bottom", card.label + symbol));

  if (card.rank > 10) {
    element.append(makeElement("span", "centre face", card.label)); // J, Q, K in a frame
  } else if (card.rank === 1) {
    element.append(makeElement("span", "centre ace", symbol));
  } else {
    element.append(makeElement("span", "centre", symbol));
  }
  return element;
}

function markIfSelected(element, isSelected) {
  if (isSelected) {
    element.classList.add("selected");
  }
}

function selectedCardId() {
  return selected === null ? null : selected.cardId;
}

// document.createElement with a class and (optional) text in one line.
function makeElement(tag, className, text) {
  const element = document.createElement(tag);
  element.className = className;
  if (text !== undefined) {
    element.textContent = text;
  }
  return element;
}

// =====================================================================
// 3. Pointer input: one press is either a TAP or a DRAG
// =====================================================================
//
// Pointer Events work the same for a mouse, a finger and a pen.
// Every press goes through these steps (a small "state machine"):
//
//   pointerdown  -> remember the press (nothing changes on screen yet)
//   pointermove  -> moved further than the threshold?  start a DRAG
//                   already dragging?                   cards follow the pointer
//   pointerup    -> no drag happened?  it was a TAP  (click logic below)
//                   dragging?          DROP the cards (overlap logic below)
//   pointercancel / lostpointercapture -> give up: redraw the real state

function handlePointerDown(event) {
  // Only the first finger, and only the left mouse button.
  if (press !== null || !event.isPrimary || event.button !== 0) {
    return;
  }
  press = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    threshold: event.pointerType === "mouse" ? DRAG_THRESHOLD_MOUSE : DRAG_THRESHOLD_TOUCH,
    target: event.target.closest("[data-pile]"), // card or pile pressed (null = felt)
    moved: false,
  };
  // "Capture" the pointer: we keep getting its events even if it leaves
  // the table or the window, so we always see where it is released.
  table.setPointerCapture(event.pointerId);
}

function handlePointerMove(event) {
  if (press === null || event.pointerId !== press.pointerId) {
    return;
  }
  const dx = event.clientX - press.startX;
  const dy = event.clientY - press.startY;

  if (!press.moved) {
    if (Math.hypot(dx, dy) < press.threshold) {
      return; // a small wobble: this can still be a tap
    }
    press.moved = true; // from now on this press is not a tap
    drag = startDrag(press.target);
  }

  if (drag !== null) {
    // Move the dragged cards by the same distance as the pointer.
    // This only changes where they are DRAWN; the game is not touched.
    for (const element of drag.cards) {
      element.style.transform = `translate(${dx}px, ${dy}px)`;
    }
  }
}

function handlePointerUp(event) {
  if (press === null || event.pointerId !== press.pointerId) {
    return;
  }
  const finished = press;
  const finishedDrag = drag;
  press = null;
  drag = null;

  if (finishedDrag !== null) {
    dropCards(finishedDrag);
  } else if (!finished.moved) {
    handleTap(finished.target);
  }
  // A press that moved but could not drag (felt, face-down card) does nothing.
}

// The browser took the pointer away (phone notification, system gesture,
// window resized ...). Drop nothing; redraw so the cards are back in place.
function cancelPress() {
  const wasDragging = drag !== null;
  press = null;
  drag = null;
  if (wasDragging) {
    table.classList.remove("is-dragging");
    render();
  }
}

// =====================================================================
// 4. Dragging
// =====================================================================

// Start dragging the pressed card and every card on top of it.
// Returns { cardId, pile, lead, cards }, or null if this card can't be dragged.
function startDrag(target) {
  if (target === null || !target.classList.contains("card") || target.dataset.pile === "stock") {
    return null; // felt, an empty slot or the stock: nothing to drag
  }
  const cardId = target.dataset.cardId || null; // null for face-down cards
  if (cardId === null || callBridge(() => bridge.can_pick_up(cardId)) !== true) {
    showMessage("That card can't be picked up", true);
    return null;
  }

  // In a pile, card elements are in order from bottom to top, so the
  // pressed card and every element after it are exactly the run that moves.
  const pileCards = Array.from(target.parentElement.querySelectorAll(".card"));
  const cards = pileCards.slice(pileCards.indexOf(target));

  // A drag replaces any click selection.
  selected = null;
  for (const element of table.querySelectorAll(".card.selected")) {
    element.classList.remove("selected");
  }
  for (const element of cards) {
    element.classList.add("dragging");
  }
  table.classList.add("is-dragging");
  return { cardId: cardId, pile: target.dataset.pile, lead: target, cards: cards };
}

// The cards were released: ask the game to move them to the best pile.
function dropCards(finishedDrag) {
  table.classList.remove("is-dragging");
  const destination = findDropPile(finishedDrag.lead, finishedDrag.pile);
  if (destination !== null) {
    const result = callBridge(() => JSON.parse(bridge.try_move(finishedDrag.cardId, destination)));
    if (result !== null && !result.ok) {
      showMessage(result.message, true);
    }
  }
  // Always redraw from the game's state. After a refused move (or no
  // destination) the cards simply appear back where they were.
  render();
}

// Which pile is the dragged card over? The pile whose rectangle overlaps
// the dragged LEAD card's rectangle the most. This is only a guess about
// what the player meant; the engine still decides whether the move is legal.
// Returns a pile name, or null (no overlap, or back over its own pile).
function findDropPile(leadCard, sourcePile) {
  const cardBox = leadCard.getBoundingClientRect(); // where it is drawn now, after the drag
  let bestPile = null;
  let bestArea = 0;
  for (const pile of table.querySelectorAll(".pile")) {
    const area = overlapArea(cardBox, pile.getBoundingClientRect());
    if (area > bestArea) {
      bestArea = area;
      bestPile = pile.dataset.pile;
    }
  }
  if (bestPile === sourcePile) {
    return null; // dropped back where it came from: cancel quietly
  }
  return bestPile;
}

// Area (in square pixels) shared by two rectangles, or 0 if they don't touch.
// The shared part is itself a rectangle: from the larger of the two left
// edges to the smaller of the two right edges, and the same for top/bottom.
function overlapArea(a, b) {
  const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  if (width <= 0 || height <= 0) {
    return 0;
  }
  return width * height;
}

// =====================================================================
// 5. Taps (the same logic as handle_click() in table_view.py)
// =====================================================================

// 'target' is the card or pile that was tapped (closest element with
// data-pile), or null for bare felt.
function handleTap(target) {
  if (target === null) {
    selected = null; // bare felt: deselect
  } else {
    const pile = target.dataset.pile;
    const isCard = target.classList.contains("card");
    const cardId = target.dataset.cardId || null; // null for slots and face-down cards

    if (pile === "stock") {
      selected = null;
      callBridge(() => bridge.draw()); // draws, or turns the waste over
    } else if (selected === null) {
      trySelect(isCard, cardId, pile);
    } else {
      tryMove(isCard, cardId, pile);
    }
  }
  render();
}

// Nothing selected yet: the game decides whether this card may be picked up.
function trySelect(isCard, cardId, pile) {
  if (!isCard) {
    return; // an empty slot: nothing to pick up
  }
  if (cardId !== null && callBridge(() => bridge.can_pick_up(cardId)) === true) {
    selected = { cardId: cardId, pile: pile, time: performance.now() };
  } else {
    showMessage("That card can't be picked up", true);
  }
}

// A card is selected: ask the game to move it to the clicked pile.
function tryMove(isCard, cardId, pile) {
  if (isCard && cardId !== null && cardId === selected.cardId) {
    // The selected card was tapped again.
    //   quickly (a double-click / double-tap): send it to a foundation
    //   slowly: just deselect, as before
    const isDouble = performance.now() - selected.time <= DOUBLE_TAP_MS;
    selected = null;
    if (isDouble) {
      sendToFoundation(cardId);
    }
    return;
  }
  if (pile === selected.pile) {
    // Another card in the same pile: select that one instead.
    selected = null;
    trySelect(isCard, cardId, pile);
    return;
  }

  const cardToMove = selected.cardId;
  selected = null;
  const result = callBridge(() => JSON.parse(bridge.try_move(cardToMove, pile)));
  if (result !== null && !result.ok) {
    showMessage(result.message, true);
  }
}

// Double-click / double-tap: the ENGINE chooses the foundation and checks the rules.
function sendToFoundation(cardId) {
  const result = callBridge(() => JSON.parse(bridge.move_to_foundation(cardId)));
  if (result !== null && !result.ok) {
    showMessage(result.message, true);
  }
}

// =====================================================================
// Screens, buttons and the message bar
// =====================================================================

function showScreen(name) {
  for (const screen of document.querySelectorAll(".screen")) {
    screen.hidden = screen.id !== `${name}-screen`;
  }
  if (name === "game") {
    showMessage(HINT, false);
    render();
  }
}

// Show a message for a few seconds, then go back to the hint.
function showMessage(text, isError) {
  messageBar.textContent = text;
  messageBar.classList.toggle("error", isError);
  clearTimeout(messageTimer);
  if (text !== HINT) {
    messageTimer = setTimeout(() => showMessage(HINT, false), MESSAGE_DURATION_MS);
  }
}

function play() {
  // Like the desktop: Play returns to the current game, or deals a new one if it was won.
  const state = getState();
  if (state !== null && state.is_won) {
    callBridge(() => bridge.new_game());
  }
  selected = null;
  showScreen("game");
}

function playAgain() {
  callBridge(() => bridge.new_game());
  selected = null;
  showScreen("game");
}

function undoOrRedo(action) {
  selected = null;
  callBridge(action);
  render();
}

// One set of listeners for the whole table ("event delegation").
table.addEventListener("pointerdown", handlePointerDown);
table.addEventListener("pointermove", handlePointerMove);
table.addEventListener("pointerup", handlePointerUp);
table.addEventListener("pointercancel", cancelPress);
table.addEventListener("lostpointercapture", cancelPress); // after pointerup, press is already null
playButton.addEventListener("click", play);
document.getElementById("instructions-button").addEventListener("click", () => showScreen("instructions"));
document.getElementById("back-button").addEventListener("click", () => showScreen("menu"));
document.getElementById("menu-button").addEventListener("click", () => showScreen("menu"));
document.getElementById("play-again-button").addEventListener("click", playAgain);
document.getElementById("win-menu-button").addEventListener("click", () => showScreen("menu"));
undoButton.addEventListener("click", () => undoOrRedo(() => bridge.undo()));
redoButton.addEventListener("click", () => undoOrRedo(() => bridge.redo()));

// When the window changes size (or a phone is rotated), lay the table out again.
// A drag in progress is cancelled first: render() replaces the dragged elements.
window.addEventListener("resize", () => {
  cancelPress();
  if (!document.getElementById("game-screen").hidden) {
    render();
  }
});

startPython();
