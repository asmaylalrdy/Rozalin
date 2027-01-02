(function () {
  if (typeof window.Android === "undefined" || typeof Android.dial !== "function") return;

  cleanForSpeech = function (t) {
    return String(t)
      .replace(/https?:\/\/\S+/g, " ")
      .replace(/^\s*[A-Za-z]+[,.!]?\s*/, "")
      .replace(/[*_#`>~|]/g, " ")
      .replace(/[\p{Extended_Pictographic}\u{2300}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/gu, " ")
      .replace(/\n+/g, ". ")
      .replace(/\s+/g, " ")
      .trim();
  };

  /* ---------- إرجاع صوت روزالين الأول (مرة واحدة) ---------- */
  if (!localStorage.getItem("rz_v3")) {
    settings.voiceSrc = "gemini";
    settings.auto = true;
    saveSettings();
    localStorage.setItem("rz_v3", "1");
    refreshButtons();
  }

  const parse = s => { try { return JSON.parse(s); } catch (e) { return { error: "failed" }; } };

  /* ---------- أصوات الجوال الاحتياطية ---------- */
  if (typeof Android.listVoices === "function") {
    const voiceKey = () => settings.gender === "female" ? "voiceF" : "voiceM";
    const originalSpeak = speak;
    speak = function (text) {
      Android.setVoice(settings[voiceKey()] || "");
      return originalSpeak(text);
    };
    populateVoices = function () {
      const list = parse(Android.listVoices());
      const voicesList = Array.isArray(list) ? list : [];
      oDevVoiceEl.innerHTML = "";
      const auto = document.createElement("option");
      auto.value = "";
      auto.textContent = "تلقائي";
      oDevVoiceEl.appendChild(auto);
      voicesList.forEach((v, i) => {
        const o = document.createElement("option");
        o.value = v.name;
        o.textContent = "صوت " + (i + 1) + " " + v.country + (v.network ? " (يحتاج نت)" : " (بدون نت)");
        oDevVoiceEl.appendChild(o);
      });
      oDevVoiceEl.value = settings[voiceKey()] || "";
      voiceInfoEl.textContent = "أصوات الجوال العربية (احتياطية لما تخلص حصة Gemini): " + voicesList.length;
    };
    oDevVoiceEl.addEventListener("change", () => {
      settings[voiceKey()] = oDevVoiceEl.value;
      saveSettings();
      Android.setVoice(oDevVoiceEl.value);
      Android.speak("أهلاً، أنا روزالين. كيف صوتي؟", 1);
    });
  }

  /* ---------- زر الإغلاق ---------- */
  const style = document.createElement("style");
  style.textContent = "header{padding:8px} header h1{font-size:15px} .hbtns{gap:3px} .hbtns button{padding:5px 6px;font-size:15px}";
  document.head.appendChild(style);
  const closeBtn = document.createElement("button");
  closeBtn.textContent = "✖";
  closeBtn.title = "إغلاق";
  closeBtn.onclick = () => { stopSpeaking(); Android.closeApp(); };
  document.querySelector(".hbtns").appendChild(closeBtn);

  function reply(text) {
    addBubble(text, "bot");
    if (settings.auto) speak(text);
  }
  function userSaid(text) {
    inputEl.value = "";
    stopSpeaking();
    addBubble(text, "user");
  }

  function clean(t) {
    return t
      .replace(/[\u064B-\u065F\u0670]/g, "")
      .replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d))
      .replace(/^\s*(يا\s+)?روزالين[\s،,]*/, "")
      .replace(/^\s*(لو سمحتي|لو سمحت|من فضلك)[\s،,]*/, "")
      .replace(/[.؟?!،]+\s*$/, "")
      .trim();
  }

  /* ---------- جهات الاتصال (عند الحاجة فقط) ---------- */
  let pending = null;
  window.onContactsReady = () => {
    if (!pending) return;
    inputEl.value = pending;
    pending = null;
    sendMsg();
  };
  window.onContactsDenied = () => {
    pending = null;
    reply("تمام، ما حأفتح جهات الاتصال. تقدر تقول لي الرقم مباشرة.");
  };

  function pickContact(name) {
    name = name.trim();
    if (/^\+?[\d\s-]{3,}$/.test(name)) {
      const n = name.replace(/[\s-]/g, "");
      return { name: n, number: n };
    }
    const stripped = name.replace(/^لل/, "ال").replace(/^(ب|ل|لـ)\s*/, "");
    const tries = stripped !== name ? [stripped, name] : [name];
    for (const q of tries) {
      const res = parse(Android.findContacts(q));
      if (res.error) return res.error;
      const items = res.items || [];
      if (items.length === 1) return items[0];
      if (items.length > 1) {
        const list = items.map((c, i) => (i + 1) + ") " + c.name + " - " + c.number).join("\n");
        const ans = prompt("في أكثر من نتيجة، اكتب رقم الاختيار:\n" + list);
        const idx = parseInt(String(ans || "").replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d)), 10) - 1;
        return items[idx] || "cancel";
      }
    }
    return null;
  }

  function contactProblem(c, name, raw) {
    if (c === "permission") {
      pending = raw;
      return "عشان ألقى الاسم، اسمح لي بجهات الاتصال.";
    }
    if (c === "cancel") return "تمام، لغيت.";
    if (c === "failed") return "ما قدرت أقرأ جهات الاتصال.";
    if (!c) return "ما لقيت «" + name + "» في جهات اتصالك.";
    return "";
  }

  function intl(number) {
    const n = number.replace(/[^\d+]/g, "");
    if (n.startsWith("+")) return n.slice(1);
    if (n.startsWith("00")) return n.slice(2);
    if (n.startsWith("0")) return "249" + n.slice(1);
    return n;
  }

  /* ---------- الاتصال: يفتح شاشة الاتصال فقط ---------- */
  function doCall(raw, name) {
    userSaid(raw);
    const c = pickContact(name);
    const problem = contactProblem(c, name, raw);
    if (problem) return reply(problem);
    const ok = Android.dial(c.number);
    addBubble(ok ? "فتحت ليك رقم " + c.name + "، اضغط زر الاتصال." : "ما قدرت أفتح شاشة الاتصال.", "bot");
  }

  /* ---------- رسالة نصية عبر واتساب ---------- */
  function doText(raw, name, body) {
    userSaid(raw);
    if (!name) name = (prompt("الرسالة لمن؟ (اسم أو رقم)") || "").trim();
    if (!name) return reply("تمام، لغيت.");
    const c = pickContact(name);
    const problem = contactProblem(c, name, raw);
    if (problem) return reply(problem);
    if (!body) body = (prompt("اكتب نص الرسالة إلى " + c.name + ":") || "").trim();
    if (!body) return reply("تمام، لغيت.");
    Android.openLink("https://wa.me/" + intl(c.number) + "?text=" + encodeURIComponent(body));
    addBubble("فتحت ليك واتساب والرسالة جاهزة، راجعها واضغط إرسال.", "bot");
  }

  /* ---------- رسالة صوتية بصوت روزالين ---------- */
  async function doVoice(raw, name, body) {
    userSaid(raw);
    if (!body) body = (prompt("اكتب الكلام اللي تقوله الرسالة الصوتية:") || "").trim();
    if (!body) return reply("تمام، لغيت.");
    const wait = addBubble("أجهّز الرسالة الصوتية...", "bot");
    try {
      const audio = await fetchTTS(body.slice(0, 500));
      const r = Android.shareVoice(audio.data, audio.rate);
      if (r === "ok") setText(wait, "الرسالة الصوتية جاهزة، اختار " + (name || "الشخص") + " في واتساب واضغط إرسال.");
      else if (r === "old") setText(wait, "الرسالة الصوتية تحتاج أندرويد 10 أو أحدث.");
      else setText(wait, "ما قدرت أجهّز الملف الصوتي.");
    } catch (e) {
      setText(wait, explainError(e));
    }
  }

  const SEP = /\s+(?:وتقول|تقول|فيها|نصها|وقولي|وقول|قولي|قول)(?:\s+(?:له|ليه|لها|ليها))?\s+|\s*[:：]\s*/;
  const DROP = new Set(["لي", "ليا", "رسالة", "رساله", "الرسالة", "مسج", "صوتية", "صوتيه", "صوتي", "بصوتك", "فويس",
    "نصية", "نصيه", "مكتوبة", "واتساب", "الواتساب", "بالواتساب", "واتس", "الواتس", "في", "على", "علي", "عبر", "الى", "إلى", "ل"]);

  /* ---------- فتح التطبيقات الثلاثة ---------- */
  const APPS = {
    "واتساب": ["com.whatsapp", "com.whatsapp.w4b"],
    "واتس": ["com.whatsapp", "com.whatsapp.w4b"],
    "واتس اب": ["com.whatsapp", "com.whatsapp.w4b"],
    "يوتيوب": ["com.google.android.youtube"],
    "فيسبوك": ["com.facebook.katana", "com.facebook.lite"],
    "فيس بوك": ["com.facebook.katana", "com.facebook.lite"],
    "فيس": ["com.facebook.katana", "com.facebook.lite"]
  };

  function handle(raw) {
    const cmd = clean(raw);
    let m;

    m = cmd.match(/^(?:اتصل|اتصلي|أتصل|إتصل|اضرب لي|اضربي لي)(?:\s+(?:لي|ليا))?\s+(?:(?:على|علي|في)\s+|ب\s+)?(.+)$/);
    if (m) { doCall(raw, m[1]); return true; }

    m = cmd.match(/^(?:ارسل|أرسل|إرسل|ارسلي|أرسلي|رسل|رسلي|ابعت|ابعتي|سجل|سجلي)\s+(.+)$/);
    if (m) {
      const rest = m[1].replace(/واتس\s+اب/g, "واتساب");
      const sm = rest.match(SEP);
      const head = sm ? rest.slice(0, sm.index) : rest;
      const body = sm ? rest.slice(sm.index + sm[0].length).trim() : "";
      if (/(رسالة|رساله|مسج|واتس|صوتي|فويس|بصوتك)/.test(head)) {
        const name = head.split(/\s+/).filter(w => !DROP.has(w)).join(" ");
        if (/(صوتي|فويس|بصوتك)/.test(head)) doVoice(raw, name.replace(/^لل/, "ال").replace(/^ل/, ""), body);
        else doText(raw, name, body);
        return true;
      }
    }

    m = cmd.match(/^(?:افتح|افتحي|أفتح|شغل|شغلي)\s+.*يوتيوب\s+(?:و\s*)?(?:ابحث|ابحثي|فتش|فتشي)\s+(?:لي\s+)?(?:عن|على)\s+(.+)$/);
    if (m) {
      userSaid(raw);
      Android.openLink("https://www.youtube.com/results?search_query=" + encodeURIComponent(m[1]));
      addBubble("بحثت ليك في يوتيوب عن " + m[1], "bot");
      return true;
    }

    m = cmd.match(/^(?:افتح|افتحي|أفتح|شغل|شغلي)\s+(?:لي\s+)?(?:تطبيق\s+)?(.+)$/);
    if (m) {
      const name = m[1].trim();
      const apps = APPS[name] || APPS[name.replace(/^ال/, "")];
      if (apps) {
        userSaid(raw);
        const ok = apps.some(p => Android.openPackage(p));
        addBubble(ok ? "فتحت ليك " + name : "ما لقيت " + name + " مثبّت في جوالك.", "bot");
        return true;
      }
    }
    return false;
  }

  const originalSend = sendMsg;
  sendMsg = async function () {
    const raw = inputEl.value.trim();
    if (raw && handle(raw)) return;
    return originalSend();
  };
})();
