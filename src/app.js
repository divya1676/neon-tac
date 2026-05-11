import { io } from "https://cdn.socket.io/4.7.5/socket.io.esm.min.js";
import { WebRTCHandler } from "./rtc.js";

class NeonApp {
    constructor() {
        console.log('[NEON] App initializing...');
        this.socket = io();
        this.socket.on('connect', () => console.log('[NEON] Socket connected:', this.socket.id));
        this.socket.on('connect_error', (err) => console.error('[NEON] Socket connection error:', err));
        
        this.rtc = null;
        this.roomId = null;
        this.isHost = false;
        this.mySymbol = '';
        this.opponentSymbol = '';
        this.gameState = ['', '', '', '', '', '', '', '', ''];
        this.isMyTurn = false;
        this.gameActive = false;
        this.scores = { local: 0, remote: 0 };
        this.audioEnabled = true;
        this.pingInterval = null;
        this.typingTimeout = null;
        this.connectionTimeout = null;

        this.initAudio();
        this.setupEventListeners();
        this.initParticles();
        this.loadHistory();
        this.checkAutoJoin();
    }

    initAudio() {
        this.sounds = {
            click: new Audio('https://assets.mixkit.co/active_storage/sfx/2571/2571-preview.mp3'),
            win: new Audio('https://assets.mixkit.co/active_storage/sfx/1435/1435-preview.mp3'),
            draw: new Audio('https://assets.mixkit.co/active_storage/sfx/2019/2019-preview.mp3'),
            join: new Audio('https://assets.mixkit.co/active_storage/sfx/2568/2568-preview.mp3')
        };
        Object.values(this.sounds).forEach(audio => audio.volume = 0.5);
    }

    playSFX(key) {
        if (this.audioEnabled && this.sounds[key]) {
            this.sounds[key].currentTime = 0;
            this.sounds[key].play().catch(() => {});
        }
    }

    setupEventListeners() {
        const elements = {
            'create-btn': document.getElementById('create-btn'),
            'join-btn': document.getElementById('join-btn'),
            'cancel-btn': document.getElementById('cancel-btn'),
            'copy-btn': document.getElementById('copy-btn'),
            'audio-toggle': document.getElementById('audio-toggle'),
            'restart-btn': document.getElementById('restart-btn'),
            'chat-input': document.getElementById('chat-input')
        };

        // Validate all required elements exist
        for (const [id, el] of Object.entries(elements)) {
            if (!el) {
                console.error(`[NEON] Critical element missing: ${id}`);
                return;
            }
        }

        elements['create-btn'].addEventListener('click', () => this.createRoom());
        elements['join-btn'].addEventListener('click', () => this.joinRoom());
        elements['cancel-btn'].addEventListener('click', () => this.resetApp());
        elements['copy-btn'].addEventListener('click', () => this.copyInviteLink());
        elements['audio-toggle'].addEventListener('click', () => this.toggleAudio());
        elements['restart-btn'].addEventListener('click', () => this.requestRestart());

        document.querySelectorAll('.cell').forEach(cell => {
            cell.addEventListener('click', (e) => this.handleCellClick(e.target.dataset.index));
        });

        elements['chat-input'].addEventListener('keypress', (e) => {
            if (e.key === 'Enter') this.sendMessage();
        });
        elements['chat-input'].addEventListener('input', () => this.handleTyping());

        document.querySelectorAll('.emoji-btn').forEach(btn => {
            btn.addEventListener('click', () => this.sendEmoji(btn.dataset.emoji));
        });

        this.socket.on('room-created', (id) => {
            console.log('[NEON] Room created successfully:', id);
            this.updateStatus('WAITING FOR PEER...');
        });

        this.socket.on('joined-room', (id) => {
            console.log('[NEON] Joined room successfully:', id);
            this.updateStatus('SYNCHRONIZING P2P...');
        });

        this.socket.on('player-joined', (data) => {
            console.log('[NEON] Peer detected:', data.id);
            this.updateStatus('PEER DETECTED. INITIALIZING RTC...');
            this.rtc.createOffer();
        });

        this.socket.on('player-left', (id) => {
            console.log('[NEON] Peer disconnected:', id);
            this.handleRTCStatus('disconnected');
        });

        this.socket.on('signal', (signal) => {
            console.log('[NEON] Signaling data received:', signal.type);
            this.rtc.handleSignal(signal);
        });

        this.socket.on('error', (msg) => {
            console.error('[NEON] Peer protocol error:', msg);
            this.showToast(msg, 'danger');
            this.updateStatus('PROTOCOL ERROR: ' + msg);
            // Don't auto-reset immediately, let the user see the error
            setTimeout(() => {
                this.showScreen('menu-screen');
                this.updateStatus('READY');
            }, 3000);
        });
    }

