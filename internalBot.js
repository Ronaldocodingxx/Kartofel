// Internal Trading Bot - runs inside the server
class InternalTradingBot {
    constructor(io, accounts, gameState, matchOrders) {
        this.io = io;
        this.accounts = accounts;
        this.gameState = gameState;
        this.matchOrders = matchOrders;
        this.botName = 'Market';
        this.isRunning = false;
        this.mistakeChance = 0.08; // 8% Fehlerrate - realistischer
        this.profitTarget = 1.02; // NUR 2% Gewinn (war 15%)
        this.buyThreshold = 0.98; // Kaufe nur bei 2% unter Markt (war 8%)
        this.avgBuyPrice = 0; // Durchschnittlicher Kaufpreis
        this.tradesCount = 0;
        this.profitableTradesCount = 0;

        // BURST TRADING: Wechselnde Geschwindigkeiten
        this.isBursting = false;
        this.burstOrdersRemaining = 0;
        this.currentMode = 'normal'; // 'normal', 'burst', 'slow'
    }

    start() {
        console.log('🤖 Internal Trading Bot starting...');

        // Create bot account if doesn't exist
        if (!this.accounts[this.botName]) {
            this.accounts[this.botName] = {
                username: this.botName,
                password: 'bot',
                balance: 100000, // Viel Geld für Trading
                holdings: 0, // KEINE Kartoffeln - muss vom IPO kaufen!
                createdAt: Date.now()
            };
        }

        this.isRunning = true;
        this.tradingLoop();
        console.log('✅ Bot is now trading!\n');
    }

    stop() {
        console.log('🛑 Stopping bot...');
        this.isRunning = false;
    }

    async tradingLoop() {
        while (this.isRunning) {
            // Wechsle zufällig zwischen Modi
            this.switchMode();

            // HFT MODE: Sehr schnell, wie echter Markt
            if (this.currentMode === 'burst') {
                const burstCount = Math.floor(Math.random() * 30) + 20; // 20-50 Orders
                console.log(`⚡ HFT MODE: ${burstCount} orders at high frequency!`);

                for (let i = 0; i < burstCount && this.isRunning; i++) {
                    try {
                        this.makeDecision();
                        // SEHR schnell: 10-50ms (wie HFT)
                        await this.sleep(Math.random() * 40 + 10);
                    } catch (error) {
                        console.error('Bot error:', error);
                    }
                }

                // Nach Burst: kurze Pause (0.5-2 Sekunden)
                await this.sleep(Math.random() * 1500 + 500);
            }
            // SLOW MODE: Langsam
            else if (this.currentMode === 'slow') {
                try {
                    this.makeDecision();
                } catch (error) {
                    console.error('Bot error:', error);
                }
                // Moderate Pause (2-4 Sekunden)
                await this.sleep(Math.random() * 2000 + 2000);
            }
            // NORMAL MODE: Schnell aber nicht wahnsinnig
            else {
                try {
                    this.makeDecision();
                } catch (error) {
                    console.error('Bot error:', error);
                }
                // Schnelle Pause (100-500ms)
                await this.sleep(Math.random() * 400 + 100);
            }
        }
    }

    switchMode() {
        const rand = Math.random();

        // 40% chance: Normal Mode
        if (rand < 0.40) {
            if (this.currentMode !== 'normal') {
                this.currentMode = 'normal';
                console.log('📊 Switching to NORMAL mode');
            }
        }
        // 35% chance: Burst Mode
        else if (rand < 0.75) {
            if (this.currentMode !== 'burst') {
                this.currentMode = 'burst';
            }
        }
        // 25% chance: Slow Mode
        else {
            if (this.currentMode !== 'slow') {
                this.currentMode = 'slow';
                console.log('🐌 Switching to SLOW mode');
            }
        }
    }

