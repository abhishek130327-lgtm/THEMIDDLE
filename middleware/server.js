require('dotenv').config();
const express = require('express');
const http = require('http');
const cors = require('cors');
const { initializeSocketBridge, handleApiRequest } = require('./socketBridge');

const app = express();
const server = http.createServer(app);

// Configuration
const PORT = process.env.PORT || 3000;
const AUTH_TOKEN = process.env.BRIDGE_TOKEN || 'change_me_to_a_secure_token';

// Middleware
app.use(cors());
app.use(express.json());

// Logging Middleware
app.use((req, res, next) => {
    console.log(`[HTTP] ${req.method} ${req.url}`);
    next();
});

// Health Check
app.get('/health', (req, res) => {
    res.json({ status: 'ok', uptime: process.uptime() });
});

// API Route: Forward all other requests to the local backend via WebSocket
// previously we only forwarded paths beginning with `/api/*`.  the
// Flutter client currently calls endpoints such as `/analytics/user`, so
// the middleware returned 404.  changing to `*` means every request (except
// `/health`) will be proxied to the local service.  you can tighten this
// pattern later if you want to restrict which URLs are bridged.
app.all('*', async (req, res) => {
    // skip our own health check
    if (req.path === '/health') {
        return res.json({ status: 'ok', uptime: process.uptime() });
    }

    try {
        const response = await handleApiRequest({
            method: req.method,
            path: req.path, // e.g. /analytics/user or /events
            body: req.body,
            query: req.query,
            headers: req.headers
        });

        // Forward status and headers from the local backend response
        res.status(response.status || 200).set(response.headers || {}).send(response.data);
    } catch (error) {
        console.error('[Bridge Error]', error.message);
        if (error.message === 'QUEUE_FULL') {
            res.status(503).json({ error: 'Service Unavailable', message: 'Backend request queue is full.' });
        } else if (error.message === 'TIMEOUT') {
            res.status(504).json({ error: 'Gateway Timeout', message: 'Local backend did not respond in time.' });
        } else {
            res.status(500).json({ error: 'Internal Server Error', message: error.message });
        }
    }
});

// Initialize WebSocket Bridge
initializeSocketBridge(server, AUTH_TOKEN);

// Start Server
server.listen(PORT, () => {
    console.log(`🚀 Middleware Bridge running on port ${PORT}`);
    console.log(`🔑 Bridge Token: ${AUTH_TOKEN}`);
});
