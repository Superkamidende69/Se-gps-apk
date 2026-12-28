"""Run the Atlas UI and backend inside the Android application."""

import hashlib
import json
import math
import secrets
import threading
from contextlib import closing
from functools import partial
from http.cookies import CookieError, SimpleCookie
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

import server

SITE = Path(__file__).with_name("site")
DEVICE_CLUSTER = "On-device GPS"
GPS_EDITORS = {"trusted", "council", "leader", "admin"}
SOURCE_LOCK = threading.RLock()
START_LOCK = threading.Lock()
bridge = None


def device_map(user):
    with closing(server.access_connection()) as conn:
        entries = [
            dict(row) for row in conn.execute(
                """SELECT -id AS id, name, x, y, z, ore_type, description,
                          -1 AS cluster_id, location_type, created_at
                   FROM device_gps ORDER BY device_gps.id"""
            )
        ]
    clusters = [{
        "id": -1, "name": DEVICE_CLUSTER, "center_x": 0, "center_y": 0, "center_z": 0,
    }] if entries else []
    data = server.visible_map_data(entries, clusters, user)
    if data["entries"]:
        for axis in ("x", "y", "z"):
            data["clusters"][0][f"center_{axis}"] = sum(
                entry[axis] / len(data["entries"]) for entry in data["entries"]
            )
    return data


def gps_values(gps, incoming):
    name = str(gps["name"]).strip()
    if not name or len(name) > 128:
        raise ValueError("Enter a GPS name between 1 and 128 characters")
    coordinates = tuple(float(gps[axis]) for axis in ("x", "y", "z"))
    if not all(math.isfinite(value) for value in coordinates):
        raise ValueError("GPS coordinates must be finite numbers")
    kind = str(incoming.get("location_type") or "asteroid").strip().lower()
    if kind not in {"asteroid", "station", "planet", "base", "unknown", "other"}:
        raise ValueError("Choose a valid GPS type")
    description = str(incoming.get("description") or gps.get("description") or "").strip()
    if len(description.encode("utf-8")) > 65_535:
        raise ValueError("Description is too long")
    ore = "STATION" if kind == "station" else server.detected_ore(f"{name} {description}")
    return (name, *coordinates, ore, description, kind)


def set_device_visibility(conn, actor, gps_id, visibility):
    key, level = server.checked_visibility(actor, "gps", gps_id, visibility)
    server.write_visibility(conn, actor, "gps", key, level)


