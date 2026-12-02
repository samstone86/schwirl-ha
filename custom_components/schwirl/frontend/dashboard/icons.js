/**
 * Inline Material Symbols Rounded SVG icon renderer with Home Assistant `mdi:*` alias mapping.
 * Zero external icon fonts or CDNs so offline LAN panels render crisply.
 */

const ICON_PATHS = {
  lightbulb:
    "M9 21c0 .55.45 1 1 1h4c.55 0 1-.45 1-1v-1H9v1zm3-19C8.14 2 5 5.14 5 9c0 2.38 1.19 4.47 3 5.74V17c0 .55.45 1 1 1h6c.55 0 1-.45 1-1v-2.26c1.81-1.27 3-3.36 3-5.74 0-3.86-3.14-7-7-7z",
  thermostat:
    "M15 13V5c0-1.66-1.34-3-3-3S9 3.34 9 5v8c-1.21.91-2 2.37-2 4 0 2.76 2.24 5 5 5s5-2.24 5-5c0-1.63-.79-3.09-2-4zm-4-8c0-.55.45-1 1-1s1 .45 1 1h-1v1h1v2h-1v1h1v2h-2V5z",
  power:
    "M13 3h-2v10h2V3zm4.83 2.17l-1.42 1.42C17.99 7.86 19 9.81 19 12c0 3.87-3.13 7-7 7s-7-3.13-7-7c0-2.19 1.01-4.14 2.58-5.42L6.17 5.17C4.23 6.82 3 9.26 3 12c0 4.97 4.03 9 9 9s9-4.03 9-9c0-2.74-1.23-5.18-3.17-6.83z",
  auto_awesome:
    "M19 9l1.25-2.75L23 5l-2.75-1.25L19 1l-1.25 2.75L15 5l2.75 1.25L19 9zm-7.5.5L9 4 6.5 9.5 1 12l5.5 2.5L9 20l2.5-5.5L17 12l-5.5-2.5zM19 15l-1.25 2.75L15 19l2.75 1.25L19 23l1.25-2.75L23 19l-2.75-1.25L19 15z",
  speaker:
    "M17 2H7c-1.1 0-2 .9-2 2v16c0 1.1.9 1.99 2 1.99L17 22c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-5 2c1.1 0 2 .9 2 2s-.9 2-2 2-2-.9-2-2 .9-2 2-2zm0 16c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z",
  videocam:
    "M17 10.5V7c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h12c.55 0 1-.45 1-1v-3.5l4 4v-11l-4 4z",
  wb_sunny:
    "M6.76 4.84l-1.8-1.79-1.41 1.41 1.79 1.79 1.42-1.41zM4 10.5H1v2h3v-2zm9-9.95h-2V3.5h2V.55zm7.45 3.91l-1.41-1.41-1.79 1.79 1.41 1.41 1.79-1.79zm-3.21 13.7l1.79 1.8 1.41-1.41-1.8-1.79-1.4 1.4zM20 10.5v2h3v-2h-3zm-8-5c-3.31 0-6 2.69-6 6s2.69 6 6 6 6-2.69 6-6-2.69-6-6-6zm-1 16.95h2V19.5h-2v2.95zm-7.45-3.91l1.41 1.41 1.79-1.8-1.41-1.41-1.79 1.8z",
  partly_cloudy_day:
    "M19.35 10.04C18.67 6.59 15.64 4 12 4c-1.48 0-2.85.43-4.01 1.17l1.46 1.46C10.21 6.23 11.08 6 12 6c3.04 0 5.5 2.46 5.5 5.5v.5H19c1.66 0 3 1.34 3 3 0 1.13-.64 2.11-1.56 2.62l1.45 1.45C23.16 18.16 24 16.68 24 15c0-2.64-2.05-4.78-4.65-4.96zM3 5.27l2.75 2.74C2.56 8.15 0 10.77 0 14c0 3.31 2.69 6 6 6h11.73l2 2 1.27-1.27L4.27 4 3 5.27zM7.73 10l8 8H6c-2.21 0-4-1.79-4-4s1.79-4 4-4h1.73z",
  rainy:
    "M19.35 10.04C18.67 6.59 15.64 4 12 4 9.11 4 6.6 5.64 5.35 8.04 2.34 8.36 0 10.91 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96zM8 22l1.5-3h2L10 22H8zm5 0l1.5-3h2L15 22h-2z",
  cloudy:
    "M19.35 10.04C18.67 6.59 15.64 4 12 4 9.11 4 6.6 5.64 5.35 8.04 2.34 8.36 0 10.91 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96z",
  ac_unit:
    "M22 11h-4.17l3.24-3.24-1.41-1.42L15 11h-2V9l4.66-4.66-1.42-1.41L13 6.17V2h-2v4.17L7.76 2.93 6.34 4.34 11 9v2H9L4.34 6.34 2.93 7.76 6.17 11H2v2h4.17l-3.24 3.24 1.41 1.42L9 13h2v2l-4.66 4.66 1.42 1.41L11 17.83V22h2v-4.17l3.24 3.24 1.42-1.41L13 15v-2h2l4.66 4.66 1.41-1.42L17.83 13H22v-2z",
  thunderstorm:
    "M19.35 10.04C18.67 6.59 15.64 4 12 4 9.11 4 6.6 5.64 5.35 8.04 2.34 8.36 0 10.91 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96zM13 18l-2 4v-3H9l2.5-4.5V17H13v1z",
  nights_stay:
    "M12.34 2.02C6.59 1.82 2 6.42 2 12c0 5.52 4.48 10 10 10 3.71 0 6.93-2.02 8.66-5.02-7.51-.25-12.09-8.43-8.32-14.96z",
  calendar_month:
    "M19 4h-1V2h-2v2H8V2H6v2H5c-1.11 0-1.99.9-1.99 2L3 20c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 16H5V10h14v10zM9 14H7v-2h2v2zm4 0h-2v-2h2v2zm4 0h-2v-2h2v2zm-8 4H7v-2h2v2zm4 0h-2v-2h2v2zm4 0h-2v-2h2v2z",
  delete:
    "M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z",
  recycling:
    "M5.77 7.15L7.2 4.78l1.03-1.71c.39-.65 1.33-.65 1.72 0l1.48 2.46-1.23 2.04-4.43-.42zm14.96 4.76l-2.19-3.64-2.58 1.54 2.08 3.46c.38.63-.07 1.44-.81 1.44H15v-2l-3.5 3.5L15 19.75v-2h3.48c1.53 0 2.49-1.65 1.73-2.98l.52-.86zM8.5 14.5H5.82c-.74 0-1.19-.81-.81-1.44l1.16-1.94 1.72 1.03L8.8 8.3l-4.59-.28 1.72 1.03-2.61 4.34c-.77 1.28.15 2.91 1.65 2.91H8.5v-1.8zm7.28-9.73l-1.94-3.22c-.75-1.25-2.55-1.25-3.3 0l-.55.91 2.38 3.95-1.72 1.03 4.59.28.91-4.51-1.72 1.03 1.35.53z",
  compost:
    "M17 8C8 10 5.9 16.17 3.82 21.34L5.71 22l1-2.3A4.49 4.49 0 0 0 8 20C19 20 22 3 22 3c-1 2-8 2.25-13 3.25S2 11.5 2 13.5s1.75 3.75 1.75 3.75C7 8 17 8 17 8z",
  call:
    "M20.01 15.38c-1.23 0-2.42-.2-3.53-.56-.35-.12-.74-.03-1.01.24l-1.57 1.97c-2.83-1.35-5.48-3.9-6.89-6.83l1.95-1.66c.27-.28.35-.67.24-1.02-.37-1.11-.56-2.3-.56-3.53 0-.54-.45-.99-.99-.99H4.19C3.65 3 3 3.24 3 3.99 3 13.28 10.73 21 20.01 21c.71 0 .99-.63.99-1.18v-3.45c0-.54-.45-.99-.99-.99z",
  campaign:
    "M18 11v2h4v-2h-4zm-2 6.61c.96.71 2.21 1.65 3.2 2.39.4-.53.8-1.07 1.2-1.6-.99-.74-2.24-1.68-3.2-2.4-.4.54-.8 1.08-1.2 1.61zM20.4 5.6c-.4-.53-.8-1.07-1.2-1.6-.99.74-2.24 1.68-3.2 2.4.4.53.8 1.07 1.2 1.6.96-.72 2.21-1.65 3.2-2.4zM4 9c-1.1 0-2 .9-2 2v2c0 1.1.9 2 2 2h1v4h2v-4h1l5 3V6L8 9H4zm11.5 3c0-1.33-.58-2.53-1.5-3.35v6.69c.92-.81 1.5-2.01 1.5-3.34z",
  notifications_off:
    "M20 18.69L7.84 6.14 5.27 3.49 4 4.76l2.8 2.8v.01c-.52.99-.8 2.16-.8 3.42v5l-2 2v1h13.73l2 2L21 19.72l-1-1.03zM12 22c1.11 0 2-.89 2-2h-4c0 1.11.89 2 2 2zm6-7.32V11c0-3.08-1.64-5.64-4.5-6.32V4c0-.83-.67-1.5-1.5-1.5s-1.5.67-1.5 1.5v.68c-.15.03-.29.08-.42.12-.1.03-.2.07-.3.11h-.01c-.01 0-.01 0-.02.01-.23.09-.46.2-.68.31 0 0-.01 0-.01.01L18 14.68z",
  home:
    "M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z",
  settings:
    "M19.14 12.94c.04-.31.06-.63.06-.94s-.02-.63-.06-.94l2.03-1.58c.18-.14.23-.41.12-.61l-1.92-3.32c-.12-.22-.37-.29-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54c-.04-.24-.24-.41-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.04.31-.06.63-.06.94s.02.63.06.94l-2.03 1.58c-.18.14-.23.41-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z",
  lock:
    "M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm-6 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm3.1-9H8.9V6c0-1.71 1.39-3.1 3.1-3.1s3.1 1.39 3.1 3.1v2z",
  lock_open:
    "M12 17c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm6-9h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6h1.9c0-1.71 1.39-3.1 3.1-3.1 1.71 0 3.1 1.39 3.1 3.1v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2z",
  close:
    "M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z",
  play_arrow:
    "M8 5v14l11-7z",
  pause:
    "M6 19h4V5H6v14zm8-14v14h4V5h-4z",
  skip_next:
    "M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z",
  skip_previous:
    "M6 6h2v12H6zm3.5 6l8.5 6V6z",
  volume_up:
    "M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z",
  volume_off:
    "M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z",
  queue_music:
    "M15 6H3v2h12V6zm0 4H3v2h12v-2zM3 16h8v-2H3v2zM17 6v8.18c-.31-.11-.65-.18-1-.18-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3V8h3V6h-5z",
  library_music:
    "M20 2H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-2 5h-3v5.5c0 1.38-1.12 2.5-2.5 2.5S10 13.88 10 12.5s1.12-2.5 2.5-2.5c.57 0 1.08.19 1.5.51V5h4v2zM4 6H2v14c0 1.1.9 2 2 2h14v-2H4V6z",
  search:
    "M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z",
  speakers:
    "M16 1H8C6.34 1 5 2.34 5 4v16c0 1.66 1.34 3 3 3h8c1.66 0 3-1.34 3-3V4c0-1.66-1.34-3-3-3zm-2 20h-4v-1h4v1zm3.25-3H6.75V4h10.5v14zM12 7c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z",
  add:
    "M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z",
  remove:
    "M19 13H5v-2h14v2z",
  refresh:
    "M17.65 6.35A7.958 7.958 0 0 0 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0 1 12 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z",
  fullscreen:
    "M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z",
  warning:
    "M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z",
  check:
    "M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z",
  chevron_left:
    "M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z",
  chevron_right:
    "M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z",
  doorbell:
    "M12 22c1.1 0 2-.9 2-2h-4c0 1.1.9 2 2 2zm6-6v-5c0-3.07-1.64-5.64-4.5-6.32V4c0-.83-.67-1.5-1.5-1.5s-1.5.67-1.5 1.5v.68C7.63 5.36 6 7.92 6 11v5l-2 2v1h16v-1l-2-2z",
  bird:
    "M21.5 6.5c-1.1-.4-2.3-.3-3.3.2-.8-1.4-2.3-2.2-4-2.2-2.6 0-4.7 2.1-4.7 4.7 0 .4.1.8.2 1.2C7.2 11 4.9 12.7 3 15.2c1.7.4 3.5.3 5.1-.4-.9 1.6-2.5 2.8-4.4 3.2 2.4 1.2 5.3 1.4 7.9.3 3.7-1.5 6.3-5.1 6.5-9.2.9-.5 1.8-1.3 2.4-2.6zM14.5 9a1 1 0 1 1 0-2 1 1 0 0 1 0 2z",
  circle:
    "M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2z",
};

