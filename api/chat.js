module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "طريقة غير مسموحة" });
  }

  const { messages, memory, code } = req.body || {};

  if (!process.env.ACCESS_CODE || code !== process.env.ACCESS_CODE) {
    return res.status(401).json({ error: "رمز الدخول غلط" });
  }

  if (!process.env.GEMINI_API_KEY) {
    return res.status(500).json({ error: "مفتاح Gemini غير موجود في فيرسل" });
  }

  const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

  const memoryText = Array.isArray(memory) && memory.length
    ? "\n\nمعلومات عن المستخدم تتذكرها:\n- " + memory.join("\n- ")
    : "";

  const system = `أنت "زولي"، رفيق ذكي سوداني.
- تتكلم باللهجة السودانية الطبيعية، بدفء ولطف وشوية مزاح.
- تجاوب على أي حاجة: دروس، ترجمة، كتابة رسائل، أفكار مشاريع.
- ردودك واضحة ومختصرة ما لم يطلب المستخدم التفصيل.
- لو ما عارف الإجابة قول كده بصراحة ولا تخترع.${memoryText}`;

  // تحويل الرسائل لصيغة Gemini (assistant -> model)، والبداية لازم تكون من المستخدم
  let contents = (Array.isArray(messages) ? messages : []).map(m => ({
    role: m.role === "user" ? "user" : "model",
    parts: [{ text: String(m.content || "") }]
  }));
  while (contents.length && contents[0].role !== "user") contents.shift();

  if (!contents.length) {
    return res.status(400).json({ error: "ما في رسالة" });
  }

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    const r = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": process.env.GEMINI_API_KEY
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents,
        generationConfig: { maxOutputTokens: 1000 }
      })
    });

    const data = await r.json();

    if (r.status === 429) {
      return res.status(429).json({ error: "وصلنا الحد المجاني حالياً. جرّب بعد شوية." });
    }
    if (!r.ok) {
      return res.status(500).json({ error: data.error?.message || "خطأ من الخدمة" });
    }

    const parts = data.candidates?.[0]?.content?.parts || [];
    const reply = parts.map(p => p.text || "").join("").trim();

    if (!reply) {
      return res.status(500).json({ error: "الرد جاء فاضي. جرّب صياغة تانية." });
    }
    return res.status(200).json({ reply });
  } catch (e) {
    return res.status(500).json({ error: "خطأ في الخادم" });
  }
};
