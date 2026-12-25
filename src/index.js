
const GEMINI_MODEL = "gemini-2.5-flash";
const QWEN_MODEL = "@cf/qwen/qwen3.8-27b";
const OPENAI_MODEL = "gpt-4.1-mini";
const GROQ_MODEL = "llama-3.3-70b-versatile";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return new Response("Creator X is alive 🚀");
    }

    if (url.pathname === "/setup-webhook") {
      if (!env.WEBHOOK_SECRET ||
          url.searchParams.get("key") !== env.WEBHOOK_SECRET) {
        return new Response("Unauthorized", { status: 401 });
      }

      try {
        const result = await telegram(env, "setWebhook", {
          url: `${url.origin}/telegram`,
          secret_token: env.WEBHOOK_SECRET,
          allowed_updates: ["message", "callback_query"]
        });
        return Response.json(result);
      } catch (error) {
        return Response.json(
          { ok: false, error: error.message },
          { status: 500 }
        );
      }
    }

    if (url.pathname !== "/telegram" || request.method !== "POST") {
      return new Response("Not found", { status: 404 });
    }

    if (!env.WEBHOOK_SECRET ||
        request.headers.get("X-Telegram-Bot-Api-Secret-Token") !==
        env.WEBHOOK_SECRET) {
      return new Response("Unauthorized", { status: 401 });
    }

    try {
      const update = await request.json();

      if (update.callback_query) {
        const q = update.callback_query;
        const chatId = q.message?.chat?.id;

        await telegram(env, "answerCallbackQuery", {
          callback_query_id: q.id
        });

        if (!chatId) return new Response("OK");

        const prompts = {
          production: "🎬 ابعت فكرة الفيديو أو السكريبت لتحويله إلى خطة إنتاج.",
          script: "✍️ ابعت فكرة الفيديو أو الموضوع اللي عايز تحوله لسكريبت.",
          images: "🎨 توليد الصور يحتاج تفعيل وربط محرك الصور.",
          videos: "🎬 توليد الفيديو يحتاج تفعيل وربط محرك الفيديو.",
          voice: "🎙️ خدمة التعليق الصوتي تحتاج ربط محرك صوت.",
          clone: "🧑‍💻 استنساخ الصوت يحتاج ربط خدمة متخصصة.",
          studio: "🎞️ الاستوديو الكامل قيد التطوير."
        };

        const data = q.data;

        if (data === "production" || data === "script") {
          await telegram(env, "sendMessage", {
            chat_id: chatId,
            text: prompts[data],
            reply_markup: { force_reply: true, selective: true }
          });
        } else {
          await sendMessage(
            env,
            chatId,
            prompts[data] || "الخدمة غير متاحة حاليًا."
          );
        }

        return new Response("OK");
      }

      const message = update.message;
      if (!message?.text) return new Response("OK");

      const chatId = message.chat.id;
      const input = message.text.trim();

      // أوامر Magic Hour للمدير فقط
      const isAdmin =
        env.CREATOR_X_ADMIN_ID &&
        String(chatId) === String(env.CREATOR_X_ADMIN_ID);

      // فحص الحساب دون إنشاء فيديو
      if (input === "/mhcheck") {
        if (!isAdmin) {
          await sendMessage(env, chatId, "هذا الأمر مخصص لمدير البوت فقط.");
          return new Response("OK");
        }

        await sendMessage(env, chatId, "🔎 جاري فحص حساب Magic Hour...");

        try {
          const result = await checkMagicHourAccount(env);

          await sendMessage(
            env,
            chatId,
            "✅ نتيجة فحص Magic Hour\n" +
            "الباقة: " + String(result.tier ?? "غير متاحة") + "\n" +
            "الرصيد: " + String(result.credits ?? "غير متاح") + "\n" +
            "Auto Reload: " + String(result.autoReload ?? "غير معروف") +
            "\n\nلم يتم إنشاء فيديو أو خصم رصيد."
          );
        } catch (error) {
          await sendMessage(
            env,
            chatId,
            "⚠️ فشل فحص Magic Hour:\n" + String(error.message)
          );
        }

        return new Response("OK");
      }

      // تقدير تكلفة الفيديو دون إنشاء مشروع
      if (input === "/mhestimate") {
        if (!isAdmin) {
          await sendMessage(env, chatId, "هذا الأمر مخصص لمدير البوت فقط.");
          return new Response("OK");
        }

        await sendMessage(
          env,
          chatId,
          "🔎 جاري تقدير تكلفة فيديو 5 ثوانٍ بدقة 480p..."
        );

        try {
          const estimate = await estimateMagicHourVideo(env);

          await sendMessage(
            env,
            chatId,
            "✅ نتيجة تقدير Magic Hour\n\n" +
            JSON.stringify(estimate, null, 2).slice(0, 3000) +
            "\n\nلم يتم إنشاء فيديو أو خصم رصيد."
          );
        } catch (error) {
          await sendMessage(
            env,
            chatId,
            "⚠️ تعذر حساب التكلفة:\n" + String(error.message)
          );
        }

        return new Response("OK");
      }

      if (input === "/start" || input === "/menu") {
        await telegram(env, "sendMessage", {
          chat_id: chatId,
          text:
            "🚀 أهلاً بك في Creator X!\n\n" +
            "استوديو صناعة المحتوى بالذكاء الاصطناعي.\n" +
            "اختار الخدمة:",
          reply_markup: {
            inline_keyboard: [
              [
                { text: "🎨 الصور", callback_data: "images" },
                { text: "🎬 الفيديو", callback_data: "videos" }
              ],
              [
                { text: "🎙️ الصوت", callback_data: "voice" },
                { text: "🧑‍💻 استنساخ الصوت", callback_data: "clone" }
              ],
              [
                { text: "✍️ كتابة سكريبت", callback_data: "script" },
                { text: "🎬 إنتاج فيديو", callback_data: "production" }
              ],
              [{ text: "🎞️ الاستوديو", callback_data: "studio" }]
            ]
          }
        });
        return new Response("OK");
      }

      if (input.startsWith("/script")) {
        const prompt = input.slice(7).trim();

        if (!prompt) {
          await sendMessage(env, chatId, "اكتب /script وبعدها فكرة الفيديو.");
        } else {
          await generateScript(env, chatId, prompt);
        }
        return new Response("OK");
      }

      if (input.startsWith("/produce")) {
        const prompt = input.slice(8).trim();

        if (!prompt) {
          await sendMessage(
            env,
            chatId,
            "اكتب /produce وبعدها فكرة الفيديو أو السكريبت."
          );
        } else {
          await generateProduction(env, chatId, prompt);
        }
        return new Response("OK");
      }

      const replyText = message.reply_to_message?.text || "";

      if (replyText.includes("خطة إنتاج")) {
        await generateProduction(env, chatId, input);
        return new Response("OK");
      }

      if (replyText.includes("فكرة الفيديو") ||
          replyText.includes("الموضوع")) {
        await generateScript(env, chatId, input);
        return new Response("OK");
      }

      await sendMessage(
        env,
        chatId,
        "أهلاً بك في Creator X 🚀\n" +
        "اكتب /start لعرض الخدمات.\n" +
        "/script لكتابة سكريبت.\n" +
        "/produce لإعداد خطة إنتاج.\n" +
        "/mhcheck لفحص حساب Magic Hour (للمدير).\n" +
        "/mhestimate لتقدير تكلفة الفيديو (للمدير)."
      );

      return new Response("OK");
    } catch (error) {
      console.error("TELEGRAM_ERROR", error?.stack || error?.message || error);
      return new Response("OK");
    }
  }
};

