# PIRbot — PROJECT ICARUS: REBIRTH Development Roadmap

Discord Embedded Activity that shows the public Trello board
[PROJECT ICARUS REBIRTH – DEVELOPMENT ROADMAP](https://trello.com/b/jzckf5pd/project-icarus-rebirth-development-roadmap)
inside Discord. Trello stays the source of truth. The Activity is read-only.

One Node service serves the API and the built frontend. It is ready for a single Render Web Service.

## Local setup

```bash
cp .env.example .env
npm install
npm run build
npm start
```

The production server listens on `0.0.0.0` and `PORT` (default `3000`).

For frontend iteration:

```bash
npm run dev
```

Open `http://127.0.0.1:5173` for a browser preview. Discord client launch still requires the Activity to be configured in the Developer Portal.

## Scripts

- `npm run build` — compile the React app and the TypeScript server
- `npm start` — serve API + frontend
- `npm run discord:setup` — register launch commands and post the channel button (needs bot token)
- `npm run test:api` — hit a running server and the public Trello board

## Environment

See `.env.example`. Never commit `.env` or paste tokens into source, logs, or docs.

The public board can be read without Trello credentials. Set `TRELLO_API_KEY` and `TRELLO_API_TOKEN` if you want the server to authenticate with Trello. Those values stay on the server.

Official Discord Activity authentication needs `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET`.