    makeDecision() {
        const makeMistake = Math.random() < this.mistakeChance;
        const action = Math.random();

        // HFT STRATEGIE: Wie echter Markt
        const account = this.accounts[this.botName];
        const hasHoldings = account && account.holdings > 5;
        const hasMoney = account && account.balance > 50;

        // 50% chance: Market Making (Hauptaktivität - enge Spreads)
        if (action < 0.50) {
            this.marketMake(makeMistake);
        }
        // 15% chance: Kaufen
        else if (action < 0.65 && hasMoney) {
            this.lookForBargains(makeMistake);
        }
        // 15% chance: Verkaufen
        else if (action < 0.80 && hasHoldings) {
            this.takeProfit(makeMistake);
        }
        // 20% chance: Orders LÖSCHEN (wie HFT - ständig Orders anpassen!)
        else {
            this.cancelNearbyOrders();
        }
    }

    lookForBargains(makeMistake = false) {
        if (this.gameState.orderBook.asks.length === 0) return;

        const lowestAsk = this.gameState.orderBook.asks[0];
        const currentPrice = this.gameState.currentPrice;

        // INTELLIGENT: Nur kaufen wenn es ein echtes Schnäppchen ist
        const isBargain = lowestAsk.price < currentPrice * this.buyThreshold;

        if (!isBargain && !makeMistake) {
            // HFT: SEHR enge Limit-Order (0.1-0.3% unter Markt)
            const limitPrice = currentPrice * (0.997 + Math.random() * 0.002); // 99.7-99.9% vom Marktpreis
            const amount = Math.floor(Math.random() * 2) + 1; // 1-2 Kartoffeln
            console.log(`🎯 HFT BUY: ${amount} @ $${limitPrice.toFixed(2)} (${((limitPrice/currentPrice - 1) * 100).toFixed(2)}% from market)`);
            this.placeOrder('buy', amount, limitPrice);
            return;
        }

        let targetPrice = lowestAsk.price;

        // FEHLER: Überbezahlen (reduziert)
        if (makeMistake) {
            targetPrice = lowestAsk.price * (1.01 + Math.random() * 0.03); // 1-4% zu viel (war 8-20%)
            console.log(`😵 Bot MISTAKE: Overpaying by ${((targetPrice/lowestAsk.price - 1) * 100).toFixed(1)}%!`);
        }

        const amount = Math.min(
            Math.floor(Math.random() * 3) + 1, // 1-3 Kartoffeln (war 3-10)
            lowestAsk.amount
        );

        if (amount > 0) {
            console.log(`🛒 Bot buying bargain: ${amount} @ $${targetPrice.toFixed(2)} (Market: $${currentPrice.toFixed(2)})`);
            this.placeOrder('buy', amount, targetPrice);
        }
    }

    takeProfit(makeMistake = false) {
        const currentPrice = this.gameState.currentPrice;

        // HFT: Verkaufe mit MINIMALEM Gewinn (0.2-0.5% über Markt)
        let sellPrice = currentPrice * (1.002 + Math.random() * 0.003); // 0.2-0.5%

        // Wenn es Gebote gibt, verkaufe sofort wenn Preis gut ist
        if (this.gameState.orderBook.bids.length > 0) {
            const highestBid = this.gameState.orderBook.bids[0];

            // Verkaufe sofort wenn Gebot über Zielpreis liegt
            if (highestBid.price >= currentPrice * this.profitTarget) {
                sellPrice = highestBid.price;
                console.log(`💎 Bot SMART SELL: Taking immediate profit @ $${sellPrice.toFixed(2)}!`);

                // FEHLER: Manchmal zu früh verkaufen (reduziert)
                if (makeMistake) {
                    sellPrice = highestBid.price * (0.97 - Math.random() * 0.03); // 0-3% unter Gebot (war 30-45%)
                    console.log(`😵 Bot MISTAKE: Panic selling at $${sellPrice.toFixed(2)} (${((sellPrice/currentPrice - 1) * 100).toFixed(1)}% loss)!`);
                }

                const amount = Math.min(
                    Math.floor(Math.random() * 3) + 1, // 1-3 Kartoffeln (war 3-10)
                    highestBid.amount
                );

                this.placeOrder('sell', amount, sellPrice);
                return;
            }
        }

        // FEHLER: Manchmal etwas zu billig verkaufen (stark reduziert)
        if (makeMistake) {
            sellPrice = currentPrice * (0.96 + Math.random() * 0.02); // 2-4% Verlust (war 25-40%)
            console.log(`😵 Bot MISTAKE: Selling WAY too cheap at $${sellPrice.toFixed(2)}!`);
        }

        const amount = Math.floor(Math.random() * 3) + 1; // 1-3 Kartoffeln (war 2-8)
        console.log(`💰 Bot placing SELL limit: ${amount} @ $${sellPrice.toFixed(2)} (Market: $${currentPrice.toFixed(2)}, Target: ${(this.profitTarget * 100 - 100).toFixed(0)}% profit)`);
        this.placeOrder('sell', amount, sellPrice);
    }

