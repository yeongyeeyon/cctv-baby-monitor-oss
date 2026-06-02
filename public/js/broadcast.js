// Elements
const videoPreview = document.getElementById('videoPreview');
const frameCanvas = document.getElementById('frameCanvas');
const cameraSelect = document.getElementById('cameraSelect');
const micSelect = document.getElementById('micSelect');
const broadcastBtn = document.getElementById('broadcastBtn');
const broadcastIcon = document.getElementById('broadcastIcon');
const broadcastText = document.getElementById('broadcastText');
const connectionDot = document.getElementById('connectionDot');
const connectionStatus = document.getElementById('connectionStatus');
const streamDot = document.getElementById('streamDot');
const streamStatus = document.getElementById('streamStatus');
const viewerCount = document.getElementById('viewerCount');
const audioDot = document.getElementById('audioDot');
const audioStatus = document.getElementById('audioStatus');
const logoutBtn = document.getElementById('logoutBtn');

// State
let ws = null;
let mediaStream = null;
let combinedStream = null;
let isStreaming = false;
let wakeLock = null;

// WebRTC peer connections (one per viewer)
const peerConnections = new Map();

// Queue for ICE candidates that arrive before remote description is set
const pendingIceCandidates = new Map();

// Connection timeouts (one per viewer) - important for proper cleanup
const connectionTimeouts = new Map();

// Debounce timers for reconnection attempts
const reconnectionDebounce = new Map();

// Track offer generation count to detect stale responses
const offerGeneration = new Map();

// Track viewer's preferred quality
const viewerQualityPrefs = new Map();

// Track per-viewer send quality to avoid global downgrades
const viewerStreamQuality = new Map();

// Track desired ICE transport policy for new peer connections
let desiredIceTransportPolicy = isMobileNetwork() ? 'relay' : 'all';

// Talk-back connections (one per viewer)
const talkbackConnections = new Map();
let talkbackAudio = null;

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

// Fetch TURN credentials from server (only for mobile on cellular - saves bandwidth costs)
// Desktop/WiFi: Free STUN servers work fine
// Mobile on WiFi: Free STUN servers work fine
// Mobile on 4G/5G: Need TURN relay due to symmetric NAT/CGNAT
async function fetchTurnCredentials() {
    const isMobileDevice = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);

    // Only fetch TURN for mobile devices on cellular network
    if (!isMobileDevice || !isMobileNetwork()) {
        console.log('Desktop or WiFi detected - using free STUN only');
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
                console.log('Using TURN relay only for cellular network');
            } else {
                console.warn('No TURN servers available, using STUN only');
            }
        } else {
            console.warn('Failed to fetch TURN credentials, using STUN only');
        }
    } catch (error) {
        console.warn('Error fetching TURN credentials:', error);
    }
}

// Video quality presets for different network conditions
const videoPresets = {
    high: { width: 1280, height: 720, frameRate: 30, bitrate: 2500000 },
    medium: { width: 854, height: 480, frameRate: 24, bitrate: 1000000 },
    low: { width: 640, height: 360, frameRate: 20, bitrate: 500000 },
    veryLow: { width: 426, height: 240, frameRate: 15, bitrate: 250000 }
};

// Detect mobile network type
function isMobileNetwork() {
    const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (connection) {
        const type = connection.effectiveType;
        // slow-2g, 2g, 3g are considered mobile/slow
        return ['slow-2g', '2g', '3g'].includes(type);
    }
    // Fallback: assume mobile if user agent is mobile
    return /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
}

// Current quality setting - start lower for mobile networks
let currentQuality = isMobileNetwork() ? 'low' : 'medium';

// Build a fresh RTC config for new connections (avoid mutating shared object)
function buildRtcConfig() {
    const cfg = JSON.parse(JSON.stringify(rtcConfig));
    cfg.iceTransportPolicy = desiredIceTransportPolicy;
    return cfg;
}

// Wake Lock API to prevent screen sleep during streaming
async function requestWakeLock() {
    try {
        if ('wakeLock' in navigator) {
            wakeLock = await navigator.wakeLock.request('screen');
            console.log('Wake Lock acquired - screen will stay on');

            wakeLock.addEventListener('release', () => {
                console.log('Wake Lock released');
            });
        }
    } catch (err) {
        console.warn('Wake Lock not supported:', err);
    }
}

function releaseWakeLock() {
    if (wakeLock) {
        wakeLock.release();
        wakeLock = null;
    }
}

// Check authentication
document.addEventListener('DOMContentLoaded', async () => {
    try {
        const response = await fetch('/api/check-auth');
        const data = await response.json();

        if (!data.authenticated) {
            window.location.href = '/';
            return;
        }

        // Fetch TURN credentials first (important for mobile)
        await fetchTurnCredentials();

        // Initialize devices
        await initDevices();

        // Connect WebSocket
        initWebSocket();

    } catch (error) {
        console.error('Auth check failed:', error);
        window.location.href = '/';
    }
});

