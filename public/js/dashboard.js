// Elements
const wsDot = document.getElementById('wsDot');
const wsStatus = document.getElementById('wsStatus');
const offlineMessage = document.getElementById('offlineMessage');
const liveBadge = document.getElementById('liveBadge');
const cameraStatusDot = document.getElementById('cameraStatusDot');
const cameraStatusText = document.getElementById('cameraStatusText');
const cameraCard = document.getElementById('cameraCard');
const cameraFeed = document.getElementById('mainCameraFeed');
const fullscreenBtn = document.getElementById('fullscreenBtn');
const audioControls = document.getElementById('audioControls');
const muteBtn = document.getElementById('muteBtn');
const volumeIcon = document.getElementById('volumeIcon');
const volumeSlider = document.getElementById('volumeSlider');
const safetyDetectionToggle = document.getElementById('safetyDetectionToggle');
const motionValue = document.getElementById('motionValue');
const motionFill = document.getElementById('motionFill');
const noiseValue = document.getElementById('noiseValue');
const noiseFill = document.getElementById('noiseFill');
const eventList = document.getElementById('eventList');
const eventEmpty = document.getElementById('eventEmpty');
const clearEventsBtn = document.getElementById('clearEventsBtn');

// State
let ws = null;
let viewerId = null;
let viewerToken = null;
let isReceivingStream = false;
let isMuted = true; // Start muted for autoplay to work
let volume = 0.8;

// WebRTC
let peerConnection = null;
let remoteStream = null;
let streamVideo = null;

// Queue for ICE candidates that arrive before remote description is set
let pendingIceCandidates = [];
let pendingTalkbackIceCandidates = [];

// Talk-back
let talkbackConnection = null;
let talkbackStream = null;
let isTalking = false;
let talkBtn = null;

// Reconnection debounce
let reconnectionTimer = null;
let connectionAttempts = 0;
const MAX_CONNECTION_ATTEMPTS = 5;
const RECONNECTION_DELAY = 2000; // 2 seconds between retries

// Track offer generation to detect stale offers
let currentOfferGeneration = 0;

// FIX: Track connection timeout to prevent orphaned timeouts on refresh
let connectionTimeout = null;

// BEST PRACTICE: Unique connection instance ID to detect stale signaling
let connectionInstanceId = 0;

// Reconnect fallback timer to ensure stream request after refresh
let reconnectFallbackTimer = null;

// WEBRTC BEST PRACTICE: Connection State Machine (single source of truth)
// States: 'idle' | 'requesting' | 'waiting_for_offer' | 'connecting' | 'connected'
// Reference: https://webrtcforthecurious.com/docs/02-signaling/
let connectionState = 'idle';

// State transition function - prevents invalid state changes
function setConnectionState(newState) {
    const validTransitions = {
        'idle': ['requesting', 'waiting_for_offer'],
        'requesting': ['waiting_for_offer', 'idle'],
        'waiting_for_offer': ['connecting', 'idle'],
        'connecting': ['connected', 'idle'],
        'connected': ['idle', 'requesting']
    };

    if (validTransitions[connectionState]?.includes(newState)) {
        console.log(`Connection state: ${connectionState} → ${newState}`);
        connectionState = newState;
        return true;
    } else {
        console.warn(`Invalid state transition: ${connectionState} → ${newState}`);
        return false;
    }
}

// SINGLE controlled function to request stream (prevents multiple simultaneous requests)
function requestStream(reason) {
    // Only request if in valid state
    if (connectionState !== 'idle' && connectionState !== 'connected') {
        console.log(`Skipping request-stream (${reason}): state is ${connectionState}`);
        return false;
    }

    if (!ws || ws.readyState !== WebSocket.OPEN) {
        console.log(`Skipping request-stream (${reason}): WebSocket not open`);
        return false;
    }

    setConnectionState('requesting');
    console.log(`Requesting stream: ${reason}`);

    ws.send(JSON.stringify({
        type: 'request-stream',
        preferredQuality: preferredQuality,
        connectionInstanceId: ++connectionInstanceId
    }));

    // Transition to waiting state after sending
    setConnectionState('waiting_for_offer');
    return true;
}

// Selected quality preset (viewer preference)
let preferredQuality = localStorage.getItem('viewerQuality') || 'medium';

// Local safety detection. This runs only in the viewer browser and does not upload media.
const SAFETY_EVENT_LIMIT = 40;
const MOTION_THRESHOLD = 14;
const NOISE_THRESHOLD = 32;
const MOTION_COOLDOWN_MS = 15000;
const NOISE_COOLDOWN_MS = 15000;
const STREAM_OFFLINE_COOLDOWN_MS = 10000;
let safetyDetectionEnabled = localStorage.getItem('safetyDetectionEnabled') !== 'false';
let safetyEvents = [];
let motionTimer = null;
let noiseTimer = null;
let motionCanvas = null;
let motionContext = null;
let previousMotionFrame = null;
let audioContext = null;
let audioAnalyser = null;
let audioSource = null;
let audioBuffer = null;
let lastMotionEventAt = 0;
let lastNoiseEventAt = 0;
let lastOfflineEventAt = 0;

// BEST PRACTICE: Detect mobile network for adaptive configuration
const isMobileNetwork = () => {
    const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (connection) {
        const type = connection.effectiveType;
        return ['slow-2g', '2g', '3g'].includes(type);
    }
    return /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
};

// BEST PRACTICE: WebRTC configuration - will be populated dynamically from server
// Reference: https://webrtc.ventures, Google WebRTC docs
let rtcConfig = {
    iceServers: [
        // STUN servers - multiple for redundancy
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' }
    ],
    iceCandidatePoolSize: 10,
    iceTransportPolicy: 'all',
    bundlePolicy: 'max-bundle',
    rtcpMuxPolicy: 'require'
};

// Track desired ICE transport policy (computed per network change)
let desiredIceTransportPolicy = isMobileNetwork() ? 'relay' : 'all';

// Build a fresh RTC config for new peer connections (do not reuse/mutate)
function buildRtcConfig() {
    const cfg = JSON.parse(JSON.stringify(rtcConfig));
    cfg.iceTransportPolicy = desiredIceTransportPolicy;
    return cfg;
}

