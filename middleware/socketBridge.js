const { Server } = require('socket.io');
const { v4: uuidv4 } = require('uuid');

let io;
let localBackendSocket = null;
const requestQueue = [];
const pendingRequests = new Map();

// Configuration
const REQUEST_TIMEOUT = 30000; // 30 seconds timeout for requests
const MAX_QUEUE_SIZE = 100;

function initializeSocketBridge(httpServer, authToken) {
    io = new Server(httpServer, {
        cors: {
            origin: "*", // Allow local backend verification
            methods: ["GET", "POST"]
        }
    });

    // Authentication Middleware
    io.use((socket, next) => {
        const token = socket.handshake.auth.token;
        if (token === authToken) {
            next();
        } else {
            next(new Error("Unauthorized: Invalid Bridge Token"));
        }
    });

    io.on('connection', (socket) => {
        console.log(`✅ Local Backend connected: ${socket.id}`);

        // Register this socket as the active local backend
        localBackendSocket = socket;

        // Process any queued requests
        processQueue();

        socket.on('disconnect', () => {
            console.log(`❌ Local Backend disconnected: ${socket.id}`);
            if (localBackendSocket === socket) {
                localBackendSocket = null;
            }
        });

        // Handle responses from Local Backend
        socket.on('api-response', (data) => {
            // data: { requestId, status, data, headers, error }
            const { requestId, ...responseDetails } = data;

            if (pendingRequests.has(requestId)) {
                const { resolve, timer } = pendingRequests.get(requestId);
                clearTimeout(timer);
                pendingRequests.delete(requestId);
                resolve(responseDetails);
            }
        });
    });
}

function processQueue() {
    if (!localBackendSocket || requestQueue.length === 0) return;

    console.log(`🔄 Processing ${requestQueue.length} queued requests...`);

    while (requestQueue.length > 0 && localBackendSocket) {
        const request = requestQueue.shift();
        sendRequestToLocal(request.data, request.resolve, request.reject);
    }
}

function sendRequestToLocal(requestData, resolve, reject) {
    if (!localBackendSocket) {
        // Should not happen if called from processQueue correctly, 
        // but if connection drops mid-processing:
        requestQueue.unshift({ data: requestData, resolve, reject });
        return;
    }

    const requestId = uuidv4();

    // Set timeout for the request
    const timer = setTimeout(() => {
        if (pendingRequests.has(requestId)) {
            pendingRequests.delete(requestId);
            reject(new Error('TIMEOUT'));
        }
    }, REQUEST_TIMEOUT);

    pendingRequests.set(requestId, { resolve, reject, timer });

    localBackendSocket.emit('api-request', {
        requestId,
        ...requestData
    });
}

function handleApiRequest(requestData) {
    return new Promise((resolve, reject) => {
        if (localBackendSocket) {
            sendRequestToLocal(requestData, resolve, reject);
        } else {
            if (requestQueue.length >= MAX_QUEUE_SIZE) {
                reject(new Error('QUEUE_FULL'));
            } else {
                console.log('⚠️ Local Backend offline. Queuing request...');
                requestQueue.push({ data: requestData, resolve, reject });
            }
        }
    });
}

module.exports = { initializeSocketBridge, handleApiRequest };