// Initialize camera and microphone lists
async function initDevices() {
    try {
        // Request permissions for both audio and video
        const tempStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        tempStream.getTracks().forEach(track => track.stop());

        // Get list of devices
        const devices = await navigator.mediaDevices.enumerateDevices();
        const videoDevices = devices.filter(device => device.kind === 'videoinput');
        const audioDevices = devices.filter(device => device.kind === 'audioinput');

        // Populate camera select
        cameraSelect.innerHTML = '<option value="">Select Camera...</option>';
        videoDevices.forEach((device, index) => {
            const option = document.createElement('option');
            option.value = device.deviceId;
            option.textContent = device.label || `Camera ${index + 1}`;
            cameraSelect.appendChild(option);
        });

        // Populate microphone select
        micSelect.innerHTML = '<option value="">No Microphone</option>';
        audioDevices.forEach((device, index) => {
            const option = document.createElement('option');
            option.value = device.deviceId;
            option.textContent = device.label || `Microphone ${index + 1}`;
            micSelect.appendChild(option);
        });

        // Auto-select first camera
        if (videoDevices.length > 0) {
            cameraSelect.value = videoDevices[0].deviceId;
            await selectCamera(videoDevices[0].deviceId);
        }

        // Auto-select first microphone
        if (audioDevices.length > 0) {
            micSelect.value = audioDevices[0].deviceId;
        }

    } catch (error) {
        console.error('Device initialization failed:', error);
        alert('Could not access camera/microphone. Please ensure permissions are granted.');
    }
}

// Select and preview camera
async function selectCamera(deviceId) {
    if (mediaStream) {
        mediaStream.getTracks().forEach(track => track.stop());
    }

    if (!deviceId) {
        videoPreview.srcObject = null;
        broadcastBtn.disabled = true;
        return;
    }

    try {
        // Check if device is mobile
        const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);

        // Use medium quality by default for better network compatibility
        const preset = videoPresets[currentQuality];

        const constraints = {
            video: {
                deviceId: { exact: deviceId },
                width: { ideal: preset.width, max: 1280 },
                height: { ideal: preset.height, max: 720 },
                frameRate: { ideal: preset.frameRate, max: 30 }
            },
            audio: false
        };

        // For mobile devices, prefer rear camera
        if (isMobile) {
            constraints.video.facingMode = { ideal: 'environment' };
        }

        mediaStream = await navigator.mediaDevices.getUserMedia(constraints);

        videoPreview.srcObject = mediaStream;
        broadcastBtn.disabled = !ws || ws.readyState !== WebSocket.OPEN;

        videoPreview.onloadedmetadata = () => {
            frameCanvas.width = videoPreview.videoWidth;
            frameCanvas.height = videoPreview.videoHeight;
            console.log(`Camera resolution: ${videoPreview.videoWidth}x${videoPreview.videoHeight}`);

            if (isMobile) {
                videoPreview.setAttribute('playsinline', '');
                videoPreview.play();
            }
        };

    } catch (error) {
        console.error('Camera selection failed:', error);
        alert('Could not access selected camera. Please check permissions.');
    }
}

// Camera select change handler
cameraSelect.addEventListener('change', (e) => {
    selectCamera(e.target.value);
});

