<div align="center">

<img src="docs/icon.png" alt="Kura icon" width="96">

# Kura

**From download to CDJ, without rekordbox.**

Download tracks, find their BPM and key, sort them by energy and tags, and export folders to a USB drive for CDJs. Kura is a free desktop app for Windows and Linux.

[![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20Linux-black?style=for-the-badge)](#installation)
[![Version](https://img.shields.io/github/v/tag/manoelpiovesan/kura?style=for-the-badge&label=version)](https://github.com/manoelpiovesan/kura/tags)
[![License](https://img.shields.io/badge/License-AGPL--3.0-blue?style=for-the-badge)](LICENSE)
[![Electron](https://img.shields.io/badge/Electron-45-47848f?style=for-the-badge&logo=electron&logoColor=white)](https://www.electronjs.org)
[![React](https://img.shields.io/badge/React-19-61dafb?style=for-the-badge&logo=react&logoColor=black)](https://react.dev)
[![Ko-Fi](https://img.shields.io/badge/Support-Ko--Fi-ff5f5f?style=for-the-badge&logo=kofi&logoColor=white)](https://ko-fi.com/L3L61SRB88)

[Features](#features) •
[Installation](#installation) •
[USB export](#exporting-to-a-usb-drive) •
[Downloading](#downloading) •
[Keyboard shortcuts](#keyboard-shortcuts) •
[Development](#development)

</div>

![Kura playing a track, with folders, artwork, energy, tags, BPM and key](docs/interface.png)

## How it works

1. **Download.** Paste a YouTube or SoundCloud link, or pick from a SoundCloud user's likes.
2. **Prepare.** Kura estimates the BPM, beatgrid and key. You fix titles, rate the energy and add tags.
3. **Organize.** Sort tracks into folders. They are the real folders on your disk, not a separate library.
4. **Play.** Export the folders you want to a USB drive and plug it into the CDJ.

## Features

### USB drives for CDJs

Export folders with playlists, BPM, key, beatgrid, waveforms and artwork, in the format rekordbox uses. Energy and tags become playlists too. [More about exporting](#exporting-to-a-usb-drive).

![Choosing the drive and the folders to export](docs/export.png)

### BPM, beatgrid and key

Analyze a track, a list or a whole folder, right on your computer. Show keys in Camelot notation (`6A`) or by scale name (`G minor`). A zoomed view lets you fix the BPM, nudge the grid and set the first beat. [More about the analysis](#about-the-analysis).

### Downloads from YouTube and SoundCloud

Save tracks as MP3 from a link, or browse a user's public SoundCloud likes with artwork and duration. [More about downloading](#downloading).

### Track cleanup

Fix the title, artist and file name, and remove "free download" notices in one click.

### Energy, tags and filters

Rate tracks from 1 to 5 and tag many at once. Combine energy, tags and search to find the right one.

![The light theme, filtered by a tag](docs/filters.png)

### And also

- **Real folders:** create, rename and drag them from the sidebar. `Ctrl+Z` undoes the last move.
- **Waveform player:** click anywhere to jump there. A track keeps playing while you move it.
- **Changes made outside the app:** a track you moved or renamed is recognized by its content and keeps its notes.
- **Light and dark themes**, following the system.

> [!NOTE]
> The interface is available in Portuguese, English and Spanish (see [Settings](#settings)). The screenshots show it in Portuguese and use made-up tracks.

## Your files are safe

- **They stay where they are.** Kura reads your `Music` folder, or any folder you choose. Nothing is imported.
- **The audio is never modified.** Titles, energy, tags and analysis are stored apart from your music.
- **Nothing is overwritten.** If a file with the same name is already there, Kura stops and tells you.

## Installation

Download the latest version from [Releases](https://github.com/manoelpiovesan/kura/releases/latest):

| System | File |
|---|---|
| Debian, Ubuntu and derivatives | `kura-<version>-amd64.deb` |
| Windows, with installer | `kura-setup-<version>.exe` |
| Windows, portable | `kura-<version>-x64.zip`: unzip it and run `Kura.exe` |

On Linux, install the package from the folder where you saved it:

```bash
sudo apt install ./kura-*-amd64.deb
```

> [!NOTE]
> - The app is not signed, so Windows may show a "Windows protected your PC" screen. Click **More info**, then **Run anyway**.
> - The Windows version has not been tested on a real Windows machine yet.

To download music, you also need [yt-dlp and ffmpeg](#downloading).

## Exporting to a USB drive

Click **Exportar**, or right-click a folder, then choose the drive and the folders.

| In Kura | On the CDJ |
|---|---|
| Folders | Folders and playlists |
| Energy | Star rating, plus one playlist per level |
| Tags | Comment, plus one playlist per tag |
| BPM, beatgrid and key | The same, using the key notation selected in the list |

> [!WARNING]
> The files were checked against real rekordbox exports and with an independent parser, but **not yet on a real CDJ**. Test your drive on the player before a gig. The CDJ-3000 may lack some of its newer waveform styles.

**The drive**

- It must be FAT32. Kura never formats it.
- It mirrors the selected folders. Exporting again copies only what changed and removes tracks that left the selection. Your other files on the drive are not touched.
- A drive with a library made by rekordbox is refused, so nothing is lost. Use a separate one.
- Choosing a drive shows what is already on it, by folder. Eject it with the button next to its name.
- Cue points saved on the drive by the CDJ are kept, but the play history is not.
- Most of the export time is the copy itself, so a fast drive makes a big difference.

**The tracks**

| Format | CDJ |
|---|---|
| MP3, AAC, WAV and AIFF, up to 48 kHz | Most players |
| FLAC, ALAC, or above 48 kHz | CDJ-2000NXS2 or newer |
| OGG, Opus, WMA and 32-bit files | Left out of the export |

Audio is copied as is, with one exception: older CDJs reject WAV files with an "extensible" header, so Kura changes two header bytes in the copy. The sound is the same.

## About the analysis

Tempo and beatgrid are estimated by Kura's own code, and the key by [Essentia](https://github.com/MTG/essentia.js). Kura assumes a steady tempo, as in most electronic music.

**Check the results before you rely on them.** The first beat of the bar can be off, and key detection is the least reliable part. Tracks longer than 20 minutes are not analyzed.

Grids you fix by hand are kept when you analyze a list or selection again; only **Analisar de novo**, under the zoomed view, replaces them. When a new version of Kura improves the detection, older grids are redone as you play, analyze or export those tracks.

## Downloading

Kura uses [yt-dlp](https://github.com/yt-dlp/yt-dlp) and [ffmpeg](https://ffmpeg.org), which you install yourself:

```bash
# Linux
sudo apt install ffmpeg pipx
pipx install "yt-dlp[default]"

# Windows
winget install yt-dlp.yt-dlp
```

The `[default]` extra is needed for YouTube. Keep yt-dlp up to date (`pipx upgrade yt-dlp`), since sites change often.

- **Quality:** Kura takes the best audio available and saves it as a 320 kbps MP3 in the root folder. An MP3 source is kept as it is. Other sources are re-encoded, which does not improve their quality.
- **SoundCloud likes:** they come from the API that SoundCloud's own website uses, which is not official and may change without notice. Tracks that only offer a 30 second preview cannot be downloaded.

Download only what you have the right to.

## Settings

The gear button at the bottom of the sidebar opens the settings.

- **Language:** Portuguese, English or Spanish. Kura asks for it the first time it runs.
- **Theme:** light or dark. Until you choose one, Kura follows the system.
- **Delete saved data:** removes what Kura created: titles, artists, energy, tags, BPM, beatgrid and key, the caches, and your preferences. The language and the chosen music folder are kept, and Kura restarts. **Your music files are never touched**, and there is no undo.

## Playback formats

| Format | In the app |
|---|---|
| MP3, WAV, FLAC, AIFF, M4A (AAC), OGG, Opus | Plays |
| WMA, ALAC | Listed, but does not play |

Tracks longer than 40 minutes in formats other than MP3, WAV and AIFF play without a waveform.

## Keyboard shortcuts

| Key | What it does |
|---|---|
| `Space` | Play or pause |
| `Enter` | Play the selected track |
| `↑` / `↓` | Move the selection (hold `Shift` to select a range) |
| `←` / `→` | Seek 5 seconds (30 with `Shift`) |
| `1`–`5` | Set the energy |
| `0` | Clear the energy |
| `T` | Edit tags |
| `M` | Move to a folder |
| `Ctrl+Z` | Undo the last move |
| `Ctrl+A` | Select all |
| `Ctrl+F` | Search |
| `Ctrl+N` | New folder |

## Where your data lives

Titles, energy, tags, BPM, beatgrid and key are stored in a single `library.json` file:

| System | Folder |
|---|---|
| Linux | `~/.config/my-collection` |
| Windows | `%APPDATA%\my-collection` |

The folder uses the app's first name. **Back up `library.json`** if your notes matter to you.

## Development

You need [Node.js](https://nodejs.org) 22.12 or newer.

```bash
git clone https://github.com/manoelpiovesan/kura.git
cd kura
npm install
npm start
```

| Command | What it does |
|---|---|
| `npm start` | Builds the interface and opens the app |
| `npm run build` | Checks types and builds the interface |
| `npm test` | Runs the tests |
| `npm run dist:linux` | Creates the `.deb` package in `dist/` |
| `npm run dist:win` | Creates the Windows `.zip` |
| `npm run dist:win:installer` | Creates the Windows installer (run it on Windows) |

| Path | What it is |
|---|---|
| `src/main/` | The Electron main process. `library.js` has the folder rules, `download.js` the downloads, and `export.js` and `rekordbox/` the USB export. |
| `src/shared/` | Text in the three languages, used by both processes. Add new text to all of them. |
| `src/renderer/` | The interface, built with React, Tailwind CSS and [shadcn/ui](https://ui.shadcn.com), and the audio analysis. |
| `src/preload.cjs` | The bridge between the two. |
| `test/` | Tests, run with `node --test`. |

### Releases

1. Open a pull request from a feature branch into `development`. GitHub Actions runs the tests and attaches the Linux and Windows packages to the workflow run.
2. Bump `version` in `package.json` (`npm version <new> --no-git-tag-version`).
3. Merge `development` into `main`. The release workflow builds again, creates the `v<version>` tag and publishes a GitHub release with the packages. If the tag already exists, nothing is released.

## Contributing

Bug reports and ideas are welcome in [Issues](https://github.com/manoelpiovesan/kura/issues). If you try an exported drive on a CDJ, please tell us the model and what happened. Each feature is developed in its own branch, with commit messages in English.

## License and credits

Kura is free software under the [GNU Affero General Public License v3.0](LICENSE). You can use, study, change and share it. If you distribute a modified version, or let others use it over a network, you must publish your source code under the same license.

- The USB export is adapted from [DJSync](https://github.com/Pikkol0/djsync) by Pikkol0 (GPL-3.0), with help from the format research of [rekordcrate](https://github.com/Holzhaus/rekordcrate) and [Deep Symmetry](https://djl-analysis.deepsymmetry.org).
- Key detection uses [essentia.js](https://github.com/MTG/essentia.js) by the Music Technology Group, Universitat Pompeu Fabra (AGPL-3.0).

See [NOTICE.md](NOTICE.md) for details. rekordbox and CDJ are trademarks of AlphaTheta Corporation, which is not affiliated with Kura.

Copyright (c) 2026 Manoel Piovesan.

## Support the project

If you enjoy Kura and want to help it grow, you can support it on Ko-fi:

<a href="https://ko-fi.com/L3L61SRB88">
  <img src="https://ko-fi.com/img/githubbutton_sm.svg" alt="Support me on Ko-fi">
</a>
