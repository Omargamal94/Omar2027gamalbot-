
const MODEL = "@cf/meta/llama-3.1-8b-instruct";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return new Response("Creator X is alive 🚀");
    }

    // Register Telegram webhook
    if (url.pathname === "/setup-webhook") {
      if (!env.WEBHOOK_SECRET || url.searchParams.get("key") !== env.WEBHOOK_SECRET) {
        return new Response("Unauthorized", { status: 401 });
      }

      const result = await telegram(env, "setWebhook", {
        url: `${url.origin}/telegram`,
        secret_token: env.WEBHOOK_SECRET,
        allowed_updates: ["message", "callback_query"]
      });

      return Response.json(result);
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

      if (update.callback_query) {
        const q = update.callback_query;
        const chatId = q.message?.chat?.id;

        await telegram(env, "answerCallbackQuery", {
          callback_query_id: q.id
        });

        if (chatId) {
          const messages = {
            script: "✍️ ابعتلي فكرة الفيديو وهجهزلك سكريبت.",
            images: "🎨 خدمة الصور قيد التجهيز.",
            videos: "🎬 خدمة الفيديو قيد التجهيز.",
            voice: "🎙️ خدمة الصوت قيد التجهيز.",
            clone: "🧑‍💻 خدمة استنساخ الصوت قيد التجهيز.",
            studio: "🎞️ الاستوديو الكامل قيد التجهيز."
          };

          await sendMessage(
            env,
            chatId,
            messages[q.data] || "الخدمة قيد التجهيز."
          );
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
                { text: "🎞️ الاستوديو", callback_data: "studio" }
              ]
            ]
          }
        });

        return new Response("OK");
      }

      if (input.startsWith("/script")) {
        const prompt = input.replace(/^\/script\s*/, "");

        if (!prompt) {
          await sendMessage(
            env,
            chatId,
            "اكتب /script ثم موضوع الفيديو أو فكرته."
          );
          return new Response("OK");
        }

        await sendMessage(env, chatId, "⏳ جاري تجهيز السكريبت...");

        const result = await env.AI.run(MODEL, {
          messages: [
            {
              role: "system",
              content:
                "أنت كاتب محتوى محترف في Creator X. " +
                "اكتب سكريبتات جذابة باللهجة المصرية، " +
                "بافتتاحية قوية وتسلسل مشوق وخاتمة مؤثرة."
            },
            { role: "user", content: prompt }
          ]
        });

        const answer =
          result.response ||
          result.output ||
          "لم أتمكن من إنشاء السكريبت.";

        await sendMessage(env, chatId, String(answer).slice(0, 4000));
        return new Response("OK");
      }

      await sendMessage(
        env,
        chatId,
        "أهلاً بك في Creator X 🚀\nاكتب /start للقائمة أو /script ثم فكرتك."
      );

      return new Response("OK");

    } catch (error) {
      console.error("Creator X error:", error);
      return new Response("Internal error", { status: 500 });
    }
  }
};

async function telegram(env, method, data) {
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

async function sendMessage(env, chatId, text) {
  return telegram(env, "sendMessage", {
    chat_id: chatId,
    text
  });
}
