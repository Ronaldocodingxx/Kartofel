const express = require('express');
const http = require('http');
const socketIO = require('socket.io');
const fs = require('fs');
const path = require('path');
const InternalTradingBot = require('./internalBot');

const app = express();
const server = http.createServer(app);

// Socket.IO mit offenem CORS (für Tests). Später origin einschränken.
const io = socketIO(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] }
});

// Wichtig: Cloud-Port + auf 0.0.0.0 binden
const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0';

const ACCOUNTS_FILE = path.join(__dirname, 'accounts.json');
const GAMEDATA_FILE = path.join(__dirname, 'gamedata.json');

// Spieldaten
let accounts = {};
let gameState = {
  orderBook: { bids: [], asks: [] },
  trades: [],
  currentPrice: 1.0,
  totalPotatoes: 5000,
  potatoesInCirculation: 0,
  candles: { '1m': [], '5m': [], '1h': [], '24h': [] },
  currentCandle: { '1m': null, '5m': null, '1h': null, '24h': null }
};

// --- Daten laden/speichern ---
function loadData() {
  try {
    if (fs.existsSync(ACCOUNTS_FILE)) {
      const data = fs.readFileSync(ACCOUNTS_FILE, 'utf8');
      if (data.trim()) accounts = JSON.parse(data);
    }
    if (fs.existsSync(GAMEDATA_FILE)) {
      const data = fs.readFileSync(GAMEDATA_FILE, 'utf8');
      if (data.trim()) gameState = JSON.parse(data);
    }
    console.log('Daten geladen');
  } catch (err) {
    console.error('Fehler beim Laden:', err);
  }
}
function saveAccounts() {
  try {
    fs.writeFileSync(ACCOUNTS_FILE, JSON.stringify(accounts, null, 2));
  } catch (err) {
    console.error('Fehler beim Speichern der Accounts:', err);
  }
}
function saveGameState() {
  try {
    fs.writeFileSync(GAMEDATA_FILE, JSON.stringify(gameState, null, 2));
  } catch (err) {
    console.error('Fehler beim Speichern des Spielstands:', err);
  }
}
loadData();

// --- Static + Health ---
app.use(express.static(__dirname));
app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'login.html'));
});
app.get('/health', (_req, res) => res.status(200).send('ok'));

// --- Sessions/Socket.IO ---
const activeSessions = new Map(); // username -> socket.id

