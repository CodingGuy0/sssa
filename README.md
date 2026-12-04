# Library Web App

A browser-based library management app with a small Node.js server for serving
the app and saving library data locally.

## Run locally

Install [Node.js](https://nodejs.org/) and then run these commands from the
project directory:

```powershell
npm install
npm start
```

Open [http://127.0.0.1:4173](http://127.0.0.1:4173). The start command builds
the TypeScript app before starting the server.

The server uses `127.0.0.1` and port `4173` by default. To use a different
port, set `PORT` before starting it:

```powershell
$env:PORT = "4174"
npm start
```

To let other devices on your network connect, set `HOST` to `0.0.0.0` and
choose an available port. Only do this on a trusted network:

```powershell
$env:HOST = "0.0.0.0"
npm start
```

Library records are stored in `data/library.json` on this machine. If the file
does not exist, the server creates it with sample data on first use. This
file is ignored by Git so local records are not published with the source.

If a static preview server returns 404 for the library API, the app falls back
to this browser's local storage. Those records are specific to the browser and
site origin; other API errors are still reported.

## GitHub

Push the project source and `package-lock.json`. `node_modules/`, generated
build output, local library records, and environment files are excluded by
`.gitignore`. GitHub Pages cannot run this app's Node.js API; use a Node.js
host for shared, server-side library data.