function formatEventTime(date) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function renderSafetyEvents() {
    if (!eventList || !eventEmpty) return;

    eventList.innerHTML = '';
    if (safetyEvents.length === 0) {
        eventList.appendChild(eventEmpty);
        eventEmpty.style.display = 'block';
        return;
    }

    eventEmpty.style.display = 'none';
    safetyEvents.forEach((event) => {
        const item = document.createElement('div');
        item.className = 'event-item';

        const time = document.createElement('div');
        time.className = 'event-time';
        time.textContent = formatEventTime(event.time);

        const body = document.createElement('div');
        const title = document.createElement('div');
        title.className = 'event-title';
        title.textContent = event.title;

        const detail = document.createElement('div');
        detail.className = 'event-detail';
        detail.textContent = event.detail;

        body.appendChild(title);
        body.appendChild(detail);
        item.appendChild(time);
        item.appendChild(body);
        eventList.appendChild(item);
    });
}

function addSafetyEvent(title, detail) {
    safetyEvents.unshift({
        title,
        detail,
        time: new Date()
    });

    safetyEvents = safetyEvents.slice(0, SAFETY_EVENT_LIMIT);
    renderSafetyEvents();
}

function updateSafetyMeter(valueEl, fillEl, value) {
    if (!valueEl || !fillEl) return;
    const clamped = Math.max(0, Math.min(100, Math.round(value)));
    valueEl.textContent = clamped + '%';
    fillEl.style.width = clamped + '%';
}

function resetSafetyMeters() {
    updateSafetyMeter(motionValue, motionFill, 0);
    updateSafetyMeter(noiseValue, noiseFill, 0);
}

function analyzeMotionFrame() {
    if (!safetyDetectionEnabled || !streamVideo || streamVideo.readyState < 2 || streamVideo.videoWidth === 0) {
        return;
    }

    if (!motionCanvas) {
        motionCanvas = document.createElement('canvas');
        motionCanvas.width = 96;
        motionCanvas.height = 54;
        motionContext = motionCanvas.getContext('2d', { willReadFrequently: true });
    }

    motionContext.drawImage(streamVideo, 0, 0, motionCanvas.width, motionCanvas.height);
    const current = motionContext.getImageData(0, 0, motionCanvas.width, motionCanvas.height).data;

    if (!previousMotionFrame) {
        previousMotionFrame = new Uint8ClampedArray(current);
        return;
    }

    let changedPixels = 0;
    const pixelCount = current.length / 4;

    for (let i = 0; i < current.length; i += 4) {
        const delta =
            Math.abs(current[i] - previousMotionFrame[i]) +
            Math.abs(current[i + 1] - previousMotionFrame[i + 1]) +
            Math.abs(current[i + 2] - previousMotionFrame[i + 2]);

        if (delta > 70) {
            changedPixels += 1;
        }
    }

    previousMotionFrame.set(current);
    const motionScore = (changedPixels / pixelCount) * 100;
    updateSafetyMeter(motionValue, motionFill, motionScore);

    const now = Date.now();
    if (motionScore >= MOTION_THRESHOLD && now - lastMotionEventAt > MOTION_COOLDOWN_MS) {
        lastMotionEventAt = now;
        addSafetyEvent('Motion detected', Math.round(motionScore) + '% frame change');
    }
}

function setupAudioAnalysis(stream) {
    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length === 0 || (typeof AudioContext === 'undefined' && typeof webkitAudioContext === 'undefined')) {
        return false;
    }

    try {
        cleanupAudioAnalysis();
        const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
        audioContext = new AudioContextCtor();
        audioSource = audioContext.createMediaStreamSource(new MediaStream(audioTracks));
        audioAnalyser = audioContext.createAnalyser();
        audioAnalyser.fftSize = 1024;
        audioSource.connect(audioAnalyser);
        audioBuffer = new Uint8Array(audioAnalyser.fftSize);

        if (audioContext.state === 'suspended') {
            audioContext.resume().catch(() => {
                console.warn('Audio analysis will start after browser audio unlocks.');
            });
        }
        return true;
    } catch (error) {
        console.warn('Audio analysis unavailable:', error);
        return false;
    }
}

function analyzeNoiseLevel() {
    if (!safetyDetectionEnabled || !audioAnalyser || !audioBuffer) {
        return;
    }

    audioAnalyser.getByteTimeDomainData(audioBuffer);
    let sumSquares = 0;
    for (let i = 0; i < audioBuffer.length; i += 1) {
        const centered = (audioBuffer[i] - 128) / 128;
        sumSquares += centered * centered;
    }

    const rms = Math.sqrt(sumSquares / audioBuffer.length);
    const noiseScore = Math.min(100, rms * 220);
    updateSafetyMeter(noiseValue, noiseFill, noiseScore);

    const now = Date.now();
    if (noiseScore >= NOISE_THRESHOLD && now - lastNoiseEventAt > NOISE_COOLDOWN_MS) {
        lastNoiseEventAt = now;
        addSafetyEvent('Noise spike detected', Math.round(noiseScore) + '% audio level');
    }
}

function startSafetyDetection(stream) {
    stopSafetyDetection(false);

    if (!safetyDetectionEnabled || !streamVideo || !stream) {
        resetSafetyMeters();
        return;
    }

    previousMotionFrame = null;
    motionTimer = setInterval(analyzeMotionFrame, 800);

    if (setupAudioAnalysis(stream)) {
        noiseTimer = setInterval(analyzeNoiseLevel, 500);
    }
}

function cleanupAudioAnalysis() {
    if (audioSource) {
        try {
            audioSource.disconnect();
        } catch (error) {
            // Ignore disconnect errors during teardown.
        }
    }

    if (audioContext) {
        audioContext.close().catch(() => {});
    }

    audioContext = null;
    audioSource = null;
    audioAnalyser = null;
    audioBuffer = null;
}

function stopSafetyDetection(resetMeters = true) {
    if (motionTimer) {
        clearInterval(motionTimer);
        motionTimer = null;
    }

    if (noiseTimer) {
        clearInterval(noiseTimer);
        noiseTimer = null;
    }

    previousMotionFrame = null;
    cleanupAudioAnalysis();

    if (resetMeters) {
        resetSafetyMeters();
    }
}

function recordStreamOfflineEvent(reason) {
    const now = Date.now();
    if (now - lastOfflineEventAt > STREAM_OFFLINE_COOLDOWN_MS) {
        lastOfflineEventAt = now;
        addSafetyEvent('Stream offline', reason);
    }
}

