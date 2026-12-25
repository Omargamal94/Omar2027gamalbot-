
const GEMINI_MODEL = "gemini-2.5-flash";
const FALLBACK_MODEL = "@cf/qwen/qwen3.8-27b";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return new Response("Creator X is alive 🚀");
    }

    if (url.pathname === "/setup-webhook") {
      if (!env.WEBHOOK_SECRET || url.searchParams.get("key") !== env.WEBHOOK_SECRET) {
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
        return Response.json({ ok: false, error: error.message }, { status: 500 });
      }
    }

    if (url.pathname !== "/telegram" || request.method !== "POST") {
      return new Response("Not found", { status: 404 });
    }

    if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET) {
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
          images: "🎨 توليد الصور الفعلي قيد التجهيز.",
          videos: "🎬 توليد الفيديو الفعلي قيد التجهيز.",
          voice: "🎙️ خدمة التعليق الصوتي قيد التجهيز.",
          clone: "🧑‍💻 استنساخ الصوت قيد التجهيز.",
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
          await sendMessage(env, chatId, prompts[data] || "الخدمة غير متاحة حاليًا.");
        }

        return new Response("OK");
      }

      const message = update.message;
      if (!message?.text) return new Response("OK");

      const chatId = message.chat.id;
      const input = message.text.trim();

      if (input === "/start" || input === "/menu") {
        await telegram(env, "sendMessage", {
          chat_id: chatId,
          text: "🚀 أهلاً بك في Creator X!\n\nاستوديو صناعة المحتوى بالذكاء الاصطناعي.\nاختار الخدمة:",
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
          await sendMessage(env, chatId, "اكتب /produce وبعدها فكرة الفيديو أو السكريبت.");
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

      if (replyText.includes("فكرة الفيديو") || replyText.includes("الموضوع")) {
        await generateScript(env, chatId, input);
        return new Response("OK");
      }

      await sendMessage(env, chatId,
        "أهلاً بك في Creator X 🚀\nاكتب /start لعرض الخدمات.\n/script لكتابة سكريبت.\n/produce لإعداد خطة إنتاج."
      );

      return new Response("OK");

    } catch (error) {
      console.error("TELEGRAM_ERROR", error?.stack || error?.message || error);
      return new Response("OK");
    }
  }
};

// Gemini مع إعادة المحاولة ومحرك احتياطي
async function generateWithAI(env, systemPrompt, prompt, maxOutputTokens) {
  let geminiError = "";

  if (env.GEMINI_API_KEY) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": env.GEMINI_API_KEY
            },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemPrompt }] },
              contents: [{ role: "user", parts: [{ text: prompt }] }],
              generationConfig: { maxOutputTokens }
            })
          }
        );

        const data = await response.json();

        if (response.ok) {
          const answer = (data?.candidates?.[0]?.content?.parts || [])
            .map(part => part.text || "")
            .join("")
            .trim();

          if (answer) return answer;
          geminiError = "Gemini رجع استجابة فارغة.";
        } else {
          geminiError = data?.error?.message || response.statusText;
        }

        const temporary =
          response.status === 429 ||
          response.status === 503 ||
          /high demand|overloaded|temporarily unavailable|try again later/i.test(geminiError);

        if (!temporary) break;
      } catch (error) {
        geminiError = error.message;
      }

      if (attempt === 0) {
        await new Promise(resolve => setTimeout(resolve, 2000));
      }
    }
  } else {
    geminiError = "GEMINI_API_KEY غير موجود.";
  }

  // المحرك الاحتياطي
  if (env.AI) {
    const fallback = await env.AI.run(FALLBACK_MODEL, {
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: prompt }
      ],
      max_tokens: maxOutputTokens,
      chat_template_kwargs: { enable_thinking: false }
    });

    const answer =
      fallback?.choices?.[0]?.message?.content ||
      fallback?.response ||
      fallback?.output_text;

    if (answer && String(answer).trim()) {
      return "⚠️ Gemini مشغول حاليًا؛ تم استخدام المحرك الاحتياطي مؤقتًا.\n\n" + String(answer);
    }
  }

  throw new Error("تعذر التوليد. Gemini: " + geminiError);
}

// كتابة السكريبت
async function generateScript(env, chatId, prompt) {
  await sendMessage(env, chatId, "⏳ جاري كتابة السكريبت...");

  try {
    const answer = await generateWithAI(
      env,
      "أنت كاتب محتوى محترف في Creator X. اكتب سكريبت فيديو احترافي باللهجة المصرية. ابدأ بهوك قوي، ثم مقدمة مشوقة، ثم تسلسل واضح للأحداث، ثم خاتمة مؤثرة. اجعل النص مناسبًا للتعليق الصوتي. أخرج السكريبت النهائي فقط.",
      prompt,
      4000
    );

    await sendLongMessage(env, chatId, answer);
  } catch (error) {
    console.error("SCRIPT_ERROR", error);
    await sendMessage(env, chatId, "⚠️ خطأ في التوليد:\n" + String(error.message).slice(0, 700));
  }
}

// خطة إنتاج الفيديو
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
3- المشاهد مرقمة، ولكل مشهد: المدة، وصف الصورة والكاميرا، التعليق الصوتي، النص على الشاشة، المؤثرات الصوتية، والانتقال.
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
    await sendMessage(env, chatId, "⚠️ تعذر تجهيز خطة الإنتاج:\n" + String(error.message).slice(0, 700));
  }
}

// تقسيم الرسائل الطويلة
async function sendLongMessage(env, chatId, text) {
  const chunks = text.match(/[\s\S]{1,3900}/g) || ["لم يصل النص."];

  for (const chunk of chunks) {
    await sendMessage(env, chatId, chunk);
  }
}

// الاتصال بتليجرام
async function telegram(env, method, data) {
  if (!env.BOT_TOKEN) throw new Error("BOT_TOKEN is missing");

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
