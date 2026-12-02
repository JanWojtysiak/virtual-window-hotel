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


def _run_server(host: str, port: int):
    with serve(handler, host, port) as server:
        server.serve_forever()


def start_ws_server(host: str = "localhost", port: int = 8765):
    threading.Thread(target=_run_server, args=(host, port), daemon=True).start()


def send_to_browser(data: dict):
    msg = json.dumps(data)
    for ws in list(clients):
        try:
            ws.send(msg)
        except Exception:
            clients.discard(ws)
