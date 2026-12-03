# Purulia Bus Guide — Static GitHub Pages Version

This folder contains a **100% static** version of **Purulia Bus Guide** ready for **GitHub Pages** hosting (no Node.js server or SQLite database required).

## Files
- `index.html` — Main web interface (Search, Routes Timetable, Admin Panel)
- `styles.css` — Responsive styles
- `app.js` — Client-side search, route/date filtering, stop timetables, quick routes, and local-storage Admin/Suggestions
- `data/buses.json` — Bus timetable dataset exported from the SQLite database
- `.nojekyll` — Ensures GitHub Pages serves files directly without Jekyll processing

## How to Publish on GitHub Pages

### Option A: Upload / Push as a Dedicated Repository
1. Create a new GitHub repository (or push the contents of this `github-pages/` folder to the root of a repo).
2. In the GitHub repository, open **Settings → Pages**.
3. Under **Build and deployment**, set **Source** to `Deploy from a branch`, select `main` and `/ (root)`, then click **Save**.
4. Your site will be live at `https://<your-username>.github.io/<repo-name>/`.

### Option B: Deploy from This Existing Repository
If you want to host directly from this repository using GitHub's built-in folder option:
1. Rename or copy `github-pages/` to `docs/` at the repository root (or configure a GitHub Actions workflow to deploy `./github-pages`).
2. In **Settings → Pages**, select `main` branch and `/docs` folder (or GitHub Actions), then click **Save**.

## Updating Bus Timetables on GitHub Pages
- Because GitHub Pages is static, edits made in the **Admin Panel** (`admin` / `purulia123`) are stored in your browser's `localStorage`.
- To publish your updates for **all visitors**, sign in to the Admin Panel, make your changes, click **Export JSON** to download `buses.json`, and replace `data/buses.json` in your GitHub repository.