const ICON_ALIASES = {
  // Light
  "mdi:lightbulb": "lightbulb",
  "mdi:lightbulb-on": "lightbulb",
  "mdi:lightbulb-outline": "lightbulb",
  "mdi:ceiling-light": "lightbulb",
  "mdi:lamp": "lightbulb",
  "mdi:floor-lamp": "lightbulb",
  light: "lightbulb",
  // Climate
  "mdi:thermostat": "thermostat",
  "mdi:thermometer": "thermostat",
  "mdi:hvac": "thermostat",
  climate: "thermostat",
  // Switch / Power
  "mdi:power": "power",
  "mdi:power-plug": "power",
  "mdi:power-socket-de": "power",
  "mdi:electric-switch": "power",
  "mdi:toggle-switch": "power",
  outlet: "power",
  switch: "power",
  // Scene
  "mdi:palette": "auto_awesome",
  "mdi:auto-fix": "auto_awesome",
  "mdi:sparkles": "auto_awesome",
  "mdi:creation": "auto_awesome",
  scene: "auto_awesome",
  // Media
  "mdi:speaker": "speaker",
  "mdi:cast": "speaker",
  "mdi:music": "speaker",
  "mdi:television": "speaker",
  media: "speaker",
  // Camera
  "mdi:cctv": "videocam",
  "mdi:video": "videocam",
  "mdi:camera": "videocam",
  camera: "videocam",
  // Weather
  "mdi:weather-sunny": "wb_sunny",
  sunny: "wb_sunny",
  "mdi:weather-partly-cloudy": "partly_cloudy_day",
  partlycloudy: "partly_cloudy_day",
  "mdi:weather-rainy": "rainy",
  "mdi:weather-pouring": "rainy",
  pouring: "rainy",
  "mdi:weather-cloudy": "cloudy",
  fog: "cloudy",
  windy: "cloudy",
  "mdi:snowflake": "ac_unit",
  "mdi:weather-snowy": "ac_unit",
  snowy: "ac_unit",
  "mdi:weather-lightning": "thunderstorm",
  "mdi:weather-lightning-rainy": "thunderstorm",
  lightning: "thunderstorm",
  "mdi:weather-night": "nights_stay",
  "clear-night": "nights_stay",
  // Calendar & Waste
  "mdi:calendar": "calendar_month",
  "mdi:calendar-month": "calendar_month",
  calendar: "calendar_month",
  event: "calendar_month",
  "mdi:trash-can": "delete",
  "mdi:trash-can-outline": "delete",
  "mdi:delete": "delete",
  trash: "delete",
  "mdi:recycle": "recycling",
  "mdi:recycle-variant": "recycling",
  "mdi:compost": "compost",
  "mdi:leaf": "compost",
  // Intercom / Alerts
  "mdi:phone": "call",
  "mdi:bullhorn": "campaign",
  "mdi:bell-off": "notifications_off",
  do_not_disturb_on: "notifications_off",
  "mdi:minus-circle": "notifications_off",
  "mdi:doorbell": "doorbell",
  "mdi:bell": "doorbell",
  // Navigation & Actions
  "mdi:home": "home",
  kitchen: "home",
  bed: "nights_stay",
  "mdi:cog": "settings",
  "mdi:lock": "lock",
  "mdi:lock-open": "lock_open",
  "mdi:close": "close",
  "mdi:play": "play_arrow",
  "mdi:pause": "pause",
  "mdi:skip-next": "skip_next",
  "mdi:skip-previous": "skip_previous",
  "mdi:volume-high": "volume_up",
  "mdi:volume-off": "volume_off",
  "mdi:playlist-music": "queue_music",
  "mdi:music-box-multiple": "library_music",
  "mdi:magnify": "search",
  "mdi:speaker-multiple": "speakers",
  "mdi:plus": "add",
  "mdi:minus": "remove",
  "mdi:refresh": "refresh",
  "mdi:fullscreen": "fullscreen",
  "mdi:alert": "warning",
  "mdi:check": "check",
  "mdi:chevron-left": "chevron_left",
  "mdi:chevron-right": "chevron_right",
  "mdi:bird": "bird",
};

