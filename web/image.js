(() => {
  const $ = (id) => document.getElementById(id);
  let minimaxKey = "";
  let qwenKey = "";
  let qwenWorkspace = "";
  const worker = () => ($("workerUrl").value.trim().replace(/\/$/, "") || "https://ps-ai-studio-seedance.ps-ai-studio.workers.dev");
  function providerFields() {
    const qwen = $("imageProvider").value === "qwen";
    $("qwenModelWrap").classList.toggle("hidden", !qwen);
    $("qwenSizeWrap").classList.toggle("hidden", !qwen);
    $("imageRatio").disabled = qwen;
  }
  function imageState(state, message = "") {
    ["imageEmpty","imageProgress","imageError","imageResult"].forEach(id => $(id).classList.toggle("hidden", id !== state));
    if (state === "imageError") $("imageErrorText").textContent = message;
  }
  $("imageProvider").addEventListener("change", providerFields);
  $("saveImageSettings").addEventListener("click", () => {
    const mk = $("minimaxKey").value.trim();
    const qk = $("qwenKey").value.trim();
    const qw = $("qwenWorkspace").value.trim();
    if (mk) minimaxKey = mk;
    if (qk) qwenKey = qk;
    if (qw) qwenWorkspace = qw;
    $("minimaxKey").value = "";
    $("qwenKey").value = "";
    $("qwenWorkspace").value = "";
    $("imageSettingsMessage").textContent = "Image provider settings are held in this page session only.";
  });
  $("generateImage").addEventListener("click", async () => {
    const provider = $("imageProvider").value;
    const prompt = $("imagePrompt").value.trim();
    if (!prompt) { imageState("imageError", "Enter an image prompt first."); return; }
    const key = provider === "minimax" ? minimaxKey : qwenKey;
    if (!key) {
      $("settingsDialog").showModal();
      $("imageSettingsMessage").textContent = "Add the selected image provider API key, then save image provider settings.";
      return;
    }
    if (provider === "qwen" && !qwenWorkspace) {
      $("settingsDialog").showModal();
      $("imageSettingsMessage").textContent = "Qwen requires a Singapore-region Workspace ID.";
      return;
    }
    const button = $("generateImage");
    button.disabled = true;
    button.textContent = "Generating…";
    imageState("imageProgress");
    $("imageProgressText").textContent = "Sending a request to " + (provider === "qwen" ? "Qwen Image" : "MiniMax") + ".";
    try {
      const body = provider === "minimax"
        ? { prompt, aspect_ratio: $("imageRatio").value, prompt_optimizer: true }
        : { prompt, model: $("qwenModel").value, size: $("qwenSize").value };
      const headers = { "Content-Type": "application/json", "X-Provider-Key": key };
      if (provider === "qwen") headers["X-Qwen-Workspace"] = qwenWorkspace;
      const response = await fetch(worker() + "/v1/image/" + provider, {
        method: "POST", headers, body: JSON.stringify(body)
      });
      const raw = await response.text();
      let data;
      try { data = JSON.parse(raw); } catch { throw new Error("Worker returned an invalid response (HTTP " + response.status + ")."); }
      if (!response.ok) throw new Error(data.error?.message || data.message || data.error || ("HTTP " + response.status));
      const imageUrl = provider === "minimax" ? data.data?.image_urls?.[0] : data.data?.[0]?.url;
      if (!imageUrl) throw new Error("Provider response did not include an image URL: " + JSON.stringify(data).slice(0, 500));
      $("generatedImage").src = imageUrl;
      $("downloadImage").href = imageUrl;
      $("downloadImage").textContent = "↗ Open generated image";
      imageState("imageResult");
      $("imageProgressText").textContent = "Image generated.";
      const history = (() => { try { return JSON.parse(localStorage.getItem("psai_image_history") || "[]"); } catch { return []; } })();
      history.unshift({ provider, prompt, url: imageUrl, created: new Date().toISOString() });
      localStorage.setItem("psai_image_history", JSON.stringify(history.slice(0, 20)));
    } catch (error) {
      imageState("imageError", error.message);
    } finally {
      button.disabled = false;
      button.textContent = "✦ Generate image";
    }
  });
  $("newImage").addEventListener("click", () => imageState("imageEmpty"));
  providerFields();
})();
