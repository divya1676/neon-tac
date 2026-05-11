export class WebRTCHandler {
    constructor(onSignal, onData, onStatus) {
        this.onSignal = onSignal;
        this.onData = onData;
        this.onStatus = onStatus;
        this.peerConnection = null;
        this.dataChannel = null;
        this.candidateQueue = [];

        this.config = {
            iceServers: [
                { urls: 'stun:stun.l.google.com:19302' },
                { urls: 'stun:stun1.l.google.com:19302' },
                { urls: 'stun:stun2.l.google.com:19302' },
                { urls: 'stun:stun3.l.google.com:19302' },
                { urls: 'stun:stun4.l.google.com:19302' },
                { urls: 'stun:stun.services.mozilla.com' }
            ]
        };

        this.setupPeerConnection();
    }

    setupPeerConnection() {
        this.peerConnection = new RTCPeerConnection(this.config);

        this.peerConnection.onicecandidate = (event) => {
            if (event.candidate) {
                console.log('[RTC] Local ICE Candidate generated');
                this.onSignal({ type: 'candidate', candidate: event.candidate });
            }
        };

        this.peerConnection.onconnectionstatechange = () => {
            console.log('[RTC] Connection state changed:', this.peerConnection.connectionState);
            this.onStatus(this.peerConnection.connectionState);
        };

        this.peerConnection.oniceconnectionstatechange = () => {
            console.log('[RTC] ICE Connection state:', this.peerConnection.iceConnectionState);
        };

        this.peerConnection.ondatachannel = (event) => {
            console.log('[RTC] Remote data channel received');
            this.setDataChannel(event.channel);
        };
    }

    setupDataChannel() {
        console.log('[RTC] Creating data channel...');
        const channel = this.peerConnection.createDataChannel('game-channel', {
            ordered: true
        });
        this.setDataChannel(channel);
    }

    setDataChannel(channel) {
        this.dataChannel = channel;

        this.dataChannel.onopen = () => {
            console.log('[RTC] Data channel OPEN');
            this.onStatus('connected');
        };

        this.dataChannel.onclose = () => {
            console.log('[RTC] Data channel CLOSED');
            this.onStatus('disconnected');
        };

        this.dataChannel.onerror = (err) => {
            console.error('[RTC] Data channel error:', err);
        };

        this.dataChannel.onmessage = (event) => {
            try {
                const data = JSON.parse(event.data);
                this.onData(data);
            } catch (e) {
                console.error('[RTC] Message decode error:', e);
            }
        };
    }

    async createOffer() {
        console.log('[RTC] Creating Offer...');
        this.setupDataChannel();
        const offer = await this.peerConnection.createOffer();
        await this.peerConnection.setLocalDescription(offer);
        this.onSignal({ type: 'offer', sdp: offer });
    }

    async handleSignal(signal) {
        console.log('[RTC] Handling signal:', signal.type);
        try {
            if (signal.type === 'offer') {
                await this.peerConnection.setRemoteDescription(new RTCSessionDescription(signal.sdp));
                const answer = await this.peerConnection.createAnswer();
                await this.peerConnection.setLocalDescription(answer);
                this.onSignal({ type: 'answer', sdp: answer });
                this.processQueuedCandidates();
            } else if (signal.type === 'answer') {
                await this.peerConnection.setRemoteDescription(new RTCSessionDescription(signal.sdp));
                this.processQueuedCandidates();
            } else if (signal.type === 'candidate') {
                if (this.peerConnection.remoteDescription) {
                    await this.peerConnection.addIceCandidate(new RTCIceCandidate(signal.candidate));
                } else {
                    console.log('[RTC] Candidate received before RD, queuing...');
                    this.candidateQueue.push(signal.candidate);
                }
            }
        } catch (e) {
            console.error('[RTC] Signal handling error:', e);
        }
    }

    async processQueuedCandidates() {
        console.log(`[RTC] Processing ${this.candidateQueue.length} queued candidates`);
        while (this.candidateQueue.length > 0) {
            const candidate = this.candidateQueue.shift();
            try {
                await this.peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
            } catch (e) {
                console.error('[RTC] Queued candidate error:', e);
            }
        }
    }

    send(data) {
        if (this.dataChannel && this.dataChannel.readyState === 'open') {
            this.dataChannel.send(JSON.stringify(data));
        } else {
            console.warn('[RTC] Cannot send, channel state:', this.dataChannel?.readyState);
        }
    }
}
