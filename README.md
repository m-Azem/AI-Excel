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

## Generate and display images

The AI Settings pane can generate an image with Gemini or OpenAI and insert it as a picture anchored at the selected cell. Save the relevant provider API key in settings first. Claude does not generate images.

To display a publicly hosted image inside a cell, select the cell, enter its HTTPS image URL in the pane, and choose **Insert IMAGE() formula**. Excel's `IMAGE()` function requires a public HTTPS URL; generated image data is inserted as a worksheet picture and is not automatically uploaded to an image host.
