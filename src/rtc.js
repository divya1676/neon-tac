export class WebRTCHandler {
    constructor(onSignal, onData, onStatus) {
        this.onSignal = onSignal;
        this.onData = onData;
        this.onStatus = onStatus;
        this.peerConnection = null;
        this.dataChannel = null;

        this.config = {
            iceServers: [
                { urls: 'stun:stun.l.google.com:19302' },
                { urls: 'stun:stun1.l.google.com:19302' }
            ]
        };

        this.setupPeerConnection();
    }

    setupPeerConnection() {
        this.peerConnection = new RTCPeerConnection(this.config);

        this.peerConnection.onicecandidate = (event) => {
            if (event.candidate) {
                this.onSignal({ type: 'candidate', candidate: event.candidate });
            }
        };

        this.peerConnection.onconnectionstatechange = () => {
            console.log('Connection state:', this.peerConnection.connectionState);
            this.onStatus(this.peerConnection.connectionState);
        };

        this.peerConnection.ondatachannel = (event) => {
            this.setDataChannel(event.channel);
        };
    }

    setupDataChannel() {
        const channel = this.peerConnection.createDataChannel('game-channel');
        this.setDataChannel(channel);
    }

    setDataChannel(channel) {
        this.dataChannel = channel;

        this.dataChannel.onopen = () => {
            console.log('Data channel opened');
            this.onStatus('connected');
        };

        this.dataChannel.onclose = () => {
            console.log('Data channel closed');
            this.onStatus('disconnected');
        };

        this.dataChannel.onmessage = (event) => {
            const data = JSON.parse(event.data);
            this.onData(data);
        };
    }

    async createOffer() {
        this.setupDataChannel();
        const offer = await this.peerConnection.createOffer();
        await this.peerConnection.setLocalDescription(offer);
        this.onSignal({ type: 'offer', sdp: offer });
    }

    async handleSignal(signal) {
        if (signal.type === 'offer') {
            await this.peerConnection.setRemoteDescription(new RTCSessionDescription(signal.sdp));
            const answer = await this.peerConnection.createAnswer();
            await this.peerConnection.setLocalDescription(answer);
            this.onSignal({ type: 'answer', sdp: answer });
        } else if (signal.type === 'answer') {
            await this.peerConnection.setRemoteDescription(new RTCSessionDescription(signal.sdp));
        } else if (signal.type === 'candidate') {
            try {
                await this.peerConnection.addIceCandidate(new RTCIceCandidate(signal.candidate));
            } catch (e) {
                console.error('Error adding Ice Candidate', e);
            }
        }
    }

    send(data) {
        if (this.dataChannel && this.dataChannel.readyState === 'open') {
            this.dataChannel.send(JSON.stringify(data));
        }
    }
}
