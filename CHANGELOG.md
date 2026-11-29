# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased]

## [0.2.0] - 2026-11-29

### Added
- Zero-config Music Assistant (`music_assistant`) config entry auto-discovery in `/api/schwirl/config` (with ETag tracking and non-mutating injection when a single active instance exists) and `music_assistant_entries` reporting in `schwirl/config/get`
- Strict schema validation, default config section, and sidebar admin editor UI for global `music_assistant` settings (`enabled`, `config_entry_id`, `default_enqueue`) as well as Media tile `music_assistant_enabled`, multi-room `group_members` (`media_player.*` autocomplete + missing-entity warnings), and up to 12 one-tap `quick_presets`

### Changed
- Lowered minimum Home Assistant version in `hacs.json` to `2024.7.0` for broad compatibility

## [0.1.0] - 2026-11-29

### Added
- Initial Schwirl Home Assistant Marketplace integration (`custom_components/schwirl`) with authenticated `/api/schwirl/config` endpoint, strict schema validator, `.storage/schwirl.config` persistence, visual admin sidebar configurator, live panel presence binary sensors, and Home Assistant services
