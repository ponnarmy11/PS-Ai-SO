const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Sarvam-Upload-Url",
  "Content-Type": "application/json; charset=utf-8",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: corsHeaders });
}

const allowedTargets = ["as-IN","bn-IN","gu-IN","hi-IN","kn-IN","ml-IN","mr-IN","or-IN","pa-IN","ta-IN","te-IN"];
const allowedExports = ["video","audio","audio_vocals","srt","vtt"];

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });

    const url = new URL(request.url);
    const parts = url.pathname.split("/").filter(Boolean);

    if (request.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, service: "ps-ai-studio-sarvam" });
    }

    if (parts[0] !== "v1" || parts[1] !== "dubbing") {
      return json({ error: "Not found" }, 404);
    }

    if (!env.SARVAM_API_KEY) {
      return json({ error: "Sarvam API is not configured. Add SARVAM_API_KEY as a secret to the ps-ai-studio-sarvam Worker." }, 503);
    }

    const apiKey = typeof env.SARVAM_API_KEY === "string" ? env.SARVAM_API_KEY.trim() : "";
    if (!apiKey) {
      return json({ error: "SARVAM_API_KEY is present but empty. Set it as a Secret in the Production environment and deploy the Worker." }, 503);
    }
    const headers = { "api-subscription-key": apiKey };
    const base = "https://api.sarvam.ai/dubbing";

    if (request.method === "POST" && parts.length === 3 && parts[2] === "jobs") {
      let input;
      try { input = await request.json(); } catch { return json({ error: "Invalid JSON body." }, 400); }
      if (!input || typeof input.src_lang !== "string" ||
          !Array.isArray(input.target_langs) || !input.target_langs.length ||
          input.target_langs.some(x => !allowedTargets.includes(x)) ||
          input.target_langs.includes(input.src_lang) ||
          !Array.isArray(input.export_options) || !input.export_options.length ||
          input.export_options.some(x => !allowedExports.includes(x))) {
        return json({ error: "Invalid source/target language or export format." }, 400);
      }
      const payload = {
        src_lang: input.src_lang,
        target_langs: input.target_langs,
        export_options: input.export_options,
        voice_cloning: input.voice_cloning !== false,
        ...(Number.isInteger(input.num_speakers) && input.num_speakers > 0 ? { num_speakers: input.num_speakers } : {}),
        ...(typeof input.register === "string" && ["formal","common-indic","classic-colloquial","modern-colloquial","academic","auto"].includes(input.register) ? { register: input.register } : {}),
        ...(typeof input.model_tier === "string" && ["plus","lite","auto"].includes(input.model_tier) ? { model_tier: input.model_tier } : {}),
        disable_watermark: input.disable_watermark === true,
        job_name: typeof input.job_name === "string" ? input.job_name.slice(0, 120) : "PS AI Studio Sarvam dubbing",
        editor_flow: false
      };
      const upstream = await fetch(base + "/jobs", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const responseBody = await upstream.text();
      const responseHeaders = new Headers(corsHeaders);
      const requestId = upstream.headers.get("x-request-id") || upstream.headers.get("x-correlation-id");
      if (requestId) {
        responseHeaders.set("X-Sarvam-Request-Id", requestId);
        responseHeaders.set("Access-Control-Expose-Headers", "X-Sarvam-Request-Id");
      }
      return new Response(responseBody, { status: upstream.status, headers: responseHeaders });
    }

    const jobId = parts[3];
    if (parts[2] !== "jobs" || typeof jobId !== "string" || !/^dub_[A-Za-z0-9_-]+$/.test(jobId)) {
      return json({ error: "Unsupported Sarvam dubbing route." }, 404);
    }

    if (request.method === "POST" && parts.length === 5 && parts[4] === "upload") {
      const uploadUrl = request.headers.get("X-Sarvam-Upload-Url") || "";
      let parsed;
      try { parsed = new URL(uploadUrl); } catch { return json({ error: "Missing or invalid Sarvam upload URL." }, 400); }
      if (parsed.protocol !== "https:" || parsed.hostname !== "api.sarvam.ai" ||
          !parsed.pathname.startsWith("/dubbing/uploads/")) {
        return json({ error: "Upload URL did not match the expected Sarvam signed upload URL." }, 400);
      }
      const uploadHeaders = {
        "Content-Type": request.headers.get("Content-Type") || "application/octet-stream",
        "x-ms-blob-type": "BlockBlob"
      };
      const length = request.headers.get("Content-Length");
      if (length) uploadHeaders["Content-Length"] = length;
      const upstream = await fetch(parsed.toString(), { method: "PUT", headers: uploadHeaders, body: request.body });
      const body = await upstream.text();
      if (!upstream.ok) return json({ error: "Sarvam media upload failed (HTTP " + upstream.status + "). " + body.slice(0, 700) }, upstream.status);
      return json({ ok: true, uploaded: true });
    }

    let suffix = "";
    if (request.method === "POST" && parts.length === 5 && parts[4] === "start") suffix = "/start";
    else if (request.method === "GET" && parts.length === 5 && parts[4] === "live-status") suffix = "/live-status";
    else if (request.method === "GET" && parts.length === 5 && parts[4] === "export-status") suffix = "/export-status" + (url.search || "?limit=100");

    if (suffix) {
      const upstream = await fetch(base + "/jobs/" + encodeURIComponent(jobId) + suffix, {
        method: request.method,
        headers
      });
      return new Response(await upstream.text(), { status: upstream.status, headers: corsHeaders });
    }

    return json({ error: "Unsupported Sarvam dubbing route." }, 404);
  }
};
