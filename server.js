const path = require("path");
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;
const DEFAULT_BOARD_SIZE = 10;
const WIN_LENGTH = 5;
const SUPPORTED_BOARD_SIZES = new Set([10, 20, 30, 50]);
const GAME_MODES = {
  ENDLESS: "ENDLESS",
  ONE_WIN: "ONE_WIN"
};

app.use(express.static(path.join(__dirname, "public")));

const rooms = new Map();

function createEmptyBoard(size) {
  return Array.from({ length: size }, () => Array(size).fill(null));
}

function makeRoom(roomCode, settings = {}) {
  const boardSize = normalizeBoardSize(settings.boardSize);
  const gameMode = normalizeMode(settings.gameMode);

  return {
    roomCode,
    boardSize,
    board: createEmptyBoard(boardSize),
    gameMode,
    turn: "X",
    players: { X: null, O: null },
    playerSockets: new Map(),
    scores: { X: 0, O: 0 },
    scoredLines: new Set(),
    lastWinningLines: [],
    full: false,
    winner: null
  };
}

function makeCode(length = 6) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let result = "";
  for (let i = 0; i < length; i += 1) {
    result += chars[Math.floor(Math.random() * chars.length)];
  }
  return result;
}

function getOrCreateUniqueCode() {
  let code = makeCode();
  while (rooms.has(code)) code = makeCode();
  return code;
}

function getPlayerStatuses(room) {
  return {
    X: {
      connected: Boolean(room.players.X),
      id: room.players.X
    },
    O: {
      connected: Boolean(room.players.O),
      id: room.players.O
    }
  };
}

function roomState(room) {
  return {
    roomCode: room.roomCode,
    boardSize: room.boardSize,
    gameMode: room.gameMode,
    board: room.board,
    turn: room.turn,
    scores: room.scores,
    lastWinningLines: room.lastWinningLines,
    isFull: room.full,
    winner: room.winner,
    playerStatuses: getPlayerStatuses(room)
  };
}

function lineKey(cells) {
  return cells.map((c) => `${c.r},${c.c}`).join("|");
}

function inBounds(n, size) {
  return n >= 0 && n < size;
}

function normalizeBoardSize(raw) {
  const n = Number(raw);
  if (!Number.isInteger(n) || !SUPPORTED_BOARD_SIZES.has(n)) return DEFAULT_BOARD_SIZE;
  return n;
}

function normalizeMode(raw) {
  if (raw === GAME_MODES.ONE_WIN) return GAME_MODES.ONE_WIN;
  return GAME_MODES.ENDLESS;
}

function detectNewLines(room, row, col, mark) {
  const dirs = [
    [0, 1],
    [1, 0],
    [1, 1],
    [1, -1]
  ];
  const found = [];

  for (const [dr, dc] of dirs) {
    const lineCells = [{ r: row, c: col }];

    let r = row - dr;
    let c = col - dc;
    while (inBounds(r, room.boardSize) && inBounds(c, room.boardSize) && room.board[r][c] === mark) {
      lineCells.unshift({ r, c });
      r -= dr;
      c -= dc;
    }

    r = row + dr;
    c = col + dc;
    while (inBounds(r, room.boardSize) && inBounds(c, room.boardSize) && room.board[r][c] === mark) {
      lineCells.push({ r, c });
      r += dr;
      c += dc;
    }

    if (lineCells.length < WIN_LENGTH) continue;

    const moveIndex = lineCells.findIndex((cell) => cell.r === row && cell.c === col);
    const startMin = Math.max(0, moveIndex - (WIN_LENGTH - 1));
    const startMax = Math.min(moveIndex, lineCells.length - WIN_LENGTH);

    for (let start = startMin; start <= startMax; start += 1) {
      const segment = lineCells.slice(start, start + WIN_LENGTH);
      const key = lineKey(segment);
      if (!room.scoredLines.has(key)) {
        room.scoredLines.add(key);
        found.push(segment);
      }
    }
  }

  return found;
}

function updateFinalWinner(room) {
  if (room.gameMode === GAME_MODES.ONE_WIN) return;
  if (!room.full) {
    room.winner = null;
    return;
  }
  if (room.scores.X > room.scores.O) room.winner = "X";
  else if (room.scores.O > room.scores.X) room.winner = "O";
  else room.winner = "Draw";
}

function isBoardFull(room) {
  for (let r = 0; r < room.boardSize; r += 1) {
    for (let c = 0; c < room.boardSize; c += 1) {
      if (room.board[r][c] === null) return false;
    }
  }
  return true;
}