// Fetch TURN credentials from server (only for mobile on cellular - saves bandwidth costs)
// Desktop/WiFi: Free STUN servers work fine
// Mobile on WiFi: Free STUN servers work fine
// Mobile on 4G/5G: Need TURN relay due to symmetric NAT/CGNAT
async function fetchTurnCredentials() {
    const isMobileDevice = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
    const networkInfoEl = document.getElementById('networkInfo');
    const networkInfoText = document.getElementById('networkInfoText');

    // Helper to show network info
    const showNetworkInfo = (text) => {
        if (networkInfoEl && networkInfoText) {
            networkInfoText.textContent = text;
            networkInfoEl.style.display = 'block';
        }
    };

    // Only fetch TURN for mobile devices on cellular network
    if (!isMobileDevice || !isMobileNetwork()) {
        console.log('Desktop or WiFi detected - using free STUN only');
        showNetworkInfo('STUN (WiFi)');
        return;
    }

    console.log('Mobile cellular network detected - fetching TURN credentials...');

    try {
        const response = await fetch('/api/turn-credentials');
        if (response.ok) {
            const turnServers = await response.json();
            if (turnServers && turnServers.length > 0) {
                // Add TURN servers to config
                rtcConfig.iceServers = [
                    { urls: 'stun:stun.l.google.com:19302' },
                    { urls: 'stun:stun1.l.google.com:19302' },
                    ...turnServers
                ];
                console.log(`TURN servers configured (${turnServers.length} servers)`);

                // On mobile networks (4G/5G), prefer TURN relay for reliability
                rtcConfig.iceTransportPolicy = 'relay';

                // Show network info - Cloudflare TURN
                const connType = navigator.connection?.effectiveType || '4G';
                showNetworkInfo(`Cloudflare TURN (${connType.toUpperCase()})`);
            } else {
                console.warn('No TURN servers available, using STUN only');
                showNetworkInfo('STUN only');
            }
        } else {
            console.warn('Failed to fetch TURN credentials, using STUN only');
            showNetworkInfo('STUN only');
        }
    } catch (error) {
        console.warn('Error fetching TURN credentials:', error);
        showNetworkInfo('STUN only');
    }
}

// Detect mobile device
const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent);

// Create video element for WebRTC stream
function createVideoElement() {
    if (streamVideo) return streamVideo;

    streamVideo = document.createElement('video');
    streamVideo.id = 'streamVideo';
    streamVideo.autoplay = true;
    streamVideo.playsInline = true;
    streamVideo.setAttribute('playsinline', ''); // iOS requirement
    streamVideo.setAttribute('webkit-playsinline', ''); // Older iOS
    // MUST start muted for autoplay to work on ALL browsers
    streamVideo.muted = true;
    isMuted = true; // Sync state
    streamVideo.volume = volume;
    streamVideo.style.cssText = `
        width: 100%;
        height: 100%;
        object-fit: contain;
        display: none;
        position: absolute;
        top: 0;
        left: 0;
        transform-origin: center center;
        touch-action: none;
    `;

    // Handle autoplay restrictions
    streamVideo.addEventListener('loadedmetadata', async () => {
        console.log('Video metadata loaded');
        try {
            await streamVideo.play();
            console.log('Video playback started (muted)');
            // Show tap-to-unmute overlay
            showTapToUnmuteOverlay();
        } catch (error) {
            console.warn('Autoplay prevented, waiting for user interaction:', error);
            showTapToPlayOverlay();
        }
    });

    // Add pinch-to-zoom support
    setupPinchZoom(streamVideo);

    // iOS fullscreen event listeners
    if (isIOS) {
        streamVideo.addEventListener('webkitbeginfullscreen', () => {
            console.log('iOS: Entered fullscreen');
            updateFullscreenButton(true);
        });
        streamVideo.addEventListener('webkitendfullscreen', () => {
            console.log('iOS: Exited fullscreen');
            updateFullscreenButton(false);
        });
    }

    cameraFeed.insertBefore(streamVideo, offlineMessage);
    return streamVideo;
}

// Pinch-to-zoom for video element
function setupPinchZoom(element) {
    let currentScale = 1;
    let startDistance = 0;
    let startScale = 1;
    let translateX = 0;
    let translateY = 0;
    let startX = 0;
    let startY = 0;
    let isPinching = false;
    let isPanning = false;

    // Get distance between two touch points
    function getDistance(touches) {
        const dx = touches[0].clientX - touches[1].clientX;
        const dy = touches[0].clientY - touches[1].clientY;
        return Math.sqrt(dx * dx + dy * dy);
    }

    // Get center point between two touches
    function getCenter(touches) {
        return {
            x: (touches[0].clientX + touches[1].clientX) / 2,
            y: (touches[0].clientY + touches[1].clientY) / 2
        };
    }

    element.addEventListener('touchstart', (e) => {
        if (e.touches.length === 2) {
            e.preventDefault();
            isPinching = true;
            startDistance = getDistance(e.touches);
            startScale = currentScale;
        } else if (e.touches.length === 1 && currentScale > 1) {
            isPanning = true;
            startX = e.touches[0].clientX - translateX;
            startY = e.touches[0].clientY - translateY;
        }
    }, { passive: false });

    element.addEventListener('touchmove', (e) => {
        if (isPinching && e.touches.length === 2) {
            e.preventDefault();
            const distance = getDistance(e.touches);
            const scale = Math.min(Math.max(startScale * (distance / startDistance), 1), 5);
            currentScale = scale;

            element.style.transform = `scale(${currentScale}) translate(${translateX / currentScale}px, ${translateY / currentScale}px)`;
        } else if (isPanning && e.touches.length === 1 && currentScale > 1) {
            e.preventDefault();
            translateX = e.touches[0].clientX - startX;
            translateY = e.touches[0].clientY - startY;

            // Limit panning based on scale
            const maxTranslate = (currentScale - 1) * 100;
            translateX = Math.min(Math.max(translateX, -maxTranslate), maxTranslate);
            translateY = Math.min(Math.max(translateY, -maxTranslate), maxTranslate);

            element.style.transform = `scale(${currentScale}) translate(${translateX / currentScale}px, ${translateY / currentScale}px)`;
        }
    }, { passive: false });

    element.addEventListener('touchend', (e) => {
        if (e.touches.length < 2) {
            isPinching = false;
        }
        if (e.touches.length === 0) {
            isPanning = false;
            // Reset to normal if scale is close to 1
            if (currentScale < 1.1) {
                currentScale = 1;
                translateX = 0;
                translateY = 0;
                element.style.transform = 'scale(1) translate(0, 0)';
            }
        }
    });

    // Double-tap to reset zoom
    let lastTap = 0;
    element.addEventListener('touchend', (e) => {
        const currentTime = new Date().getTime();
        const tapLength = currentTime - lastTap;
        if (tapLength < 300 && tapLength > 0 && e.touches.length === 0) {
            // Double tap - toggle zoom
            if (currentScale > 1) {
                currentScale = 1;
                translateX = 0;
                translateY = 0;
                element.style.transform = 'scale(1) translate(0, 0)';
            } else {
                currentScale = 2;
                element.style.transform = 'scale(2) translate(0, 0)';
            }
            e.preventDefault();
        }
        lastTap = currentTime;
    });
}

