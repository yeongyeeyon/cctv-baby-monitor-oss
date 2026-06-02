const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const WebSocket = require('ws');
const MemoryStore = require('memorystore')(session);

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0'; // Bind to all network interfaces
const SESSION_SECRET = process.env.SESSION_SECRET;
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD_HASH = process.env.ADMIN_PASSWORD_HASH;

if (!SESSION_SECRET) {
    throw new Error('SESSION_SECRET is required. Set it to a strong random value.');
}

if (!ADMIN_PASSWORD_HASH) {
    throw new Error('ADMIN_PASSWORD_HASH is required. Generate one with bcrypt before starting the server.');
}

// TURN server configuration (set in environment variables)
// ExpressTURN (1000 GB/month free) - COMMENTED OUT, using Cloudflare instead
// const EXPRESS_TURN_URL = process.env.EXPRESS_TURN_URL;
// const EXPRESS_TURN_USER = process.env.EXPRESS_TURN_USER;
// const EXPRESS_TURN_PASS = process.env.EXPRESS_TURN_PASS;

// Cloudflare TURN - fetched dynamically from their speed test endpoint
// Enterprise-grade, free, supports TURNS on port 5349 (bypasses carrier blocks)
let cloudflareTurnCredentials = null;
let cloudflareTurnLastFetch = 0;
const CLOUDFLARE_TURN_CACHE_MS = 30 * 60 * 1000; // Cache for 30 minutes

async function fetchCloudflareTurnCredentials() {
    const now = Date.now();

    // Return cached credentials if still valid
    if (cloudflareTurnCredentials && (now - cloudflareTurnLastFetch) < CLOUDFLARE_TURN_CACHE_MS) {
        return cloudflareTurnCredentials;
    }

    try {
        console.log('🔄 Fetching fresh Cloudflare TURN credentials...');
        const response = await fetch('https://speed.cloudflare.com/turn-creds');

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        const data = await response.json();

        // Extract credentials from Cloudflare response
        if (data.iceServers && data.iceServers.length > 0) {
            cloudflareTurnCredentials = data.iceServers;
            cloudflareTurnLastFetch = now;
            console.log('✅ Cloudflare TURN credentials fetched successfully');
            return cloudflareTurnCredentials;
        } else {
            throw new Error('No iceServers in response');
        }
    } catch (error) {
        console.error('❌ Failed to fetch Cloudflare TURN credentials:', error.message);

        // Return cached credentials if available (even if expired)
        if (cloudflareTurnCredentials) {
            console.log('⚠️ Using cached Cloudflare TURN credentials');
            return cloudflareTurnCredentials;
        }
        console.log('No TURN credentials available; falling back to STUN-only WebRTC.');
        return [];
    }
}

// Create HTTP server
const server = http.createServer(app);

// Create WebSocket server
const wss = new WebSocket.Server({ server });

// Store for connected clients
let broadcaster = null;
const viewers = new Map(); // Changed to Map for viewer IDs

// Track viewers being replaced (during page refresh) to prevent spurious viewer-left events
const viewersBeingReplaced = new Set();

// Grace period for viewer disconnections (to handle page refresh)
// Map of viewerId -> timeout for delayed viewer-left notification
const viewerLeftTimers = new Map();
const VIEWER_LEFT_GRACE_PERIOD = 1000; // 1 second grace period

// Generate unique viewer ID
let viewerIdCounter = 0;
function generateViewerId() {
    return `viewer_${++viewerIdCounter}_${Date.now()}`;
}

