import { io } from 'socket.io-client';
import { getServerBaseUrl, getToken } from './api';

let socketInstance = null;

export function connectSocket() {
  const token = getToken();
  if (!token) return null;

  if (socketInstance) {
    socketInstance.auth = { token };
    if (!socketInstance.connected) socketInstance.connect();
    return socketInstance;
  }

  const base = getServerBaseUrl();
  socketInstance = io(base || window.location.origin, {
    auth: { token },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 600,
    reconnectionDelayMax: 4000,
  });

  return socketInstance;
}

export function getSocket() {
  return socketInstance;
}

export function disconnectSocket() {
  if (socketInstance) {
    socketInstance.disconnect();
    socketInstance = null;
  }
}
