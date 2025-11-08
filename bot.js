const io = require('socket.io-client');

// Bot Configuration
const BOT_CONFIG = {
    username: 'Market',
    password: 'bot123',
    minDelay: 2000,        // Minimum 2 seconds between actions
    maxDelay: 5000,        // Maximum 5 seconds between actions
    priceVariation: 0.05,  // 5% price variation
    minOrderSize: 1,
    maxOrderSize: 8,
    aggressiveness: 0.3,   // 30% chance to make aggressive moves
    mistakeChance: 0.15,   // 15% chance to make a mistake
    infiniteMoney: true    // Bot has unlimited balance
};

class TradingBot {
    constructor() {
        this.socket = null;
        this.account = null;
        this.currentPrice = 1.00;
        this.orderBook = { bids: [], asks: [] };
        this.myOrders = [];
        this.isRunning = false;
    }

    connect() {
        console.log('🤖 Trading Bot starting...');
        this.socket = io('http://localhost:3000');

        this.socket.on('connect', () => {
            console.log('✅ Connected to server');
            this.register();
        });

        this.socket.on('registerResult', (result) => {
            if (result.success) {
                console.log('✅ Registration successful');
                this.login();
            } else if (result.message.includes('bereits vergeben')) {
                console.log('ℹ️  Account exists, logging in...');
                this.login();
            }
        });

        this.socket.on('loginResult', (result) => {
            if (result.success) {
                console.log('✅ Logged in successfully');
                console.log(`💰 Balance: $${result.account.balance.toFixed(2)}`);
                console.log(`🥔 Holdings: ${result.account.holdings}`);

                this.account = result.account;
                this.currentPrice = result.gameState.currentPrice;
                this.orderBook = result.gameState.orderBook;

                this.isRunning = true;
                this.startTrading();
            }
        });

        this.socket.on('orderBookUpdate', (orderBook) => {
            this.orderBook = orderBook;
            this.updateMyOrders();
        });

        this.socket.on('priceUpdate', (price) => {
            this.currentPrice = price;
        });

        this.socket.on('trade', (trade) => {
            console.log(`📊 Trade: ${trade.amount} @ $${trade.price.toFixed(2)} (${trade.buyer} ← ${trade.seller})`);
            this.currentPrice = trade.price;
        });

        this.socket.on('playersUpdate', (players) => {
            const me = players.find(p => p.username === BOT_CONFIG.username);
            if (me) {
                this.account = me;
            }
        });

        this.socket.on('error', (msg) => {
            console.log(`❌ Error: ${msg}`);
        });

        this.socket.on('disconnect', () => {
            console.log('❌ Disconnected from server');
            this.isRunning = false;
        });
    }

    register() {
        this.socket.emit('register', {
            username: BOT_CONFIG.username,
            password: BOT_CONFIG.password
        });
    }

    login() {
        this.socket.emit('login', {
            username: BOT_CONFIG.username,
            password: BOT_CONFIG.password
        });
    }

    updateMyOrders() {
        const myBids = this.orderBook.bids.filter(o => o.username === BOT_CONFIG.username);
        const myAsks = this.orderBook.asks.filter(o => o.username === BOT_CONFIG.username);
        this.myOrders = [...myBids, ...myAsks];
    }

    randomDelay() {
        return Math.floor(Math.random() * (BOT_CONFIG.maxDelay - BOT_CONFIG.minDelay)) + BOT_CONFIG.minDelay;
    }

    startTrading() {
        console.log('🎯 Bot is now trading...\n');
        this.tradingLoop();
    }

    async tradingLoop() {
        while (this.isRunning) {
            await this.sleep(this.randomDelay());

            if (!this.isRunning) break;

            try {
                this.makeDecision();
            } catch (error) {
                console.error('Error in trading loop:', error);
            }
        }
    }

    makeDecision() {
        if (!this.account) return;

        // Check if bot should make a mistake
        const makeMistake = Math.random() < BOT_CONFIG.mistakeChance;

        const action = Math.random();

        // 30% chance: Look for bargains (buy low)
        if (action < 0.30) {
            this.lookForBargains(makeMistake);
        }
        // 25% chance: Take profit (sell high)
        else if (action < 0.55) {
            this.takeProfit(makeMistake);
        }
        // 20% chance: Market making (provide liquidity)
        else if (action < 0.75) {
            this.marketMake(makeMistake);
        }
        // 20% chance: Market mover (create volatility)
        else if (action < 0.95) {
            this.moveMarket(makeMistake);
        }
        // 5% chance: Cancel old orders
        else {
            this.manageOrders();
        }
    }

