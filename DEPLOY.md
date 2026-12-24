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

1. New project, on the free plan. Pick the region **Asia Pacific (Singapore)**,
   or another one if you also change `region` in `render.yaml`.
2. Open **Connect**, turn **connection pooling off**, and copy the connection
   string. It looks like
   `postgresql://OWNER:OWNER_PASSWORD@ep-xxxx.ap-southeast-1.aws.neon.tech/neondb?sslmode=require`.
   This is the **owner** string. It can read everyone's data, so it stays on
   your laptop.

## 3. Create the tables (once, from your laptop)

Make a strong password for the app's limited database user:

```bash
.venv/Scripts/python -c "import secrets; print(secrets.token_urlsafe(24))"
```

Then, in Git Bash in the project folder:

```bash
read -rsp "Neon owner string: " DATABASE_ADMIN_URL; echo
read -rsp "New app password: " APP_DB_PASSWORD; echo
export DATABASE_ADMIN_URL APP_DB_PASSWORD
.venv/Scripts/python -m calorie_tracker.db     # should print: Schema is ready
unset DATABASE_ADMIN_URL APP_DB_PASSWORD
```

Now write the **app string**: the owner string with the user name changed to
`calorie_app` and the password changed to your new app password.

```
postgresql://calorie_app:APP_PASSWORD@ep-xxxx.ap-southeast-1.aws.neon.tech/neondb?sslmode=require
```

Give Render only this one. Using the owner string there would switch off the
protection that keeps users' meals separate.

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
2. Fill in `GOOGLE_CLIENT_ID` (step 4) and `DATABASE_URL` (the app string).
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
| Step 3 rejects the password | Neon requires a strong one; use the generator above |

After a change to `schema.sql`, repeat step 3 with the same app password.
