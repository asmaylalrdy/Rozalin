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
        body: JSON.stringify({ model: modelName, messages: msgs, max_tokens: o.maxTokens })
      },
      25000
    );
    const data = await r.json();
    if (!r.ok) {
      const e = new Error((data.error && data.error.message) || ("خطأ " + r.status));
      e.status = r.status;
      throw e;
    }
    return (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || "";
  }

  const providers = [];
  if (geminiKey) {
    providers.push({ name: "gemini", run: o => geminiText(o) });
  }
  if (process.env.DEEPSEEK_API_KEY) {
    providers.push({
      name: "deepseek",
      run: o => openaiText(
        "https://api.deepseek.com/chat/completions",
        process.env.DEEPSEEK_API_KEY,
        process.env.DEEPSEEK_MODEL || "deepseek-chat",
        o
      )
    });
  }
  if (process.env.GROQ_API_KEY) {
    providers.push({
      name: "groq",
      run: o => openaiText(
        "https://api.groq.com/openai/v1/chat/completions",
        process.env.GROQ_API_KEY,
        process.env.GROQ_MODEL || "llama-3.3-70b-versatile",
        o
      )
    });
  }
  if (process.env.OPENROUTER_API_KEY) {
    providers.push({
      name: "openrouter",
      run: o => openaiText(
        "https://openrouter.ai/api/v1/chat/completions",
        process.env.OPENROUTER_API_KEY,
        process.env.OPENROUTER_MODEL || "openrouter/free",
        o
      )
    });
  }

  async function aiText(o) {
    let lastErr = null;
    let all429 = true;
    for (const p of providers) {
      try {
        const text = await p.run(o);
        if (text && text.trim()) return { text: text.trim(), provider: p.name };
        lastErr = new Error("الرد جاء فاضي");
        all429 = false;
      } catch (e) {
        lastErr = e;
        if (e.status !== 429) all429 = false;
      }
    }
    const err = lastErr || new Error("لا يوجد مزود ذكاء اصطناعي. أضف مفتاحاً في فيرسل.");
    err.status = (lastErr && all429) ? 429 : 500;
    throw err;
  }

  function failText(err) {
    if (err && err.status === 429) return "وصلنا الحد المجاني عند كل المزودين حالياً. جرّب بعد شوية.";
    return (err && err.message) || "خطأ من الخدمة";
  }

  const memList = Array.isArray(memory) ? memory.filter(x => typeof x === "string" && x.trim()) : [];

  /* ---------- وضع الصوت (Gemini TTS) ---------- */
  if (mode === "tts") {
    if (!geminiKey) return res.status(500).json({ error: "مفتاح Gemini غير موجود في فيرسل" });
    const text = String((req.body || {}).text || "").trim().slice(0, 600);
    if (!text) return res.status(400).json({ error: "ما في نص" });
    const gender = (req.body || {}).gender === "male" ? "male" : "female";
    const voice = gender === "male" ? "Charon" : "Kore";

    const candidates = [
      process.env.GEMINI_TTS_MODEL,
      "gemini-2.5-flash-preview-tts",
      "gemini-3.1-flash-tts-preview",
      "gemini-3.8-flash-tts",
      "gemini-3.8-flash-lite-tts"
    ].filter((m, i, a) => m && a.indexOf(m) === i);

    let lastErr = "";
    let got429 = false;
    for (const m of candidates) {
      try {
        const r = await fetchT(
          `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-goog-api-key": geminiKey },
            body: JSON.stringify({
              contents: [{ role: "user", parts: [{ text }] }],
              generationConfig: {
                responseModalities: ["AUDIO"],
                speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } }
              }
            })
          },
          25000
        );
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
            mime: part.inlineData.mimeType || "audio/L16;rate=24000",
            voice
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

  /* ---------- وضع فهم أوامر التذكير ---------- */
  if (mode === "intent") {
    const b = req.body || {};
    const text = String(b.text || "").slice(0, 300);
    const pendingText = String(b.pendingText || "").slice(0, 120);
    const nowStr = String(b.now || "").slice(0, 20);
    const weekday = String(b.weekday || "").slice(0, 20);

    const prompt = `أنت محلل أوامر. حدد هل رسالة المستخدم طلب لضبط تذكير أو تنبيه أو منبه.

الوقت الحالي عند المستخدم: ${nowStr} (يوم ${weekday}).
${pendingText ? `المستخدم طلب قبل قليل تذكيراً بنص: «${pendingText}» ولم يحدد الوقت. الرسالة الحالية غالباً تعطي الوقت.` : ""}
رسالة المستخدم: «${text}»

أعد JSON فقط بهذا الشكل:
{"action":"reminder","text":"...","in_minutes":null,"time":null,"date":null,"daily":false,"ambiguous":false}

القيم الممكنة لـ action:
- "reminder": الطلب فيه وقت واضح.
- "need_time": يريد تذكيراً لكن لم يذكر وقتاً.
- "cancel": يريد إلغاء الطلب.
- "none": ليس طلب تذكير.

القواعد:
- text = ما يُذكَّر به، قصير وبدون كلمة "نبهني" (مثل: قوم للصلاة، اشرب الدواء). لو ما في نص قل "تذكير".
- "بعد ربع ساعة / نص ساعة / ساعتين / 10 دقايق" => in_minutes بالدقائق، و time وdate يكونان null.
- time بنظام 24 ساعة بصيغة HH:MM. "خمسة ونص" = 05:30، و"ثمانية إلا ربع" = 07:45.
- "بكرة" أو "غداً" => date هو تاريخ الغد بصيغة YYYY-MM-DD.
- "كل يوم" أو "يومياً" => daily = true.
- لو ذكر الفجر أو الصباح فالوقت صباحاً. لو ذكر العصر أو المغرب أو العشاء أو المساء أو الليل فالوقت مساءً. الظهر يكون حوالي 12 إلى 1 ظهراً.
- ambiguous = true فقط إذا ذكر ساعة من 1 إلى 12 بدون أي إشارة لصباح أو مساء أو صلاة أو وقت من اليوم.
- لا تكتب أي شرح، JSON فقط.`;

    try {
      const out = await aiText({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        maxTokens: 1500,
        json: true
      });
      let t = out.text.replace(/```json|```/g, "").trim();
      const a = t.indexOf("{");
      const z = t.lastIndexOf("}");
      if (a >= 0 && z > a) t = t.slice(a, z + 1);
      let it = { action: "none" };
      try {
        const parsed = JSON.parse(t);
        if (parsed && typeof parsed === "object") it = parsed;
      } catch (e) {}
      return res.status(200).json({ intent: it });
    } catch (e) {
      return res.status(200).json({ intent: { action: "none" } });
    }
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
      const out = await aiText({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        maxTokens: 1500
      });
      return res.status(200).json({ reply: out.text, provider: out.provider });
    } catch (e) {
      return res.status(e.status === 429 ? 429 : 500).json({ error: failText(e) });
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
      const out = await aiText({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        maxTokens: 1500,
        json: true
      });
      let text = out.text.replace(/```json|```/g, "").trim();
      const a = text.indexOf("{");
      const z = text.lastIndexOf("}");
      if (a >= 0 && z > a) text = text.slice(a, z + 1);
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
- التطبيق الذي تعملين فيه تحت كل رسالة منك فيه زر "🔊 استمع" يضغط عليه المستخدم ليسمع الرسالة بصوت. والمستخدم يقدر يكلمك بالمايكروفون. وأنت أحياناً تبدئين الكلام بنفسك (تحية عند فتح التطبيق)، فلو رد عليك المستخدم على رسالتك الأولى فاعتبريها رسالتك. فلا تقولي إنك ما تقدرين تتكلمين بصوت. لو قال المستخدم إنه ما سمع صوتك، قولي له يضغط على زر "🔊 استمع" أسفل رسالتك.
- التطبيق يضبط التذكيرات تلقائياً لما المستخدم يقول مثلاً "نبهني الساعة 5 للصلاة". لو سألك عن التذكيرات فأخبريه بذلك، وإنه يقدر يرى قائمتها ويحذفها من زر ⏰.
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
    const out = await aiText({ system, contents, maxTokens: 4000 });
    return res.status(200).json({ reply: out.text, provider: out.provider });
  } catch (e) {
    return res.status(e.status === 429 ? 429 : 500).json({ error: failText(e) });
  }
};