    // Give bot infinite balance for trading
    getEffectiveBalance() {
        if (BOT_CONFIG.infiniteMoney) {
            return 999999; // Unlimited balance
        }
        return this.account.balance;
    }

    getEffectiveHoldings() {
        // Bot can sell what it doesn't have (creates market noise)
        if (BOT_CONFIG.infiniteMoney && this.account.holdings === 0) {
            return Math.floor(Math.random() * 20) + 5; // Pretend to have 5-25 potatoes
        }
        return this.account.holdings;
    }

    lookForBargains(makeMistake = false) {
        // Look for cheap sell orders
        if (this.orderBook.asks.length === 0) return;

        const lowestAsk = this.orderBook.asks[0];
        let targetPrice = lowestAsk.price;

        // Mistake: Pay too much for a bargain
        if (makeMistake) {
            targetPrice = lowestAsk.price * (1.05 + Math.random() * 0.15); // 5-20% overpay
            console.log(`😵 MISTAKE: Overpaying for bargain!`);
        }

        // Calculate if it's a good deal (below current price or very cheap)
        const isBargain = lowestAsk.price < this.currentPrice * 0.95 || lowestAsk.price < 5 || makeMistake;

        if (isBargain) {
            const amount = Math.min(
                Math.floor(Math.random() * (BOT_CONFIG.maxOrderSize - BOT_CONFIG.minOrderSize + 1)) + BOT_CONFIG.minOrderSize,
                lowestAsk.amount,
                Math.floor(this.getEffectiveBalance() / targetPrice)
            );

            if (amount > 0) {
                console.log(`🛒 Buying bargain: ${amount} @ $${targetPrice.toFixed(2)}`);
                this.socket.emit('placeOrder', {
                    side: 'buy',
                    amount: amount,
                    price: parseFloat(targetPrice.toFixed(2))
                });
            }
        }
    }

    takeProfit(makeMistake = false) {
        // Sell if we have potatoes and price is good
        const effectiveHoldings = this.getEffectiveHoldings();
        if (effectiveHoldings === 0) return;

        const highestBid = this.orderBook.bids.length > 0 ? this.orderBook.bids[0] : null;

        // Sell at market or slightly above
        let sellPrice;
        if (highestBid) {
            sellPrice = highestBid.price;

            // Mistake: Sell way below market price
            if (makeMistake) {
                sellPrice = highestBid.price * (0.80 - Math.random() * 0.15); // 20-35% below
                console.log(`😵 MISTAKE: Panic selling too cheap!`);
            }
        } else {
            sellPrice = this.currentPrice * 1.1; // 10% above current price
            if (makeMistake) {
                sellPrice = this.currentPrice * 0.75; // 25% below market
                console.log(`😵 MISTAKE: Setting sell price too low!`);
            }
        }

        const amount = Math.min(
            Math.floor(Math.random() * (BOT_CONFIG.maxOrderSize - BOT_CONFIG.minOrderSize + 1)) + BOT_CONFIG.minOrderSize,
            effectiveHoldings
        );

        if (amount > 0) {
            console.log(`💰 Taking profit: ${amount} @ $${sellPrice.toFixed(2)}`);
            this.socket.emit('placeOrder', {
                side: 'sell',
                amount: amount,
                price: parseFloat(sellPrice.toFixed(2))
            });
        }
    }

    marketMake(makeMistake = false) {
        // Place buy and sell orders around current price to provide liquidity

        // Buy order below market
        const effectiveBalance = this.getEffectiveBalance();
        if (effectiveBalance > 20) {
            let buyPrice = this.currentPrice * (0.90 + Math.random() * 0.08); // 90-98% of current price

            // Mistake: Place buy order way too high
            if (makeMistake && Math.random() < 0.5) {
                buyPrice = this.currentPrice * (1.20 + Math.random() * 0.30); // 120-150% above market
                console.log(`😵 MISTAKE: Buy order way too high!`);
            }

            const buyAmount = Math.floor(Math.random() * 5) + 1;

            console.log(`📈 Market making BUY: ${buyAmount} @ $${buyPrice.toFixed(2)}`);
            this.socket.emit('placeOrder', {
                side: 'buy',
                amount: buyAmount,
                price: parseFloat(buyPrice.toFixed(2))
            });
        }

        // Sell order above market
        const effectiveHoldings = this.getEffectiveHoldings();
        if (effectiveHoldings > 2) {
            let sellPrice = this.currentPrice * (1.05 + Math.random() * 0.15); // 105-120% of current price

            // Mistake: Place sell order way too low
            if (makeMistake && Math.random() < 0.5) {
                sellPrice = this.currentPrice * (0.50 + Math.random() * 0.20); // 50-70% below market
                console.log(`😵 MISTAKE: Sell order way too low!`);
            }

            const sellAmount = Math.floor(Math.random() * 5) + 1;

            console.log(`📉 Market making SELL: ${sellAmount} @ $${sellPrice.toFixed(2)}`);
            this.socket.emit('placeOrder', {
                side: 'sell',
                amount: Math.min(sellAmount, effectiveHoldings),
                price: parseFloat(sellPrice.toFixed(2))
            });
        }
    }