// WebSocket connection handler
wss.on('connection', (ws, req) => {
    console.log('WebSocket client connected');
    ws.viewerId = null;

    ws.on('message', (message) => {
        try {
            const data = JSON.parse(message);

            if (data.type === 'broadcaster') {
                // This client is the camera broadcaster
                broadcaster = ws;
                console.log('📹 Broadcaster connected');
                ws.send(JSON.stringify({ type: 'registered', role: 'broadcaster' }));

                // Notify broadcaster of existing viewers for WebRTC
                viewers.forEach((viewer, viewerId) => {
                    if (viewer.readyState === WebSocket.OPEN) {
                        ws.send(JSON.stringify({ type: 'viewer-joined', viewerId }));
                    }
                });
            }
            else if (data.type === 'viewer') {
                // This client wants to view the stream
                // Use provided viewerToken if available, otherwise generate new ID
                ws.viewerId = data.viewerToken || generateViewerId();

                // CRITICAL FIX: Detect reconnection by checking grace timer
                // If there's a timer, this viewer JUST disconnected and is reconnecting (page refresh)
                const isReconnecting = viewerLeftTimers.has(ws.viewerId);

                // Cancel any pending viewer-left timer
                if (isReconnecting) {
                    clearTimeout(viewerLeftTimers.get(ws.viewerId));
                    viewerLeftTimers.delete(ws.viewerId);
                    console.log(`✅ Viewer ${ws.viewerId} reconnected within grace period - cancelled viewer-left`);
                }

                // Check if there's an existing connection (shouldn't happen with grace period)
                const existingViewer = viewers.get(ws.viewerId);

                // Add new viewer to map
                viewers.set(ws.viewerId, ws);

                // Close existing connection if any (edge case)
                if (existingViewer && existingViewer !== ws) {
                    viewersBeingReplaced.add(ws.viewerId);
                    existingViewer.close();
                    setTimeout(() => viewersBeingReplaced.delete(ws.viewerId), 500);
                }

                console.log(`👁️ Viewer ${ws.viewerId} ${isReconnecting ? 'reconnected' : 'connected'} (${viewers.size} total)`);

                // Tell client if this is a reconnection so it knows whether to request stream
                ws.send(JSON.stringify({
                    type: 'registered',
                    role: 'viewer',
                    viewerId: ws.viewerId,
                    isReconnecting: isReconnecting  // Server tells client if this is a refresh
                }));

                // CRITICAL: Only send viewer-joined for TRULY NEW viewers
                // Reconnecting viewers will send request-stream after seeing isReconnecting=true
                if (broadcaster && broadcaster.readyState === WebSocket.OPEN && !isReconnecting) {
                    broadcaster.send(JSON.stringify({ type: 'viewer-joined', viewerId: ws.viewerId }));
                    console.log(`📤 Sent viewer-joined for new viewer ${ws.viewerId}`);
                }
            }
            // Viewer requesting stream (for page refresh/reconnect)
            else if (data.type === 'request-stream' && ws.viewerId) {
                // Forward to broadcaster - broadcaster will decide if this is a rejoin or new stream
                if (broadcaster && broadcaster.readyState === WebSocket.OPEN) {
                    broadcaster.send(JSON.stringify({
                        type: 'viewer-rejoined',
                        viewerId: ws.viewerId,
                        preferredQuality: data.preferredQuality,
                        iceRestart: data.iceRestart || false,
                        connectionInstanceId: data.connectionInstanceId
                    }));
                }
            }
            // WebRTC Signaling: Offer from broadcaster to specific viewer
            else if (data.type === 'webrtc-offer' && ws === broadcaster) {
                const viewer = viewers.get(data.viewerId);
                if (viewer && viewer.readyState === WebSocket.OPEN) {
                    viewer.send(JSON.stringify({
                        type: 'webrtc-offer',
                        offer: data.offer
                    }));
                }
            }
            // WebRTC Signaling: Answer from viewer to broadcaster
            else if (data.type === 'webrtc-answer' && ws.viewerId) {
                if (broadcaster && broadcaster.readyState === WebSocket.OPEN) {
                    broadcaster.send(JSON.stringify({
                        type: 'webrtc-answer',
                        viewerId: ws.viewerId,
                        answer: data.answer,
                        generation: data.generation,
                        preferredQuality: data.preferredQuality
                    }));
                }
            }
            // WebRTC Signaling: ICE candidate from broadcaster
            else if (data.type === 'ice-candidate' && ws === broadcaster) {
                const viewer = viewers.get(data.viewerId);
                if (viewer && viewer.readyState === WebSocket.OPEN) {
                    viewer.send(JSON.stringify({
                        type: 'ice-candidate',
                        candidate: data.candidate
                    }));
                }
            }
            // WebRTC Signaling: ICE candidate from viewer
            else if (data.type === 'ice-candidate' && ws.viewerId) {
                if (broadcaster && broadcaster.readyState === WebSocket.OPEN) {
                    broadcaster.send(JSON.stringify({
                        type: 'ice-candidate',
                        viewerId: ws.viewerId,
                        candidate: data.candidate
                    }));
                }
            }
            // Talk-back: Offer from viewer to broadcaster
            else if (data.type === 'talkback-offer' && ws.viewerId) {
                if (broadcaster && broadcaster.readyState === WebSocket.OPEN) {
                    broadcaster.send(JSON.stringify({
                        type: 'talkback-offer',
                        viewerId: ws.viewerId,
                        offer: data.offer
                    }));
                }
            }
            // Talk-back: Answer from broadcaster to viewer
            else if (data.type === 'talkback-answer' && ws === broadcaster) {
                const viewer = viewers.get(data.viewerId);
                if (viewer && viewer.readyState === WebSocket.OPEN) {
                    viewer.send(JSON.stringify({
                        type: 'talkback-answer',
                        answer: data.answer
                    }));
                }
            }
            // Talk-back: ICE candidate from viewer
            else if (data.type === 'talkback-ice-candidate' && ws.viewerId) {
                if (broadcaster && broadcaster.readyState === WebSocket.OPEN) {
                    broadcaster.send(JSON.stringify({
                        type: 'talkback-ice-candidate',
                        viewerId: ws.viewerId,
                        candidate: data.candidate
                    }));
                }
            }
            // Talk-back: ICE candidate from broadcaster
            else if (data.type === 'talkback-ice-candidate' && ws === broadcaster) {
                const viewer = viewers.get(data.viewerId);
                if (viewer && viewer.readyState === WebSocket.OPEN) {
                    viewer.send(JSON.stringify({
                        type: 'talkback-ice-candidate',
                        candidate: data.candidate
                    }));
                }
            }
            // Talk-back ended
            else if (data.type === 'talkback-ended' && ws.viewerId) {
                if (broadcaster && broadcaster.readyState === WebSocket.OPEN) {
                    broadcaster.send(JSON.stringify({
                        type: 'talkback-ended',
                        viewerId: ws.viewerId
                    }));
                }
            }
            else if (data.type === 'stream-ended' && ws === broadcaster) {
                // Notify viewers that stream ended
                viewers.forEach(viewer => {
                    if (viewer.readyState === WebSocket.OPEN) {
                        viewer.send(JSON.stringify({ type: 'stream-ended' }));
                    }
                });
            }
        } catch (err) {
            console.error('WebSocket message error:', err);
        }
    });

    ws.on('close', () => {
        if (ws === broadcaster) {
            console.log('📹 Broadcaster disconnected');
            broadcaster = null;
            // Notify viewers
            viewers.forEach(viewer => {
                if (viewer.readyState === WebSocket.OPEN) {
                    viewer.send(JSON.stringify({ type: 'stream-ended' }));
                }
            });
        } else if (ws.viewerId) {
            // Check if this is the current connection or an old replaced one
            const currentViewer = viewers.get(ws.viewerId);
            const isBeingReplaced = viewersBeingReplaced.has(ws.viewerId);

            // Only process disconnect if this is the current connection
            if (currentViewer === ws) {
                // Remove from map immediately
                viewers.delete(ws.viewerId);

                console.log(`👁️ Viewer ${ws.viewerId} disconnected - grace period ${VIEWER_LEFT_GRACE_PERIOD}ms`);

                // CRITICAL FIX: Use grace period before sending viewer-left
                // This allows page refresh to reconnect without triggering viewer-left
                const leftTimer = setTimeout(() => {
                    viewerLeftTimers.delete(ws.viewerId);

                    // Only send viewer-left if viewer hasn't reconnected
                    if (!viewers.has(ws.viewerId)) {
                        console.log(`👁️ Viewer ${ws.viewerId} truly left (${viewers.size} remaining)`);
                        if (broadcaster && broadcaster.readyState === WebSocket.OPEN) {
                            broadcaster.send(JSON.stringify({ type: 'viewer-left', viewerId: ws.viewerId }));
                        }
                    }
                }, VIEWER_LEFT_GRACE_PERIOD);

                viewerLeftTimers.set(ws.viewerId, leftTimer);
            } else if (isBeingReplaced) {
                console.log(`👁️ Viewer ${ws.viewerId} old connection closed (replaced)`);
            }
        }
    });

    ws.on('error', (err) => {
        console.error('WebSocket error:', err);
    });
});

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Trust proxy - required for Render, Railway, Fly.io, etc.
app.set('trust proxy', 1);

