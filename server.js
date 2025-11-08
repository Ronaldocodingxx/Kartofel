const express = require('express');
const http = require('http');
const socketIO = require('socket.io');
const fs = require('fs');
const path = require('path');
const InternalTradingBot = require('./internalBot');

const app = express();
const server = http.createServer(app);
const io = socketIO(server);

const PORT = 3000;
const ACCOUNTS_FILE = path.join(__dirname, 'accounts.json');
const GAMEDATA_FILE = path.join(__dirname, 'gamedata.json');

// Spieldaten
let accounts = {};
let gameState = {
    orderBook: {
        bids: [], // Kauforders: [{id, username, price, amount}]
        asks: []  // Verkaufsorders: [{id, username, price, amount}]
    },
    trades: [],
    currentPrice: 1.00,
    totalPotatoes: 5000, // FESTE Anzahl Kartoffeln im Markt
    potatoesInCirculation: 0, // Wie viele sind bei Spielern

    // Chart-Daten für verschiedene Timeframes
    candles: {
        '1m': [],   // Max 60 candles
        '5m': [],   // Max 300 candles
        '1h': [],   // Max 60 candles
        '24h': []   // Max 30 candles
    },
    currentCandle: {
        '1m': null,
        '5m': null,
        '1h': null,
        '24h': null
    }
};

// Lade Daten
function loadData() {
    try {
        if (fs.existsSync(ACCOUNTS_FILE)) {
            const data = fs.readFileSync(ACCOUNTS_FILE, 'utf8');
            if (data.trim()) {
                accounts = JSON.parse(data);
                console.log('Accounts geladen:', Object.keys(accounts).length);
            }
        }
        if (fs.existsSync(GAMEDATA_FILE)) {
            const data = fs.readFileSync(GAMEDATA_FILE, 'utf8');
            if (data.trim()) {
                gameState = JSON.parse(data);
                console.log('Spielstand geladen');
            }
        }
    } catch (err) {
        console.error('Fehler beim Laden:', err);
        console.log('Starte mit leeren Daten...');
    }
}

// Speichere Daten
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

// Statische Dateien
app.use(express.static(__dirname));

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'login.html'));
});

// Socket.io
const activeSessions = new Map(); // username -> socket.id

io.on('connection', (socket) => {
    console.log('Verbindung:', socket.id);

    // Registrierung
    socket.on('register', (data) => {
        const { username, password } = data;

        if (!username || !password) {
            socket.emit('registerResult', { success: false, message: 'Benutzername und Passwort erforderlich' });
            return;
        }

        if (accounts[username]) {
            socket.emit('registerResult', { success: false, message: 'Benutzername bereits vergeben' });
            return;
        }

        // Neuen Account erstellen - STARTET MIT 0 KARTOFFELN!
        accounts[username] = {
            username: username,
            password: password,
            balance: 1000, // Startgeld
            holdings: 0, // KEINE Kartoffeln am Anfang!
            createdAt: Date.now()
        };

        saveAccounts();
        socket.emit('registerResult', { success: true, message: 'Registrierung erfolgreich!' });
    });

    // Login
    socket.on('login', (data) => {
        const { username, password } = data;

        if (!accounts[username]) {
            socket.emit('loginResult', { success: false, message: 'Benutzername nicht gefunden' });
            return;
        }

        if (accounts[username].password !== password) {
            socket.emit('loginResult', { success: false, message: 'Falsches Passwort' });
            return;
        }

        // Login erfolgreich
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

        // Broadcast aktuelle Spielerliste
        broadcastPlayersList();
    });

    // Order platzieren - ECHTER MARKT!
    socket.on('placeOrder', (data) => {
        const username = socket.username;
        if (!username || !accounts[username]) return;

        const account = accounts[username];
        const { side, amount, price } = data;

        if (!side || !amount || !price || amount <= 0 || price <= 0) {
            socket.emit('error', 'Ungültige Order');
            return;
        }

        if (side === 'buy') {
            // KAUF-ORDER: Geld wird reserviert
            const cost = amount * price;
            if (cost > account.balance) {
                socket.emit('error', 'Nicht genug Geld');
                return;
            }
            account.balance -= cost; // Geld reservieren
            gameState.orderBook.bids.push({
                id: `${username}-${Date.now()}`,
                username: username,
                price: price,
                amount: amount
            });
        } else if (side === 'sell') {
            // VERKAUF-ORDER: Kartoffeln werden reserviert
            if (amount > account.holdings) {
                socket.emit('error', 'Nicht genug Kartoffeln');
                return;
            }
            account.holdings -= amount; // Kartoffeln reservieren
            gameState.orderBook.asks.push({
                id: `${username}-${Date.now()}`,
                username: username,
                price: price,
                amount: amount
            });
        }

        matchOrders();
        saveAccounts();
        saveGameState();
        broadcastOrderBook();
        broadcastPlayersList();
    });

    // Order stornieren
    socket.on('cancelOrder', (data) => {
        const username = socket.username;
        if (!username || !accounts[username]) return;

        const { orderId } = data;
        const account = accounts[username];

        // Suche Order in Bids
        const bidIndex = gameState.orderBook.bids.findIndex(o => o.id === orderId && o.username === username);
        if (bidIndex !== -1) {
            const order = gameState.orderBook.bids[bidIndex];
            // Geld zurückgeben
            account.balance += order.price * order.amount;
            gameState.orderBook.bids.splice(bidIndex, 1);

            saveAccounts();
            saveGameState();
            broadcastOrderBook();
            broadcastPlayersList();
            socket.emit('orderCancelled', { success: true });
            return;
        }

        // Suche Order in Asks
        const askIndex = gameState.orderBook.asks.findIndex(o => o.id === orderId && o.username === username);
        if (askIndex !== -1) {
            const order = gameState.orderBook.asks[askIndex];
            // Kartoffeln zurückgeben
            account.holdings += order.amount;
            gameState.orderBook.asks.splice(askIndex, 1);

            saveAccounts();
            saveGameState();
            broadcastOrderBook();
            broadcastPlayersList();
            socket.emit('orderCancelled', { success: true });
            return;
        }

        socket.emit('orderCancelled', { success: false, message: 'Order nicht gefunden' });
    });

    // Chat
    socket.on('chatMessage', (message) => {
        const username = socket.username;
        if (!username) return;

        io.emit('chatMessage', {
            username: username,
            message: message,
            timestamp: Date.now()
        });
    });

    // Disconnect
    socket.on('disconnect', () => {
        if (socket.username) {
            activeSessions.delete(socket.username);
            broadcastPlayersList();
        }
        console.log('Getrennt:', socket.id);
    });
});

