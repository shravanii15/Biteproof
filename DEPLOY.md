# Put the app online for free (Neon + Render)

You need accounts on GitHub, [Neon](https://neon.com) (database),
[Render](https://render.com) (web hosting) and Google Cloud (sign-in). All have
free plans. **If any of them asks for a card or offers a paid plan, stop and
choose the free option.**

Never paste passwords or connection strings into a chat, an issue or a file that
git tracks.

## 1. Push the code to GitHub

Create an empty repository (no README, no license), then in the project folder:

```bash
git remote add origin <your-repo-url>
git push -u origin main
```

Open the repository's **Actions** tab and wait for the CI run to pass.

## 2. Create the database on Neon

1. New project, on the free plan. Pick the region **US East (N. Virginia)**,
   or another one if you also change `region` in `render.yaml`.
2. Open **Connect**, turn **connection pooling off**, and copy the connection
   string. It looks like
   `postgresql://OWNER:OWNER_PASSWORD@ep-xxxx.us-east-1.aws.neon.tech/neondb?sslmode=require`.
   This is the **owner** string. It can read everyone's data, so it stays on
   your laptop.

## 3. Create the tables (once, from your laptop)

In the project folder:

```bash
.venv/Scripts/python -m calorie_tracker.setup_neon
```

Paste the owner string when asked. The script creates the tables and saves a
second string for the app's limited user (`calorie_app`) in `.env.neon`, which
git ignores.

Give Render only that second string. Using the owner string there would switch
off the protection that keeps users' meals separate.

## 4. Create the Google sign-in ID

In [Google Cloud Console](https://console.cloud.google.com/):

1. Create a project. You don't need to enable billing.
2. Set up the OAuth consent screen (**Google Auth Platform**): user type
   **External**, app name, your email. Ask for no extra scopes.
3. **Clients > Create client > Web application.** Add
   `http://localhost:8000` under **Authorized JavaScript origins**.
4. Copy the **Client ID**. The client secret is not used.
5. Under **Audience**, publish the app. While it is in testing, only the test
   users you list can sign in.

## 5. Deploy on Render

1. **New > Blueprint**, connect your GitHub repository. Render reads
   `render.yaml`.
2. Fill in `DATABASE_URL` (the value in `.env.neon`) and `GEMINI_API_KEY` (a free
   key from [Google AI Studio](https://aistudio.google.com)). The Google client ID is
   already in `render.yaml`; change it there if you use your own.
3. Deploy. The first build downloads the USDA data and takes several minutes.
4. Copy your site's address, such as `https://biteproof.onrender.com`.
5. Back in Google Cloud, add that address to **Authorized JavaScript origins**
   (no slash at the end). It can take a few minutes to take effect.

## 6. Check it

- [ ] `https://YOUR-SITE/health` shows `{"status":"ok"}`
- [ ] You can sign in, log a food and still see it after reloading
- [ ] A second Google account sees none of your meals
- [ ] On your phone: Share (iPhone) or ⋮ (Android) > **Add to Home Screen**

## What to expect on free plans

- The site sleeps after about 15 minutes without visitors. The next visit can
  take a minute to load.
- The free database holds 0.5 GB.
- Limits can change; check each provider's pricing page now and then.
- Every push to `main` redeploys the site.

## If something fails

| Symptom | Likely cause |
|---|---|
| Build stops at `checksum mismatch` or a download error | USDA changed or moved a file; update `DATASETS` in `ingest.py`, or keep a verified copy in `vendor/usda` |
| Sign-in button missing, or "origin is not allowed" | Wrong `GOOGLE_CLIENT_ID`, or the site address isn't in authorized origins |
| "That didn't work" after choosing your account | Wrong `DATABASE_URL`; see **Logs** in Render |

After a change to `schema.sql`, run step 3 with `--update` added. That applies the
change and keeps the app's password, so Render needs no edits.

## Reminders (optional)

Reminders need one secret of at least 32 characters, saved in two places under the name
`REMINDER_SECRET`: the service's environment variables on Render, and the GitHub
repository's Actions secrets. The app checks for due reminders every 30 seconds while it is awake. A free Render service
sleeps after 15 idle minutes, so add a free job at cron-job.org that opens
`https://biteproof.onrender.com/health` every 10 minutes. Staying awake uses up to 744 of
Render's 750 free hours a month. The `Reminders` GitHub workflow is only a backup, because
GitHub often runs schedules late or not at all.
