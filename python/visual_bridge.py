"""Local server-sent event bridge from the gesture engine to the browser."""

from __future__ import annotations

import json
import queue
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class VisualBridge:
    """Broadcast state updates to the locally served Three.js website."""

    def __init__(self, host: str = "127.0.0.1", port: int = 8765) -> None:
        self._subscribers: set[queue.Queue[str]] = set()
        self._lock = threading.Lock()
        self._latest_state = 0
        self._latest_hands: tuple[str, str] = ("none", "none")
        bridge = self

        class EventHandler(BaseHTTPRequestHandler):
            def do_GET(self) -> None:
                if self.path != "/events":
                    self.send_error(404)
                    return

                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.send_header("Cache-Control", "no-cache")
                self.send_header("Connection", "keep-alive")
                origin = self.headers.get("Origin", "")
                if origin.startswith(("http://localhost:", "http://127.0.0.1:")):
                    self.send_header("Access-Control-Allow-Origin", origin)
                self.end_headers()

                subscriber: queue.Queue[str] = queue.Queue(maxsize=16)
                with bridge._lock:
                    bridge._subscribers.add(subscriber)
                    subscriber.put_nowait(json.dumps({
                        "type": "state",
                        "value": bridge._latest_state,
                    }))
                    subscriber.put_nowait(json.dumps({
                        "type": "hands",
                        "left": bridge._latest_hands[0],
                        "right": bridge._latest_hands[1],
                    }))

                try:
                    while True:
                        try:
                            data = subscriber.get(timeout=15)
                            self.wfile.write(f"data: {data}\n\n".encode("utf-8"))
                        except queue.Empty:
                            self.wfile.write(b": keep-alive\n\n")
                        self.wfile.flush()
                except (BrokenPipeError, ConnectionResetError, OSError):
                    pass
                finally:
                    with bridge._lock:
                        bridge._subscribers.discard(subscriber)

            def log_message(self, format: str, *args: object) -> None:
                return

        self._server = ThreadingHTTPServer((host, port), EventHandler)
        self._server.daemon_threads = True
        self._thread = threading.Thread(
            target=self._server.serve_forever,
            name="morphora-visual-bridge",
            daemon=True,
        )

    def start(self) -> None:
        self._thread.start()
        print("Three.js gesture bridge listening at http://127.0.0.1:8765/events")

    def publish_state(self, state: int) -> None:
        data = json.dumps({"type": "state", "value": int(state)})
        with self._lock:
            self._latest_state = int(state)
            subscribers = tuple(self._subscribers)
        self._broadcast(data, subscribers)

    def publish_hands(self, left: str, right: str) -> None:
        hands = (str(left), str(right))
        with self._lock:
            if hands == self._latest_hands:
                return
            self._latest_hands = hands
            subscribers = tuple(self._subscribers)
        data = json.dumps({"type": "hands", "left": hands[0], "right": hands[1]})
        self._broadcast(data, subscribers)

    @staticmethod
    def _broadcast(data: str, subscribers: tuple[queue.Queue[str], ...]) -> None:
        for subscriber in subscribers:
            try:
                subscriber.put_nowait(data)
            except queue.Full:
                try:
                    subscriber.get_nowait()
                except queue.Empty:
                    pass
                subscriber.put_nowait(data)

    def close(self) -> None:
        self._server.shutdown()
        self._server.server_close()
        self._thread.join(timeout=2)