io.on('connection', (socket) => {
  console.log('Client verbunden:', socket.id);

  // Registrierung
  socket.on('register', ({ username, password }) => {
    if (!username || !password) {
      socket.emit('registerResult', { success: false, message: 'Benutzername und Passwort erforderlich' });
      return;
    }
    if (accounts[username]) {
      socket.emit('registerResult', { success: false, message: 'Benutzername bereits vergeben' });
      return;
    }
    accounts[username] = {
      username,
      password,
      balance: 1000,
      holdings: 0,
      createdAt: Date.now()
    };
    saveAccounts();
    socket.emit('registerResult', { success: true, message: 'Registrierung erfolgreich!' });
  });

  // Login
  socket.on('login', ({ username, password }) => {
    if (!accounts[username]) return socket.emit('loginResult', { success: false, message: 'Benutzername nicht gefunden' });
    if (accounts[username].password !== password) {
      return socket.emit('loginResult', { success: false, message: 'Falsches Passwort' });
    }

    activeSessions.set(username, socket.id);
    socket.username = username;

    socket.emit('loginResult', {
      success: true,
      account: {
        username: accounts[username].username,
        balance: accounts[username].balance,
        holdings: accounts[username].holdings
      },
      gameState: {
        orderBook: gameState.orderBook,
        trades: gameState.trades.slice(-20),
        currentPrice: gameState.currentPrice,
        totalPotatoes: gameState.totalPotatoes,
        potatoesInCirculation: gameState.potatoesInCirculation,
        candles: gameState.candles,
        currentCandle: gameState.currentCandle
      }
    });

    broadcastPlayersList();
  });

  // Order platzieren
  socket.on('placeOrder', ({ side, amount, price }) => {
    const username = socket.username;
    if (!username || !accounts[username]) return;

    if (!side || !amount || !price || amount <= 0 || price <= 0) {
      socket.emit('error', 'Ungültige Order');
      return;
    }

    const account = accounts[username];
    if (side === 'buy') {
      const cost = amount * price;
      if (cost > account.balance) return socket.emit('error', 'Nicht genug Geld');
      account.balance -= cost;
      gameState.orderBook.bids.push({ id: `${username}-${Date.now()}`, username, price, amount });
    } else if (side === 'sell') {
      if (amount > account.holdings) return socket.emit('error', 'Nicht genug Kartoffeln');
      account.holdings -= amount;
      gameState.orderBook.asks.push({ id: `${username}-${Date.now()}`, username, price, amount });
    } else {
      return socket.emit('error', 'Ungültige Seite (buy/sell)');
    }

    matchOrders();
    saveAccounts();
    saveGameState();
    broadcastOrderBook();
    broadcastPlayersList();
  });

  // Order stornieren
  socket.on('cancelOrder', ({ orderId }) => {
    const username = socket.username;
    if (!username || !accounts[username]) return;
    const account = accounts[username];

    const bidIndex = gameState.orderBook.bids.findIndex(o => o.id === orderId && o.username === username);
    if (bidIndex !== -1) {
      const order = gameState.orderBook.bids[bidIndex];
      account.balance += order.price * order.amount;
      gameState.orderBook.bids.splice(bidIndex, 1);
      saveAccounts(); saveGameState(); broadcastOrderBook(); broadcastPlayersList();
      return socket.emit('orderCancelled', { success: true });
    }

    const askIndex = gameState.orderBook.asks.findIndex(o => o.id === orderId && o.username === username);
    if (askIndex !== -1) {
      const order = gameState.orderBook.asks[askIndex];
      account.holdings += order.amount;
      gameState.orderBook.asks.splice(askIndex, 1);
      saveAccounts(); saveGameState(); broadcastOrderBook(); broadcastPlayersList();
      return socket.emit('orderCancelled', { success: true });
    }

    socket.emit('orderCancelled', { success: false, message: 'Order nicht gefunden' });
  });

  // Chat
  socket.on('chatMessage', (message) => {
    const username = socket.username;
    if (!username) return;
    io.emit('chatMessage', { username, message, timestamp: Date.now() });
  });

  socket.on('disconnect', () => {
    if (socket.username) activeSessions.delete(socket.username);
    broadcastPlayersList();
    console.log('Getrennt:', socket.id);
  });
});

// Matching/Charts/Helpers (dein vorhandener Code)
function matchOrders() {
  gameState.orderBook.bids.sort((a, b) => b.price - a.price);
  gameState.orderBook.asks.sort((a, b) => a.price - b.price);

  while (gameState.orderBook.bids.length && gameState.orderBook.asks.length) {
    const highestBid = gameState.orderBook.bids[0];
    const lowestAsk = gameState.orderBook.asks[0];
    if (highestBid.price < lowestAsk.price) break;

    const tradePrice = lowestAsk.price;
    const tradeAmount = Math.min(highestBid.amount, lowestAsk.amount);

    const buyer = accounts[highestBid.username];
    const seller = accounts[lowestAsk.username];

    if (buyer) buyer.holdings += tradeAmount;
    if (seller) seller.balance += tradePrice * tradeAmount;

    const trade = { price: tradePrice, amount: tradeAmount, buyer: highestBid.username, seller: lowestAsk.username, timestamp: Date.now() };
    gameState.trades.push(trade);
    if (gameState.trades.length > 100) gameState.trades.shift();
    gameState.currentPrice = tradePrice;

    addTradeToCandles(tradePrice, trade.timestamp);

    io.emit('trade', trade);
    io.emit('marketStats', {
      totalPotatoes: gameState.totalPotatoes,
      potatoesInCirculation: calculatePotatoesInCirculation()
    });
    io.emit('candlesUpdate', {
      candles: gameState.candles,
      currentCandle: gameState.currentCandle
    });

    highestBid.amount -= tradeAmount;
    lowestAsk.amount -= tradeAmount;
    if (highestBid.amount === 0) gameState.orderBook.bids.shift();
    if (lowestAsk.amount === 0) gameState.orderBook.asks.shift();
  }

  saveAccounts();
  saveGameState();
}

