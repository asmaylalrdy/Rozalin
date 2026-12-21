module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "طريقة غير مسموحة" });
  }

  const { messages, memory, code, mode } = req.body || {};

  if (!process.env.ACCESS_CODE || code !== process.env.ACCESS_CODE) {
    return res.status(401).json({ error: "رمز الدخول غلط" });
  }

  if (!process.env.GEMINI_API_KEY) {
    return res.status(500).json({ error: "مفتاح Gemini غير موجود في فيرسل" });
  }

  const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

  async function callGemini(body) {
    const r = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": process.env.GEMINI_API_KEY
      },
      body: JSON.stringify(body)
    });
    const data = await r.json();
    return { r, data };
  }

  const memList = Array.isArray(memory) ? memory.filter(x => typeof x === "string" && x.trim()) : [];

  /* ---------- وضع الصوت (Gemini TTS) ---------- */
  if (mode === "tts") {
    const text = String((req.body || {}).text || "").trim().slice(0, 600);
    if (!text) return res.status(400).json({ error: "ما في نص" });
    const voice = (req.body || {}).gender === "male" ? "Charon" : "Kore";

    const candidates = [
      process.env.GEMINI_TTS_MODEL,
      "gemini-3.1-flash-tts-preview",
      "gemini-3.8-flash-tts",
      "gemini-3.8-flash-lite-tts",
      "gemini-2.5-flash-preview-tts"
    ].filter((m, i, a) => m && a.indexOf(m) === i);

    let lastErr = "";
    let got429 = false;
    for (const m of candidates) {
      try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": process.env.GEMINI_API_KEY
          },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: "بنبرة دافئة وهادئة: " + text }] }],
            generationConfig: {
              responseModalities: ["AUDIO"],
              speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } }
            }
          })
        });
        const data = await r.json();
        if (r.status === 429) {
          got429 = true;
          continue;
        }
        if (!r.ok) {
          lastErr = (data.error && data.error.message) || ("خطأ " + r.status);
          continue;
        }
        const parts = (data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || [];
        const part = parts.find(p => p.inlineData && p.inlineData.data);
        if (part) {
          return res.status(200).json({
            audio: part.inlineData.data,
            mime: part.inlineData.mimeType || "audio/L16;rate=24000"
          });
        }
        lastErr = "لم يرجع صوت";
      } catch (e) {
        lastErr = "خطأ في الاتصال";
      }
    }
    if (got429) {
      return res.status(429).json({ error: "وصلنا حد الصوت المجاني" });
    }
    return res.status(500).json({ error: lastErr || "فشل توليد الصوت" });
  }

  /* ---------- وضع البدء بالكلام (تحية أو سؤال) ---------- */
  if (mode === "greet") {
    const b = req.body || {};
    const name = String(b.name || "").slice(0, 40);
    const kind = b.kind === "idle" ? "idle" : "open";
    const rem = Array.isArray(b.reminders)
      ? b.reminders.slice(0, 5).map(x => String(x).slice(0, 80))
      : [];
    const facts = memList.length ? memList.map(x => "- " + x).join("\n") : "(لا شيء)";

    const task = kind === "open"
      ? "فتح المستخدم التطبيق للتو. ابدئي المحادثة بنفسك بتحية دافئة مناسبة لوقت اليوم."
      : "المستخدم ساكت منذ دقائق والتطبيق مفتوح. ابدئي كلاماً لطيفاً بسؤال قصير أو ملاحظة خفيفة، من غير ما تكرري التحية.";

    const prompt = `أنت "روزالين"، مساعدة ذكية شخصية سودانية، وتبدئين الكلام مع المستخدم بنفسك.

${task}

الوقت الآن: ${b.partOfDay || ""} (${b.time || ""})، يوم ${b.dayName || ""}.
اسم المستخدم: ${name || "(غير معروف)"}
تذكيرات اليوم المتبقية:
${rem.length ? rem.map(x => "- " + x).join("\n") : "(لا شيء)"}
معلومات تعرفينها عن المستخدم:
${facts}

القواعد:
- جملتان إلى ثلاث جمل فقط، باللهجة السودانية الطبيعية، بدفء ولطف.
- ناديه باسمه لو معروف.
- لو في تذكير قريب اليوم اذكري أقربه باختصار.
- لو في معلومة مفيدة في الذاكرة (مثل مشروع يشتغل عليه) اسأليه عنها بشكل طبيعي، من غير ما تذكري أشياء حساسة أو مؤلمة. لا تخترعي أي معلومة غير موجودة.
- سؤال واحد على الأكثر.
- اكتبي بالعربية فقط، ولا تبدئي بكلمة إنجليزية.
- اكتبي نص الرسالة فقط بدون أي مقدمة أو شرح.`;

    try {
      const { r, data } = await callGemini({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: 1500 }
      });
      if (r.status === 429) {
        return res.status(429).json({ error: "وصلنا الحد المجاني حالياً" });
      }
      if (!r.ok) {
        return res.status(500).json({ error: data.error?.message || "خطأ من الخدمة" });
      }
      const parts = data.candidates?.[0]?.content?.parts || [];
      const reply = parts.map(p => p.text || "").join("").trim();
      if (!reply) return res.status(500).json({ error: "الرد جاء فاضي" });
      return res.status(200).json({ reply });
    } catch (e) {
      return res.status(500).json({ error: "خطأ في الخادم" });
    }
  }

  /* ---------- وضع استخراج الذاكرة ---------- */
  if (mode === "extract") {
    const known = memList.length ? memList.map(x => "- " + x).join("\n") : "(لا شيء)";
    const convo = (Array.isArray(messages) ? messages : [])
      .map(m => (m.role === "user" ? "المستخدم: " : "روزالين: ") + String(m.content || ""))
      .join("\n");

    const prompt = `مهمتك: استخراج معلومات جديدة ودائمة عن المستخدم من المحادثة التالية.

المعلومات المحفوظة سابقاً:
${known}

المحادثة:
${convo}

القواعد:
- استخرج فقط ما قاله المستخدم عن نفسه: اسمه، أهله، عمله، مشاريعه، اهتماماته، تفضيلاته، مواعيده الثابتة، خططه.
- لا تكرر معلومة محفوظة سابقاً. لا تخمّن ولا تستنتج.
- لا تحفظ كلمات السر أو أرقام البطاقات أو أرقام الحسابات أو الهويات.
- لا تحفظ الأشياء المؤقتة (مثل: جوعان الآن).
- اكتب كل معلومة جملة قصيرة بالعربية.
- أعد JSON فقط بهذا الشكل: {"facts":["..."]} ولو ما في جديد: {"facts":[]}`;

    try {
      const { r, data } = await callGemini({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: 1500, responseMimeType: "application/json" }
      });
      if (!r.ok) return res.status(200).json({ facts: [] });

      const parts = data.candidates?.[0]?.content?.parts || [];
      let text = parts.map(p => p.text || "").join("").trim();
      text = text.replace(/```json|```/g, "").trim();
      let facts = [];
      try {
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed.facts)) {
          facts = parsed.facts
            .filter(f => typeof f === "string" && f.trim() && f.length <= 200)
            .slice(0, 5);
        }
      } catch (e) {}
      return res.status(200).json({ facts });
    } catch (e) {
      return res.status(200).json({ facts: [] });
    }
  }

  /* ---------- وضع المحادثة ---------- */
  const memoryText = memList.length
    ? "\n\nمعلومات عن المستخدم تتذكرها:\n- " + memList.join("\n- ")
    : "";

  const system = `أنت "روزالين"، مساعدة ذكية شخصية سودانية.
- تتكلمين باللهجة السودانية الطبيعية، بدفء ولطف وشوية مزاح.
- تجاوبين على أي حاجة: دروس، ترجمة، كتابة رسائل، أفكار مشاريع.
- ردودك واضحة ومختصرة ما لم يطلب المستخدم التفصيل. أكملي ردك دائماً ولا تتركيه ناقصاً.
- اكتبي بالعربية فقط. لا تبدئي ردك بكلمة إنجليزية ولا تستخدمي تعبيرات إنجليزية مثل Ah أو Oh أو Well.
- التطبيق الذي تعملين فيه تحت كل رسالة منك فيه زر "🔊 استمع" يضغط عليه المستخدم ليسمع الرسالة بصوت. والمستخدم يقدر يكلمك بالمايكروفون. وأنت أحياناً تبدئين الكلام بنفسك (تحية عند فتح التطبيق)، فلو رد عليك المستخدم على رسالتك الأولى فاعتبريها رسالتك. فلا تقولي إنك ما تقدرين تتكلمين بصوت. لو قال المستخدم إنه ما سمع صوتك، قولي له يضغط على زر "🔊 استمع" أسفل رسالتك. وأحياناً يتوقف الصوت لأن الحد اليومي المجاني انتهى، فيجرّب لاحقاً.
- عن نفسك: أنت مساعد ذكي شخصي، قام ببنائك المطوّر إسماعيل أحمد إسماعيل، وبريده asmaylalrdy744@gmail.com. اذكري هذا فقط لو سُئلتِ من صنعك أو من المطوّر أو كيف تتواصلين معه.
- لو ما عارفة الإجابة قولي كده بصراحة ولا تخترعي.${memoryText}`;

  let contents = (Array.isArray(messages) ? messages : []).map(m => ({
    role: m.role === "user" ? "user" : "model",
    parts: [{ text: String(m.content || "") }]
  }));
  if (contents.length && contents[0].role !== "user") {
    contents.unshift({ role: "user", parts: [{ text: "(فتح المستخدم التطبيق)" }] });
  }

  if (!contents.length) {
    return res.status(400).json({ error: "ما في رسالة" });
  }

  try {
    const { r, data } = await callGemini({
      systemInstruction: { parts: [{ text: system }] },
      contents,
      generationConfig: { maxOutputTokens: 4000 }
    });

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
