export type HeadMessage =
  | { detected: true; x: number; y: number; eyeDist?: number }
  | { detected: false };

export function createHeadTrackingSocket(
  onMessage: (msg: HeadMessage) => void,
  url = 'ws://localhost:8765',
) {
  let disposed = false;
  let ws: WebSocket | null = null;
  let reconnectTimer: number | null = null;

  const connect = (): void => {
    if (disposed) return;
    const socket = new WebSocket(url);
    ws = socket;

    socket.onmessage = (event) => {
      onMessage(JSON.parse(String(event.data)) as HeadMessage);
    };

    socket.onclose = () => {
      onMessage({ detected: false });
      if (!disposed) {
        reconnectTimer = window.setTimeout(connect, 2000);
      }
    };
  };

  connect();

  return {
    dispose() {
      disposed = true;
      if (reconnectTimer !== null) clearTimeout(reconnectTimer);
      ws?.close();
    },
  };
}