function addTradeToCandles(price, timestamp) {
  const intervals = { '1m': 60000, '5m': 300000, '1h': 3600000, '24h': 86400000 };
  Object.keys(intervals).forEach(tf => {
    const interval = intervals[tf];
    const candleStartTime = Math.floor(timestamp / interval) * interval;
    if (!gameState.currentCandle[tf] || gameState.currentCandle[tf].timestamp !== candleStartTime) {
      if (gameState.currentCandle[tf]) {
        gameState.candles[tf].push(gameState.currentCandle[tf]);
        const limits = { '1m': 60, '5m': 300, '1h': 60, '24h': 30 };
        if (gameState.candles[tf].length > limits[tf]) gameState.candles[tf].shift();
      }
      gameState.currentCandle[tf] = { timestamp: candleStartTime, open: price, high: price, low: price, close: price, trades: 1 };
    } else {
      const c = gameState.currentCandle[tf];
      c.high = Math.max(c.high, price);
      c.low = Math.min(c.low, price);
      c.close = price;
      c.trades++;
    }
  });
}

function calculatePotatoesInCirculation() {
  let total = 0;
  for (const username in accounts) if (username !== 'MarketMaker') total += accounts[username].holdings;
  gameState.potatoesInCirculation = total;
  return total;
}

function broadcastOrderBook() {
  io.emit('orderBookUpdate', gameState.orderBook);
  io.emit('priceUpdate', gameState.currentPrice);
}
function broadcastPlayersList() {
  const players = Object.values(accounts).map(acc => ({
    username: acc.username,
    balance: acc.balance,
    holdings: acc.holdings,
    online: activeSessions.has(acc.username)
  }));
  io.emit('playersUpdate', players);
}

function initMarketMaker() {
  if (!accounts['MarketMaker']) {
    accounts['MarketMaker'] = { username: 'MarketMaker', password: 'none', balance: 0, holdings: gameState.totalPotatoes, createdAt: Date.now() };
  }
  const priceSchedule = [
    { price: 1, amount: 10 }, { price: 10, amount: 10 }, { price: 20, amount: 10 },
    { price: 40, amount: 10 }, { price: 80, amount: 10 }, { price: 100, amount: 10 }
  ];
  let totalOrderAmount = 0;
  priceSchedule.forEach((level, i) => {
    gameState.orderBook.asks.push({ id: `mm-ask-${Date.now()}-${i}`, username: 'MarketMaker', price: level.price, amount: level.amount });
    totalOrderAmount += level.amount;
  });
  let currentPrice = 200;
  let remainingPotatoes = gameState.totalPotatoes - totalOrderAmount;
  while (remainingPotatoes > 0) {
    const amount = Math.min(10, remainingPotatoes);
    gameState.orderBook.asks.push({ id: `mm-ask-${Date.now()}-${currentPrice}`, username: 'MarketMaker', price: currentPrice, amount });
    totalOrderAmount += amount;
    remainingPotatoes -= amount;
    currentPrice += 100;
  }
  accounts['MarketMaker'].holdings -= totalOrderAmount;
  console.log('Market Maker initialisiert:', totalOrderAmount);
}

if (!accounts['MarketMaker']) {
  initMarketMaker();
  console.log('✅ MarketMaker erstmals initialisiert');
} else {
  console.log('ℹ️ MarketMaker existiert bereits');
}

const tradingBot = new InternalTradingBot(io, accounts, gameState, matchOrders);
setTimeout(() => tradingBot.start(), 3000);

server.listen(PORT, HOST, () => {
  console.log(`🥔 Kartoffel Markt läuft auf http://${HOST}:${PORT}`);
});
