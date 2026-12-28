# Marker highlights and OCR

[Back to README](../README.md)

## Marker highlights & notes

- A floating toolbar above the page number provides just the highlight tools: four marker colours, eraser, undo and redo
- **Text-flow selection**: press and drag over text. The selection follows the text layout — the first and last lines stop at the chosen character, full middle lines are covered, rows for horizontal text and columns for vertical text, snapped to character boundaries
- Highlights render as opaque-free marker bands (multiply blend), keeping the underlying text readable
- **Notes**: add multiline comments to any highlight (`Ctrl + Enter` saves, `Esc` cancels)
- **Hover tooltip**: hover anywhere on a highlight band to show its note. Multi-line and vertical highlights are hit-tested per real stroke segment; highlights without notes do not pop up
- **Manual text correction**: click **改字** on a highlight card to fix OCR mistakes. Saved text is marked as manually reviewed and later automatic OCR will not overwrite it
- **Eraser**: drag along a stroke to erase only what you pass over (the rest splits into pieces), click to erase one segment, or right-click / `Alt`-click to remove the whole highlight

## OCR for scanned PDFs

- Default engine is the **built-in Windows offline OCR** (`Windows.Media.Ocr` on Windows 10/11): local, private and free of model quota
- Offline language defaults to `auto`; pick or type `中文 / 英文 / 日文` or a Windows language tag (`zh-Hans-CN`, `en-US`, `ja-JP`, …). If the language pack is not installed, the app tells you where to add it in Windows Settings
- On other systems, or when you want higher accuracy, switch **Settings → Backend → OCR → Recognition engine** to **AI vision model** and configure its protocol, API base, model name and key separately (OpenAI / Anthropic-compatible APIs)
- The toolbar **OCR 识别文字** button processes scanned pages in batches; OCR lines are merged into natural paragraphs using indentation and sentence punctuation, with a centred reading measure and regular-weight body text
- When a document is opened, any marker highlights still lacking recognised text are queued for automatic OCR in the background

![OCR](screenshots/settings-ocr.png)

![thumbnails](screenshots/library-page-thumbnails.png)
