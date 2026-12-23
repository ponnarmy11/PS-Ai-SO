const SEEDANCE_MODELS = {
  "text-to-video": "bytedance/seedance-2.5/us/text-to-video",
  "image-to-video": "bytedance/seedance-2.5/us/image-to-video",
};

const FAL_MODELS = {
  "kling-v4": {
    "text-to-video": "kling/v4/text-to-video",
    "image-to-video": "kling/v4/image-to-video",
  },
  "wan-3": {
    "text-to-video": "alibaba/wan-3.0/text-to-video",
    "image-to-video": "alibaba/wan-3.0/image-to-video",
  },
  "hailuo-23": {
    "text-to-video": "fal-ai/minimax/hailuo-2.3/pro/text-to-video",
    "image-to-video": "fal-ai/minimax/hailuo-2.3/pro/image-to-video",
  },
};

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Sarvam-Upload-Url, X-Provider-Key, X-Qwen-Workspace",
  "Content-Type": "application/json; charset=utf-8",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: corsHeaders });
}

function getFalKey(request) {
  const value = request.headers.get("Authorization") || "";
  const match = value.match(/^Bearer\s+(.+)$/i);
  // Remove all whitespace so copied keys cannot inject CR/LF into upstream headers.
  return match?.[1]?.replace(/\s+/g, "") || null;
}

function validPrompt(value) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 20000;
}