class AndroidHandler(server.Handler):
    def parse_request(self):
        if not super().parse_request():
            return False
        try:
            cookie = SimpleCookie(self.headers.get("Cookie", "")).get("atlas_app")
            host = f"127.0.0.1:{self.server.server_port}"
            if (cookie and self.headers.get("Host") == host
                    and secrets.compare_digest(cookie.value.encode(), self.server.app_cookie.encode())):
                return True
        except CookieError:
            pass
        self.close_connection = True
        self.send_error(403)
        return False

    def end_headers(self):
        if urlparse(getattr(self, "path", "")).path.startswith("/api/"):
            self.send_header("Cache-Control", "no-store")
        SimpleHTTPRequestHandler.end_headers(self)

    def map_data(self, user):
        with SOURCE_LOCK:
            local = server.ACTIVE_CONFIG is None
            data = device_map(user) if local else super().map_data(user)
            return {**data, "source": "device" if local else "mysql", "device_capable": True}

    def map_revision(self, user):
        with SOURCE_LOCK:
            if server.ACTIVE_CONFIG is not None:
                return super().map_revision(user)
            return hashlib.sha256(json.dumps(device_map(user), sort_keys=True).encode()).hexdigest()

    def add_gps(self, actor, incoming):
        with SOURCE_LOCK:
            local = server.ACTIVE_CONFIG is None
            if incoming.get("source") != ("device" if local else "mysql"):
                raise ValueError("The active data source changed. Reopen the GPS form.")
            if not local:
                return super().add_gps(actor, incoming)

            values = gps_values(server.parse_se_gps(incoming.get("gps")), incoming)
            with closing(server.access_connection()) as conn, conn:
                row = conn.execute(
                    """INSERT INTO device_gps
                       (name, x, y, z, ore_type, description, location_type, created_at)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                    (*values, server.now_text()),
                )
                gps_id = -row.lastrowid
                set_device_visibility(conn, actor, gps_id, incoming.get("visibility", "user"))
            return {"id": gps_id}

    def update_gps(self, actor, incoming):
        with SOURCE_LOCK:
            gps_id = int(incoming["id"])
            if server.ACTIVE_CONFIG is not None and gps_id > 0:
                return super().update_gps(actor, incoming)
            if server.ACTIVE_CONFIG is not None or gps_id >= 0:
                raise ValueError("The active data source changed. Reopen the GPS form.")
            if not any(entry["id"] == gps_id for entry in device_map(actor)["entries"]):
                raise PermissionError("This GPS entry is unavailable.")
            values = gps_values(incoming, incoming)
            with closing(server.access_connection()) as conn, conn:
                conn.execute(
                    """UPDATE device_gps SET name=?, x=?, y=?, z=?, ore_type=?,
                       description=?, location_type=? WHERE id=?""",
                    (*values, -gps_id),
                )
                if "visibility" in incoming:
                    set_device_visibility(conn, actor, gps_id, incoming["visibility"])

    def do_POST(self):
        if urlparse(self.path).path == "/api/connect":
            with SOURCE_LOCK:
                super().do_POST()
        elif urlparse(self.path).path == "/api/use-device":
            if not self.require_user({"leader", "admin"}):
                return
            with SOURCE_LOCK:
                server.ACTIVE_CONFIG = None
                server.ENTRY_COLUMNS = None
            self.send_json({"ok": True})
        else:
            super().do_POST()

    def do_DELETE(self):
        path = urlparse(self.path).path
        if not path.startswith("/api/device-gps/"):
            return super().do_DELETE()
        actor = self.require_user(GPS_EDITORS)
        if not actor:
            return
        with SOURCE_LOCK:
            if server.ACTIVE_CONFIG is not None:
                self.send_json({"error": "Switch to on-device GPS first."}, 409)
                return
            try:
                gps_id = int(path.rsplit("/", 1)[-1])
            except ValueError:
                self.send_json({"error": "Invalid GPS entry."}, 400)
                return
            if not any(entry["id"] == gps_id for entry in device_map(actor)["entries"]):
                self.send_json({"error": "This GPS entry is unavailable."}, 404)
                return
            with closing(server.access_connection()) as conn, conn:
                conn.execute("DELETE FROM device_gps WHERE id=?", (-gps_id,))
                for table in ("entity_visibility", "shared_notes"):
                    conn.execute(f"DELETE FROM {table} WHERE entity_type='gps' AND entity_key=?", (str(gps_id),))
            self.send_json({"ok": True})


def start(files_dir, port):
    global bridge
    with START_LOCK:
        if bridge is None:
            server.ACCESS_DB = Path(files_dir) / "atlas.sqlite3"
            with closing(server.access_connection()) as conn, conn:
                conn.execute(
                    """CREATE TABLE IF NOT EXISTS device_gps (
                           id INTEGER PRIMARY KEY AUTOINCREMENT,
                           name TEXT NOT NULL,
                           x REAL NOT NULL,
                           y REAL NOT NULL,
                           z REAL NOT NULL,
                           ore_type TEXT NOT NULL,
                           description TEXT NOT NULL,
                           location_type TEXT NOT NULL,
                           created_at TEXT NOT NULL
                       )"""
                )
            handler = partial(AndroidHandler, directory=str(SITE))
            try:
                bridge = ThreadingHTTPServer(("127.0.0.1", port), handler)
            except OSError:
                if not port:
                    raise
                bridge = ThreadingHTTPServer(("127.0.0.1", 0), handler)
            bridge.app_cookie = secrets.token_urlsafe(32)
            threading.Thread(target=bridge.serve_forever, name="atlas-http", daemon=True).start()
        return {"port": bridge.server_port, "cookie": bridge.app_cookie}
