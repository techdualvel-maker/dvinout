# Deploying with Hostinger Git deployment

Hostinger's Node.js hosting cannot run Python or MongoDB, so the app runs in three places:

```
browser ──► treasure.dualvel.com (Hostinger, server.js)
              ├─ /           React app from frontend/dist
              └─ /api/*  ──► FastAPI on Render ──► MongoDB Atlas
```

The browser only talks to treasure.dualvel.com, so sign-in cookies work without CORS.

## 1. Database: MongoDB Atlas

1. Create a free M0 cluster at mongodb.com/atlas (region: Mumbai).
2. Database Access → add a user with a generated password.
3. Network Access → allow `0.0.0.0/0` (Render has no fixed outgoing IP on its standard plans).
4. Connect → Drivers → copy the connection string and fill in the password, for example
   `mongodb+srv://dualvel:<password>@cluster0.xxxxx.mongodb.net/?retryWrites=true&w=majority`

## 2. Backend: Render

1. render.com → New → Blueprint → connect the GitHub repo. Render reads `render.yaml`.
2. When asked, paste the Atlas string into `MONGODB_URL`. `JWT_SECRET` is generated for you.
3. Wait for the deploy, then open `https://<service>.onrender.com/api/health`. It should show `{"status":"ok"}`.

The `starter` plan stays awake, so reminders run every 5 minutes. On `free` it sleeps after 15 idle minutes:
the first visit afterwards waits about a minute, reminders stop while asleep, and uploaded photos and
attachments are lost whenever it restarts.

## 3. Website: Hostinger

hPanel → Websites → treasure.dualvel.com → Node.js (the existing Git deployment):

| Setting | Value |
|---|---|
| Node.js version | 22 |
| Build command | `npm run build` |
| Start command / entry file | `npm start` / `server.js` |
| Environment variable | `API_URL` = `https://<service>.onrender.com` (no trailing slash, no `/api`) |

Redeploy. The build installs and builds `frontend/`, then `server.js` serves it.

## 4. First start

Open https://treasure.dualvel.com. With an empty database the sign-in page offers **First-time setup** to
create the Super Admin. Do this straight away.

## Checks when something is wrong

- Page is blank or shows "Missing frontend/dist/index.html": the build command did not run.
- Every action says "The server is not reachable": `API_URL` is wrong, or the Render service is down or asleep.
- `/api/health` fails on Render: `MONGODB_URL` is wrong, or Atlas Network Access does not allow Render.