// Order Matching - ECHTER MARKT!
function matchOrders() {
    // Sortiere: Höchstes Gebot zuerst, Niedrigstes Angebot zuerst
    gameState.orderBook.bids.sort((a, b) => b.price - a.price);
    gameState.orderBook.asks.sort((a, b) => a.price - b.price);

    while (gameState.orderBook.bids.length > 0 && gameState.orderBook.asks.length > 0) {
        const highestBid = gameState.orderBook.bids[0];
        const lowestAsk = gameState.orderBook.asks[0];

        // Nur matchen wenn Bid >= Ask
        if (highestBid.price >= lowestAsk.price) {
            const tradePrice = lowestAsk.price; // Verkäufer bestimmt Preis
            const tradeAmount = Math.min(highestBid.amount, lowestAsk.amount);

            const buyer = accounts[highestBid.username];
            const seller = accounts[lowestAsk.username];

            // Trade ausführen
            if (buyer) {
                buyer.holdings += tradeAmount; // Käufer bekommt Kartoffeln
            }
            if (seller) {
                seller.balance += tradePrice * tradeAmount; // Verkäufer bekommt Geld
                // WICHTIG: Verkäufer verliert Kartoffeln nicht hier - wurden schon beim Order-Platzieren reserviert!
                // Die reservierten Kartoffeln sind bereits aus holdings raus
            }

            // Trade History
            const trade = {
                price: tradePrice,
                amount: tradeAmount,
                buyer: highestBid.username,
                seller: lowestAsk.username,
                timestamp: Date.now()
            };

            gameState.trades.push(trade);
            if (gameState.trades.length > 100) gameState.trades.shift();
            gameState.currentPrice = tradePrice;

            // Füge Trade zu Candles hinzu
            addTradeToCandles(tradePrice, trade.timestamp);

            // Broadcast Trade
            io.emit('trade', trade);
            io.emit('marketStats', {
                totalPotatoes: gameState.totalPotatoes,
                potatoesInCirculation: calculatePotatoesInCirculation()
            });

            // Broadcast aktualisierte Candles
            io.emit('candlesUpdate', {
                candles: gameState.candles,
                currentCandle: gameState.currentCandle
            });

            // Orders reduzieren
            highestBid.amount -= tradeAmount;
            lowestAsk.amount -= tradeAmount;

            if (highestBid.amount === 0) {
                gameState.orderBook.bids.shift();
            }
            if (lowestAsk.amount === 0) {
                gameState.orderBook.asks.shift();
            }
        } else {
            break;
        }
    }

    saveAccounts();
    saveGameState();
}

