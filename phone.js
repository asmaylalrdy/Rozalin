(function () {
  if (typeof window.Android === "undefined" || typeof Android.readSms !== "function") return;

  /* ---------- إصلاح: لا تقرأ الأيقونات ---------- */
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

  const parse = s => { try { return JSON.parse(s); } catch (e) { return { error: "failed" }; } };
  const NEED = "اسمح بالصلاحية من النافذة اللي ظهرت، ثم أعد الأمر. ولو ما ظهرت نافذة، افعلها من إعدادات الجوال، التطبيقات، روزالين، الأذونات.";

  /* ---------- اختيار صوت المرأة وصوت الرجل ---------- */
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
      const who = settings.gender === "female" ? "المرأة 👩" : "الرجل 👨";
      voiceInfoEl.textContent = "أصوات عربية: " + voicesList.length +
        ". القائمة الآن تختار صوت " + who + ". جرّب الأصوات واختر الأنسب، ثم غيّر زر 👩/👨 واختر للثاني.";
    };

    oDevVoiceEl.addEventListener("change", () => {
      settings[voiceKey()] = oDevVoiceEl.value;
      saveSettings();
      speak("أهلاً، أنا روزالين. كيف صوتي؟");
    });
  }

  function reply(text, always) {
    addBubble(text, "bot");
    if (always || settings.auto) speak(text);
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

  /* ---------- اختيار جهة الاتصال ---------- */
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

  function contactProblem(c, name) {
    if (c === "permission") return NEED;
    if (c === "cancel") return "تمام، لغيت.";
    if (c === "failed") return "ما قدرت أقرأ جهات الاتصال.";
    if (!c) return "ما لقيت «" + name + "» في جهات اتصالك.";
    return "";
  }

  function intl(number) {
    let n = number.replace(/[^\d+]/g, "");
    if (n.startsWith("+")) return n.slice(1);
    if (n.startsWith("00")) return n.slice(2);
    if (n.startsWith("0")) return "249" + n.slice(1);
    return n;
  }

  /* ---------- الاتصال ---------- */
  function doCall(raw, name) {
    userSaid(raw);
    const c = pickContact(name);
    const problem = contactProblem(c, name);
    if (problem) return reply(problem);
    if (!confirm("أتصل بـ " + c.name + "؟\n" + c.number)) return reply("تمام، لغيت.");
    const r = Android.call(c.number);
    if (r === "permission") return reply(NEED);
    reply(r === "ok" ? "جاري الاتصال بـ " + c.name : "ما قدرت أتصل.");
  }

  /* ---------- إرسال رسالة ---------- */
  const SEP = /\s+(?:و?قول|و?قولي)\s+(?:له|ليه|لها|ليها)\s+|\s+(?:تقول|وتقول|فيها|نصها|وقول|وقولي)\s+|\s*[:：]\s*/;

  function doSend(raw, rest, whatsapp) {
    const m = rest.match(SEP);
    const name = m ? rest.slice(0, m.index) : rest;
    let body = m ? rest.slice(m.index + m[0].length).trim() : "";
    userSaid(raw);
    const c = pickContact(name);
    const problem = contactProblem(c, name);
    if (problem) return reply(problem);
    if (!body) body = (prompt("اكتب نص الرسالة إلى " + c.name + ":") || "").trim();
    if (!body) return reply("تمام، لغيت.");

    if (whatsapp) {
      Android.openLink("https://wa.me/" + intl(c.number) + "?text=" + encodeURIComponent(body));
      return reply("فتحت ليك واتساب والرسالة جاهزة، اضغط إرسال.");
    }
    if (!confirm("أرسل إلى " + c.name + " (" + c.number + "):\n\n" + body)) return reply("تمام، لغيت.");
    const r = Android.sendSms(c.number, body);
    if (r === "permission") return reply(NEED);
    reply(r === "ok" ? "أرسلت الرسالة إلى " + c.name : "ما قدرت أرسل الرسالة.");
  }

  /* ---------- قراءة الرسائل ---------- */
  function doRead(raw, cmd) {
    userSaid(raw);
    const from = (cmd.match(/\sمن\s+(.+)$/) || [])[1];
    const single = /رسالة|رساله/.test(cmd) && !/رسائل|رسايل/.test(cmd);
    const res = parse(Android.readSms(from ? 100 : (single ? 1 : 5), true));
    if (res.error) return reply(res.error === "permission" ? NEED : "ما قدرت أقرأ الرسائل.");
    let items = res.items || [];
    if (from) {
      const q = from.trim().toLowerCase();
      items = items.filter(x => (x.name + " " + x.from).toLowerCase().includes(q)).slice(0, single ? 1 : 3);
    }
    if (!items.length) return reply("ما لقيت رسائل.");
    reply(items.map(x => "رسالة من " + x.name + ":\n" + x.body).join("\n\n"), true);
  }

  /* ---------- فتح التطبيقات ---------- */
  const APPS = {
    "واتساب": ["com.whatsapp", "com.whatsapp.w4b"],
    "واتس": ["com.whatsapp", "com.whatsapp.w4b"],
    "يوتيوب": ["com.google.android.youtube"],
    "فيسبوك": ["com.facebook.katana", "com.facebook.lite"],
    "فيس": ["com.facebook.katana", "com.facebook.lite"],
    "فيس بوك": ["com.facebook.katana", "com.facebook.lite"],
    "ماسنجر": ["com.facebook.orca"],
    "تلقرام": ["org.telegram.messenger"],
    "تيليجرام": ["org.telegram.messenger"],
    "تليجرام": ["org.telegram.messenger"],
    "انستقرام": ["com.instagram.android"],
    "انستغرام": ["com.instagram.android"],
    "جيميل": ["com.google.android.gm"],
    "ايميل": ["com.google.android.gm"],
    "كروم": ["com.android.chrome"],
    "باينانس": ["com.binance.dev"],
    "بايننس": ["com.binance.dev"]
  };

  function tryOpen(raw, name) {
    const key = name.replace(/^ال/, "").replace(/^[إأ]/, "ا").trim();
    let ok = (APPS[key] || []).some(p => Android.openPackage(p));
    if (!ok) ok = Android.openByLabel(name) || (key !== name && Android.openByLabel(key));
    if (!ok) return false;
    userSaid(raw);
    addBubble("فتحت ليك " + name, "bot");
    return true;
  }

  /* ---------- فهم الأمر ---------- */
  function handle(raw) {
    const cmd = clean(raw);
    let m;

    m = cmd.match(/^(?:اتصل|اتصلي|أتصل|إتصل|اضرب لي|اضربي لي)(?:\s+(?:لي|ليا))?\s+(?:(?:على|علي|في)\s+|ب\s+)?(.+)$/);
    if (m) { doCall(raw, m[1]); return true; }

    m = cmd.match(/^(?:ارسل|أرسل|ارسلي|أرسلي|رسل|رسلي|ابعت|ابعتي)\s+(?:لي\s+)?(?:(?:رسالة|رساله|مسج)(?:\s+(?:نصية|واتساب|واتس اب|واتس))?|(?:في\s+)?(?:واتساب|واتس اب|واتس))\s+(?:(?:الى|إلى|على)\s+|ل\s+)?(.+)$/);
    if (m) { doSend(raw, m[1], /واتس/.test(cmd.slice(0, cmd.length - m[1].length))); return true; }

    m = cmd.match(/^(?:رد|ردي)\s+(?:على|علي)\s+(.+)$/);
    if (m && SEP.test(m[1])) { doSend(raw, m[1], false); return true; }

    if (/^(اقرا|اقرأ|إقرأ|اقري|اقرئي|شوف|شوفي|وريني|ورني|اعرض|اعرضي|هات)\S*\s+.{0,20}?(رسال|رسائل|رسايل|مسج)/.test(cmd) && !/[اإ]يميل|واتس/.test(cmd)) {
      doRead(raw, cmd);
      return true;
    }

    m = cmd.match(/^(?:افتح|افتحي|أفتح|شغل|شغلي)\s+.*يوتيوب\s+(?:و\s*)?(?:ابحث|ابحثي|فتش|فتشي)\s+(?:لي\s+)?(?:عن|على)\s+(.+)$/);
    if (m) {
      userSaid(raw);
      Android.openLink("https://www.youtube.com/results?search_query=" + encodeURIComponent(m[1]));
      addBubble("بحثت ليك في يوتيوب عن " + m[1], "bot");
      return true;
    }

    m = cmd.match(/^(?:افتح|افتحي|أفتح|شغل|شغلي)\s+(?:لي\s+)?(?:تطبيق\s+|برنامج\s+)?(.+)$/);
    if (m) return tryOpen(raw, m[1].trim());

    return false;
  }

  const originalSend = sendMsg;
  sendMsg = async function () {
    const raw = inputEl.value.trim();
    if (raw && handle(raw)) return;
    return originalSend();
  };

  /* ---------- تنبيه بالرسائل الجديدة (والتطبيق مفتوح) ---------- */
  let seen = Number(localStorage.getItem("rz_sms_seen") || 0);
  function checkSms() {
    if (document.visibilityState !== "visible") return;
    const res = parse(Android.readSms(5, false));
    if (res.error || !res.items || !res.items.length) return;
    const fresh = seen ? res.items.filter(x => x.date > seen).reverse() : [];
    seen = Math.max(seen, res.items[0].date);
    localStorage.setItem("rz_sms_seen", String(seen));
    if (fresh.length) reply(fresh.map(x => "وصلتك رسالة من " + x.name + ":\n" + x.body).join("\n\n"), true);
  }
  setInterval(checkSms, 20000);
  checkSms();

  if (!localStorage.getItem("rz_perm_asked")) {
    localStorage.setItem("rz_perm_asked", "1");
    Android.requestPhonePermissions();
  }
})();
