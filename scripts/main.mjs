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
    if (!root || root.querySelector(".music-atlas-launch")) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "music-atlas-launch";
    button.textContent = "♫  Music Atlas";
    button.addEventListener("click", launch);
    const header = root.querySelector(".directory-header, .header-actions");
    if (header) header.append(button);
    else (root.querySelector(".window-content") ?? root).prepend(button);
  }
  Hooks.on("renderPlaylistDirectory", mount);
  if (ui.playlists?.rendered) mount(ui.playlists, ui.playlists.element);
});