    checkAutoJoin() {
        const params = new URLSearchParams(window.location.search);
        const room = params.get('room');
        if (room) {
            document.getElementById('room-input').value = room;
            // Wait for socket to connect before auto-joining
            if (this.socket.connected) {
                this.joinRoom();
            } else {
                this.socket.once('connect', () => this.joinRoom());
            }
        }
    }

    createRoom() {
        if (!this.socket.connected) {
            this.showToast('CONNECTING TO SERVER...', 'warning');
            return;
        }
        console.log('[NEON] Creating room...');
        this.roomId = Math.random().toString(36).substring(2, 8).toUpperCase();
        this.isHost = true;
        this.mySymbol = 'X';
        this.opponentSymbol = 'O';
        this.isMyTurn = true;
        
        this.socket.emit('create-room', this.roomId);
        this.showScreen('lobby-screen');
        document.getElementById('display-room-code').innerText = this.roomId;
        
        this.initRTC();
        this.updateStatus('WAITING FOR PEER...');
    }

    joinRoom() {
        if (!this.socket.connected) {
            this.showToast('CONNECTING TO SERVER...', 'warning');
            return;
        }
        let input = document.getElementById('room-input').value.trim().toUpperCase();
        
        // Handle full URLs pasted into the input
        if (input.includes('?ROOM=')) {
            input = input.split('?ROOM=')[1].split('&')[0];
        } else if (input.includes('/')) {
            try {
                const url = new URL(input);
                input = url.searchParams.get('room')?.toUpperCase();
            } catch (e) {}
        }

        console.log('[NEON] Attempting to join room:', input);
        if (!input) return;
        
        this.roomId = input;
        this.isHost = false;
        this.mySymbol = 'O';
        this.opponentSymbol = 'X';
        this.isMyTurn = false;

        this.socket.emit('join-room', this.roomId);
        this.showScreen('lobby-screen');
        document.getElementById('display-room-code').innerText = this.roomId;
        
        this.initRTC();
        this.updateStatus('CONNECTING TO CLUSTER...');
    }

    initRTC() {
        this.rtc = new WebRTCHandler(
            (signal) => this.socket.emit('signal', { roomId: this.roomId, signal }),
            (data) => this.handlePeerData(data),
            (status) => this.handleRTCStatus(status)
        );
    }

    handleRTCStatus(status) {
        console.log(`[NEON] RTC Status Update: ${status}`);
        
        if (status === 'connected') {
            clearTimeout(this.connectionTimeout);
            this.updateStatus('SECURE LINK ESTABLISHED');
            this.playSFX('join');
            this.showScreen('game-screen');
            this.gameActive = true;
            this.renderBoard();
            this.updateTurnIndicator();
            this.showToast('LINK ESTABLISHED', 'cyan');
            this.startPing();
        } else if (status === 'connecting') {
            this.updateStatus('SYNCHRONIZING P2P...');
            // Start timeout monitor
            clearTimeout(this.connectionTimeout);
            this.connectionTimeout = setTimeout(() => {
                if (this.gameActive) return;
                console.warn('[NEON] P2P Protocol hanging, force resetting...');
                this.updateStatus('PROTOCOL TIMEOUT. RETRYING...');
                setTimeout(() => this.resetApp(), 2000);
            }, 15000);
        } else if (status === 'failed') {
            clearTimeout(this.connectionTimeout);
            this.updateStatus('P2P HANDSHAKE FAILED');
            this.showToast('CONNECTION FAILED. RETRYING...', 'danger');
            setTimeout(() => this.resetApp(), 3000);
        } else if (status === 'disconnected') {
            clearTimeout(this.connectionTimeout);
            this.showToast('PEER DISCONNECTED', 'danger');
            this.gameActive = false;
            this.updateTurnIndicator('PEER OFFLINE');
            this.updateStatus('LINK SEVERED');
            clearInterval(this.pingInterval);
        }
    }

