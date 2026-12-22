
const MODEL = "@cf/qwen/qwen3.8-27b";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return new Response("Creator X is alive 🚀");
    }

    if (url.pathname === "/setup-webhook") {
      if (
        !env.WEBHOOK_SECRET ||
        url.searchParams.get("key") !== env.WEBHOOK_SECRET
      ) {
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

    if (
      request.headers.get("X-Telegram-Bot-Api-Secret-Token") !==
      env.WEBHOOK_SECRET
    ) {
      return new Response("Unauthorized", { status: 401 });
    }

    try {
      const update = await request.json();

      // التعامل مع الأزرار
      if (update.callback_query) {
        const q = update.callback_query;
        const chatId = q.message?.chat?.id;

        await telegram(env, "answerCallbackQuery", {
          callback_query_id: q.id
        });

        if (!chatId) return new Response("OK");

        if (q.data === "production") {
          await telegram(env, "sendMessage", {
            chat_id: chatId,
            text:
              "🎬 ابعت فكرة الفيديو أو السكريبت الذي تريد تحويله إلى خطة إنتاج مشهدًا بمشهد.",
            reply_markup: {
              force_reply: true,
              selective: true
            }
          });
        } else if (q.data === "script") {
          await telegram(env, "sendMessage", {
            chat_id: chatId,
            text: "✍️ ابعت فكرة الفيديو أو الموضوع اللي عايز تحوله لسكريبت.",
            reply_markup: {
              force_reply: true,
              selective: true
            }
          });
        } else {
          const messages = {
            images: "🎨 خدمة توليد الصور قيد التجهيز.",
            videos: "🎬 خدمة توليد الفيديو الفعلي قيد التجهيز.",
            voice: "🎙️ خدمة الصوت قيد التجهيز.",
            clone: "🧑‍💻 خدمة استنساخ الصوت قيد التجهيز.",
            studio: "🎞️ الاستوديو الكامل قيد التطوير."
          };

          await sendMessage(
            env,
            chatId,
            messages[q.data] || "الخدمة غير متاحة حاليًا."
          );
        }

        return new Response("OK");
      }

      const message = update.message;

      if (!message?.text) {
        return new Response("OK");
      }

      const chatId = message.chat.id;
      const input = message.text.trim();

      // القائمة الرئيسية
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
              [
                { text: "🎞️ الاستوديو", callback_data: "studio" }
              ]
            ]
          }
        });

        return new Response("OK");
      }

      // أمر إنتاج الفيديو
      if (input.startsWith("/produce")) {
        const prompt = input.slice("/produce".length).trim();

        if (!prompt) {
          await sendMessage(
            env,
            chatId,
            "اكتب /produce وبعدها فكرة الفيديو أو الصق السكريبت."
          );
          return new Response("OK");
        }

        await generateProduction(env, chatId, prompt);
        return new Response("OK");
      }

      // أمر كتابة السكريبت
      if (input.startsWith("/script")) {
        const prompt = input.slice("/script".length).trim();

        if (!prompt) {
          await sendMessage(
            env,
            chatId,
            "اكتب /script وبعدها فكرة الفيديو."
          );
          return new Response("OK");
        }

        await generateScript(env, chatId, prompt);
        return new Response("OK");
      }

      // استقبال الرد على رسائل البوت
      const replyText = message.reply_to_message?.text || "";

      if (replyText.includes("خطة إنتاج مشهدًا بمشهد")) {
        await generateProduction(env, chatId, input);
        return new Response("OK");
      }

      if (
        replyText.includes("ابعت فكرة الفيديو") ||
        replyText.includes("اكتب فكرة الفيديو")
      ) {
        await generateScript(env, chatId, input);
        return new Response("OK");
      }

      await sendMessage(
        env,
        chatId,
        "أهلاً بك في Creator X 🚀\n\n" +
        "اكتب /start لعرض الخدمات.\n" +
        "اكتب /script لكتابة سكريبت.\n" +
        "اكتب /produce لإعداد خطة إنتاج الفيديو."
      );

      return new Response("OK");

    } catch (error) {
      console.error("TELEGRAM_ERROR_DETAILS", JSON.stringify({
        name: error?.name,
        message: error?.message,
        stack: error?.stack
      }));

      return new Response("OK");
    }
  }
};

