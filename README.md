# AI Excel

An Excel add-in with AI custom functions and a settings task pane.

## Run locally

Install dependencies, then run `npm start` to build and sideload the add-in in Excel Desktop. The local manifest uses `https://localhost:3000`.

## GitHub Pages deployment

The GitHub Actions workflow builds the add-in and deploys `dist/` to GitHub Pages. In the repository settings, set **Pages → Build and deployment → Source** to **GitHub Actions**. The deployed root has a landing page, and the production build rewrites the manifest URLs to:

`https://m-azem.github.io/AI-Excel/`

After the workflow succeeds, use `dist/manifest.xml` to sideload or publish the hosted add-in. Keep `manifest.xml` for local debugging.

## Configure providers and models

In the AI Settings pane, choose Gemini, OpenAI, or Claude, enter that provider's API key, then select **Find models** to list models available to that key. Choose a model and save the settings. `AI.ASK` uses the saved default when its optional model argument is omitted.

To create a named model shortcut, select a discovered model, enter a formula name, and choose **Add to list**. Save settings to activate it, then use the name as the formula's third argument, for example `=AI.ASK(A1:B5,"Summarize","fast")`.

API keys are stored in the Excel add-in's local storage and sent directly from Excel to the provider. Use the add-in only in trusted workbooks.