    marketMake(makeMistake = false) {
        const currentPrice = this.gameState.currentPrice;

        // HFT Market Making: EXTREM enge Spreads wie echter Markt
        // Spread: 0.1-0.4% (wie echte Börse!)

        // Buy order: EXTREM nah am Markt
        if (Math.random() < 0.7) {
            let buyPrice = currentPrice * (0.998 + Math.random() * 0.002); // 99.8-100% vom Markt

            // FEHLER: Minimal zu hoch kaufen
            if (makeMistake && Math.random() < 0.5) {
                buyPrice = currentPrice * (1.000 + Math.random() * 0.003); // 0-0.3% über Markt
            }

            const amount = Math.floor(Math.random() * 2) + 1; // 1-2 Kartoffeln
            console.log(`📊 HFT MM BUY: ${amount} @ $${buyPrice.toFixed(2)} (${((buyPrice/currentPrice - 1) * 100).toFixed(3)}%)`);
            this.placeOrder('buy', amount, buyPrice);
        }

        // Sell order: EXTREM nah am Markt
        if (Math.random() < 0.7) {
            let sellPrice = currentPrice * (1.000 + Math.random() * 0.004); // 100-100.4% vom Markt

            // FEHLER: Minimal zu niedrig verkaufen
            if (makeMistake && Math.random() < 0.5) {
                sellPrice = currentPrice * (0.997 + Math.random() * 0.003); // 0-0.3% unter Markt
            }

            const amount = Math.floor(Math.random() * 2) + 1; // 1-2 Kartoffeln
            console.log(`📊 HFT MM SELL: ${amount} @ $${sellPrice.toFixed(2)} (${((sellPrice/currentPrice - 1) * 100).toFixed(3)}%)`);
            this.placeOrder('sell', amount, sellPrice);
        }
    }

    // moveMarket() ENTFERNT - verursachte zu aggressive Preisbewegungen

    cancelNearbyOrders() {
        const currentPrice = this.gameState.currentPrice;
        const myBids = this.gameState.orderBook.bids.filter(o => o.username === this.botName);
        const myAsks = this.gameState.orderBook.asks.filter(o => o.username === this.botName);

        let canceledCount = 0;

        // HFT: Cancele nur Orders die WEIT weg vom Markt sind (>0.5%)
        // Behalte nur Orders SEHR NAH am aktuellen Preis!

        myBids.forEach(bid => {
            // Kauforder mehr als 0.5% unter Markt? -> Canceln!
            if (bid.price < currentPrice * 0.995) {
                const index = this.gameState.orderBook.bids.indexOf(bid);
                if (index > -1) {
                    this.gameState.orderBook.bids.splice(index, 1);
                    if (this.accounts[this.botName]) {
                        this.accounts[this.botName].balance += bid.price * bid.amount;
                    }
                    console.log(`🗑️ HFT cancel BUY: ${bid.amount} @ $${bid.price.toFixed(2)} (too far: ${((bid.price/currentPrice - 1) * 100).toFixed(2)}%)`);
                    canceledCount++;
                }
            }
        });

        myAsks.forEach(ask => {
            // Verkaufsorder mehr als 0.5% über Markt? -> Canceln!
            if (ask.price > currentPrice * 1.005) {
                const index = this.gameState.orderBook.asks.indexOf(ask);
                if (index > -1) {
                    this.gameState.orderBook.asks.splice(index, 1);
                    if (this.accounts[this.botName]) {
                        this.accounts[this.botName].holdings += ask.amount;
                    }
                    console.log(`🗑️ HFT cancel SELL: ${ask.amount} @ $${ask.price.toFixed(2)} (too far: ${((ask.price/currentPrice - 1) * 100).toFixed(2)}%)`);
                    canceledCount++;
                }
            }
        });

        if (canceledCount > 0) {
            this.io.emit('orderBookUpdate', this.gameState.orderBook);
        }
    }

