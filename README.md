# Klondike Solitaire

[![Tests](https://github.com/Uswa-Nawaz/Klondike-Solitaire/actions/workflows/test-and-deploy.yml/badge.svg?branch=main)](https://github.com/Uswa-Nawaz/Klondike-Solitaire/actions/workflows/test-and-deploy.yml)
![Python 3.14](https://img.shields.io/badge/python-3.14-blue)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

Klondike Solitaire with one Python game engine, built on hand-written data
structures, and two front-ends: a PyQt6 desktop app and a browser version
that runs the same Python code through Pyodide.

### [▶ Play it live in your browser](https://uswa-nawaz.github.io/Klondike-Solitaire/)

Nothing to install. The first load downloads Python (Pyodide), so it takes a
few seconds.

![Demo: dragging a card, double-clicking to a foundation, a hint, auto-complete and the win animation](docs/demo.gif)

## Features

| Feature | Web | Desktop |
|---|:---:|:---:|
| Drag and drop a card or a run of cards | ✓ | |
| Click a card, then click where it should go | ✓ | ✓ |
| Double-click / double-tap to send a card to a foundation | ✓ | |
| Draw 1 and Draw 3, stock recycling | ✓ | ✓ |
| Unlimited undo and redo | ✓ | ✓ |
| Move counter and timer | ✓ | ✓ |
| Scoring (undo takes back a move's points exactly) | ✓ | |
| Restart the same deal | ✓ | |
| Hints, cycling through every useful move | ✓ | |
| Auto-complete once the game is certain to be won | ✓ | |
| Bouncing-card win animation (skipped with reduced motion) | ✓ | |
| Stats per draw mode: played, won, best time, best score, streaks | ✓ | |
| Resume after reload or closing the tab | ✓ | |
| Phone layout (portrait and landscape) | ✓ | |

The engine provides every rule and feature above. The desktop app is the
original course version and shows a smaller set of them.

## Two front-ends, one engine

```mermaid
flowchart LR
    DS["data_structures.py<br/>LinkedList · Stack · Queue"] --> ENGINE["Engine: game.py + card.py<br/>rules, scoring, undo/redo, hints"]
    ENGINE --> QT["PyQt6 desktop UI<br/>ui.py · table_view.py"]
    ENGINE --> BRIDGE["web/bridge.py<br/>runs in Pyodide, returns JSON"]
    BRIDGE --> WEB["Web UI<br/>index.html · app.js · style.css"]
```

All game rules live in the engine. Neither interface contains a rule: they
only show the game and pass the player's actions to it.

- **Desktop:** PyQt6 imports the engine directly.
- **Web:** the browser downloads the same three engine files and runs them in
  Pyodide (Python compiled to WebAssembly). A small `bridge.py` turns engine
  results into JSON for the JavaScript side.

## Data structures and algorithms

**Hand-written linked list, stack and queue** (`data_structures.py`)
- `LinkedList` is doubly linked, with head, tail and size, so adding or
  removing at either end is O(1).
- `Stack` and `Queue` are built on a `LinkedList` by composition: each one
  holds a linked list instead of inheriting from it.
- There are 14 stacks: 7 columns, 4 foundations, the waste, and the undo and
  redo history. The stock is a queue.
- A run of cards moves by cutting and relinking nodes (`split_off_last`,
  `append_list`), so cards are never copied.

**Two dictionaries for O(1) lookups** (`game.py`)
- `piles` maps a pile name to its pile, for example `"tableau_3"` to its stack.
- `card_locations` maps a card id to the card and the pile it is in, for
  example `"10H"` to that card and `"tableau_3"`.
- A clicked card's pile is found without searching all 13 piles.

**Fisher–Yates shuffle** (`card.py`)
- From the last position down to 1, pick a random position `j` between 0
  and `i`, then swap. Every order of the deck is equally likely; O(n) time.
- It accepts a seeded random generator. The tests use this for repeatable
  deals, and the web version uses it for Restart and for resuming a saved game.

**Undo and redo with two stacks**
- Every action is pushed onto the undo stack as a small record. Undo pops it,
  reverses it and pushes it onto the redo stack. A new action clears the redo
  stack.
- **Score:** the score never goes below 0. Each record stores the points
  actually applied, not the nominal value, so undo subtracts exactly what was
  added.

**Hints** (`get_hints`)
- Hints only read the game; they never change it.
- They are listed best first:
  1. a card to a foundation;
  2. a move that uncovers a face-down card;
  3. the waste card to a column;
  4. draw or recycle.
- Pointless moves are left out: moving a King from one empty column to
  another, part of a run, or a card back from a foundation. Only one empty
  column is offered.
- **Time:** O(n + c² + c·f) for n cards, c = 7 columns and f = 4 foundations.
  Each column is walked once, and each candidate card is checked once against
  every column and foundation.

**Auto-complete, and why it always wins**
- **When it's offered:** the stock and waste are empty and every card is face up.
- **Why it can't get stuck:**
  1. Every column is then a run going down by one each step.
  2. So the smallest card left is on top of its column.
  3. Every smaller card of its suit is already on a foundation, so it can
     always move there.
  4. Repeat for every card.

**Save and resume** (web)
- The page stores the deal's seed and the list of actions in `localStorage`.
- On reload, `bridge.py` deals the same seed again and replays the actions
  through the engine, so every rule is checked again. A broken save is
  thrown away and a new game starts.

## Tech stack

| Part | Technology |
|---|---|
| Engine | Python 3.14, standard library only |
| Desktop UI | PyQt6 6.12.1 |
| Web UI | HTML, CSS and plain JavaScript (no framework, no build step) and Pyodide 314.0.8 |
| Tests | Python `unittest` |
| CI and hosting | GitHub Actions and GitHub Pages |

## Screenshots

<p>
  <img src="docs/screenshot-desktop.png" alt="Desktop browser: a game in progress" width="74%">
  <img src="docs/screenshot-phone.png" alt="Phone: the same game in portrait" width="20%">
</p>

## Project structure

```
Klondike-Solitaire/
├── src/
│   ├── data_structures.py   LinkedList, Stack, Queue (hand-written)
│   ├── card.py              Card, the deck and the Fisher–Yates shuffle
│   ├── game.py              The engine: rules, scoring, undo/redo, hints, auto-complete
│   ├── main.py              Starts the desktop app
│   ├── ui.py                Desktop pages: menu, instructions, game, win
│   └── table_view.py        Desktop card table: drawing and clicks
├── web/
│   ├── index.html           The web page
│   ├── app.js               Drawing, input, animations, stats, saving
│   ├── style.css            Layout for desktop and phone
│   └── bridge.py            JSON layer between app.js and the engine
├── tests/                   207 unittest tests (engine, bridge, desktop smoke test)
├── scripts/preview_win.py   Developer preview of the desktop win page
├── docs/                    Screenshots and the demo GIF
├── .github/workflows/       Test and deploy workflow
├── index.html               Sends visitors from the site's root to web/
├── requirements.txt         PyQt6 (desktop only)
└── LICENSE                  MIT
```

## Run it locally

You need Python 3.14. It was developed on Python 3.14.7 and Windows 11.

**Desktop**
```
python -m pip install -r requirements.txt
python src/main.py
```

**Web**: no install needed. Start a local server in the project folder:
```
python -m http.server 8000
```
Then open http://localhost:8000/. Opening `index.html` directly from disk
doesn't work, because browsers don't let a page download the `.py` files
from `file://`.

## Tests

```
python -m unittest discover -s tests -v
```

There are 207 tests.

| File | Tests | What they cover |
|---|---:|---|
| `test_data_structures.py` | 36 | Every linked-list link, stack and queue order, errors on empty structures |
| `test_card.py` | 26 | Cards, the deck, and the shuffle: same cards, repeatable, statistically fair |
| `test_game.py` | 100 | Dealing, every rule, undo/redo, scoring, hints, auto-complete, winning |
| `test_bridge.py` | 42 | The web bridge's JSON, invalid input, save/resume replay, the files the browser loads |
| `test_ui_smoke.py` | 3 | The desktop app on Qt's offscreen platform |

**CI/CD:** every push and pull request to `main` runs all tests on GitHub
Actions. A push to `main` that passes is published to GitHub Pages
automatically.

## Background

This started as my mid-term project for CSC200 Data Structure & Algorithms
at the University of Lahore (Fall 2026), where the brief was a Klondike game
built on self-made data structures. The submitted version is tagged
[`v1.0-submitted`](https://github.com/Uswa-Nawaz/Klondike-Solitaire/tree/v1.0-submitted).

Afterwards I extended it into a portfolio project. I added the browser
version running the same engine, drag and drop, scoring, hints,
auto-complete, stats, save/resume and a phone layout, plus automated
testing and deployment.

## Author

**Uswa Nawaz** · [GitHub](https://github.com/Uswa-Nawaz) · [LinkedIn](https://www.linkedin.com/in/uswa-nawaz-1920293b1)

## License

[MIT](LICENSE)