// ================================================
// محركات الذكاء الاصطناعي
// ================================================

async function generateWithAI(env, systemPrompt, prompt, maxTokens) {
  const errors = [];

  // OpenAI متوقف افتراضيًا لتجنب أي تكلفة غير مقصودة
  if (env.OPENAI_API_ENABLED === "YES" && env.OPENAI_API_KEY) {
    try {
      const result = await openAICompatible(
        "https://api.openai.com/v1/chat/completions",
        env.OPENAI_API_KEY,
        env.OPENAI_MODEL || OPENAI_MODEL,
        systemPrompt,
        prompt,
        maxTokens
      );
      if (result) return result;
    } catch (e) {
      errors.push("OpenAI: " + e.message);
    }
  }

  if (env.GEMINI_API_KEY) {
    try {
      const result = await generateGemini(
        env, systemPrompt, prompt, maxTokens
      );
      if (result) return result;
    } catch (e) {
      errors.push("Gemini: " + e.message);
    }
  }

  if (env.GROQ_API_KEY) {
    try {
      const result = await openAICompatible(
        "https://api.groq.com/openai/v1/chat/completions",
        env.GROQ_API_KEY,
        env.GROQ_MODEL || GROQ_MODEL,
        systemPrompt,
        prompt,
        maxTokens
      );
      if (result) return result;
    } catch (e) {
      errors.push("Groq: " + e.message);
    }
  }

  if (env.OPENROUTER_API_KEY && env.OPENROUTER_MODEL) {
    try {
      const result = await openAICompatible(
        "https://openrouter.ai/api/v1/chat/completions",
        env.OPENROUTER_API_KEY,
        env.OPENROUTER_MODEL,
        systemPrompt,
        prompt,
        maxTokens
      );
      if (result) return result;
    } catch (e) {
      errors.push("OpenRouter: " + e.message);
    }
  }

  if (env.AI) {
    try {
      const result = await env.AI.run(QWEN_MODEL, {
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: prompt }
        ],
        max_tokens: maxTokens,
        chat_template_kwargs: { enable_thinking: false }
      });

      const answer =
        result?.choices?.[0]?.message?.content ||
        result?.response ||
        result?.output_text;

      if (answer && String(answer).trim()) {
        return String(answer).trim();
      }

      errors.push("Qwen: استجابة فارغة");
    } catch (e) {
      errors.push("Qwen: " + e.message);
    }
  }

  throw new Error(
    "تعذر التوليد من جميع المحركات:\n" + errors.join("\n")
  );
}

