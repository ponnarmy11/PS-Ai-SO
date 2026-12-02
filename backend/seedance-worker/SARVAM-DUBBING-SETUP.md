# Sarvam AI Dubbing setup

The web UI uses the existing `ps-ai-studio-seedance` Cloudflare Worker as a secure proxy. The Sarvam subscription key is never sent to the browser.

## Required one-time setup

1. In Cloudflare Dashboard, open **Workers & Pages → ps-ai-studio-seedance → Settings → Variables and Secrets**.
2. Add a secret named `SARVAM_API_KEY` and paste the Sarvam API subscription key.
3. Deploy the updated Worker from GitHub Actions: **Actions → Deploy PS AI STUDIO fal.ai Worker → Run workflow**.
4. Wait for the workflow to complete, then open the Pages site and select **AI Dubbing**.

The same Worker continues to handle existing fal.ai / Seedance video generation. Do not replace or remove the existing `FAL_API_KEY` or user-key flow.

## Dubbing flow

Create job → upload source media → start job → poll live status → poll export status → download completed exports.

Supported source formats are MP4, MOV, MKV, WebM, AVI, FLV, WMV, WAV, MP3 and M4A. Sarvam Starter plan limits are up to 2 GB / 1 hour; the current Worker proxy UI additionally caps uploads at 95 MB because uploads pass through Cloudflare Workers. A later direct-to-storage upload implementation can remove this UI cap if the signed upload endpoint supports browser CORS.

Default UI selection is Telugu → Tamil, one speaker, original voice cloning enabled, dubbed video export. The source and target languages must differ.

## Cost and privacy

Sarvam Dubbing pay-as-you-go default API rate is ₹40 per minute per target language (verify current plan pricing in Sarvam billing). Jobs consume Sarvam credits. The app does not store uploaded media or the Sarvam API key in browser storage. Signed download links expire; fetch export status again if a link expires.