// Show tap-to-unmute overlay (video is playing but muted)
function showTapToUnmuteOverlay() {
    const existingOverlay = document.getElementById('tapToPlayOverlay');
    if (existingOverlay) existingOverlay.remove();

    const overlay = document.createElement('div');
    overlay.id = 'tapToUnmuteOverlay';
    overlay.style.cssText = `
        position: absolute;
        bottom: 70px;
        left: 50%;
        transform: translateX(-50%);
        background: rgba(0, 0, 0, 0.8);
        padding: 12px 24px;
        border-radius: 30px;
        display: flex;
        align-items: center;
        gap: 8px;
        z-index: 1000;
        cursor: pointer;
        transition: opacity 0.3s;
    `;
    overlay.innerHTML = `
        <svg width="20" height="20" viewBox="0 0 24 24" fill="white">
            <path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/>
        </svg>
        <span style="color: white; font-size: 14px;">Tap to unmute</span>
    `;

    overlay.addEventListener('click', () => {
        streamVideo.muted = false;
        isMuted = false;
        muteBtn.classList.remove('muted');
        volumeIcon.innerHTML = '<path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/>';
        overlay.remove();
    });

    // Auto-hide after 5 seconds
    setTimeout(() => {
        if (overlay.parentNode) {
            overlay.style.opacity = '0';
            setTimeout(() => overlay.remove(), 300);
        }
    }, 5000);

    cameraFeed.appendChild(overlay);
}

// Show tap-to-play overlay for iOS
function showTapToPlayOverlay() {
    const existingOverlay = document.getElementById('tapToPlayOverlay');
    if (existingOverlay) return;

    const overlay = document.createElement('div');
    overlay.id = 'tapToPlayOverlay';
    overlay.style.cssText = `
        position: absolute;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        background: rgba(0, 0, 0, 0.7);
        display: flex;
        align-items: center;
        justify-content: center;
        z-index: 1000;
        cursor: pointer;
    `;
    overlay.innerHTML = `
        <div style="text-align: center; color: white;">
            <svg width="64" height="64" viewBox="0 0 24 24" fill="white" style="margin-bottom: 10px;">
                <path d="M8 5v14l11-7z"/>
            </svg>
            <p style="font-size: 18px; margin: 0;">Tap to Play</p>
        </div>
    `;

    overlay.addEventListener('click', async () => {
        try {
            await streamVideo.play();
            overlay.remove();
            console.log('Video playback started after user interaction');
        } catch (error) {
            console.error('Failed to play video:', error);
        }
    });

    cameraFeed.appendChild(overlay);
}

// Create talk button
function createTalkButton() {
    if (talkBtn) return talkBtn;

    talkBtn = document.createElement('button');
    talkBtn.id = 'talkBtn';
    talkBtn.className = 'audio-btn talk-btn';
    talkBtn.title = 'Hold to Talk';
    talkBtn.innerHTML = `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
        <path d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3zm-1-9c0-.55.45-1 1-1s1 .45 1 1v6c0 .55-.45 1-1 1s-1-.45-1-1V5zm6 6c0 2.76-2.24 5-5 5s-5-2.24-5-5H5c0 3.53 2.61 6.43 6 6.92V21h2v-3.08c3.39-.49 6-3.39 6-6.92h-2z"/>
    </svg>`;

    // Add styles for talk button
    const style = document.createElement('style');
    style.textContent = `
        .talk-btn {
            background: rgba(59, 130, 246, 0.6) !important;
        }
        .talk-btn:hover {
            background: rgba(59, 130, 246, 0.8) !important;
        }
        .talk-btn.talking {
            background: rgba(239, 68, 68, 0.8) !important;
            animation: pulse 1s infinite;
        }
        @keyframes pulse {
            0%, 100% { transform: scale(1); }
            50% { transform: scale(1.1); }
        }
    `;
    document.head.appendChild(style);

    // Push-to-talk: press and hold
    talkBtn.addEventListener('mousedown', startTalkback);
    talkBtn.addEventListener('mouseup', stopTalkback);
    talkBtn.addEventListener('mouseleave', stopTalkback);
    talkBtn.addEventListener('touchstart', (e) => { e.preventDefault(); startTalkback(); });
    talkBtn.addEventListener('touchend', (e) => { e.preventDefault(); stopTalkback(); });

    audioControls.insertBefore(talkBtn, muteBtn);
    return talkBtn;
}

// Initialize on page load (no login required for viewers)
document.addEventListener('DOMContentLoaded', async () => {
    try {
        // Fetch TURN credentials first (important for mobile)
        await fetchTurnCredentials();

        // Initialize viewer session and get viewer token
        const response = await fetch('/api/check-auth');
        const data = await response.json();

        // Store viewer token for persistent ID across refreshes
        if (data.viewerToken) {
            viewerToken = data.viewerToken;
        }

        createVideoElement();
        createTalkButton();
        initQualitySelector();
        initWebSocket();

    } catch (error) {
        console.error('Init failed:', error);
        // Still try to initialize - viewer can watch without auth
        createVideoElement();
        createTalkButton();
        initQualitySelector();
        initWebSocket();
    }
});

