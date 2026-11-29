"""Authenticated Home Assistant HTTP API serving Schwirl wall-panel configurations."""

from __future__ import annotations

from aiohttp import web
from homeassistant.components.http import HomeAssistantView

from .const import API_CONFIG_PATH
from .storage import SchwirlConfigStore


class SchwirlConfigView(HomeAssistantView):
    """Serve the active Schwirl configuration at `/api/schwirl/config` with Bearer auth."""

    url = API_CONFIG_PATH
    name = "api:schwirl:config"
    requires_auth = True

    def __init__(self, store: SchwirlConfigStore) -> None:
        self._store = store

    async def get(self, request: web.Request) -> web.Response:
        """Return canonical Schwirl JSON config with strong ETag caching support."""
        current_etag = self._store.etag
        client_etag = request.headers.get("If-None-Match")
        if client_etag and client_etag.strip() == current_etag:
            return web.Response(
                status=304,
                headers={
                    "ETag": current_etag,
                    "Cache-Control": "no-cache",
                },
            )

        body = self._store.serialize_json()
        return web.Response(
            status=200,
            text=body,
            content_type="application/json",
            headers={
                "ETag": current_etag,
                "Cache-Control": "no-cache",
            },
        )