// PERFORMANCE FIX: Use memorystore for better memory management
// Prevents memory leaks and adds automatic cleanup
const sessionStore = new MemoryStore({
    checkPeriod: 86400000, // Prune expired entries every 24h
    max: 1000, // Maximum number of sessions
    ttl: 3600000, // 1 hour TTL
    dispose: (key, value) => {
        // Cleanup callback when session expires
        console.log(`Session expired: ${key}`);
    }
});

// Session configuration with improved security
app.use(session({
    secret: SESSION_SECRET,
    store: sessionStore, // PERFORMANCE: Use memory store
    resave: false,
    saveUninitialized: true, // Allow sessions for viewers
    cookie: {
        secure: process.env.NODE_ENV === 'production',
        httpOnly: true,
        maxAge: 60 * 60 * 1000, // 1 hour for viewer sessions
        sameSite: 'lax'
    },
    // SECURITY: Add session regeneration on login
    rolling: true, // Reset expiration on each request
    unset: 'destroy' // Destroy session on logout
}));

// In-memory user store
const users = [
    {
        id: 1,
        username: ADMIN_USERNAME,
        passwordHash: ADMIN_PASSWORD_HASH
    }
];

// Authentication middleware
const requireAuth = (req, res, next) => {
    if (req.session && req.session.userId) {
        next();
    } else {
        res.status(401).json({ error: 'Unauthorized' });
    }
};

