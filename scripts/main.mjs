// The player client only needs Foundry's built-in PlaylistSound.
Hooks.once("ready", () => {
  if (!game.user.isGM) return;
  let opening;
  const launch = () => {
    opening ??= import("./player.mjs");
    opening.then(m => m.openPlayer()).catch(e => {
      opening = null;
      ui.notifications.error("Music Atlas · " + e.message);
    });
  };
  function mount(app, root) {
    if (!game.user.isGM || !root) return;
    const header = root.querySelector(".directory-header");
    const actions = header?.querySelector(".header-actions, .action-buttons")
      ?? header?.querySelector(".header-search") ?? root.querySelector(".header-actions") ?? header;
    if (root.querySelector(".music-atlas-launch")) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "music-atlas-launch icon";
    button.dataset.tooltip = "Music Atlas";
    button.setAttribute("aria-label", "Music Atlas");
    button.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
      stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M3 16v-4a9 9 0 0 1 18 0v4M3 14h4v7H5a2 2 0 0 1-2-2zM21 14h-4v7h2a2 2 0 0 0 2-2z"/>
      <path d="M10 13v3m4-5v7"/>
    </svg>`;
    button.addEventListener("click", launch);
    if (actions) actions.append(button);
    else (root.querySelector(".window-content") ?? root).prepend(button);
  }
  Hooks.on("renderPlaylistDirectory", mount);
  if (ui.playlists?.rendered) mount(ui.playlists, ui.playlists.element);
});
