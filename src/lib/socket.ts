import { io, type Socket } from 'socket.io-client';
import type { QueryClient } from '@tanstack/react-query';
import { useAppStore } from '../store/authStore';

let socketInstance: Socket | null = null;

export function connectRealtimeSocket(token: string, queryClient: QueryClient): void {
  if (socketInstance) {
    socketInstance.disconnect();
    socketInstance = null;
  }

  const socket = io({
    auth: { token },
    reconnection: true,
    reconnectionDelay: 1500,
    reconnectionAttempts: Infinity,
  });

  socket.on('connect', () => {
    useAppStore.getState().setWsConnected(true);
  });

  socket.on('disconnect', () => {
    useAppStore.getState().setWsConnected(false);
  });

  socket.on('metrics:device', () => {
    void queryClient.invalidateQueries({ queryKey: ['overview'] });
    void queryClient.invalidateQueries({ queryKey: ['devices'] });
    void queryClient.invalidateQueries({ queryKey: ['device-detail'] });
    void queryClient.invalidateQueries({ queryKey: ['topology'] });
    void queryClient.invalidateQueries({ queryKey: ['pppoe'] });
  });

  socket.on('alert:triggered', () => {
    void queryClient.invalidateQueries({ queryKey: ['alerts'] });
    void queryClient.invalidateQueries({ queryKey: ['overview'] });
  });

  socket.on('alert:resolved', () => {
    void queryClient.invalidateQueries({ queryKey: ['alerts'] });
    void queryClient.invalidateQueries({ queryKey: ['overview'] });
  });

  socket.on('latency:update', () => {
    void queryClient.invalidateQueries({ queryKey: ['latency-targets'] });
  });

  socket.on('billing:updated', () => {
    void queryClient.invalidateQueries({ queryKey: ['billing-dashboard'] });
    void queryClient.invalidateQueries({ queryKey: ['billing-customers'] });
    void queryClient.invalidateQueries({ queryKey: ['billing-customer-detail'] });
    void queryClient.invalidateQueries({ queryKey: ['billing-invoices'] });
    void queryClient.invalidateQueries({ queryKey: ['billing-payments'] });
    void queryClient.invalidateQueries({ queryKey: ['billing-isolir-logs'] });
    void queryClient.invalidateQueries({ queryKey: ['billing-reports'] });
  });

  socket.on('whatsapp:queue_updated', () => {
    void queryClient.invalidateQueries({ queryKey: ['billing-wa-messages'] });
    void queryClient.invalidateQueries({ queryKey: ['billing-dashboard'] });
  });

  socketInstance = socket;
}

export function disconnectRealtimeSocket(): void {
  if (socketInstance) {
    socketInstance.disconnect();
    socketInstance = null;
  }
  useAppStore.getState().setWsConnected(false);
}