// Initialize quality selector
function initQualitySelector() {
    const qualitySelect = document.getElementById('qualitySelect');
    if (!qualitySelect) return;

    // Set initial value from localStorage
    qualitySelect.value = preferredQuality;

    // Handle quality change
    qualitySelect.addEventListener('change', (e) => {
        preferredQuality = e.target.value;
        localStorage.setItem('viewerQuality', preferredQuality);
        console.log('Quality preference changed to:', preferredQuality);

        // Request new stream with updated quality using state machine
        if (peerConnection) {
            peerConnection.close();
            peerConnection = null;
        }
        setConnectionState('idle');
        requestStream('quality change');
    });
}

// Initialize WebSocket connection
function initWebSocket() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}`;

    ws = new WebSocket(wsUrl);

    ws.onopen = () => {
        console.log('WebSocket connected');
        wsDot.classList.add('connected');
        wsStatus.textContent = 'Connected';
        // Ensure state machine is ready to request stream after reconnect
        connectionState = 'idle';
        ws.send(JSON.stringify({ type: 'viewer', viewerToken: viewerToken }));
    };

    ws.onmessage = async (event) => {
        try {
            const data = JSON.parse(event.data);

            if (data.type === 'registered') {
                console.log('Registered as:', data.role);
                viewerId = data.viewerId;

                // WEBRTC BEST PRACTICE: Server tells us if this is a reconnection
                // Only request stream if server detected reconnection via grace timer
                if (data.isReconnecting) {
                    // Small delay to let broadcaster clean up old connection
                    setTimeout(() => {
                        requestStream('reconnection after page refresh');
                    }, 100);
                    // Fallback: if no offer arrives soon, re-request
                    if (reconnectFallbackTimer) {
                        clearTimeout(reconnectFallbackTimer);
                    }
                    reconnectFallbackTimer = setTimeout(() => {
                        if (connectionState !== 'connecting' && connectionState !== 'connected') {
                            setConnectionState('idle');
                            requestStream('reconnect fallback after refresh');
                        }
                    }, 2500);
                } else {
                    // New viewer - broadcaster will send offer via viewer-joined
                    // Just wait in idle state for the offer
                    console.log('New viewer - waiting for broadcaster offer');
                    setConnectionState('waiting_for_offer');
                }
            }
            else if (data.type === 'webrtc-offer') {
                console.log('Received WebRTC offer');
                setConnectionState('connecting');
                await handleOffer(data.offer, data.generation);
            }
            else if (data.type === 'ice-candidate') {
                await handleRemoteIceCandidate(data.candidate);
            }
            else if (data.type === 'talkback-answer') {
                await handleTalkbackAnswer(data.answer);
            }
            else if (data.type === 'talkback-ice-candidate') {
                await handleTalkbackIceCandidate(data.candidate);
            }
            else if (data.type === 'stream-ended') {
                handleStreamEnded();
            }
        } catch (error) {
            console.error('WebSocket message error:', error);
        }
    };

    ws.onclose = () => {
        console.log('WebSocket disconnected');
        wsDot.classList.remove('connected');
        wsStatus.textContent = 'Disconnected';
        handleStreamEnded();
        setTimeout(initWebSocket, 3000);
    };

    ws.onerror = (error) => {
        console.error('WebSocket error:', error);
    };
}

// Handle WebRTC offer from broadcaster
async function handleOffer(offer, generation) {
    // Check if this is a stale offer
    if (generation && generation < currentOfferGeneration) {
        console.log(`Ignoring stale offer (gen ${generation} < ${currentOfferGeneration})`);
        return;
    }
    currentOfferGeneration = generation || currentOfferGeneration + 1;

    console.log('Handling WebRTC offer (generation:', currentOfferGeneration, ')');

    // Clear any pending reconnect fallback once offer is received
    if (reconnectFallbackTimer) {
        clearTimeout(reconnectFallbackTimer);
        reconnectFallbackTimer = null;
    }

    // FIX: Clear any existing connection timeout from previous connection
    if (connectionTimeout) {
        clearTimeout(connectionTimeout);
        connectionTimeout = null;
    }

    // FIX: Properly close existing peer connection
    if (peerConnection) {
        try {
            // Close all transceivers
            peerConnection.getSenders().forEach(sender => {
                if (sender.track) {
                    sender.track.stop();
                }
            });
            peerConnection.close();
        } catch (e) {
            console.warn('Error closing peer connection:', e);
        }
        peerConnection = null;
    }

    // Clear any pending ICE candidates from previous connection
    pendingIceCandidates = [];

    // Reset connection attempts on new offer
    connectionAttempts = 0;

    peerConnection = new RTCPeerConnection(buildRtcConfig());

    peerConnection.ontrack = async (event) => {
        console.log('Received track:', event.track.kind);
        remoteStream = event.streams[0];

        if (streamVideo) {
            streamVideo.srcObject = remoteStream;
            streamVideo.style.display = 'block';
            showStreamingUI();
            startSafetyDetection(remoteStream);
            // Video will auto-play muted, loadedmetadata handler shows unmute overlay
        }
    };

    peerConnection.onicecandidate = (event) => {
        if (event.candidate && ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({
                type: 'ice-candidate',
                candidate: event.candidate
            }));
        }
    };

    // BEST PRACTICE: Connection timeout - longer for mobile networks
    // Mobile data has higher latency (100-500ms RTT on 3G/4G)
    const connectionTimeoutMs = isMobileNetwork() ? 35000 : 25000;
    connectionTimeout = setTimeout(() => {
        if (peerConnection && peerConnection.connectionState !== 'connected') {
            console.warn(`Connection timeout (${connectionTimeoutMs}ms), will retry...`);
            if (peerConnection) {
                try {
                    peerConnection.close();
                } catch (e) {
                    console.warn('Error closing timed-out connection:', e);
                }
                peerConnection = null;
            }
            connectionAttempts++;
            if (connectionAttempts < MAX_CONNECTION_ATTEMPTS) {
                // Use state machine for retry
                setConnectionState('idle');
                requestStream(`timeout retry ${connectionAttempts}/${MAX_CONNECTION_ATTEMPTS}`);
            } else {
                console.warn('Max connection attempts reached, waiting for user action');
                setConnectionState('idle');
                handleStreamEnded();
            }
        }
        connectionTimeout = null;
    }, connectionTimeoutMs);

    // BEST PRACTICE: Monitor ICE connection state for ICE restart
    peerConnection.oniceconnectionstatechange = () => {
        console.log('ICE connection state:', peerConnection.iceConnectionState);

        // BEST PRACTICE: Attempt ICE restart when connection fails
        // But use state machine to prevent multiple simultaneous restarts
        if (peerConnection.iceConnectionState === 'failed') {
            console.log('ICE failed, attempting ICE restart...');
            connectionAttempts++;
            if (connectionAttempts < MAX_CONNECTION_ATTEMPTS) {
                // Reset to idle so we can request again
                setConnectionState('idle');
                requestStream('ICE restart after failure');
            }
        }
    };

    peerConnection.onconnectionstatechange = () => {
        console.log('Connection state:', peerConnection.connectionState);
        if (peerConnection.connectionState === 'connected') {
            if (connectionTimeout) {
                clearTimeout(connectionTimeout);
                connectionTimeout = null;
            }
            connectionAttempts = 0;
            setConnectionState('connected');  // Update state machine
            cameraStatusText.textContent = 'Live • WebRTC';
        } else if (peerConnection.connectionState === 'disconnected') {
            console.log('Connection temporarily disconnected, waiting for recovery...');
            cameraStatusText.textContent = 'Reconnecting...';
        } else if (peerConnection.connectionState === 'failed') {
            if (connectionTimeout) {
                clearTimeout(connectionTimeout);
                connectionTimeout = null;
            }
            // ICE restart is handled by oniceconnectionstatechange
            if (connectionAttempts >= MAX_CONNECTION_ATTEMPTS) {
                setConnectionState('idle');
                handleStreamEnded();
            }
        }
    };

    try {
        // CRITICAL FIX: Capture peer connection reference at START of async operations
        // This allows us to detect if a new offer arrived during processing
        const currentPc = peerConnection;

        await currentPc.setRemoteDescription(new RTCSessionDescription(offer));

        // Process any queued ICE candidates
        if (pendingIceCandidates.length > 0) {
            console.log(`Processing ${pendingIceCandidates.length} queued ICE candidates`);
            for (const candidate of pendingIceCandidates) {
                try {
                    await currentPc.addIceCandidate(new RTCIceCandidate(candidate));
                } catch (err) {
                    console.error('Error adding queued ICE candidate:', err);
                }
            }
            pendingIceCandidates = [];
        }

        const answer = await currentPc.createAnswer();

        // PERFORMANCE: Prefer VP9 codec in answer as well
        const modifiedSdp = preferVP9Codec(answer.sdp);
        const modifiedAnswer = new RTCSessionDescription({
            type: answer.type,
            sdp: modifiedSdp
        });

        await currentPc.setLocalDescription(modifiedAnswer);

        // CRITICAL FIX: Check if peer connection changed AFTER all async operations
        // If a new offer arrived during processing, discard this stale answer
        if (peerConnection !== currentPc) {
            console.log('Peer connection changed during offer processing, discarding stale answer');
            return;
        }

        if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({
                type: 'webrtc-answer',
                answer: currentPc.localDescription,
                generation: currentOfferGeneration, // Include generation for stale detection
                preferredQuality: preferredQuality // Tell broadcaster our preferred quality
            }));
        }
    } catch (error) {
        console.error('Error handling offer:', error);
    }
}

// Handle ICE candidate from broadcaster
async function handleRemoteIceCandidate(candidate) {
    if (!peerConnection) return;

    // Queue ICE candidates if remote description not set yet
    if (!peerConnection.remoteDescription) {
        pendingIceCandidates.push(candidate);
        console.log('Queued ICE candidate (waiting for remote description)');
        return;
    }

    try {
        await peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (error) {
        if (peerConnection.connectionState !== 'closed') {
            console.error('Error adding ICE candidate:', error);
        }
    }
}

// PERFORMANCE: Prefer VP9 codec for 20-30% bandwidth savings
function preferVP9Codec(sdp) {
    const videoCodecPriority = ['VP9', 'VP8', 'H264'];

    // Parse SDP to find video codec payload types
    const lines = sdp.split('\r\n');
    let mLineIndex = -1;
    let codecMap = new Map();

    lines.forEach((line, index) => {
        // Find m=video line
        if (line.startsWith('m=video')) {
            mLineIndex = index;
        }

        // Find codec rtpmap lines
        const rtpmapMatch = line.match(/^a=rtpmap:(\d+)\s+(\w+)/);
        if (rtpmapMatch) {
            const payloadType = rtpmapMatch[1];
            const codecName = rtpmapMatch[2].toUpperCase();
            codecMap.set(codecName, payloadType);
        }
    });

    if (mLineIndex === -1) return sdp;

    // Build preferred payload order
    const preferredPayloads = [];
    videoCodecPriority.forEach(codec => {
        if (codecMap.has(codec)) {
            preferredPayloads.push(codecMap.get(codec));
        }
    });

    // If no preferred codecs found, return original
    if (preferredPayloads.length === 0) return sdp;

    // Modify m=video line to prefer VP9
    const mLine = lines[mLineIndex];
    const mLineParts = mLine.split(' ');

    if (mLineParts.length > 3) {
        // Keep first 3 parts (m=video port protocol), then add preferred payloads first
        const otherPayloads = mLineParts.slice(3).filter(pt => !preferredPayloads.includes(pt));
        mLineParts.splice(3, mLineParts.length - 3, ...preferredPayloads, ...otherPayloads);
        lines[mLineIndex] = mLineParts.join(' ');
    }

    return lines.join('\r\n');
}

// Start talk-back (push-to-talk)
async function startTalkback() {
    if (isTalking || !ws || ws.readyState !== WebSocket.OPEN) return;

    console.log('Starting talk-back...');
    isTalking = true;
    talkBtn.classList.add('talking');

    try {
        // Capture microphone
        // CRITICAL FIX: Disable echoCancellation to prevent browser from muting/ducking 
        // the incoming audio stream while the user is talking.
        // Echo cancellation can cause the browser to suppress playback audio when mic is active.
        talkbackStream = await navigator.mediaDevices.getUserMedia({
            audio: {
                echoCancellation: false,  // Disabled - was causing incoming audio to be muted
                noiseSuppression: true,
                autoGainControl: true
            }
        });

        // Create peer connection for talk-back
        talkbackConnection = new RTCPeerConnection(buildRtcConfig());

        // Add audio track
        talkbackStream.getAudioTracks().forEach(track => {
            talkbackConnection.addTrack(track, talkbackStream);
        });

        // Handle ICE candidates
        talkbackConnection.onicecandidate = (event) => {
            if (event.candidate && ws && ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({
                    type: 'talkback-ice-candidate',
                    candidate: event.candidate
                }));
            }
        };

        // Create and send offer
        const offer = await talkbackConnection.createOffer();
        await talkbackConnection.setLocalDescription(offer);

        ws.send(JSON.stringify({
            type: 'talkback-offer',
            offer: talkbackConnection.localDescription
        }));

    } catch (error) {
        console.error('Talk-back failed:', error);
        stopTalkback();
    }
}

// Handle talk-back answer from broadcaster
async function handleTalkbackAnswer(answer) {
    if (!talkbackConnection) return;

    // Only set answer if we're waiting for one
    if (talkbackConnection.signalingState !== 'have-local-offer') {
        console.log(`Ignoring stale talkback answer (state: ${talkbackConnection.signalingState})`);
        return;
    }

    try {
        await talkbackConnection.setRemoteDescription(new RTCSessionDescription(answer));
        console.log('Talk-back connected!');

        // Process any queued ICE candidates
        if (pendingTalkbackIceCandidates.length > 0) {
            console.log(`Processing ${pendingTalkbackIceCandidates.length} queued talkback ICE candidates`);
            for (const candidate of pendingTalkbackIceCandidates) {
                try {
                    await talkbackConnection.addIceCandidate(new RTCIceCandidate(candidate));
                } catch (err) {
                    console.error('Error adding queued talkback ICE candidate:', err);
                }
            }
            pendingTalkbackIceCandidates = [];
        }
    } catch (error) {
        console.error('Error setting talk-back answer:', error);
    }
}

// Handle talk-back ICE candidate
async function handleTalkbackIceCandidate(candidate) {
    if (!talkbackConnection) return;

    // Queue ICE candidates if remote description not set yet
    if (!talkbackConnection.remoteDescription) {
        pendingTalkbackIceCandidates.push(candidate);
        console.log('Queued talkback ICE candidate (waiting for remote description)');
        return;
    }

    try {
        await talkbackConnection.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (error) {
        if (talkbackConnection.connectionState !== 'closed') {
            console.error('Error adding talk-back ICE candidate:', error);
        }
    }
}

// Stop talk-back
function stopTalkback() {
    if (!isTalking) return;

    console.log('Stopping talk-back...');
    isTalking = false;
    talkBtn.classList.remove('talking');

    // Notify broadcaster
    if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'talkback-ended' }));
    }

    // Close connection
    if (talkbackConnection) {
        talkbackConnection.close();
        talkbackConnection = null;
    }

    // Clear pending ICE candidates
    pendingTalkbackIceCandidates = [];

    // Stop microphone
    if (talkbackStream) {
        talkbackStream.getTracks().forEach(track => track.stop());
        talkbackStream = null;
    }
}

// Show streaming UI
function showStreamingUI() {
    if (!isReceivingStream) {
        isReceivingStream = true;
        offlineMessage.style.display = 'none';
        liveBadge.style.display = 'flex';
        audioControls.style.display = 'flex';
        cameraStatusDot.style.background = '#10b981';
        cameraStatusDot.style.boxShadow = '0 0 10px #10b981';
        cameraStatusText.textContent = 'Live • Connecting...';

        // Set mute button to muted state (video starts muted for autoplay)
        muteBtn.classList.add('muted');
        volumeIcon.innerHTML = '<path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/>';

        // Log for mobile debugging
        if (isMobile) {
            console.log('Stream UI activated (mobile device detected)');
        }

        addSafetyEvent('Stream live', 'Viewer started receiving the camera stream');
    }
}

// Handle stream ended
function handleStreamEnded() {
    const wasReceivingStream = isReceivingStream;
    isReceivingStream = false;
    stopSafetyDetection();

    // Reset connection state machine
    connectionState = 'idle';

    // FIX: Clear connection timeout to prevent orphaned timeouts
    if (connectionTimeout) {
        clearTimeout(connectionTimeout);
        connectionTimeout = null;
    }

    // Cancel any pending reconnection
    if (reconnectionTimer) {
        clearTimeout(reconnectionTimer);
        reconnectionTimer = null;
    }

    // Stop talk-back if active
    stopTalkback();

    if (peerConnection) {
        try {
            peerConnection.close();
        } catch (e) {
            // Ignore errors when closing
        }
        peerConnection = null;
    }

    // Reset connection attempts
    connectionAttempts = 0;

    if (streamVideo) {
        streamVideo.srcObject = null;
        streamVideo.style.display = 'none';
        // Pause the video to reset playback state
        streamVideo.pause();
    }

    // Remove tap-to-play overlay if present
    const overlay = document.getElementById('tapToPlayOverlay');
    if (overlay) {
        overlay.remove();
    }

    offlineMessage.style.display = 'block';
    liveBadge.style.display = 'none';
    audioControls.style.display = 'none';
    cameraStatusDot.style.background = '#6b7280';
    cameraStatusDot.style.boxShadow = 'none';
    cameraStatusText.textContent = 'Waiting for stream...';

    if (wasReceivingStream) {
        recordStreamOfflineEvent('Camera stream stopped or connection closed');
    }
}

if (safetyDetectionToggle) {
    safetyDetectionToggle.checked = safetyDetectionEnabled;
    safetyDetectionToggle.addEventListener('change', () => {
        safetyDetectionEnabled = safetyDetectionToggle.checked;
        localStorage.setItem('safetyDetectionEnabled', String(safetyDetectionEnabled));

        if (safetyDetectionEnabled && remoteStream && isReceivingStream) {
            addSafetyEvent('Detection enabled', 'Local motion and noise monitoring resumed');
            startSafetyDetection(remoteStream);
        } else {
            addSafetyEvent('Detection paused', 'Local motion and noise monitoring stopped');
            stopSafetyDetection();
        }
    });
}

if (clearEventsBtn) {
    clearEventsBtn.addEventListener('click', () => {
        safetyEvents = [];
        renderSafetyEvents();
    });
}

renderSafetyEvents();
resetSafetyMeters();

// Mute button handler
muteBtn.addEventListener('click', () => {
    isMuted = !isMuted;
    muteBtn.classList.toggle('muted', isMuted);

    if (streamVideo) {
        streamVideo.muted = isMuted;
    }

    if (isMuted) {
        volumeIcon.innerHTML = '<path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/>';
    } else {
        volumeIcon.innerHTML = '<path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/>';
    }
});

// Volume slider handler
volumeSlider.addEventListener('input', (e) => {
    volume = e.target.value / 100;

    if (streamVideo) {
        streamVideo.volume = volume;
    }

    if (volume > 0 && isMuted) {
        isMuted = false;
        muteBtn.classList.remove('muted');
        if (streamVideo) {
            streamVideo.muted = false;
        }
        volumeIcon.innerHTML = '<path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/>';
    }
});

// Fullscreen button handler - iOS requires video element fullscreen
fullscreenBtn.addEventListener('click', () => {
    // Check if already in fullscreen
    const isCurrentlyFullscreen = document.fullscreenElement ||
        document.webkitFullscreenElement ||
        (streamVideo && streamVideo.webkitDisplayingFullscreen);

    if (isCurrentlyFullscreen) {
        // Exit fullscreen
        if (document.exitFullscreen) {
            document.exitFullscreen();
        } else if (document.webkitExitFullscreen) {
            document.webkitExitFullscreen();
        } else if (streamVideo && streamVideo.webkitExitFullscreen) {
            streamVideo.webkitExitFullscreen();
        }
    } else {
        // Enter fullscreen - iOS only supports video element fullscreen
        if (isIOS && streamVideo && streamVideo.webkitEnterFullscreen) {
            // iOS: Use native video fullscreen
            streamVideo.webkitEnterFullscreen();
        } else if (cameraCard.requestFullscreen) {
            cameraCard.requestFullscreen();
        } else if (cameraCard.webkitRequestFullscreen) {
            cameraCard.webkitRequestFullscreen();
        } else if (streamVideo && streamVideo.webkitEnterFullscreen) {
            // Fallback for other webkit browsers
            streamVideo.webkitEnterFullscreen();
        }
    }
});

// Listen for fullscreen changes
document.addEventListener('fullscreenchange', updateFullscreenButton);
document.addEventListener('webkitfullscreenchange', updateFullscreenButton);

function updateFullscreenButton(forceState) {
    const isFullscreen = forceState === true ? true :
        forceState === false ? false :
            (document.fullscreenElement || document.webkitFullscreenElement);
    if (isFullscreen) {
        fullscreenBtn.innerHTML = '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M5 16h3v3h2v-5H5v2zm3-8H5v2h5V5H8v3zm6 11h2v-3h3v-2h-5v5zm2-11V5h-2v5h5V8h-3z"/></svg>';
        fullscreenBtn.title = 'Exit Fullscreen';
    } else {
        fullscreenBtn.innerHTML = '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z"/></svg>';
        fullscreenBtn.title = 'Fullscreen';
    }
}

// PERFORMANCE: Page Visibility API - pause stream when tab is hidden to save battery
let wasStreamingBeforeHidden = false;
let hiddenTimestamp = 0;
const MAX_HIDDEN_TIME = 60000; // 60 seconds - if hidden longer, request fresh stream

document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
        // Tab hidden - pause video to save battery/bandwidth
        console.log('Tab hidden - pausing video playback');
        wasStreamingBeforeHidden = isReceivingStream;
        hiddenTimestamp = Date.now();

        if (streamVideo && !streamVideo.paused) {
            streamVideo.pause();
        }

        // Optionally lower video quality when backgrounded
        if (peerConnection && peerConnection.connectionState === 'connected') {
            console.log('Tab backgrounded - connection maintained');
        }
    } else {
        // Tab visible again - resume video
        const hiddenDuration = Date.now() - hiddenTimestamp;
        console.log(`Tab visible - hidden for ${hiddenDuration}ms`);

        // FIX: If hidden for more than MAX_HIDDEN_TIME, request fresh stream
        if (hiddenDuration > MAX_HIDDEN_TIME) {
            console.log('Tab was hidden for long time, requesting fresh stream');
            if (peerConnection) {
                handleStreamEnded(); // Clean up old connection
            }
            setConnectionState('idle');
            requestStream('tab visible after long hidden');
        } else if (streamVideo && streamVideo.paused && wasStreamingBeforeHidden) {
            // Resume existing stream if still valid
            streamVideo.play().catch(err => {
                console.warn('Could not resume video:', err);
                // If play fails, request new stream using state machine
                console.log('Resume failed, requesting fresh stream');
                setConnectionState('idle');
                requestStream('resume failed after tab visible');
            });
        }
    }
});

// MOBILE FIX: Listen for network changes (WiFi <-> LTE transitions)
// This is critical for mobile devices that switch networks frequently
if (navigator.connection) {
    navigator.connection.addEventListener('change', () => {
        console.log('Network changed:', {
            effectiveType: navigator.connection.effectiveType,
            downlink: navigator.connection.downlink,
            rtt: navigator.connection.rtt
        });

        // If we have an active connection, request ICE restart using state machine
        if (peerConnection && peerConnection.connectionState === 'connected') {
            console.log('Network change detected while connected - requesting ICE restart');
            // Small delay to let network stabilize
            setTimeout(() => {
                // Use state machine - will be rejected if already requesting
                requestStream('network change ICE restart');
            }, 1000);
        }

        // Update desired policy for future connections
        const newPolicy = isMobileNetwork() ? 'relay' : 'all';
        if (newPolicy !== desiredIceTransportPolicy) {
            desiredIceTransportPolicy = newPolicy;
            console.log(`ICE policy updated for future connections: ${newPolicy}`);
        }
    });
}

// Cleanup on page unload
window.addEventListener('beforeunload', () => {
    // FIX: Clear all timeouts
    if (connectionTimeout) {
        clearTimeout(connectionTimeout);
        connectionTimeout = null;
    }
    if (reconnectionTimer) {
        clearTimeout(reconnectionTimer);
        reconnectionTimer = null;
    }

    stopTalkback();

    if (peerConnection) {
        try {
            peerConnection.close();
        } catch (e) {
            // Ignore errors
        }
    }

    if (ws) {
        try {
            ws.close();
        } catch (e) {
            // Ignore errors
        }
    }
});
