# Running log

A public page with all my Garmin runs. GitHub checks Garmin twice an hour, saves new runs in `site/data` and republishes the page.

## Set up

1. Install [uv](https://docs.astral.sh/uv/), which runs the sync script: `pip install uv`
2. In this folder, log in to Garmin: `uv run sync.py login`. It prints a key for step 5.
3. Optional: get your runs now with `uv run sync.py`. Each sync adds charts and routes for up to 60 runs; the rest follow in later syncs.
4. Publish this folder to GitHub as a **public** repository (GitHub Pages is free for those).
5. In the repository on GitHub:
   - Settings > Pages > Source: **GitHub Actions**
   - Settings > Secrets and variables > Actions > New repository secret: name `GARMIN_TOKEN_KEY`, value the key from step 2
6. Actions > Sync and publish > Run workflow. The page address appears in the finished run.

## See it on this computer

`python -m http.server 8000 --directory site`, then open http://localhost:8000

## Own domain

Buy a domain, then enter it in Settings > Pages > Custom domain and add the DNS records [GitHub lists](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site).

## Training program

The sessions are in `site/plan.json`. A session is matched to the run on the same day, or one day before or after. Delete the file to remove the program from the page.

## Old runs imported into Garmin

Normal syncs only look back 30 days. After importing older runs: Actions > Sync and publish > Run workflow, tick **Fetch the whole history again**.

## If syncing stops

GitHub emails you when a sync fails.

- Login expired: run `uv run sync.py login` again and push the changed `garmin-token.enc`. The key stays the same as long as `.sync-key` exists.
- Garmin changed something: this uses Garmin's unofficial interface, so it can break. Raise the `garminconnect` version at the top of `sync.py`.

## What is public

Everything in this repository, including exact routes and start times. `garmin-token.enc` is your Garmin login, encrypted; it is useless without the key. Never share the key or `.sync-key`.
