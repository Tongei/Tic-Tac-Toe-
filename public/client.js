const socket = io();

const lobbyEl = document.getElementById("lobby");
const gameEl = document.getElementById("game");
const createBtn = document.getElementById("createBtn");
const joinBtn = document.getElementById("joinBtn");
const roomInput = document.getElementById("roomInput");
const modeSelect = document.getElementById("modeSelect");
const sizeSelect = document.getElementById("sizeSelect");
const lobbyMessage = document.getElementById("lobbyMessage");
const gameMessage = document.getElementById("gameMessage");
const boardEl = document.getElementById("board");
const roomCodeText = document.getElementById("roomCodeText");
const youAreText = document.getElementById("youAreText");
const turnText = document.getElementById("turnText");
const scoreText = document.getElementById("scoreText");
const connectionText = document.getElementById("connectionText");
const gameText = document.getElementById("gameText");
const settingsText = document.getElementById("settingsText");
const copyLinkBtn = document.getElementById("copyLinkBtn");

let state = null;
let myMark = null;
let roomCode = null;
let pendingMove = false;

function setLobbyMessage(msg = "") {
  lobbyMessage.textContent = msg;
}

function setGameMessage(msg = "") {
  gameMessage.textContent = msg;
}

function showGame() {
  lobbyEl.classList.add("hidden");
  gameEl.classList.remove("hidden");
}

function normalizeCode(code) {
  return String(code || "")
    .trim()
    .toUpperCase();
}

function buildInviteUrl(code) {
  const url = new URL(window.location.href);
  url.searchParams.set("room", code);
  return url.toString();
}

async function copyInviteLink() {
  if (!roomCode) return;
  const invite = buildInviteUrl(roomCode);
  try {
    await navigator.clipboard.writeText(invite);
    setGameMessage("Invite link copied.");
  } catch {
    setGameMessage(`Copy this link: ${invite}`);
  }
}

function isMyTurn() {
  return state && myMark && (myMark === "X" || myMark === "O") && state.turn === myMark;
}

function modeLabel(mode) {
  return mode === "ONE_WIN" ? "One Win" : "Endless";
}

function renderBoard() {
  if (!state) return;
  const size = state.boardSize;
  boardEl.classList.toggle("dense", size >= 30);
  boardEl.style.gridTemplateColumns = `repeat(${size}, 1fr)`;
  boardEl.innerHTML = "";

  const winningCells = new Map();
  for (const line of state.lastWinningLines || []) {
    for (const cell of line.cells) {
      winningCells.set(`${cell.r},${cell.c}`, line.mark);
    }
  }

  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      const mark = state.board[r][c];
      const cell = document.createElement("button");
      cell.className = "cell";
      cell.type = "button";
      cell.dataset.row = String(r);
      cell.dataset.col = String(c);

      if (mark === null) {
        cell.classList.add("empty");
        cell.textContent = "";
        cell.disabled = !isMyTurn() || pendingMove || state.isFull;
      } else {
        cell.textContent = mark;
        cell.classList.add(mark.toLowerCase());
        cell.disabled = true;
      }

      const wKey = `${r},${c}`;
      if (winningCells.has(wKey)) {
        cell.classList.add(winningCells.get(wKey) === "X" ? "win-x" : "win-o");
      }

      cell.addEventListener("click", () => {
        if (pendingMove || cell.disabled) return;
        pendingMove = true;
        socket.emit(
          "placeMark",
          { row: r, col: c },
          (res) => {
            pendingMove = false;
            if (!res?.ok) setGameMessage(res?.error || "Move failed.");
            else setGameMessage("");
            renderBoard();
          }
        );
      });

      boardEl.appendChild(cell);
    }
  }
}

function renderStatus() {
  if (!state) return;
  roomCodeText.textContent = state.roomCode;
  youAreText.textContent = myMark === "SPECTATOR" ? "You are Spectator" : `You are ${myMark}`;
  turnText.textContent = state.isFull ? "Game over" : `Player ${state.turn}`;
  scoreText.textContent = `X: ${state.scores.X} | O: ${state.scores.O}`;
  settingsText.textContent = `Mode: ${modeLabel(state.gameMode)} | Board: ${state.boardSize}x${state.boardSize}`;
  connectionText.textContent = `X: ${state.playerStatuses.X.connected ? "online" : "offline"} | O: ${
    state.playerStatuses.O.connected ? "online" : "offline"
  }`;

  if (!state.isFull) {
    if (state.gameMode === "ONE_WIN") gameText.textContent = "First 5-in-a-row wins";
    else gameText.textContent = "In progress (play until board is full)";
  }
  else if (state.winner === "Draw") gameText.textContent = "Final result: Draw";
  else gameText.textContent = `Final winner: ${state.winner}`;
}

function renderAll() {
  renderStatus();
  renderBoard();
}

function enterRoom(payload) {
  roomCode = payload.roomCode;
  myMark = payload.mark;
  state = payload.state;
  showGame();
  renderAll();
  history.replaceState({}, "", `?room=${roomCode}`);
}

createBtn.addEventListener("click", () => {
  setLobbyMessage("");
  const gameMode = modeSelect.value === "ONE_WIN" ? "ONE_WIN" : "ENDLESS";
  const boardSize = Number(sizeSelect.value) || 10;
  socket.emit("createRoom", { settings: { gameMode, boardSize } }, (res) => {
    if (!res?.ok) {
      setLobbyMessage(res?.error || "Failed to create room.");
      return;
    }
    enterRoom(res);
  });
});

joinBtn.addEventListener("click", () => {
  const code = normalizeCode(roomInput.value);
  if (!code) {
    setLobbyMessage("Enter room code.");
    return;
  }
  setLobbyMessage("");
  socket.emit("joinRoom", { roomCode: code }, (res) => {
    if (!res?.ok) {
      setLobbyMessage(res?.error || "Failed to join room.");
      return;
    }
    enterRoom(res);
  });
});

roomInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") joinBtn.click();
});

copyLinkBtn.addEventListener("click", copyInviteLink);

socket.on("roomState", (nextState) => {
  state = nextState;
  renderAll();
});

socket.on("connect", () => {
  const autoCode = normalizeCode(new URLSearchParams(window.location.search).get("room"));
  if (!autoCode) return;
  socket.emit("joinRoom", { roomCode: autoCode }, (res) => {
    if (!res?.ok) {
      setLobbyMessage(res?.error || "Could not auto-join room.");
      roomInput.value = autoCode;
      return;
    }
    enterRoom(res);
  });
});
