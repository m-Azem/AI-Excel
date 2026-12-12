# AI Excel

An Excel add-in with AI custom functions and a settings task pane.

## Run locally

Install dependencies, then run `npm start` to build and sideload the add-in in Excel Desktop. The local manifest uses `https://localhost:3000`.

## GitHub Pages deployment

The GitHub Actions workflow builds the add-in and deploys `dist/` to GitHub Pages. In the repository settings, set **Pages → Build and deployment → Source** to **GitHub Actions**. The deployed root has a landing page, and the production build rewrites the manifest URLs to:

`https://m-azem.github.io/AI-Excel/`

After the workflow succeeds, use `dist/manifest.xml` to sideload or publish the hosted add-in. Keep `manifest.xml` for local debugging.