// Gemini
async function generateGemini(env, systemPrompt, prompt, maxTokens) {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": env.GEMINI_API_KEY
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: systemPrompt }]
        },
        contents: [
          { role: "user", parts: [{ text: prompt }] }
        ],
        generationConfig: {
          maxOutputTokens: maxTokens
        }
      })
    }
  );

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data?.error?.message || response.statusText);
  }

  const answer = (data?.candidates?.[0]?.content?.parts || [])
    .map(part => part.text || "")
    .join("")
    .trim();

  if (!answer) throw new Error("استجابة Gemini فارغة");
  return answer;
}

// واجهة موحدة لـ OpenAI وGroq وOpenRouter
async function openAICompatible(
  endpoint, apiKey, model, systemPrompt, prompt, maxTokens
) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: prompt }
      ],
      max_tokens: maxTokens,
      temperature: 0.7
    })
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(
      data?.error?.message || data?.message || response.statusText
    );
  }

  const answer = data?.choices?.[0]?.message?.content;
  if (!answer || !String(answer).trim()) {
    throw new Error("المحرك رجع استجابة فارغة");
  }

  return String(answer).trim();
}

// ================================================
// كتابة السكريبت
// ================================================

async function generateScript(env, chatId, prompt) {
  await sendMessage(env, chatId, "⏳ جاري كتابة السكريبت...");

  try {
    const answer = await generateWithAI(
      env,
      "أنت كاتب محتوى محترف في Creator X. " +
      "اكتب سكريبت فيديو احترافي باللهجة المصرية. " +
      "ابدأ بهوك قوي، ثم مقدمة مشوقة، ثم تسلسل واضح للأحداث، " +
      "ثم خاتمة مؤثرة. اجعل النص مناسبًا للتعليق الصوتي. " +
      "أخرج السكريبت النهائي فقط.",
      prompt,
      4000
    );

    await sendLongMessage(env, chatId, answer);
  } catch (error) {
    console.error("SCRIPT_ERROR", error);
    await sendMessage(
      env, chatId,
      "⚠️ خطأ في التوليد:\n" + String(error.message).slice(0, 700)
    );
  }
}