// توليد السكريبت
async function generateScript(env, chatId, prompt) {
  await sendMessage(
    env,
    chatId,
    "⏳ جاري تجهيز السكريبت بالذكاء الاصطناعي..."
  );

  try {
    if (!env.AI) {
      throw new Error("Workers AI binding is missing");
    }

    const result = await env.AI.run(MODEL, {
      messages: [
        {
          role: "system",
          content:
            "أنت كاتب محتوى محترف في Creator X. " +
            "اكتب سكريبت فيديو احترافي باللهجة المصرية. " +
            "ابدأ بهوك قوي يجذب الانتباه، ثم مقدمة مشوقة، " +
            "ثم تسلسل واضح للأحداث، ثم خاتمة مؤثرة. " +
            "اجعل النص مناسبًا للتعليق الصوتي والتصوير. " +
            "أخرج السكريبت النهائي فقط دون شرح."
        },
        {
          role: "user",
          content: prompt
        }
      ],
      max_tokens: 1800,
      chat_template_kwargs: {
        enable_thinking: false
      }
    });

    const answer =
      result?.choices?.[0]?.message?.content ||
      result?.response ||
      result?.output_text;

    if (!answer || !String(answer).trim()) {
      throw new Error(
        "AI returned no final text: " +
        JSON.stringify(result).slice(0, 1500)
      );
    }

    await sendLongMessage(env, chatId, String(answer));

  } catch (error) {
    console.error("AI_ERROR_DETAILS", JSON.stringify({
      name: error?.name,
      message: error?.message,
      cause: error?.cause,
      stack: error?.stack
    }));

    await sendMessage(
      env,
      chatId,
      "⚠️ خطأ الذكاء الاصطناعي:\n" +
      String(error?.message || error).slice(0, 500)
    );
  }
}

// إعداد خطة إنتاج الفيديو مشهدًا بمشهد
async function generateProduction(env, chatId, prompt) {
  await sendMessage(
    env,
    chatId,
    "🎬 جاري تجهيز خطة الإنتاج والمشاهد..."
  );

  try {
    if (!env.AI) {
      throw new Error("Workers AI binding is missing");
    }

    const result = await env.AI.run(MODEL, {
      messages: [
        {
          role: "system",
          content:
            "أنت مخرج ومنتج محتوى وثائقي محترف في Creator X. " +
            "حوّل الفكرة أو السكريبت إلى ملف إنتاج عملي جاهز للتنفيذ، باللهجة المصرية. " +
            "اكتب بالعربية وبترتيب واضح:\n\n" +

            "1) عنوان جذاب ومدة مقترحة للفيديو.\n" +
            "2) ملخص الفكرة ورسالتها.\n" +
            "3) قائمة المشاهد مرقمة. لكل مشهد اكتب:\n" +
            "- مدة المشهد.\n" +
            "- وصف الصورة والكادر وحركة الكاميرا.\n" +
            "- نص التعليق الصوتي.\n" +
            "- النص الظاهر على الشاشة.\n" +
            "- المؤثرات الصوتية والموسيقى.\n" +
            "- الانتقال للمشهد التالي.\n\n" +

            "4) وصف بصري موحد للألوان والإضاءة والأسلوب.\n" +
            "5) اكتب prompt باللغة الإنجليزية لتوليد صورة أو لقطة لكل مشهد، " +
            "مع تجنب كتابة نصوص داخل الصورة.\n" +
            "6) قائمة الأصول المطلوبة: صور وفيديوهات أرشيفية ومؤثرات وموسيقى.\n" +
            "7) تعليمات المونتاج والإيقاع وتوقيت القطع.\n" +
            "8) تدقيق الحقائق: افصل الحقائق المعروفة عن النظريات، " +
            "ولا تخترع تواريخ أو أسماء أو اقتباسات أو مصادر. " +
            "إذا كانت المعلومة غير مؤكدة فاكتب (تحتاج تحققًا).\n\n" +

            "اجعل الخطة مفصلة وعملية وقابلة للتنفيذ. " +
            "لا تدّعِ أنك أنشأت ملف فيديو أو صورًا أو صوتًا؛ " +
            "المطلوب خطة إنتاج فقط."
        },
        {
          role: "user",
          content: prompt
        }
      ],
      max_tokens: 2400,
      chat_template_kwargs: {
        enable_thinking: false
      }
    });

    const answer =
      result?.choices?.[0]?.message?.content ||
      result?.response ||
      result?.output_text;

    if (!answer || !String(answer).trim()) {
      throw new Error(
        "AI returned no production plan: " +
        JSON.stringify(result).slice(0, 1200)
      );
    }

    await sendLongMessage(env, chatId, String(answer));

  } catch (error) {
    console.error("PRODUCTION_ERROR", error?.message || error);

    await sendMessage(
      env,
      chatId,
      "⚠️ تعذر تجهيز خطة الإنتاج:\n" +
      String(error?.message || error).slice(0, 400)
    );
  }
}

// تقسيم الرسائل الطويلة
async function sendLongMessage(env, chatId, text) {
  const chunks = text.match(/[\s\S]{1,3900}/g) || [
    "لم يصل النص."
  ];

  for (const chunk of chunks) {
    await sendMessage(env, chatId, chunk);
  }
}

// الاتصال بتليجرام
async function telegram(env, method, data) {
  if (!env.BOT_TOKEN) {
    throw new Error("BOT_TOKEN is missing");
  }

  const response = await fetch(
    `https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(data)
    }
  );

  const result = await response.json();

  if (!response.ok || !result.ok) {
    throw new Error(
      result.description || "Telegram API error"
    );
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
