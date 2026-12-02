"""UI Config Flow and Options Flow for the Schwirl Home Assistant integration."""

from __future__ import annotations

from typing import Any

import voluptuous as vol
from homeassistant.config_entries import ConfigEntry, ConfigFlow, ConfigFlowResult, OptionsFlow
from homeassistant.core import callback

from .const import (
    CONF_OFFLINE_TIMEOUT_SECONDS,
    CONF_SHOW_DASHBOARD_PANEL,
    CONF_SHOW_SIDEBAR_PANEL,
    DEFAULT_OFFLINE_TIMEOUT_SECONDS,
    DEFAULT_SHOW_DASHBOARD_PANEL,
    DEFAULT_SHOW_SIDEBAR_PANEL,
    DOMAIN,
    MAX_OFFLINE_TIMEOUT_SECONDS,
    MIN_OFFLINE_TIMEOUT_SECONDS,
    NAME,
)


class SchwirlConfigFlow(ConfigFlow, domain=DOMAIN):
    """Single-instance UI setup flow for Schwirl."""

    VERSION = 1

    async def async_step_user(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> ConfigFlowResult:
        """Handle the initial setup dialog from Settings -> Devices & Services."""
        await self.async_set_unique_id(DOMAIN)
        self._abort_if_unique_id_configured()

        if user_input is not None:
            return self.async_create_entry(
                title=NAME,
                data={},
                options={
                    CONF_SHOW_SIDEBAR_PANEL: user_input.get(
                        CONF_SHOW_SIDEBAR_PANEL, DEFAULT_SHOW_SIDEBAR_PANEL
                    ),
                    CONF_SHOW_DASHBOARD_PANEL: user_input.get(
                        CONF_SHOW_DASHBOARD_PANEL, DEFAULT_SHOW_DASHBOARD_PANEL
                    ),
                    CONF_OFFLINE_TIMEOUT_SECONDS: user_input.get(
                        CONF_OFFLINE_TIMEOUT_SECONDS, DEFAULT_OFFLINE_TIMEOUT_SECONDS
                    ),
                },
            )

        schema = vol.Schema(
            {
                vol.Optional(
                    CONF_SHOW_SIDEBAR_PANEL,
                    default=DEFAULT_SHOW_SIDEBAR_PANEL,
                ): bool,
                vol.Optional(
                    CONF_SHOW_DASHBOARD_PANEL,
                    default=DEFAULT_SHOW_DASHBOARD_PANEL,
                ): bool,
                vol.Optional(
                    CONF_OFFLINE_TIMEOUT_SECONDS,
                    default=DEFAULT_OFFLINE_TIMEOUT_SECONDS,
                ): vol.All(
                    vol.Coerce(int),
                    vol.Range(min=MIN_OFFLINE_TIMEOUT_SECONDS, max=MAX_OFFLINE_TIMEOUT_SECONDS),
                ),
            }
        )
        return self.async_show_form(step_id="user", data_schema=schema)

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> OptionsFlow:
        """Return the options flow handler."""
        return SchwirlOptionsFlow(config_entry)


class SchwirlOptionsFlow(OptionsFlow):
    """Runtime options flow for Schwirl sidebar visibility and presence watchdog."""

    def __init__(self, config_entry: ConfigEntry) -> None:
        self._config_entry = config_entry

    async def async_step_init(
        self,
        user_input: dict[str, Any] | None = None,
    ) -> ConfigFlowResult:
        """Manage Schwirl integration options."""
        if user_input is not None:
            return self.async_create_entry(title="", data=user_input)

        current_sidebar = self._config_entry.options.get(
            CONF_SHOW_SIDEBAR_PANEL, DEFAULT_SHOW_SIDEBAR_PANEL
        )
        current_dashboard = self._config_entry.options.get(
            CONF_SHOW_DASHBOARD_PANEL, DEFAULT_SHOW_DASHBOARD_PANEL
        )
        current_timeout = self._config_entry.options.get(
            CONF_OFFLINE_TIMEOUT_SECONDS, DEFAULT_OFFLINE_TIMEOUT_SECONDS
        )
        schema = vol.Schema(
            {
                vol.Optional(CONF_SHOW_SIDEBAR_PANEL, default=current_sidebar): bool,
                vol.Optional(CONF_SHOW_DASHBOARD_PANEL, default=current_dashboard): bool,
                vol.Optional(CONF_OFFLINE_TIMEOUT_SECONDS, default=current_timeout): vol.All(
                    vol.Coerce(int),
                    vol.Range(min=MIN_OFFLINE_TIMEOUT_SECONDS, max=MAX_OFFLINE_TIMEOUT_SECONDS),
                ),
            }
        )
        return self.async_show_form(step_id="init", data_schema=schema)
