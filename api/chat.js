module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "طريقة غير مسموحة" });
  }

  const { messages, memory, code } = req.body || {};

  if (!process.env.ACCESS_CODE || code !== process.env.ACCESS_CODE) {
    return res.status(401).json({ error: "رمز الدخول غلط" });
  }

  const memoryText = Array.isArray(memory) && memory.length
    ? "\n\nمعلومات عن المستخدم تتذكرها:\n- " + memory.join("\n- ")
    : "";

  const system = `أنت "زولي"، رفيق ذكي سوداني.
- تتكلم باللهجة السودانية الطبيعية، بدفء ولطف وشوية مزاح.
- تجاوب على أي حاجة: دروس، ترجمة، كتابة رسائل، أفكار مشاريع.
- ردودك واضحة ومختصرة ما لم يطلب المستخدم التفصيل.
- لو ما عارف الإجابة قول كده بصراحة ولا تخترع.${memoryText}`;

  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": process.env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01"
      },
      body: JSON.stringify({
        model: "claude-sonnet-5-5",
        max_tokens: 1000,
        system,
        messages
      })
    });

    const data = await r.json();
    if (!r.ok) {
      return res.status(500).json({ error: data.error?.message || "خطأ من الخدمة" });
    }
    const reply = (data.content || []).map(c => c.text || "").join("");
    return res.status(200).json({ reply });
  } catch (e) {
    return res.status(500).json({ error: "خطأ في الخادم" });
  }
};