function validImage(value) {
  return typeof value === "string" &&
    (/^https:\/\//i.test(value) || /^data:image\/(jpeg|png|webp);base64,/i.test(value)) &&
    value.length <= 42_000_000;
}

function falInput(model, mode, input) {
  const imageToVideo = mode === "image-to-video";
  if (model === "kling-v4") {
    const result = {
      prompt: input.prompt,
      duration: Math.min(30, Math.max(3, Number(input.duration) || 5)),
      resolution: ["720p", "1080p", "4k"].includes(input.resolution) ? input.resolution : "1080p",
    };
    if (imageToVideo) result.start_image_url = input.image_url;
    else result.aspect_ratio = ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"].includes(input.aspect_ratio) ? input.aspect_ratio : "16:9";
    return result;
  }
  if (model === "wan-3") {
    const result = {
      prompt: input.prompt,
      duration: Math.min(30, Math.max(2, Number(input.duration) || 5)),
      resolution: ["480p", "720p", "1080p"].includes(input.resolution) ? input.resolution : "1080p",
      aspect_ratio: ["adaptive", "16:9", "4:3", "1:1", "3:4", "9:16"].includes(input.aspect_ratio) ? input.aspect_ratio : "adaptive",
      audio: input.audio !== false,
      enable_prompt_expansion: true,
      enable_safety_checker: true,
    };
    if (imageToVideo) result.start_image_url = input.image_url;
    return result;
  }
  if (model === "hailuo-23") {
    if (input.prompt.length > 2000) throw new Error("Hailuo 2.3 Pro prompts are limited to 2,000 characters.");
    const result = {
      prompt: input.prompt,
      prompt_optimizer: input.prompt_optimizer !== false,
      enable_safety_checker: true,
    };
    if (imageToVideo) result.image_url = input.image_url;
    return result;
  }
  throw new Error("Unsupported fal video model.");
}

async function submitToFal(endpoint, input, falKey) {
  return fetch("https://queue.fal.run/" + endpoint, {
    method: "POST",
    headers: {
      Authorization: "Key " + falKey,
      "Content-Type": "application/json",
      "X-Fal-Store-IO": "1",
    },
    body: JSON.stringify(input),
  });
}

async function proxyFalRequest(request, endpoint, requestId, action, falKey) {
  const base = "https://queue.fal.run/" + endpoint + "/requests/" + encodeURIComponent(requestId);
  const target = action === "status" ? base + "/status" : base;
  const upstream = await fetch(target, {
    headers: { Authorization: "Key " + falKey },
  });
  return new Response(await upstream.text(), { status: upstream.status, headers: corsHeaders });
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });

    const url = new URL(request.url);
    const parts = url.pathname.split("/").filter(Boolean);
    if (url.pathname === "/health" && request.method === "GET") {
      return json({ ok: true, service: "ps-ai-studio-seedance" });
    }
    if (parts[0] !== "v1") return json({ error: "Not found" }, 404);

    // Sarvam uses the server-side SARVAM_API_KEY secret; it must not require a user fal.ai key.
    const isSarvamDubbing = parts[1] === "dubbing";
    const isImageGeneration = parts[1] === "image";
    const falKey = (isSarvamDubbing || isImageGeneration) ? null : getFalKey(request);
    if (!isSarvamDubbing && !isImageGeneration && !falKey) return json({ error: "Missing user fal API key. Send Authorization: Bearer <FAL_KEY>." }, 401);

    // Keep the original Seedance routes compatible.
    if (parts[1] === "seedance") {
      const mode = parts[2];
      const endpoint = SEEDANCE_MODELS[mode];
      if (!endpoint) return json({ error: "Unsupported Seedance mode." }, 404);

      if (request.method === "POST" && parts.length === 3) {
        let input;
        try { input = await request.json(); } catch { return json({ error: "Invalid JSON body." }, 400); }
        if (!validPrompt(input?.prompt)) return json({ error: "Prompt is required." }, 400);
        if (mode === "image-to-video" && !validImage(input.image_url)) return json({ error: "A valid image_url is required." }, 400);
        const upstream = await submitToFal(endpoint, input, falKey);
        return new Response(await upstream.text(), { status: upstream.status, headers: corsHeaders });
      }

      if (request.method === "GET" && parts.length === 6 && parts[3] === "requests" &&
          /^[A-Za-z0-9_-]{16,}$/.test(parts[4]) && ["status", "result"].includes(parts[5])) {
        return proxyFalRequest(request, endpoint, parts[4], parts[5], falKey);
      }
      return json({ error: "Unsupported Seedance route." }, 404);
    }

    // Generic fal video routes: /v1/fal/{model}/{mode}
    if (parts[1] === "fal") {
      const model = parts[2];
      const mode = parts[3];
      const endpoint = FAL_MODELS[model]?.[mode];
      if (!endpoint) return json({ error: "Unsupported fal video model or mode." }, 404);

      if (request.method === "POST" && parts.length === 4) {
        let input;
        try { input = await request.json(); } catch { return json({ error: "Invalid JSON body." }, 400); }
        if (!validPrompt(input?.prompt)) return json({ error: "Prompt is required." }, 400);
        if (mode === "image-to-video" && !validImage(input.image_url)) return json({ error: "A valid starting image is required." }, 400);
        let mapped;
        try { mapped = falInput(model, mode, input); }
        catch (error) { return json({ error: error.message }, 400); }
        const upstream = await submitToFal(endpoint, mapped, falKey);
        return new Response(await upstream.text(), { status: upstream.status, headers: corsHeaders });
      }

      if (request.method === "GET" && parts.length === 7 && parts[4] === "requests" &&
          /^[A-Za-z0-9_-]{16,}$/.test(parts[5]) && ["status", "result"].includes(parts[6])) {
        return proxyFalRequest(request, endpoint, parts[5], parts[6], falKey);
      }
      return json({ error: "Unsupported fal route." }, 404);
    }

    // Sarvam AI Dubbing routes. SARVAM_API_KEY is a Cloudflare Worker secret.
    if (parts[1] === "dubbing") {
      if (!env.SARVAM_API_KEY) return json({ error: "Sarvam API is not configured on the Worker. Add SARVAM_API_KEY as a Worker secret." }, 503);
      const jobId = parts[3];
      const sarvamHeaders = { "api-subscription-key": env.SARVAM_API_KEY };
      const upstreamBase = "https://api.sarvam.ai/dubbing";

      if (request.method === "POST" && parts.length === 3 && parts[2] === "jobs") {
        let input;
        try { input = await request.json(); } catch { return json({ error: "Invalid JSON body." }, 400); }
        const allowedTargets = ["as-IN","bn-IN","gu-IN","hi-IN","kn-IN","ml-IN","mr-IN","or-IN","pa-IN","ta-IN","te-IN"];
        const allowedExports = ["video","audio","audio_vocals","srt","vtt"];
        if (!input || typeof input.src_lang !== "string" || !Array.isArray(input.target_langs) ||
            !input.target_langs.length || input.target_langs.some(x => !allowedTargets.includes(x)) ||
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
          num_speakers: Number.isInteger(input.num_speakers) ? input.num_speakers : 1,
          job_name: typeof input.job_name === "string" ? input.job_name.slice(0, 120) : "PS AI Studio dubbing",
          editor_flow: false
        };
        const upstream = await fetch(upstreamBase + "/jobs", {
          method: "POST",
          headers: { ...sarvamHeaders, "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        return new Response(await upstream.text(), { status: upstream.status, headers: corsHeaders });
      }

      if (request.method === "POST" && parts.length === 5 && parts[2] === "jobs" && parts[4] === "upload" &&
          typeof jobId === "string" && /^dub_[A-Za-z0-9_-]+$/.test(jobId)) {
        const uploadUrl = request.headers.get("X-Sarvam-Upload-Url") || "";
        let parsed;
        try { parsed = new URL(uploadUrl); } catch { return json({ error: "Missing or invalid Sarvam upload URL." }, 400); }
        if (parsed.protocol !== "https:" || parsed.hostname !== "api.sarvam.ai" ||
            !parsed.pathname.startsWith("/dubbing/uploads/")) {
          return json({ error: "Upload URL did not match the expected Sarvam signed upload URL." }, 400);
        }
        const headers = {
          "Content-Type": request.headers.get("Content-Type") || "application/octet-stream",
          "x-ms-blob-type": "BlockBlob"
        };
        const length = request.headers.get("Content-Length");
        if (length) headers["Content-Length"] = length;
        const upstream = await fetch(parsed.toString(), { method: "PUT", headers, body: request.body });
        const body = await upstream.text();
        if (!upstream.ok) return json({ error: "Sarvam media upload failed (HTTP " + upstream.status + "). " + body.slice(0, 700) }, upstream.status);
        return json({ ok: true, uploaded: true });
      }

      if (typeof jobId === "string" && /^dub_[A-Za-z0-9_-]+$/.test(jobId)) {
        let suffix = "";
        if (request.method === "POST" && parts.length === 5 && parts[4] === "start") suffix = "/start";
        else if (request.method === "GET" && parts.length === 5 && parts[4] === "live-status") suffix = "/live-status";
        else if (request.method === "GET" && parts.length === 5 && parts[4] === "export-status") suffix = "/export-status" + (url.search || "?limit=100");
        if (suffix && (suffix !== "/start" || request.method === "POST")) {
          const upstream = await fetch(upstreamBase + "/jobs/" + encodeURIComponent(jobId) + suffix, {
            method: request.method,
            headers: sarvamHeaders
          });
          return new Response(await upstream.text(), { status: upstream.status, headers: corsHeaders });
        }
      }
      return json({ error: "Unsupported Sarvam dubbing route." }, 404);
    }

    // Prompt-to-image proxy. Provider keys are supplied per request and never stored by this Worker.
    if (parts[1] === "image" && request.method === "POST" && parts.length === 3) {
      let input;
      try { input = await request.json(); } catch { return json({ error: "Invalid JSON body." }, 400); }
      if (!validPrompt(input?.prompt) || input.prompt.length > 4500) {
        return json({ error: "Prompt is required (maximum 4,500 characters)." }, 400);
      }
      const providerKey = (request.headers.get("X-Provider-Key") || "").trim();
      if (!providerKey || providerKey.length > 512) return json({ error: "Missing provider API key." }, 401);
      const provider = parts[2];
      let endpoint, payload, headers = { "Content-Type": "application/json", Authorization: "Bearer " + providerKey };
      if (provider === "minimax") {
        payload = {
          model: "image-01",
          prompt: input.prompt,
          aspect_ratio: ["1:1","16:9","4:3","3:2","2:3","3:4","9:16","21:9"].includes(input.aspect_ratio) ? input.aspect_ratio : "1:1",
          response_format: "url",
          n: 1,
          prompt_optimizer: input.prompt_optimizer !== false
        };
        endpoint = "https://api.minimax.io/v1/image_generation";
      } else if (provider === "qwen") {
        const workspace = (request.headers.get("X-Qwen-Workspace") || "").trim();
        if (!/^[A-Za-z0-9_-]{3,80}$/.test(workspace)) {
          return json({ error: "Enter your Singapore Model Studio Workspace ID in Settings." }, 400);
        }
        const model = ["qwen-image-3.0-pro","qwen-image-3.0","qwen-image-2.1-pro","qwen-image-2.1-turbo"].includes(input.model) ? input.model : "qwen-image-3.0";
        payload = {
          model,
          prompt: input.prompt,
          size: ["1024x1024","1024x1536","1536x1024","720x1280","1280x720","auto"].includes(input.size) ? input.size : "auto",
          n: 1,
          response_format: "url",
          prompt_extend: true
        };
        endpoint = "https://" + workspace + ".ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1/images/generations";
      } else {
        return json({ error: "Unsupported image provider." }, 404);
      }
      const upstream = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify(payload) });
      const body = await upstream.text();
      const responseHeaders = new Headers(corsHeaders);
      const requestId = upstream.headers.get("x-request-id");
      if (requestId) responseHeaders.set("X-Provider-Request-Id", requestId);
      return new Response(body, { status: upstream.status, headers: responseHeaders });
    }

    return json({ error: "Not found" }, 404);
  },
};