    manageOrders() {
        const currentPrice = this.gameState.currentPrice;
        const myBids = this.gameState.orderBook.bids.filter(o => o.username === this.botName);
        const myAsks = this.gameState.orderBook.asks.filter(o => o.username === this.botName);

        let canceledCount = 0;

        // Aggressive Order Management: Cancele veraltete Orders
        myBids.forEach(bid => {
            // Kauforder zu weit unter Markt? Canceln!
            if (bid.price < currentPrice * 0.75) {
                console.log(`❌ Bot canceling stale BUY: ${bid.amount} @ $${bid.price.toFixed(2)} (too far from market $${currentPrice.toFixed(2)})`);
                const index = this.gameState.orderBook.bids.indexOf(bid);
                if (index > -1) {
                    this.gameState.orderBook.bids.splice(index, 1);
                    // Geld zurückgeben
                    if (this.accounts[this.botName]) {
                        this.accounts[this.botName].balance += bid.price * bid.amount;
                    }
                    canceledCount++;
                }
            }
        });

        myAsks.forEach(ask => {
            // Verkaufsorder zu weit über Markt? Canceln!
            if (ask.price > currentPrice * 1.4) {
                console.log(`❌ Bot canceling stale SELL: ${ask.amount} @ $${ask.price.toFixed(2)} (too far from market $${currentPrice.toFixed(2)})`);
                const index = this.gameState.orderBook.asks.indexOf(ask);
                if (index > -1) {
                    this.gameState.orderBook.asks.splice(index, 1);
                    // Kartoffeln zurückgeben
                    if (this.accounts[this.botName]) {
                        this.accounts[this.botName].holdings += ask.amount;
                    }
                    canceledCount++;
                }
            }
        });

        if (canceledCount > 0) {
            console.log(`🧹 Bot cleaned up ${canceledCount} stale orders`);
            this.io.emit('orderBookUpdate', this.gameState.orderBook);
        }
    }

    placeOrder(side, amount, price) {
        const account = this.accounts[this.botName];
        if (!account) return;

        // WICHTIG: Genau wie beim Server - ERST prüfen und abziehen!
        if (side === 'buy') {
            const cost = amount * price;
            if (cost > account.balance) {
                console.log(`⚠️ Bot has insufficient balance: $${account.balance.toFixed(2)} < $${cost.toFixed(2)}`);
                return; // Nicht genug Geld!
            }
            account.balance -= cost; // Geld reservieren
        } else if (side === 'sell') {
            if (amount > account.holdings) {
                console.log(`⚠️ Bot has insufficient holdings: ${account.holdings} < ${amount}`);
                return; // Nicht genug Kartoffeln!
            }
            account.holdings -= amount; // Kartoffeln reservieren
        }

        const order = {
            id: `${this.botName}-${Date.now()}-${Math.random()}`,
            username: this.botName,
            price: parseFloat(price.toFixed(2)),
            amount: amount
        };

        if (side === 'buy') {
            this.gameState.orderBook.bids.push(order);
        } else {
            this.gameState.orderBook.asks.push(order);
        }

        // Match orders!
        this.matchOrders();

        // Broadcast update
        this.io.emit('orderBookUpdate', this.gameState.orderBook);
        this.io.emit('priceUpdate', this.gameState.currentPrice);
    }


    sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
}

module.exports = InternalTradingBot;
