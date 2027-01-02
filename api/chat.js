module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "طريقة غير مسموحة" });
  }

  const { messages, memory, code, mode } = req.body || {};

  if (!process.env.ACCESS_CODE || code !== process.env.ACCESS_CODE) {
    return res.status(401).json({ error: "رمز الدخول غلط" });
  }

  const geminiKey = process.env.GEMINI_API_KEY;
  const geminiModel = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

  async function fetchT(url, opts, ms) {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), ms || 20000);
    try {
      return await fetch(url, Object.assign({}, opts, { signal: ac.signal }));
    } finally {
      clearTimeout(t);
    }
  }

  /* ---------- مزودو النص (سلسلة احتياطية) ---------- */
  async function geminiText(o) {
    const body = {
      contents: o.contents,
      generationConfig: { maxOutputTokens: o.maxTokens }
    };
    if (o.system) body.systemInstruction = { parts: [{ text: o.system }] };
    if (o.json) body.generationConfig.responseMimeType = "application/json";
    const r = await fetchT(
      `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": geminiKey },
        body: JSON.stringify(body)
      },
      25000
    );
    const data = await r.json();
    if (!r.ok) {
      const e = new Error((data.error && data.error.message) || ("خطأ " + r.status));
      e.status = r.status;
      throw e;
    }
    const parts = (data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || [];
    return parts.map(p => p.text || "").join("");
  }

  async function openaiText(endpoint, key, modelName, o) {
    const msgs = [];
    if (o.system) msgs.push({ role: "system", content: o.system });
    o.contents.forEach(c => {
      msgs.push({
        role: c.role === "model" ? "assistant" : "user",
        content: c.parts.map(p => p.text || "").join("")
      });
    });
    const r = await fetchT(
      endpoint,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + key },
        body: JSON.stringify({ model: model