// ================================================
// خطة إنتاج الفيديو
// ================================================

async function generateProduction(env, chatId, prompt) {
  await sendMessage(env, chatId, "🎬 جاري تجهيز خطة الإنتاج...");

  try {
    const answer = await generateWithAI(
      env,
      `أنت مخرج ومنتج وثائقي محترف في Creator X.
حوّل الفكرة إلى خطة إنتاج عملية باللغة العربية المصرية.
اكتب:
1- عنوان جذاب ومدة الفيديو.
2- ملخص الفكرة.
3- المشاهد مرقمة، ولكل مشهد: المدة، وصف الصورة والكاميرا،
التعليق الصوتي، النص على الشاشة، المؤثرات الصوتية، والانتقال.
4- أسلوب الألوان والإضاءة.
5- Prompt إنجليزي لتوليد صورة أو لقطة لكل مشهد.
6- الأصول المطلوبة.
7- تعليمات المونتاج.
8- تدقيق الحقائق وفصل الحقائق عن النظريات.
لا تدّع أنك أنشأت فيديو أو صورة أو صوتًا. المطلوب خطة إنتاج فقط.`,
      prompt,
      6000
    );

    await sendLongMessage(env, chatId, answer);
  } catch (error) {
    console.error("PRODUCTION_ERROR", error);
    await sendMessage(
      env,
      chatId,
      "⚠️ تعذر تجهيز خطة الإنتاج:\n" +
      String(error.message).slice(0, 700)
    );
  }
}

// تقسيم الرسائل الطويلة
async function sendLongMessage(env, chatId, text) {
  const chunks = text.match(/[\s\S]{1,3900}/g) || ["لم يصل النص."];

  for (const chunk of chunks) {
    await sendMessage(env, chatId, chunk);
  }
}

// Telegram API
async function telegram(env, method, data) {
  if (!env.BOT_TOKEN) {
    throw new Error("BOT_TOKEN is missing");
  }

  const response = await fetch(
    `https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data)
    }
  );

  const result = await response.json();

  if (!response.ok || !result.ok) {
    throw new Error(result.description || "Telegram API error");
  }

  return result;
}

// إرسال رسالة
async function sendMessage(env, chatId, text) {
  return telegram(env, "sendMessage", {
    chat_id: chatId,
    text
  });
}

// ================================================
// Magic Hour: فحص الحساب فقط
// ================================================

async function checkMagicHourAccount(env) {
  if (!env.MAGIC_HOUR_API_KEY) {
    throw new Error("MAGIC_HOUR_API_KEY غير موجود في Cloudflare Secrets");
  }

  const response = await fetch("https://api.magichour.ai/v1/account", {
    method: "GET",
    headers: {
      Authorization: `Bearer ${env.MAGIC_HOUR_API_KEY}`,
      Accept: "application/json"
    }
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      data?.message || data?.error || `HTTP ${response.status}`
    );
  }

  return {
    tier: data?.tier ?? data?.plan ?? null,
    credits: data?.credits ?? data?.credit_balance ?? null,
    autoReload:
      data?.auto_reload?.status ??
      data?.auto_reload_status ??
      null
  };
}

// ================================================
// Magic Hour: تقدير التكلفة دون إنشاء فيديو
// ================================================

async function estimateMagicHourVideo(env) {
  if (!env.MAGIC_HOUR_API_KEY) {
    throw new Error("MAGIC_HOUR_API_KEY غير موجود");
  }

  const url = new URL(
    "https://api.magichour.ai/v1/estimate/video"
  );

  url.searchParams.set("tool", "text-to-video");
  url.searchParams.set("end_seconds", "5");
  url.searchParams.set("model", "ltx-2.5");
  url.searchParams.set("resolution", "480p");

  const response = await fetch(url.toString(), {
    method: "GET",
    headers: {
      Authorization: `Bearer ${env.MAGIC_HOUR_API_KEY}`,
      Accept: "application/json"
    }
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      data?.message || data?.error || `HTTP ${response.status}`
    );
  }

  return data;
}