    moveMarket(makeMistake = false) {
        // Randomly move the market by making aggressive trades
        const direction = Math.random();
        const effectiveBalance = this.getEffectiveBalance();
        const effectiveHoldings = this.getEffectiveHoldings();

        // 50% chance to push price UP
        if (direction < 0.5 && this.orderBook.asks.length > 0) {
            // Buy aggressively to push price up
            const lowestAsk = this.orderBook.asks[0];
            const aggressiveAmount = Math.min(
                Math.floor(Math.random() * 6) + 3, // 3-8 potatoes (more aggressive)
                lowestAsk.amount,
                Math.floor(effectiveBalance / lowestAsk.price)
            );

            if (aggressiveAmount > 0) {
                console.log(`🚀 PUMPING: Aggressive buy ${aggressiveAmount} @ $${lowestAsk.price.toFixed(2)}`);
                this.socket.emit('placeOrder', {
                    side: 'buy',
                    amount: aggressiveAmount,
                    price: lowestAsk.price
                });
            }
        }
        // 50% chance to push price DOWN
        else if (this.orderBook.bids.length > 0 && effectiveHoldings > 0) {
            // Sell aggressively to push price down
            const highestBid = this.orderBook.bids[0];
            const aggressiveAmount = Math.min(
                Math.floor(Math.random() * 6) + 3, // 3-8 potatoes
                effectiveHoldings
            );

            if (aggressiveAmount > 0) {
                console.log(`📉 DUMPING: Aggressive sell ${aggressiveAmount} @ $${highestBid.price.toFixed(2)}`);
                this.socket.emit('placeOrder', {
                    side: 'sell',
                    amount: aggressiveAmount,
                    price: highestBid.price
                });
            }
        }
        // If no immediate orders, place aggressive limit orders
        else {
            if (Math.random() < 0.5) {
                // Aggressive high buy order
                const aggressivePrice = this.currentPrice * (1.15 + Math.random() * 0.25); // 15-40% above market
                const amount = Math.floor(Math.random() * 4) + 2;

                console.log(`💥 Placing aggressive BUY: ${amount} @ $${aggressivePrice.toFixed(2)} (Market: $${this.currentPrice.toFixed(2)})`);
                this.socket.emit('placeOrder', {
                    side: 'buy',
                    amount: amount,
                    price: parseFloat(aggressivePrice.toFixed(2))
                });
            } else if (effectiveHoldings > 1) {
                // Aggressive low sell order
                const aggressivePrice = this.currentPrice * (0.70 - Math.random() * 0.20); // 30-50% below market
                const amount = Math.floor(Math.random() * 4) + 2;

                console.log(`💥 Placing aggressive SELL: ${amount} @ $${aggressivePrice.toFixed(2)} (Market: $${this.currentPrice.toFixed(2)})`);
                this.socket.emit('placeOrder', {
                    side: 'sell',
                    amount: Math.min(amount, effectiveHoldings),
                    price: parseFloat(aggressivePrice.toFixed(2))
                });
            }
        }
    }

    manageOrders() {
        // Cancel orders that are too far from current price
        this.myOrders.forEach(order => {
            const myBid = this.orderBook.bids.find(b => b.id === order.id);
            const myAsk = this.orderBook.asks.find(a => a.id === order.id);

            if (myBid && myBid.price < this.currentPrice * 0.7) {
                console.log(`❌ Canceling old BUY order: ${myBid.amount} @ $${myBid.price.toFixed(2)}`);
                this.socket.emit('cancelOrder', { orderId: myBid.id });
            }

            if (myAsk && myAsk.price > this.currentPrice * 1.5) {
                console.log(`❌ Canceling old SELL order: ${myAsk.amount} @ $${myAsk.price.toFixed(2)}`);
                this.socket.emit('cancelOrder', { orderId: myAsk.id });
            }
        });
    }

    sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    stop() {
        console.log('\n🛑 Stopping bot...');
        this.isRunning = false;
        if (this.socket) {
            this.socket.disconnect();
        }
    }
}

// Start the bot
const bot = new TradingBot();
bot.connect();

// Graceful shutdown
process.on('SIGINT', () => {
    bot.stop();
    process.exit(0);
});

console.log('Press Ctrl+C to stop the bot\n');
