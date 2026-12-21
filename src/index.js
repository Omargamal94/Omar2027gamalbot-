
const MODEL = "@cf/qwen/qwen3.8-27b";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return new Response("Creator X is alive 🚀");
    }

    if (url.pathname !== "/telegram" || request.method !== "POST") {
      return new Response("Not found", { status: 404 });
    }

    const secret = request.headers.get(
      "X-Telegram-Bot-Api-Secret-Token"
    );

    if (!env.WEBHOOK_SECRET || secret !== env.WEBHOOK_SECRET) {
      return new Response("Unauthorized", { status: 401 });
    }

    try {
      const update = await request.json();

      if (update.callback_query) {
        const q = update.callback_query;
        await telegram(env, "answerCallbackQuery", {
          callback_query_id: q.id
        });

        const chatId = q.message.chat.id;

        if (q.data === "script") {
          await telegram(env, "sendMessage", {
            chat_id: chatId,
            text: "✍️ ابعتلي موضوع الفيديو أو الفكرة، وهجهزلك سكريبت احترافي."
          });
        } else {
          const names = {
            images: "🎨 توليد الصور",
            videos: "🎬 توليد الفيديو",
            voice: "🎙️ التعليق الصوتي",
            clone: "🧑‍💻 استنساخ الصوت",
            studio: "🎞️ الاستوديو الكامل"
          };

          await telegram(env, "sendMessage", {
            chat_id: chatId,
            text: `${names[q.data] || "الخدمة"} قيد التجهيز. 🚀`
          });
        }

        return new Response("OK");
      }

      const message = update.message;
      if (!message || !message.text) {
        return new Response("OK");
      }

      const chatId = message.chat.id;
      const input = message.text.trim();

      if (input === "/start" || input === "/menu") {
        await telegram(env, "sendMessage", {
          chat_id: chatId,
          text:
            "🚀 أهلاً بك في Creator X!\n\n" +
            "استوديو صناعة المحتوى بالذكاء الاصطناعي.\n" +
            "Your AI Creative Studio.\n\n" +
            "اختار الخدمة:",
          reply_markup: {
            inline_keyboard: [
              [
                { text: "🎨 الصور | Images", callback_data: "images" },
                { text: "🎬 الفيديو | Videos", callback_data: "videos" }
              ],
              [
                { text: "🎙️ الصوت | Voice", callback_data: "voice" },
                { text: "🧑‍💻 استنساخ الصوت", callback_data: "clone" }
              ],
              [
                { text: "✍️ كتابة سكريبت | Script", callback_data: "script" },
                { text: "🎞️ الاستوديو | Studio", callback_data: "studio" }
              ]
            ]
          }
        });

        return new Response("OK");
      }

      if (input.startsWith("/script")) {
        const prompt = input.replace(/^\/script\s*/, "");

        if (!prompt) {
          await telegram(env, "sendMessage", {
            chat_id: chatId,
            text: "اكتب /script ثم موضوع الفيديو أو فكرته."
          });
          return new Response("OK");
        }

        await telegram(env, "sendMessage", {
          chat_id: chatId,
          text: "⏳ جاري تجهيز السكريبت..."
        });

        const result = await env.AI.run(MODEL, {
          messages: [
            {
              role: "system",
              content:
                "أنت كاتب محتوى محترف في Creator X. " +
                "اكتب سكريبتات جذابة ومبتكرة باللهجة المصرية عند طلب العربية، " +
                "مع افتتاحية قوية وتسلسل مشوق وخاتمة مناسبة."
            },
            {
              role: "user",
              content: prompt
            }
          ]
        });

        const answer =
          result.response ||
          result.output ||
          "لم أتمكن من إنشاء السكريبت.";

        await telegram(env, "sendMessage", {
          chat_id: chatId,
          text: String(answer).slice(0, 4000)
        });

        return new Response("OK");
      }

      await telegram(env, "sendMessage", {
        chat_id: chatId,
        text: "لإنشاء سكريبت، اكتب:\n/script ثم اكتب فكرتك.\n\nأو استخدم /start لعرض القائمة."
      });

      return new Response("OK");

    } catch (error) {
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

  if (!response.ok) {
    throw new Error("Telegram API error");
  }

  return response.json();
}
