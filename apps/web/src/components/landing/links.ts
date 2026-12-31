export const CURSEFORGE = "https://www.curseforge.com/wow/addons";
export const WAGO = "https://addons.wago.io/addons";
export const GITHUB = "https://github.com/rusty-key/spoken-wow";
export const RELEASES = `${GITHUB}/releases`;
export const MANAGER_URL = `${RELEASES}/tag/manager-latest`;

/** The GitHub releases of one release tag prefix. */
export const githubReleases = (release: string) => `${RELEASES}?q=${encodeURIComponent(release)}`;

const MANAGER_FILES = `${RELEASES}/download/manager-latest/Spoken-Manager`;
export const MANAGER_DOWNLOADS = {
  windows: `${MANAGER_FILES}-Setup.exe`,
  mac: `${MANAGER_FILES}-mac-arm64.dmg`,
  macIntel: `${MANAGER_FILES}-mac-x64.dmg`,
  linux: `${MANAGER_FILES}-linux.AppImage`,
  linuxDeb: `${MANAGER_FILES}-linux.deb`,
  linuxRpm: `${MANAGER_FILES}-linux.rpm`,
};