    handlePeerData(data) {
        switch(data.type) {
            case 'move':
                this.executeMove(data.index, this.opponentSymbol);
                this.isMyTurn = true;
                this.updateTurnIndicator();
                this.playSFX('click');
                break;
            case 'chat':
                this.addChatMessage(data.msg, 'remote');
                break;
            case 'restart':
                this.resetGameLocal();
                break;
            case 'emoji':
                this.showEmojiReaction(data.emoji, 'remote');
                break;
            case 'typing':
                this.showTyping();
                break;
            case 'ping':
                this.rtc.send({ type: 'pong', time: data.time });
                break;
            case 'pong':
                const latency = Date.now() - data.time;
                document.getElementById('ping-value').innerText = latency;
                break;
        }
    }

    handleTyping() {
        if (this.gameActive) {
            this.rtc.send({ type: 'typing' });
        }
    }

    showTyping() {
        const indicator = document.getElementById('typing-status');
        indicator.innerText = 'PEER IS TYPING...';
        clearTimeout(this.typingTimeout);
        this.typingTimeout = setTimeout(() => {
            indicator.innerText = '';
        }, 2000);
    }

    startPing() {
        this.pingInterval = setInterval(() => {
            if (this.gameActive) {
                this.rtc.send({ type: 'ping', time: Date.now() });
            }
        }, 2000);
    }

    handleCellClick(index) {
        if (!this.gameActive || !this.isMyTurn || this.gameState[index] !== '') return;

        this.executeMove(index, this.mySymbol);
        this.isMyTurn = false;
        this.updateTurnIndicator();
        this.playSFX('click');
        this.rtc.send({ type: 'move', index });
    }

    executeMove(index, symbol) {
        this.gameState[index] = symbol;
        this.renderBoard();
        this.checkWinner();
    }

    checkWinner() {
        const winPatterns = [
            [0, 1, 2], [3, 4, 5], [6, 7, 8],
            [0, 3, 6], [1, 4, 7], [2, 5, 8],
            [0, 4, 8], [2, 4, 6]
        ];

        for (let pattern of winPatterns) {
            const [a, b, c] = pattern;
            if (this.gameState[a] && this.gameState[a] === this.gameState[b] && this.gameState[a] === this.gameState[c]) {
                this.endGame(this.gameState[a], pattern);
                return;
            }
        }

        if (!this.gameState.includes('')) {
            this.endGame('draw');
        }
    }

    endGame(winner, pattern) {
        this.gameActive = false;
        document.getElementById('restart-btn').classList.remove('disabled');
        
        if (winner === 'draw') {
            this.updateTurnIndicator('MATCH DRAW');
            this.playSFX('draw');
            this.showToast('PROTOCOL COLLISION: DRAW', 'magenta');
        } else {
            const isWin = winner === this.mySymbol;
            this.updateTurnIndicator(isWin ? 'VICTORY' : 'DEFEAT');
            
            if (isWin) {
                this.scores.local++;
                this.playSFX('win');
                this.triggerConfetti();
                this.showToast('SYSTEM BREACHED: YOU WIN', 'cyan');
            } else {
                this.scores.remote++;
                this.showToast('HARDWARE FAILURE: DEFEAT', 'danger');
            }
            this.updateScores();
            this.animateWinLine(pattern);
            this.saveHistory(winner === 'draw' ? 'DRAW' : isWin ? 'WIN' : 'LOSS');
        }
    }

    resetGameLocal() {
        this.gameState = ['', '', '', '', '', '', '', '', ''];
        this.gameActive = true;
        this.isMyTurn = this.isHost;
        this.renderBoard();
        this.updateTurnIndicator();
        document.getElementById('restart-btn').classList.add('disabled');
        document.getElementById('win-line').style.width = '0';
    }

    requestRestart() {
        this.resetGameLocal();
        this.rtc.send({ type: 'restart' });
    }

    showScreen(id) {
        document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
        document.getElementById(id).classList.add('active');
    }

    renderBoard() {
        const cells = document.querySelectorAll('.cell');
        this.gameState.forEach((val, idx) => {
            cells[idx].className = 'cell ' + (val ? val.toLowerCase() : '');
        });
    }

    updateTurnIndicator(msg) {
        const bar = document.getElementById('turn-indicator');
        if (msg) {
            bar.innerText = msg;
            return;
        }
        bar.innerText = this.isMyTurn ? 'YOUR TURN' : 'WAITING FOR PEER...';
        bar.style.color = this.isMyTurn ? 'var(--neon-cyan)' : 'white';
    }

    updateScores() {
        document.getElementById('local-score').innerText = this.scores.local;
        document.getElementById('remote-score').innerText = this.scores.remote;
    }