// Funktion um Trade in Candles zu speichern
function addTradeToCandles(price, timestamp) {
    const intervals = {
        '1m': 60000,        // 1 Minute
        '5m': 300000,       // 5 Minuten
        '1h': 3600000,      // 1 Stunde
        '24h': 86400000     // 24 Stunden
    };

    Object.keys(intervals).forEach(tf => {
        const interval = intervals[tf];
        const candleStartTime = Math.floor(timestamp / interval) * interval;

        // Checke ob aktueller Candle existiert und zur gleichen Periode gehört
        if (!gameState.currentCandle[tf] || gameState.currentCandle[tf].timestamp !== candleStartTime) {
            // Speichere alten Candle
            if (gameState.currentCandle[tf]) {
                gameState.candles[tf].push(gameState.currentCandle[tf]);

                // Limit wie TradingView: 1m=60, 5m=300, 1h=60, 24h=30
                const limits = { '1m': 60, '5m': 300, '1h': 60, '24h': 30 };
                if (gameState.candles[tf].length > limits[tf]) {
                    gameState.candles[tf].shift();
                }
            }

            // Neuer Candle
            gameState.currentCandle[tf] = {
                timestamp: candleStartTime,
                open: price,
                high: price,
                low: price,
                close: price,
                trades: 1
            };
        } else {
            // Update aktueller Candle
            gameState.currentCandle[tf].high = Math.max(gameState.currentCandle[tf].high, price);
            gameState.currentCandle[tf].low = Math.min(gameState.currentCandle[tf].low, price);
            gameState.currentCandle[tf].close = price;
            gameState.currentCandle[tf].trades++;
        }
    });
}

// Berechne Kartoffeln im Umlauf (OHNE Market Maker!)
function calculatePotatoesInCirculation() {
    let total = 0;
    for (let username in accounts) {
        if (username !== 'MarketMaker') { // Market Maker NICHT mitzählen!
            total += accounts[username].holdings;
        }
    }
    gameState.potatoesInCirculation = total;
    return total;
}

// Broadcast Funktionen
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

// Market Maker - IPO (Initial Public Offering)
// Verkauft die ersten Kartoffeln zu fairem Preis
function initMarketMaker() {
    // Market Maker Account erstellen
    if (!accounts['MarketMaker']) {
        accounts['MarketMaker'] = {
            username: 'MarketMaker',
            password: 'none',
            balance: 0,
            holdings: gameState.totalPotatoes, // Hat ALLE Kartoffeln am Anfang!
            createdAt: Date.now()
        };
    }

    // Verkaufsorders erstellen - Gestaffelte Preise (exponentiell steigend)
    // 10 Kartoffeln pro Order, Preise: $1, $10, $20, $40, $80, $100, $200, $300...
    const priceSchedule = [
        { price: 1, amount: 10 },    // Erste 10 @ $1
        { price: 10, amount: 10 },   // Nächste 10 @ $10
        { price: 20, amount: 10 },   // Nächste 10 @ $20
        { price: 40, amount: 10 },   // Nächste 10 @ $40
        { price: 80, amount: 10 },   // Nächste 10 @ $80
        { price: 100, amount: 10 }   // Nächste 10 @ $100
    ];

    let totalOrderAmount = 0;

    // Füge die ersten 6 Levels hinzu (60 Kartoffeln)
    priceSchedule.forEach((level, i) => {
        gameState.orderBook.asks.push({
            id: `mm-ask-${Date.now()}-${i}`,
            username: 'MarketMaker',
            price: level.price,
            amount: level.amount
        });
        totalOrderAmount += level.amount;
    });

    // Dann alle weiteren Kartoffeln in $100 Schritten (10 Kartoffeln pro Level)
    let currentPrice = 200; // Start bei $200 nach dem $100 Level
    let remainingPotatoes = gameState.totalPotatoes - totalOrderAmount;

    while (remainingPotatoes > 0) {
        const amount = Math.min(10, remainingPotatoes);
        gameState.orderBook.asks.push({
            id: `mm-ask-${Date.now()}-${currentPrice}`,
            username: 'MarketMaker',
            price: currentPrice,
            amount: amount
        });
        totalOrderAmount += amount;
        remainingPotatoes -= amount;
        currentPrice += 100; // Erhöhe um $100
    }

    // WICHTIG: Market Maker Holdings reduzieren um Order-Menge!
    if (accounts['MarketMaker']) {
        accounts['MarketMaker'].holdings -= totalOrderAmount;
    }

    console.log('📊 Market Maker initialisiert: ' + totalOrderAmount + ' Kartoffeln zu gestaffelten Preisen');
    console.log('📊 Market Maker Holdings: ' + accounts['MarketMaker'].holdings);
}

// Initialisiere Market Maker NUR wenn er noch nicht existiert
if (!accounts['MarketMaker']) {
    initMarketMaker();
    console.log('✅ MarketMaker erstmals initialisiert');
} else {
    console.log('ℹ️ MarketMaker existiert bereits - keine Neuinitialisierung');
    console.log('📊 MarketMaker Holdings: ' + accounts['MarketMaker'].holdings);
}

// Start internal trading bot
const tradingBot = new InternalTradingBot(io, accounts, gameState, matchOrders);
setTimeout(() => {
    tradingBot.start();
}, 3000); // Start bot 3 seconds after server starts

server.listen(PORT, () => {
    console.log(`🥔 Kartoffel Markt läuft auf http://localhost:${PORT}`);
});