// API Routes
app.post('/api/login', (req, res) => {
    const { username, password } = req.body;

    if (!username || !password) {
        return res.status(400).json({ error: 'Username and password are required' });
    }

    const user = users.find(u => u.username === username);

    if (!user || !bcrypt.compareSync(password, user.passwordHash)) {
        return res.status(401).json({ error: 'Invalid username or password' });
    }

    req.session.userId = user.id;
    req.session.username = user.username;

    res.json({
        success: true,
        message: 'Login successful',
        username: user.username
    });
});

app.post('/api/logout', (req, res) => {
    req.session.destroy((err) => {
        if (err) {
            return res.status(500).json({ error: 'Could not log out' });
        }
        res.json({ success: true, message: 'Logged out successfully' });
    });
});

app.get('/api/check-auth', (req, res) => {
    if (req.session && req.session.userId) {
        // Authenticated broadcaster
        res.json({
            authenticated: true,
            username: req.session.username,
            role: 'broadcaster'
        });
    } else {
        // Generate viewer token if not exists (using cryptographically secure random)
        if (!req.session.viewerToken) {
            req.session.viewerToken = `viewer_${Date.now()}_${crypto.randomBytes(16).toString('hex')}`;
            req.session.viewerCreatedAt = Date.now();
        }
        res.json({
            authenticated: true,
            role: 'viewer',
            viewerToken: req.session.viewerToken
        });
    }
});

// API to get stream status
app.get('/api/stream-status', (req, res) => {
    res.json({
        broadcasting: broadcaster !== null,
        viewers: viewers.size
    });
});

// API endpoint for TURN credentials (clients fetch from here)
// Now uses Cloudflare TURN with dynamic credential fetching
app.get('/api/turn-credentials', async (req, res) => {
    try {
        const turnServers = await fetchCloudflareTurnCredentials();
        res.json(turnServers);
    } catch (error) {
        console.error('Error getting TURN credentials:', error);
        res.json([]); // Return empty on error (will use STUN only)
    }

    // OLD: ExpressTURN (commented out)
    // if (EXPRESS_TURN_URL && EXPRESS_TURN_USER && EXPRESS_TURN_PASS) {
    //     res.json([
    //         {
    //             urls: `turn:${EXPRESS_TURN_URL}`,
    //             username: EXPRESS_TURN_USER,
    //             credential: EXPRESS_TURN_PASS
    //         },
    //         {
    //             urls: `turn:${EXPRESS_TURN_URL}?transport=tcp`,
    //             username: EXPRESS_TURN_USER,
    //             credential: EXPRESS_TURN_PASS
    //         }
    //     ]);
    // }
});

// Protected routes - only broadcast requires login
app.get('/broadcast.html', (req, res) => {
    if (!req.session || !req.session.userId) {
        return res.redirect('/');
    }
    res.sendFile(path.join(__dirname, 'public', 'broadcast.html'));
});

// Dashboard is public for viewers (no login required)
app.get('/dashboard.html', (req, res) => {
    // Create viewer session if needed (using cryptographically secure random)
    if (!req.session.viewerToken && !req.session.userId) {
        req.session.viewerToken = `viewer_${Date.now()}_${crypto.randomBytes(16).toString('hex')}`;
        req.session.viewerCreatedAt = Date.now();
    }
    res.sendFile(path.join(__dirname, 'public', 'dashboard.html'));
});

// Serve static files (must come after protected routes)
app.use(express.static(path.join(__dirname, 'public')));

// Fallback to index
app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Start server on all interfaces
server.listen(PORT, HOST, async () => {
    console.log(`🍼 CCTV Baby Monitor running at http://localhost:${PORT}`);
    console.log(`🌐 Network access: http://<your-ip>:${PORT}`);
    console.log(`📹 Login with configured ADMIN_USERNAME and password`);
    console.log(`\n💡 To find your IP, run: ipconfig`);

});

// Graceful shutdown
process.on('SIGINT', () => {
    console.log('\n\n🛑 Shutting down...');
    process.exit(0);
});