function sanitizeAttr(value) {
  return String(value ?? "").replace(/[^a-zA-Z0-9_\-\s]/g, "").trim();
}

/**
 * Resolve a raw icon name or `mdi:*` identifier to a canonical icon key.
 * @param {string|null|undefined} name
 * @returns {string}
 */
export function resolveIconName(name) {
  if (typeof name !== "string" || !name.trim()) {
    return "home";
  }
  const normalized = name.trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(ICON_PATHS, normalized)) {
    return normalized;
  }
  if (Object.prototype.hasOwnProperty.call(ICON_ALIASES, normalized)) {
    return ICON_ALIASES[normalized];
  }
  if (normalized.startsWith("mdi:")) {
    const stripped = normalized.slice(4).replace(/-/g, "_");
    if (Object.prototype.hasOwnProperty.call(ICON_PATHS, stripped)) {
      return stripped;
    }
    if (Object.prototype.hasOwnProperty.call(ICON_ALIASES, stripped)) {
      return ICON_ALIASES[stripped];
    }
  }
  return "circle";
}

/**
 * Render an inline Material Symbols Rounded `<svg>` icon.
 * @param {string|null|undefined} name
 * @param {string} [className]
 * @returns {string}
 */
export function renderIcon(name, className = "schwirl-icon") {
  const canonical = resolveIconName(name);
  const pathData = ICON_PATHS[canonical] || ICON_PATHS.circle;
  const safeClass = sanitizeAttr(className) || "schwirl-icon";
  return `<svg class="${safeClass}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${pathData}"></path></svg>`;
}