    sendMessage() {
        const input = document.getElementById('chat-input');
        const msg = input.value.trim();
        if (!msg) return;
        
        this.addChatMessage(msg, 'local');
        this.rtc.send({ type: 'chat', msg });
        input.value = '';
    }

    addChatMessage(msg, sender) {
        const container = document.getElementById('chat-messages');
        const el = document.createElement('div');
        el.className = `msg ${sender}`;
        el.innerText = `${sender === 'local' ? '>' : '<'} ${msg}`;
        container.appendChild(el);
        container.scrollTop = container.scrollHeight;
    }

    sendEmoji(emoji) {
        this.showEmojiReaction(emoji, 'local');
        this.rtc.send({ type: 'emoji', emoji });
    }

    showEmojiReaction(emoji, sender) {
        this.showToast(`${sender === 'local' ? 'YOU' : 'PEER'}: ${emoji}`, 'magenta');
    }

    showToast(msg, type) {
        const container = document.getElementById('toast-container');
        const toast = document.createElement('div');
        toast.className = `toast ${type}`;
        toast.innerText = msg;
        container.appendChild(toast);
        setTimeout(() => toast.remove(), 3000);
    }

    animateWinLine(pattern) {
        const line = document.getElementById('win-line');
        const cells = document.querySelectorAll('.cell');
        const a = cells[pattern[0]].getBoundingClientRect();
        const c = cells[pattern[2]].getBoundingClientRect();
        const board = document.getElementById('board').getBoundingClientRect();

        const x1 = a.left + a.width/2 - board.left;
        const y1 = a.top + a.height/2 - board.top;
        const x2 = c.left + c.width/2 - board.left;
        const y2 = c.top + c.height/2 - board.top;

        const dist = Math.sqrt(Math.pow(x2-x1, 2) + Math.pow(y2-y1, 2));
        const angle = Math.atan2(y2-y1, x2-x1) * 180 / Math.PI;

        line.style.width = dist + 'px';
        line.style.left = x1 + 'px';
        line.style.top = y1 + 'px';
        line.style.transform = `rotate(${angle}deg)`;
    }

    triggerConfetti() {
        if (typeof confetti === 'function') {
            confetti({
                particleCount: 150,
                spread: 70,
                origin: { y: 0.6 },
                colors: ['#00f3ff', '#ff00ff', '#ffffff']
            });
        }
    }

    toggleAudio() {
        this.audioEnabled = !this.audioEnabled;
        document.getElementById('audio-on-icon').classList.toggle('hidden');
        document.getElementById('audio-off-icon').classList.toggle('hidden');
    }

    copyInviteLink() {
        const url = new URL(window.location.href);
        url.searchParams.set('room', this.roomId);
        navigator.clipboard.writeText(url.toString());
        this.showToast('INVITE LINK COPIED', 'cyan');
    }

    resetApp() {
        location.reload();
    }

    updateStatus(msg) {
        document.getElementById('connection-status').innerText = msg;
    }

    initParticles() {
        if (typeof particlesJS !== 'undefined') {
            particlesJS('particles-js', {
                "particles": {
                    "number": { "value": 80 },
                    "color": { "value": "#ffffff" },
                    "shape": { "type": "circle" },
                    "opacity": { "value": 0.2 },
                    "size": { "value": 1 },
                    "line_linked": { "enable": true, "distance": 150, "color": "#00f3ff", "opacity": 0.1, "width": 1 },
                    "move": { "enable": true, "speed": 1 }
                }
            });
        } else {
            console.warn('[NEON] particlesJS not found, skipping background animation');
        }
    }

    saveHistory(result) {
        try {
            let history = JSON.parse(localStorage.getItem('neon_history') || '[]');
            history.unshift({ result, date: new Date().toLocaleTimeString() });
            localStorage.setItem('neon_history', JSON.stringify(history.slice(0, 10)));
            this.loadHistory();
        } catch (e) {
            console.warn('[NEON] localStorage access failed:', e);
        }
    }

    loadHistory() {
        try {
            const list = document.getElementById('history-list');
            const history = JSON.parse(localStorage.getItem('neon_history') || '[]');
            list.innerHTML = history.map(h => `
                <div class="history-item">
                    <span class="status ${h.result.toLowerCase()}">${h.result}</span>
                    <span class="date">${h.date}</span>
                </div>
            `).join('') || '<p style="opacity:0.3">NO DATA FOUND</p>';
        } catch (e) {
            console.warn('[NEON] localStorage access failed:', e);
        }
    }
}

new NeonApp();