function otherMark(mark) {
  return mark === "X" ? "O" : "X";
}

io.on("connection", (socket) => {
  socket.on("createRoom", ({ settings } = {}, ack) => {
    const roomCode = getOrCreateUniqueCode();
    const room = makeRoom(roomCode, settings);
    room.players.X = socket.id;
    room.playerSockets.set(socket.id, { roomCode, mark: "X" });
    rooms.set(roomCode, room);

    socket.join(roomCode);

    io.to(roomCode).emit("roomState", roomState(room));
    ack?.({ ok: true, roomCode, mark: "X", state: roomState(room) });
  });

  socket.on("joinRoom", ({ roomCode }, ack) => {
    const normalized = String(roomCode || "").toUpperCase().trim();
    if (!normalized) {
      ack?.({ ok: false, error: "Room code is required." });
      return;
    }

    const room = rooms.get(normalized);
    if (!room) {
      ack?.({ ok: false, error: "Room not found." });
      return;
    }

    let mark = null;
    if (!room.players.X) mark = "X";
    else if (!room.players.O) mark = "O";

    socket.join(normalized);

    if (mark) {
      room.players[mark] = socket.id;
      room.playerSockets.set(socket.id, { roomCode: normalized, mark });
      ack?.({ ok: true, roomCode: normalized, mark, state: roomState(room) });
    } else {
      room.playerSockets.set(socket.id, { roomCode: normalized, mark: "SPECTATOR" });
      ack?.({ ok: true, roomCode: normalized, mark: "SPECTATOR", state: roomState(room) });
    }

    io.to(normalized).emit("roomState", roomState(room));
  });

  socket.on("placeMark", ({ row, col }, ack) => {
    const link = roomLookupBySocket(socket.id);
    if (!link) {
      ack?.({ ok: false, error: "You are not in a room." });
      return;
    }

    const room = rooms.get(link.roomCode);
    if (!room) {
      ack?.({ ok: false, error: "Room not found." });
      return;
    }

    const playerMark = link.mark;
    if (playerMark !== "X" && playerMark !== "O") {
      ack?.({ ok: false, error: "Spectators cannot play." });
      return;
    }

    if (room.full) {
      ack?.({ ok: false, error: "The board is full. Game over." });
      return;
    }

    if (room.turn !== playerMark) {
      ack?.({ ok: false, error: "Not your turn." });
      return;
    }

    const r = Number(row);
    const c = Number(col);
    if (!Number.isInteger(r) || !Number.isInteger(c) || !inBounds(r, room.boardSize) || !inBounds(c, room.boardSize)) {
      ack?.({ ok: false, error: "Invalid move position." });
      return;
    }

    if (room.board[r][c] !== null) {
      ack?.({ ok: false, error: "Cell already occupied." });
      return;
    }

    room.board[r][c] = playerMark;
    const newLines = detectNewLines(room, r, c, playerMark);
    room.lastWinningLines = newLines.map((cells) => ({ mark: playerMark, cells }));

    if (room.gameMode === GAME_MODES.ONE_WIN) {
      if (newLines.length > 0) {
        room.scores[playerMark] += 1;
        room.full = true;
        room.winner = playerMark;
      } else {
        room.full = isBoardFull(room);
        if (room.full) room.winner = "Draw";
      }
    } else {
      if (newLines.length > 0) room.scores[playerMark] += newLines.length;
      room.full = isBoardFull(room);
      updateFinalWinner(room);
    }

    if (!room.full) room.turn = otherMark(playerMark);

    io.to(link.roomCode).emit("roomState", roomState(room));
    ack?.({ ok: true });
  });

  socket.on("disconnect", () => {
    const link = roomLookupBySocket(socket.id);
    if (!link) return;

    const room = rooms.get(link.roomCode);
    if (!room) return;

    room.playerSockets.delete(socket.id);
    if (room.players.X === socket.id) room.players.X = null;
    if (room.players.O === socket.id) room.players.O = null;

    const hasParticipants = room.players.X || room.players.O || Array.from(room.playerSockets.values()).some((v) => v.roomCode === room.roomCode);
    if (!hasParticipants) {
      rooms.delete(room.roomCode);
      return;
    }

    io.to(room.roomCode).emit("roomState", roomState(room));
  });
});

function roomLookupBySocket(socketId) {
  for (const [roomCode, room] of rooms.entries()) {
    const data = room.playerSockets.get(socketId);
    if (data) return { roomCode, mark: data.mark };
  }
  return null;
}

server.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`Server running on http://localhost:${PORT}`);
});
