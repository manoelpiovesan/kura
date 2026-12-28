<div align="center">

<img src="docs/icon.png" alt="Kura icon" width="96">

# Kura

**Organize the music you download, right where it already lives.**

Listen with a waveform, check BPM and key, rate the energy, tag your tracks and sort them into folders. Kura is a desktop app for Windows and Linux.

[![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20Linux-black?style=for-the-badge)](#installation)
[![Version](https://img.shields.io/github/v/tag/manoelpiovesan/kura?style=for-the-badge&label=version)](https://github.com/manoelpiovesan/kura/tags)
[![License](https://img.shields.io/badge/License-AGPL--3.0-blue?style=for-the-badge)](LICENSE)
[![Electron](https://img.shields.io/badge/Electron-45-47848f?style=for-the-badge&logo=electron&logoColor=white)](https://www.electronjs.org)
[![React](https://img.shields.io/badge/React-19-61dafb?style=for-the-badge&logo=react&logoColor=black)](https://react.dev)
[![Ko-Fi](https://img.shields.io/badge/Support-Ko--Fi-ff5f5f?style=for-the-badge&logo=kofi&logoColor=white)](https://ko-fi.com/L3L61SRB88)

[Features](#features) •
[Installation](#installation) •
[Keyboard shortcuts](#keyboard-shortcuts) •
[Development](#development)

</div>

![Kura playing a track, with the folder sidebar, the track list and the waveform](docs/interface.png)

## Why use it

A folder of downloads gets messy fast. File managers cannot tell you which track is calm and which one is for the peak of the night. Kura can:

- **Your files stay where they are.** Nothing is imported or copied into the app. It reads your `Music` folder, or any folder you choose.
- **Your audio is never touched.** No re-encoding and no writing to tags inside the files.
- **Nothing gets overwritten.** If a file with the same name is already there, Kura does not move yours and tells you why.
- **It stays fast.** Only the rows on screen are drawn, so large collections scroll smoothly.

## Features

| | |
|---|---|
| **Folders** | Browse, create, rename and move folders from the sidebar. Drag tracks or whole folders. Every change happens on disk and can be undone with `Ctrl+Z`. |
| **Waveform player** | Click anywhere on the waveform to jump there. A track keeps playing while you move it. |
| **Download** | Paste a YouTube or SoundCloud link to save it as MP3 in the root folder. Or browse the public likes of a SoundCloud user and download from the list. See [Downloading](#downloading). |
| **USB export for CDJs** | Export folders to a USB drive that CDJs read like a rekordbox one, with playlists, BPM, key, beatgrid, waveform and artwork. See [Exporting to a USB drive](#exporting-to-a-usb-drive). |
| **Artwork** | The list and the player show the cover embedded in each file. |
| **Edit** | Fix a track's title, artist and file name, and remove "free download" notices in one click. Title and artist are stored by Kura; the audio is not modified. |
| **Energy** | Rate each track from 1 to 5. |
| **BPM, beatgrid and key** | Estimated when you play a track, for a whole list, or for a folder from its right-click menu, with a progress bar at the bottom. Keys are shown in Camelot notation (`6A`) or by scale name (`G minor`); click the column title to switch. A zoomed view lets you fix the BPM, nudge the grid and set the first beat. |
| **Tags** | Add as many as you like, to one track or to many at once. Right-click a tag to rename or remove it everywhere. |
| **Filters** | Combine energy, tags and search. Require all the selected tags or any of them. Accents are ignored in the search. |
| **External changes** | Move or rename a rated track outside the app and Kura recognizes it by its content, keeping your notes. |
| **Light and dark** | Follows the system theme. |

![The light theme, filtered by a tag](docs/filters.png)

> [!NOTE]
> The interface is currently in Portuguese. The screenshots use made-up tracks.

## Installation

There are no prebuilt downloads yet, so build the package from the source code. You need [Node.js](https://nodejs.org) 22.12 or newer.

```bash
git clone https://github.com/manoelpiovesan/kura.git
cd kura
npm install
```

**Linux (Debian, Ubuntu and derivatives)**

```bash
npm run dist:linux
sudo apt install ./dist/kura-*-amd64.deb
```

**Windows**

```bash
npm run dist:win
```

Unzip `dist/kura-*-x64.zip` and run `Kura.exe`. To create a `setup.exe` installer instead, run `npm run dist:win:installer` on Windows.

> [!NOTE]
> - The app is not signed, so Windows may show a "Windows protected your PC" screen. Click **More info**, then **Run anyway**.
> - The Windows build has not been tested on a real Windows machine yet.

## About the analysis

The analysis runs on your computer. Tempo and beatgrid are estimated by Kura's own code, and the key by [Essentia](https://github.com/MTG/essentia.js). It assumes a steady tempo, as in most electronic music. **Check the results before you rely on them**: the first beat of the bar can be off, and key detection is the least reliable part. Tracks longer than 20 minutes are not analyzed. Results are stored in `library.json`, and your audio files are not changed.

## Downloading

The download button uses [yt-dlp](https://github.com/yt-dlp/yt-dlp) and [ffmpeg](https://ffmpeg.org), which you install yourself:

```bash
# Linux
sudo apt install ffmpeg pipx
pipx install "yt-dlp[default]"

# Windows
winget install yt-dlp.yt-dlp
```

The `[default]` extra is needed for YouTube. Keep yt-dlp up to date (`pipx upgrade yt-dlp`), since sites change often.

The **SoundCloud likes** tab lists a user's public likes with artwork and duration. It reads them from the API that SoundCloud's own website uses, which is not an official one and may change without notice. Tracks that only offer a 30 second preview cannot be downloaded.

Kura takes the best audio available and saves it as a 320 kbps MP3. An MP3 source is kept as it is. Other sources are re-encoded, which does not improve their quality. Existing files are never overwritten. Download only what you have the right to.

## Exporting to a USB drive

Click **Exportar**, or right-click a folder, then choose the drive and the folders. rekordbox is not needed.

| In Kura | On the CDJ |
|---|---|
| Folders | Folders and playlists |
| Energy | Star rating, plus one playlist per level |
| Tags | Comment, plus one playlist per tag |
| BPM, beatgrid and key | The same, using the key notation selected in the list |

- **The drive must be FAT32.** Kura never formats it.
- **The drive mirrors the selected folders.** Exporting again only copies what changed, and removes tracks that left the selection. Other files on the drive are not touched.
- **A drive with a library made by rekordbox is refused**, so nothing is lost. Use a separate drive.
- Cue points saved on the drive by the CDJ are kept, but the play history is not.
- Audio is copied as is. The one exception is WAV files with an "extensible" header, which older CDJs reject: two header bytes are changed in the copy.
- MP3, AAC, WAV and AIFF up to 48 kHz work on most players. FLAC, ALAC and higher sample rates need a CDJ-2000NXS2 or newer. OGG, Opus, WMA and 32-bit files are left out.

> [!WARNING]
> The files were checked against real rekordbox exports and with an independent parser, but **not yet on a real CDJ**. Test your drive on the player before a gig. The CDJ-3000 may lack some of its newer waveform styles.

## Supported formats

| Format | Playback |
|---|---|
| MP3, WAV, FLAC, AIFF, M4A (AAC), OGG, Opus | Yes |
| WMA, ALAC | Listed, but not played |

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

Energy, tags, BPM, beatgrid and key are stored in a single `library.json` file, apart from your music:

| System | Folder |
|---|---|
| Linux | `~/.config/my-collection` |
| Windows | `%APPDATA%\my-collection` |

The folder uses the app's first name. **Back up `library.json`** if your ratings matter to you.

## Development

```bash
npm start       # build the interface and open the app
npm run build   # type check and build the interface
npm test        # tests for folders, annotations, audio, analysis and USB export
```

| Path | What it is |
|---|---|
| `src/main/` | The Electron main process. `library.js` holds the folder and annotation rules, `export.js` and `rekordbox/` the USB export. |
| `src/renderer/` | The interface, built with React, Tailwind CSS and [shadcn/ui](https://ui.shadcn.com). |
| `src/preload.cjs` | The bridge between the two. |
| `test/` | Tests, run with `node --test`. |
| `docs/` | Images used by this README. |

## Releases

1. Open a pull request from a feature branch into `development`. GitHub Actions runs the tests and builds the Linux (`.deb`) and Windows (installer and `.zip`) packages, attached to the workflow run.
2. Bump `version` in `package.json` (`npm version <new> --no-git-tag-version`).
3. Merge `development` into `main`. The release workflow builds again, creates the `v<version>` tag and a GitHub release, and attaches the packages. If that tag already exists, nothing is released.

## Contributing

Bug reports and ideas are welcome in [Issues](https://github.com/manoelpiovesan/kura/issues). Each feature is developed in its own branch, with commit messages in English.

## License

Kura is free software under the [GNU Affero General Public License v3.0](LICENSE). You can use, study, change and share it. If you distribute a modified version, or let others use it over a network, you must publish your source code under the same license.

The USB export is adapted from [DJSync](https://github.com/Pikkol0/djsync) by Pikkol0 (GPL-3.0). See [NOTICE.md](NOTICE.md) for all credits.

Key detection uses [essentia.js](https://github.com/MTG/essentia.js) by the Music Technology Group (Universitat Pompeu Fabra), also under AGPL-3.0.

Copyright (c) 2026 Manoel Piovesan.

## Support the project

If you enjoy Kura and want to help it grow, you can support it on Ko-fi:

<a href="https://ko-fi.com/L3L61SRB88">
  <img src="https://ko-fi.com/img/githubbutton_sm.svg" alt="Support me on Ko-fi">
</a>
