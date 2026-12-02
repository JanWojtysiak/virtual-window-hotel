import json
import threading
from websockets.sync.server import serve

clients = set()


def handler(ws):
    """Wywołuje się automatycznie dla każdej nowej zakładki przeglądarki."""
    clients.add(ws)
    try:
        # Ta pętla nic nie robi, tylko trzyma połączenie otwarte
        # dopóki przeglądarka go nie zamknie
        for _ in ws:
            pass
    finally:
        clients.discard(ws)


def start_ws_server(host: str = "localhost", port: int = 8765):
    try:
        server = serve(handler, host, port)
    except OSError:
        raise SystemExit(
            f"Port {port} jest zajęty – czy head-tracking już działa w innym oknie?\n"
            f"Zamknij poprzednią instancję i uruchom ponownie."
        )
    threading.Thread(target=server.serve_forever, daemon=True).start()


def send_to_browser(data: dict):
    msg = json.dumps(data)
    for ws in list(clients):
        try:
            ws.send(msg)
        except Exception:
            clients.discard(ws)