// Initialize WebSocket connection
function initWebSocket() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}`;

    ws = new WebSocket(wsUrl);

    ws.onopen = () => {
        console.log('WebSocket connected');
        connectionDot.classList.add('active');
        connectionStatus.textContent = 'Connected';

        ws.send(JSON.stringify({ type: 'broadcaster' }));

        if (mediaStream) {
            broadcastBtn.disabled = false;
        }
    };

    ws.onmessage = async (event) => {
        try {
            const data = JSON.parse(event.data);

            if (data.type === 'registered') {
                console.log('Registered as:', data.role);
            }
            else if (data.type === 'viewer-joined') {
                console.log('Viewer joined:', data.viewerId);

                // FIX: Track viewer metadata immediately (even if not streaming)
                // This ensures we know about viewers who connect before streaming starts
                if (!viewerMetadata.has(data.viewerId)) {
                    viewerMetadata.set(data.viewerId, {
                        connectedAt: Date.now(),
                        viewerId: data.viewerId,
                        connectionState: 'waiting',
                        lastConnectAttempt: Date.now()
                    });
                }

                if (isStreaming) {
                    // Debounce rapid join events
                    debouncedCreateConnection(data.viewerId);
                }
                updateViewerCountDisplay();
            }
            else if (data.type === 'viewer-rejoined') {
                console.log('Viewer rejoined (refresh/reconnect):', data.viewerId,
                    data.iceRestart ? '(ICE restart requested)' : '');

                // CRITICAL FIX: Prevent reconnection storm
                // If we're already reconnecting this viewer, ignore duplicate messages
                if (reconnectionDebounce.has(data.viewerId)) {
                    console.log(`⏳ Already reconnecting ${data.viewerId}, ignoring duplicate rejoin`);
                    return;
                }

                // Store viewer's quality preference if provided
                if (data.preferredQuality) {
                    viewerQualityPrefs.set(data.viewerId, data.preferredQuality);
                }

                if (isStreaming) {
                    // Close existing connection (keep metadata for UI)
                    closePeerConnection(data.viewerId, true);

                    // BEST PRACTICE: Add small delay before creating new connection
                    // This allows old ICE candidates to be fully processed
                    const reconnectTimer = setTimeout(() => {
                        reconnectionDebounce.delete(data.viewerId);
                        if (isStreaming && combinedStream) {
                            createPeerConnection(data.viewerId);
                        }
                    }, 200);

                    reconnectionDebounce.set(data.viewerId, reconnectTimer);
                }
            }
            else if (data.type === 'viewer-left') {
                console.log('Viewer left:', data.viewerId);
                // Cancel any pending reconnection debounce
                cancelReconnectionDebounce(data.viewerId);
                closePeerConnection(data.viewerId);
                updateViewerCountDisplay();
            }
            else if (data.type === 'webrtc-answer') {
                // Store viewer's quality preference if provided in answer
                if (data.preferredQuality) {
                    viewerQualityPrefs.set(data.viewerId, data.preferredQuality);
                    // Update the connection's bitrate based on viewer's preference
                    updateViewerBitrate(data.viewerId, data.preferredQuality);
                }
                await handleAnswer(data.viewerId, data.answer, data.generation);
            }
            else if (data.type === 'ice-candidate') {
                await handleRemoteIceCandidate(data.viewerId, data.candidate);
            }
            // Talk-back: offer from viewer
            else if (data.type === 'talkback-offer') {
                await handleTalkbackOffer(data.viewerId, data.offer);
            }
            // Talk-back: ICE candidate from viewer
            else if (data.type === 'talkback-ice-candidate') {
                await handleTalkbackIceCandidate(data.viewerId, data.candidate);
            }
            // Talk-back: ended by viewer
            else if (data.type === 'talkback-ended') {
                closeTalkbackConnection(data.viewerId);
            }
        } catch (error) {
            console.error('WebSocket message error:', error);
        }
    };

    ws.onclose = () => {
        console.log('WebSocket disconnected');
        connectionDot.classList.remove('active');
        connectionStatus.textContent = 'Disconnected';
        broadcastBtn.disabled = true;

        if (isStreaming) {
            stopStreaming();
        }

        setTimeout(initWebSocket, 3000);
    };

    ws.onerror = (error) => {
        console.error('WebSocket error:', error);
    };
}

// Debounced connection creation to prevent rapid reconnection loops
function debouncedCreateConnection(viewerId) {
    // Cancel any existing debounce timer for this viewer
    cancelReconnectionDebounce(viewerId);

    // Close existing connection immediately
    closePeerConnection(viewerId);

    // Wait a short time before creating new connection (debounce)
    const debounceTimer = setTimeout(() => {
        reconnectionDebounce.delete(viewerId);
        if (isStreaming && combinedStream) {
            createPeerConnection(viewerId);
        }
    }, 500); // 500ms debounce

    reconnectionDebounce.set(viewerId, debounceTimer);
}

// Cancel reconnection debounce
function cancelReconnectionDebounce(viewerId) {
    const timer = reconnectionDebounce.get(viewerId);
    if (timer) {
        clearTimeout(timer);
        reconnectionDebounce.delete(viewerId);
    }
}

// Create WebRTC peer connection for a viewer
async function createPeerConnection(viewerId) {
    if (!combinedStream) return;

    // Clear any existing connection timeout for this viewer
    clearConnectionTimeout(viewerId);

    // Close existing peer connection if any (extra safety)
    const existingPc = peerConnections.get(viewerId);
    if (existingPc) {
        try {
            existingPc.close();
        } catch (e) {
            // Ignore errors when closing
        }
        peerConnections.delete(viewerId);
    }

    console.log(`Creating peer connection for ${viewerId}`);

    // Increment offer generation for this viewer
    const generation = (offerGeneration.get(viewerId) || 0) + 1;
    offerGeneration.set(viewerId, generation);

    const pc = new RTCPeerConnection(buildRtcConfig());
    peerConnections.set(viewerId, pc);

    // Store generation on the peer connection to detect stale responses
    pc._offerGeneration = generation;

    // Track viewer metadata
    // FIX: Preserve existing metadata or create new
    const existingMetadata = viewerMetadata.get(viewerId);
    viewerMetadata.set(viewerId, {
        connectedAt: existingMetadata?.connectedAt || Date.now(),
        viewerId: viewerId,
        connectionState: 'connecting',
        lastConnectAttempt: Date.now()
    });

    // Use viewer's preferred quality if set, otherwise use broadcaster's current capture quality
    const viewerQuality = viewerQualityPrefs.get(viewerId) || currentQuality;
    viewerStreamQuality.set(viewerId, viewerQuality);
    const preset = videoPresets[viewerQuality];

    // Add all tracks from combined stream with bandwidth constraints
    combinedStream.getTracks().forEach(track => {
        const sender = pc.addTrack(track, combinedStream);

        // Set bandwidth limits for video
        if (track.kind === 'video' && sender) {
            setBandwidthLimit(sender, preset.bitrate, viewerQuality);
        }
    });

    // Handle ICE candidates
    pc.onicecandidate = (event) => {
        if (event.candidate && ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({
                type: 'ice-candidate',
                viewerId: viewerId,
                candidate: event.candidate
            }));
        }
    };

    // Connection timeout for mobile networks (20 seconds - increased for stability)
    const connectionTimeout = setTimeout(() => {
        const currentPc = peerConnections.get(viewerId);
        // Only timeout if this is still the same connection and not connected
        if (currentPc === pc && pc.connectionState !== 'connected' && pc.connectionState !== 'closed') {
            console.warn(`Connection timeout for ${viewerId} (state: ${pc.connectionState})`);
            // FIX: Don't remove peer connection on timeout - mark as failed instead
            // This prevents viewer list from disappearing
            // The viewer is still in viewerMetadata, just connection failed
            pc.close();
            peerConnections.delete(viewerId);
            // Keep viewerMetadata to show viewer is still connected but connection failed
            const metadata = viewerMetadata.get(viewerId);
            if (metadata) {
                metadata.connectionState = 'timeout';
                metadata.lastTimeout = Date.now();
            }
            updateViewerList(); // Update UI to show timeout status
        }
    }, 20000);

    // Store timeout for cleanup
    connectionTimeouts.set(viewerId, connectionTimeout);

    // Handle connection state changes
    pc.onconnectionstatechange = () => {
        // Ensure we're checking the current connection, not a stale one
        const currentPc = peerConnections.get(viewerId);
        if (currentPc !== pc) {
            // This is a stale connection, ignore
            return;
        }

        console.log(`Connection state for ${viewerId}: ${pc.connectionState}`);

        if (pc.connectionState === 'connected') {
            // Clear timeout on successful connection
            clearConnectionTimeout(viewerId);
            // FIX: Update metadata with connected state
            const metadata = viewerMetadata.get(viewerId);
            if (metadata) {
                metadata.connectionState = 'connected';
                metadata.lastConnected = Date.now();
            }
            updateViewerList(); // Update UI to show connected status
            // Start monitoring connection quality
            startQualityMonitoring(viewerId, pc);
        } else if (pc.connectionState === 'disconnected') {
            // 'disconnected' is temporary - give it time to recover
            console.log(`Connection temporarily disconnected for ${viewerId}, waiting for recovery...`);
            const metadata = viewerMetadata.get(viewerId);
            if (metadata) {
                metadata.connectionState = 'disconnected';
            }
            updateViewerList(); // Update UI to show disconnected status
        } else if (pc.connectionState === 'failed') {
            clearConnectionTimeout(viewerId);
            // FIX: Mark as failed but keep in viewerMetadata
            pc.close();
            peerConnections.delete(viewerId);
            pendingIceCandidates.delete(viewerId); // Fix memory leak: clean up pending ICE candidates
            const metadata = viewerMetadata.get(viewerId);
            if (metadata) {
                metadata.connectionState = 'failed';
                metadata.lastFailure = Date.now();
            }
            updateViewerList(); // Update UI to show failed status
        }
    };

    // Create and send offer with bandwidth-limited SDP
    try {
        const offer = await pc.createOffer({
            offerToReceiveAudio: false,
            offerToReceiveVideo: false
        });

        // Check if this connection is still valid
        if (peerConnections.get(viewerId) !== pc) {
            console.log(`Offer for ${viewerId} is stale, aborting`);
            pc.close();
            return;
        }

        // PERFORMANCE: Modify SDP to prefer VP9 codec (20-30% bandwidth savings)
        let modifiedSdp = preferVP9Codec(offer.sdp);

        // Modify SDP to limit bandwidth
        modifiedSdp = limitBandwidthInSdp(modifiedSdp, preset.bitrate);
        const limitedOffer = new RTCSessionDescription({
            type: offer.type,
            sdp: modifiedSdp
        });

        await pc.setLocalDescription(limitedOffer);

        if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({
                type: 'webrtc-offer',
                viewerId: viewerId,
                offer: pc.localDescription,
                generation: generation // Include generation for stale detection
            }));
        }
    } catch (error) {
        console.error(`Error creating offer for ${viewerId}:`, error);
        closePeerConnection(viewerId);
    }
}

// Clear connection timeout for a viewer
function clearConnectionTimeout(viewerId) {
    const timeout = connectionTimeouts.get(viewerId);
    if (timeout) {
        clearTimeout(timeout);
        connectionTimeouts.delete(viewerId);
    }
}

// Update viewer's bitrate based on their quality preference
async function updateViewerBitrate(viewerId, qualityPref) {
    const pc = peerConnections.get(viewerId);
    if (!pc) return;

    const preset = videoPresets[qualityPref];
    if (!preset) return;

    console.log(`Updating bitrate for ${viewerId} to ${qualityPref} (${preset.bitrate / 1000}kbps)`);

    // Track current send quality for this viewer
    viewerStreamQuality.set(viewerId, qualityPref);

    try {
        pc.getSenders().forEach(async sender => {
            if (sender.track && sender.track.kind === 'video') {
                await setBandwidthLimit(sender, preset.bitrate, qualityPref);
            }
        });
    } catch (error) {
        console.warn(`Could not update bitrate for ${viewerId}:`, error);
    }
}

// Set bandwidth limit on RTCRtpSender
async function setBandwidthLimit(sender, bitrate, quality) {
    try {
        const params = sender.getParameters();
        if (!params.encodings || params.encodings.length === 0) {
            params.encodings = [{}];
        }
        params.encodings[0].maxBitrate = bitrate;
        const effectiveQuality = quality || currentQuality;
        params.encodings[0].scaleResolutionDownBy = effectiveQuality === 'veryLow' ? 2 : 1;
        await sender.setParameters(params);
        console.log(`Bitrate limited to ${bitrate / 1000}kbps`);
    } catch (error) {
        console.warn('Could not set bandwidth limit:', error);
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

// Limit bandwidth in SDP
function limitBandwidthInSdp(sdp, bitrate) {
    const bitrateKbps = Math.floor(bitrate / 1000);
    const lines = sdp.split('\r\n');
    const videoStart = lines.findIndex(line => line.startsWith('m=video'));
    if (videoStart === -1) return sdp;

    // Find end of video section (next m= or end)
    let videoEnd = lines.length;
    for (let i = videoStart + 1; i < lines.length; i++) {
        if (lines[i].startsWith('m=')) {
            videoEnd = i;
            break;
        }
    }

    // Strip existing bandwidth lines in video section
    const section = lines
        .slice(videoStart, videoEnd)
        .filter(line => !/^b=AS:/i.test(line) && !/^b=TIAS:/i.test(line));

    // Insert after connection line if present, otherwise after m=video
    let insertAt = section.findIndex(line => line.startsWith('c='));
    insertAt = insertAt >= 0 ? insertAt + 1 : 1; // after m=video

    section.splice(insertAt, 0, `b=AS:${bitrateKbps}`, `b=TIAS:${bitrate}`);

    const rebuilt = [
        ...lines.slice(0, videoStart),
        ...section,
        ...lines.slice(videoEnd)
    ];

    return rebuilt.join('\r\n');
}

// Monitor connection quality and adapt bitrate
function startQualityMonitoring(viewerId, pc) {
    const monitorInterval = setInterval(async () => {
        if (pc.connectionState !== 'connected') {
            clearInterval(monitorInterval);
            return;
        }

        try {
            const stats = await pc.getStats();
            let packetsLost = 0;
            let packetsSent = 0;
            let currentRtt = 0;

            stats.forEach(report => {
                if (report.type === 'outbound-rtp' && report.kind === 'video') {
                    packetsSent = report.packetsSent || 0;
                    packetsLost = report.packetsLost || 0;
                }
                if (report.type === 'candidate-pair' && report.state === 'succeeded') {
                    currentRtt = report.currentRoundTripTime || 0;
                }
            });

            // Calculate packet loss percentage
            const lossPercent = packetsSent > 0 ? (packetsLost / packetsSent) * 100 : 0;

            const currentViewerQuality = viewerStreamQuality.get(viewerId) || viewerQualityPrefs.get(viewerId) || currentQuality;

            // Adapt quality based on network conditions
            if (lossPercent > 5 || currentRtt > 0.3) {
                // Poor connection - reduce quality
                if (currentViewerQuality !== 'veryLow') {
                    console.log(`Poor network for ${viewerId}: ${lossPercent.toFixed(1)}% loss, ${(currentRtt * 1000).toFixed(0)}ms RTT`);
                    downgradeQuality(viewerId, pc);
                }
            } else if (lossPercent < 1 && currentRtt < 0.1 && currentViewerQuality !== 'high') {
                // Good connection - can upgrade quality
                console.log(`Good network for ${viewerId}: ${lossPercent.toFixed(1)}% loss, ${(currentRtt * 1000).toFixed(0)}ms RTT`);
            }
        } catch (error) {
            console.warn('Quality monitoring error:', error);
        }
    }, 5000); // Check every 5 seconds
}

// Downgrade video quality
async function downgradeQuality(viewerId, pc) {
    const qualities = ['high', 'medium', 'low', 'veryLow'];
    const currentViewerQuality = viewerStreamQuality.get(viewerId) || viewerQualityPrefs.get(viewerId) || currentQuality;
    const currentIndex = qualities.indexOf(currentViewerQuality);

    if (currentIndex < qualities.length - 1) {
        const newQuality = qualities[currentIndex + 1];
        viewerStreamQuality.set(viewerId, newQuality);
        const preset = videoPresets[newQuality];
        console.log(`Downgrading ${viewerId} to ${newQuality} quality (${preset.width}x${preset.height})`);

        // Update sender parameters
        pc.getSenders().forEach(async sender => {
            if (sender.track && sender.track.kind === 'video') {
                await setBandwidthLimit(sender, preset.bitrate, newQuality);
            }
        });
    }
}

// Handle answer from viewer
async function handleAnswer(viewerId, answer, generation) {
    const pc = peerConnections.get(viewerId);
    if (!pc) {
        console.log(`No peer connection found for ${viewerId}, ignoring answer`);
        return;
    }

    // Check offer generation to detect stale answers
    const currentGeneration = offerGeneration.get(viewerId);
    if (generation && currentGeneration && generation < currentGeneration) {
        console.log(`Ignoring stale answer for ${viewerId} (gen ${generation} < ${currentGeneration})`);
        return;
    }

    // Only set answer if we're waiting for one (have-local-offer state)
    // This prevents stale answers from previous offers causing errors
    if (pc.signalingState !== 'have-local-offer') {
        console.log(`Ignoring answer for ${viewerId} (signaling state: ${pc.signalingState})`);
        return;
    }

    try {
        await pc.setRemoteDescription(new RTCSessionDescription(answer));
        console.log(`Answer set for ${viewerId}`);

        // Process any queued ICE candidates
        const queued = pendingIceCandidates.get(viewerId);
        if (queued && queued.length > 0) {
            console.log(`Processing ${queued.length} queued ICE candidates for ${viewerId}`);
            for (const candidate of queued) {
                try {
                    await pc.addIceCandidate(new RTCIceCandidate(candidate));
                } catch (err) {
                    // Only log if connection is still valid
                    if (pc.connectionState !== 'closed') {
                        console.error(`Error adding queued ICE candidate for ${viewerId}:`, err);
                    }
                }
            }
            pendingIceCandidates.delete(viewerId);
        }
    } catch (error) {
        // Only log if connection is still valid
        if (pc.connectionState !== 'closed') {
            console.error(`Error setting answer for ${viewerId}:`, error);
        }
    }
}

// Handle ICE candidate from viewer
async function handleRemoteIceCandidate(viewerId, candidate) {
    const pc = peerConnections.get(viewerId);
    if (!pc) return;

    // Queue ICE candidates if remote description not set yet
    if (!pc.remoteDescription) {
        if (!pendingIceCandidates.has(viewerId)) {
            pendingIceCandidates.set(viewerId, []);
        }
        pendingIceCandidates.get(viewerId).push(candidate);
        console.log(`Queued ICE candidate for ${viewerId} (waiting for remote description)`);
        return;
    }

    try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (error) {
        // Ignore errors for closed connections
        if (pc.connectionState !== 'closed') {
            console.error(`Error adding ICE candidate for ${viewerId}:`, error);
        }
    }
}

// Close peer connection (keepMetadata: true for refresh/reconnect scenarios)
function closePeerConnection(viewerId, keepMetadata = false) {
    // Clear connection timeout first
    clearConnectionTimeout(viewerId);

    const pc = peerConnections.get(viewerId);
    if (pc) {
        try {
            pc.close();
        } catch (e) {
            // Ignore errors when closing
        }
        peerConnections.delete(viewerId);
        console.log(`Closed peer connection for ${viewerId}`);
    }
    // Clean up pending ICE candidates
    pendingIceCandidates.delete(viewerId);
    viewerStreamQuality.delete(viewerId);

    // FIX: Only delete metadata and preferences if explicitly requested (not on refresh)
    if (!keepMetadata) {
        viewerMetadata.delete(viewerId);
        viewerQualityPrefs.delete(viewerId);
        offerGeneration.delete(viewerId);
    }
}

// Close all peer connections
function closeAllPeerConnections() {
    // Clear all timeouts first
    connectionTimeouts.forEach((timeout, viewerId) => {
        clearTimeout(timeout);
    });
    connectionTimeouts.clear();

    // Clear all reconnection debounce timers
    reconnectionDebounce.forEach((timer, viewerId) => {
        clearTimeout(timer);
    });
    reconnectionDebounce.clear();

    // Close all peer connections
    peerConnections.forEach((pc, viewerId) => {
        try {
            pc.close();
        } catch (e) {
            // Ignore errors when closing
        }
    });
    peerConnections.clear();
    pendingIceCandidates.clear();
    offerGeneration.clear();
    viewerStreamQuality.clear();
}

// Create audio element for talk-back playback
function createTalkbackAudio() {
    if (talkbackAudio) return talkbackAudio;

    talkbackAudio = document.createElement('audio');
    talkbackAudio.id = 'talkbackAudio';
    talkbackAudio.autoplay = true;
    talkbackAudio.style.display = 'none';
    document.body.appendChild(talkbackAudio);

    return talkbackAudio;
}

// Handle talk-back offer from viewer
async function handleTalkbackOffer(viewerId, offer) {
    console.log(`Handling talk-back offer from ${viewerId}`);

    // Close existing talk-back connection for this viewer
    closeTalkbackConnection(viewerId);

    // Create audio element if needed
    createTalkbackAudio();

    const pc = new RTCPeerConnection(buildRtcConfig());
    talkbackConnections.set(viewerId, pc);

    // Handle incoming audio track
    pc.ontrack = async (event) => {
        console.log(`Received talk-back audio from ${viewerId}`);
        talkbackAudio.srcObject = event.streams[0];

        // CRITICAL FIX: Explicitly call play() to handle browser autoplay restrictions
        // Browsers often block autoplay for audio, so we need to explicitly trigger playback
        try {
            await talkbackAudio.play();
            console.log('Talk-back audio playback started');
        } catch (error) {
            console.error('Talk-back audio playback failed:', error);
            // Audio might still work if user has interacted with the page before
        }

        // Show visual indicator that someone is talking
        showTalkbackIndicator(viewerId);
    };

    // Handle ICE candidates
    pc.onicecandidate = (event) => {
        if (event.candidate && ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({
                type: 'talkback-ice-candidate',
                viewerId: viewerId,
                candidate: event.candidate
            }));
        }
    };

    // Handle connection state changes
    pc.onconnectionstatechange = () => {
        console.log(`Talk-back connection state for ${viewerId}: ${pc.connectionState}`);
        if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
            closeTalkbackConnection(viewerId);
        }
    };

    try {
        await pc.setRemoteDescription(new RTCSessionDescription(offer));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);

        if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({
                type: 'talkback-answer',
                viewerId: viewerId,
                answer: pc.localDescription
            }));
        }
    } catch (error) {
        console.error(`Error handling talk-back offer from ${viewerId}:`, error);
        closeTalkbackConnection(viewerId);
    }
}

// Handle talk-back ICE candidate from viewer
async function handleTalkbackIceCandidate(viewerId, candidate) {
    const pc = talkbackConnections.get(viewerId);
    if (!pc) return;

    try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (error) {
        console.error(`Error adding talk-back ICE candidate from ${viewerId}:`, error);
    }
}

// Close talk-back connection
function closeTalkbackConnection(viewerId) {
    const pc = talkbackConnections.get(viewerId);
    if (pc) {
        pc.close();
        talkbackConnections.delete(viewerId);
        console.log(`Closed talk-back connection for ${viewerId}`);
    }

    // Hide indicator
    hideTalkbackIndicator();

    // Clear audio if no more talk-back connections
    if (talkbackConnections.size === 0 && talkbackAudio) {
        talkbackAudio.srcObject = null;
    }
}

// Close all talk-back connections
function closeAllTalkbackConnections() {
    talkbackConnections.forEach((pc, viewerId) => {
        pc.close();
    });
    talkbackConnections.clear();
    hideTalkbackIndicator();
}

// Show talk-back indicator (visual feedback that someone is talking)
function showTalkbackIndicator(viewerId) {
    let indicator = document.getElementById('talkbackIndicator');
    if (!indicator) {
        indicator = document.createElement('div');
        indicator.id = 'talkbackIndicator';
        indicator.innerHTML = '🔊 Viewer is talking...';
        indicator.style.cssText = `
            position: fixed;
            top: 20px;
            left: 50%;
            transform: translateX(-50%);
            background: rgba(239, 68, 68, 0.9);
            color: white;
            padding: 12px 24px;
            border-radius: 30px;
            font-weight: 600;
            z-index: 1000;
            animation: pulse 1s infinite;
        `;

        const style = document.createElement('style');
        style.textContent = `
            @keyframes pulse {
                0%, 100% { transform: translateX(-50%) scale(1); }
                50% { transform: translateX(-50%) scale(1.05); }
            }
        `;
        document.head.appendChild(style);
        document.body.appendChild(indicator);
    }
    indicator.style.display = 'block';
}

// Hide talk-back indicator
function hideTalkbackIndicator() {
    const indicator = document.getElementById('talkbackIndicator');
    if (indicator) {
        indicator.style.display = 'none';
    }
}

// Get combined audio+video stream
async function getCombinedStream() {
    const micId = micSelect.value;

    // Start with video tracks
    const tracks = [...mediaStream.getTracks()];

    // Add audio if microphone selected
    if (micId) {
        try {
            const audioStream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    deviceId: { exact: micId },
                    echoCancellation: true,
                    noiseSuppression: true,
                    autoGainControl: true
                }
            });
            tracks.push(...audioStream.getAudioTracks());
            audioDot.classList.add('active');
            audioStatus.textContent = 'Active';
        } catch (error) {
            console.error('Audio capture failed:', error);
            audioStatus.textContent = 'Failed';
        }
    } else {
        audioStatus.textContent = 'No mic selected';
    }

    return new MediaStream(tracks);
}

// Start streaming
async function startStreaming() {
    if (!mediaStream || !ws || ws.readyState !== WebSocket.OPEN) return;

    isStreaming = true;
    streamDot.classList.add('active');
    streamStatus.textContent = 'Streaming (WebRTC)';
    broadcastBtn.classList.add('streaming');
    broadcastIcon.textContent = '⏹';
    broadcastText.textContent = 'Stop Streaming';

    // Prevent screen sleep on mobile
    document.body.classList.add('streaming');
    requestWakeLock();

    // Get combined audio+video stream
    combinedStream = await getCombinedStream();

    // FIX: Create peer connections for any existing viewers immediately
    // The server won't send viewer-joined for already-connected viewers
    // We need to request the viewer list and create connections ourselves
    if (ws && ws.readyState === WebSocket.OPEN) {
        // Request viewer list from server or create connections from viewerMetadata
        viewerMetadata.forEach((metadata, viewerId) => {
            console.log(`Creating peer connection for existing viewer: ${viewerId}`);
            createPeerConnection(viewerId);
        });
    }

    updateViewerCount();

    // Update viewer list every 2 seconds to refresh connection times
    startViewerListUpdater();
}

// Periodically update viewer list
let viewerListInterval = null;
function startViewerListUpdater() {
    if (viewerListInterval) return;
    viewerListInterval = setInterval(() => {
        if (isStreaming && peerConnections.size > 0) {
            updateViewerList();
        }
    }, 2000);
}

function stopViewerListUpdater() {
    if (viewerListInterval) {
        clearInterval(viewerListInterval);
        viewerListInterval = null;
    }
}

// Stop streaming
function stopStreaming() {
    isStreaming = false;

    // Stop viewer list updater
    stopViewerListUpdater();

    // Close all peer connections
    closeAllPeerConnections();

    // Close all talk-back connections
    closeAllTalkbackConnections();

    // Stop combined stream tracks (but keep video preview)
    if (combinedStream) {
        combinedStream.getAudioTracks().forEach(track => track.stop());
        combinedStream = null;
    }

    // Release wake lock
    document.body.classList.remove('streaming');
    releaseWakeLock();

    streamDot.classList.remove('active');
    streamStatus.textContent = 'Not streaming';
    broadcastBtn.classList.remove('streaming');
    broadcastIcon.textContent = '▶';
    broadcastText.textContent = 'Start Streaming';
    audioDot.classList.remove('active');
    audioStatus.textContent = 'Not capturing';

    if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'stream-ended' }));
    }
}

// Toggle streaming
broadcastBtn.addEventListener('click', () => {
    if (isStreaming) {
        stopStreaming();
    } else {
        startStreaming();
    }
});

// Viewer list elements
const viewerListContent = document.getElementById('viewerListContent');
const viewerListCount = document.getElementById('viewerListCount');
const toggleViewerListBtn = document.getElementById('toggleViewerList');

// Track viewer metadata
const viewerMetadata = new Map();

// Toggle viewer list
toggleViewerListBtn.addEventListener('click', () => {
    viewerListContent.classList.toggle('collapsed');
    toggleViewerListBtn.classList.toggle('collapsed');
});

// FIX: Update viewer count display - use metadata size instead of peerConnections
function updateViewerCountDisplay() {
    const count = viewerMetadata.size;
    viewerCount.textContent = count;
    viewerListCount.textContent = count;
    updateViewerList();
}

// FIX: Update viewer list UI - show ALL viewers from metadata, not just peerConnections
function updateViewerList() {
    if (viewerMetadata.size === 0) {
        viewerListContent.innerHTML = '<div class="viewer-list-empty">No viewers connected yet</div>';
        return;
    }

    let html = '';
    viewerMetadata.forEach((metadata, viewerId) => {
        const pc = peerConnections.get(viewerId);
        const connectionState = metadata.connectionState || (pc ? pc.connectionState : 'unknown');
        const connectedTime = metadata.connectedAt ? formatDuration(Date.now() - metadata.connectedAt) : '0s';

        // Get short viewer ID (last 8 chars)
        const shortId = viewerId.split('_').pop().substring(0, 8);

        // Determine status badge text and color
        let statusBadge = '';
        let statusClass = '';
        if (connectionState === 'connected') {
            statusBadge = 'Live';
            statusClass = 'viewer-quality';
        } else if (connectionState === 'connecting') {
            statusBadge = 'Connecting';
            statusClass = 'viewer-quality viewer-connecting';
        } else if (connectionState === 'timeout' || connectionState === 'failed') {
            statusBadge = 'Reconnecting';
            statusClass = 'viewer-quality viewer-reconnecting';
        } else if (connectionState === 'disconnected') {
            statusBadge = 'Reconnecting';
            statusClass = 'viewer-quality viewer-reconnecting';
        } else {
            statusBadge = 'Unknown';
            statusClass = 'viewer-quality viewer-unknown';
        }

        html += `
            <div class="viewer-item">
                <span class="viewer-status-dot ${connectionState === 'connected' ? '' : 'reconnecting'}"></span>
                <div class="viewer-info">
                    <div class="viewer-id">Viewer #${shortId}</div>
                    <div class="viewer-connection">${connectionState} • ${connectedTime}</div>
                </div>
                <span class="${statusClass}">${statusBadge}</span>
            </div>
        `;
    });

    viewerListContent.innerHTML = html;
}

// Format duration (milliseconds to human readable)
function formatDuration(ms) {
    const seconds = Math.floor(ms / 1000);
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);

    if (hours > 0) {
        return `${hours}h ${minutes % 60}m`;
    } else if (minutes > 0) {
        return `${minutes}m ${seconds % 60}s`;
    } else {
        return `${seconds}s`;
    }
}

// Update viewer count from server
async function updateViewerCount() {
    if (!isStreaming) return;

    try {
        const response = await fetch('/api/stream-status');
        const data = await response.json();
        viewerCount.textContent = data.viewers;
    } catch (error) {
        console.error('Failed to get viewer count:', error);
    }

    if (isStreaming) {
        setTimeout(updateViewerCount, 5000);
    }
}

// Logout handler
logoutBtn.addEventListener('click', async () => {
    if (isStreaming) {
        stopStreaming();
    }

    if (ws) {
        ws.close();
    }

    if (mediaStream) {
        mediaStream.getTracks().forEach(track => track.stop());
    }

    try {
        await fetch('/api/logout', { method: 'POST' });
    } catch (error) {
        console.error('Logout error:', error);
    }

    window.location.href = '/';
});

// Periodic cleanup of orphaned entries (runs every 30 seconds)
let cleanupInterval = null;
function startPeriodicCleanup() {
    if (cleanupInterval) return;
    cleanupInterval = setInterval(() => {
        // Clean up pendingIceCandidates for viewers without active peer connections
        for (const viewerId of pendingIceCandidates.keys()) {
            if (!peerConnections.has(viewerId)) {
                pendingIceCandidates.delete(viewerId);
                console.log(`Cleaned up orphaned ICE candidates for ${viewerId}`);
            }
        }
        // Clean up stale reconnection debounce timers
        for (const viewerId of reconnectionDebounce.keys()) {
            if (!peerConnections.has(viewerId) && !viewerMetadata.has(viewerId)) {
                clearTimeout(reconnectionDebounce.get(viewerId));
                reconnectionDebounce.delete(viewerId);
            }
        }
        // Clean up stale offer generations
        for (const viewerId of offerGeneration.keys()) {
            if (!peerConnections.has(viewerId)) {
                offerGeneration.delete(viewerId);
            }
        }
    }, 30000); // Every 30 seconds
}

function stopPeriodicCleanup() {
    if (cleanupInterval) {
        clearInterval(cleanupInterval);
        cleanupInterval = null;
    }
}

// Start cleanup when page loads
startPeriodicCleanup();

// MOBILE FIX: Listen for network changes (WiFi <-> LTE transitions)
// This is critical for mobile devices that switch networks frequently
if (navigator.connection) {
    navigator.connection.addEventListener('change', () => {
        console.log('Network changed:', {
            effectiveType: navigator.connection.effectiveType,
            downlink: navigator.connection.downlink,
            rtt: navigator.connection.rtt
        });

        const newPolicy = isMobileNetwork() ? 'relay' : 'all';
        if (newPolicy !== desiredIceTransportPolicy) {
            desiredIceTransportPolicy = newPolicy;
            console.log(`ICE policy updated for future connections: ${newPolicy}`);

            // If streaming, rebuild peer connections to apply new policy
            if (isStreaming && peerConnections.size > 0 && combinedStream) {
                console.log('Rebuilding peer connections to apply new ICE policy');
                // Preserve metadata, recreate PCs with new config
                const viewerIds = Array.from(viewerMetadata.keys());
                viewerIds.forEach(viewerId => closePeerConnection(viewerId, true));
                viewerIds.forEach(viewerId => createPeerConnection(viewerId));
            }
        }
    });
}

// Cleanup on page unload
window.addEventListener('beforeunload', () => {
    stopPeriodicCleanup();
    if (isStreaming) {
        stopStreaming();
    }
    if (ws) {
        ws.close();
    }
    if (mediaStream) {
        mediaStream.getTracks().forEach(track => track.stop());
    }
});
