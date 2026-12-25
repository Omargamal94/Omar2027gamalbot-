const GEMINI_MODEL = "gemini-3.5-flash-lite";
const QWEN_MODEL = "@cf/qwen/qwen3.8-27b";
const OPENAI_MODEL = "gpt-4.1-mini";
const GROQ_MODEL = "openai/gpt-oss-120b";

const MH_MODEL = "ltx-2.5";
const MH_SECONDS = 5;
const MH_RESOLUTION = "480p";
const MH_AUDIO = true;
const MH_DURATION_OPTIONS = [5, 4, 3, 2, 1];

export default {
  async fetch(request, env, ctx) {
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
        const isAdmin =
          env.CREATOR_X_ADMIN_ID &&
          String(chatId) === String(env.CREATOR_X_ADMIN_ID);

        await telegram(env, "answerCallbackQuery", {
          callback_query_id: q.id
        });

        if (!chatId) return new Response("OK");

        const data = q.data || "";

        if (data === "mh_cancel") {
          await telegram(env, "editMessageText", {
            chat_id: chatId,
            message_id: q.message.message_id,
            text: "تم الإلغاء. لم يتم إنشاء فيديو أو خصم رصيد."
          });
          return new Response("OK");
        }

        if (data === "mh_confirm") {
          if (!isAdmin) {
            await sendMessage(env, chatId, "هذا الإجراء للمدير فقط.");
            return new Response("OK");
          }

          const confirmationText = q.message?.text || "";

          const promptMatch = confirmationText.match(
            /الوصف:\n([\s\S]*?)\nالمدة:/
          );

          const costMatch = confirmationText.match(
            /التكلفة التقديرية: (\d+(?:\.\d+)?)/
          );

          const durationMatch = confirmationText.match(
            /المدة: (\d+) ثوانٍ/
          );

          const prompt = promptMatch?.[1]?.trim();
          const approvedCost = costMatch
            ? Number(costMatch[1])
            : NaN;

          const approvedSeconds = durationMatch
            ? Number(durationMatch[1])
            : NaN;

          if (!prompt ||
              !Number.isFinite(approvedCost) ||
              !Number.isInteger(approvedSeconds) ||
              !MH_DURATION_OPTIONS.includes(approvedSeconds)) {
            await sendMessage(
              env,
              chatId,
              "تعذر قراءة طلب التأكيد. لم يتم إنشاء الفيديو."
            );
            return new Response("OK");
          }

          try {
            const account = await checkMagicHourAccount(env);

            assertFreeOnlyAccount(account);

            const balance = Number(account.credits);

            if (!Number.isFinite(balance)) {
              throw new Error("تعذر التحقق من الرصيد الحالي.");
            }

            const estimate = await estimateMagicHourVideo(
              env,
              approvedSeconds
            );

            const currentCost = getEstimatedCredits(estimate);

            if (!Number.isFinite(currentCost) ||
                currentCost !== approvedCost) {
              throw new Error(
                "التكلفة تغيرت عن السعر الذي وافقت عليه. أرسل طلبًا جديدًا."
              );
            }

            if (balance < currentCost) {
              throw new Error(
                "الرصيد غير كافٍ. الرصيد الحالي: " +
                balance +
                " والتكلفة: " +
                currentCost
              );
            }

            await telegram(env, "editMessageText", {
              chat_id: chatId,
              message_id: q.message.message_id,
              text: "تم تأكيدك. جاري إرسال طلب الفيديو إلى Magic Hour..."
            });

            const result = await createMagicHourVideo(
              env,
              prompt,
              q.id,
              approvedSeconds
            );

            const projectId = result?.id;

            if (!projectId) {
              throw new Error(
                "لم يصل Project ID. راجع حساب Magic Hour قبل إعادة الطلب."
              );
            }

            await sendMessage(
              env,
              chatId,
              "✅ تم إرسال طلب الفيديو!\n\n" +
              "Project ID:\n" + projectId +
              "\n\nالمدة: " + approvedSeconds + " ثوانٍ" +
              "\nالتكلفة التي وافقت عليها: " + currentCost +
              " كريدت" +
              "\n\nلمتابعة الفيديو استخدم:\n" +
              "/mhstatus " + projectId +
              "\n\nالرصيد المخصوم حسب رد الخدمة: " +
              String(result.credits_charged ?? "راجع حسابك")
            );

          } catch (error) {
            await sendMessage(
              env,
              chatId,
              "⚠️ لم يكتمل طلب الفيديو:\n" +
              String(error.message).slice(0, 900)
            );
          }

          return new Response("OK");
        }


        if (data === "rf_confirm" || data === "ss_confirm") {
          if (!isAdmin) {
            await sendMessage(env, chatId, "هذا الإجراء للمدير فقط.");
            return new Response("OK");
          }
          const body = q.message?.text || "";
          const marker = "الوصف:\n";
          const start = body.indexOf(marker);
          const end = body.indexOf("\n\nتنبيه:", start);
          const prompt = start >= 0 ? body.slice(start + marker.length, end >= 0 ? end : undefined).trim() : "";
          if (!prompt) {
            await sendMessage(env, chatId, "تعذر قراءة الوصف. أرسل طلبًا جديدًا.");
            return new Response("OK");
          }
          await telegram(env, "editMessageText", {
            chat_id: chatId,
            message_id: q.message.message_id,
            text: data === "rf_confirm" ? "⏳ جاري إرسال طلب Renderful..." : "⏳ جاري إرسال طلب Shotstack Sandbox..."
          });
          try {
            if (data === "rf_confirm") {
              const result = await createRenderfulVideo(env, prompt);
              const id = result?.id || result?.generation_id || result?.data?.id;
              if (!id) throw new Error("Renderful لم يُرجع Generation ID: " + JSON.stringify(result).slice(0, 500));
              await sendMessage(env, chatId, "✅ تم إرسال طلب Renderful.\nGeneration ID: " + id + "\nللمتابعة: /rfstatus " + id);
            } else {
              const result = await createShotstackTitleVideo(env, prompt);
              const id = result?.response?.id || result?.id;
              if (!id) throw new Error("Shotstack لم يُرجع Render ID: " + JSON.stringify(result).slice(0, 500));
              await sendMessage(env, chatId, "✅ تم إرسال طلب Shotstack Sandbox.\nRender ID: " + id + "\nللمتابعة: /ssstatus " + id);
            }
          } catch (error) {
            await sendMessage(env, chatId, "⚠️ فشل إرسال طلب الفيديو:\n" + String(error.message).slice(0, 900));
          }
          return new Response("OK");
        }

        const prompts = {
          production:
            "🎬 ابعت فكرة الفيديو أو السكريبت لتحويله إلى خطة إنتاج.",
          script:
            "✍️ ابعت فكرة الفيديو أو الموضوع اللي عايز تحوله لسكريبت.",
          images:
            "🎨 توليد الصور يحتاج تفعيل وربط محرك الصور.",
          videos:
            "🎬 محركات الفيديو: /mhcreate لوصف الفيديو (Magic Hour)، /rfcreate لوصف الفيديو (Renderful)، /sscreate لنص فيديو عنوان (Shotstack Sandbox).",
          voice:
            "🎙️ ابعت النص الذي تريد تحويله إلى تعليق صوتي.",
          clone:
            "🧑‍💻 استنساخ الصوت يحتاج ربط خدمة متخصصة.",
          studio:
            "🎞️ الاستوديو الكامل قيد التطوير."
        };

        if (data === "production" ||
            data === "script" ||
            data === "voice") {
          await telegram(env, "sendMessage", {
            chat_id: chatId,
            text: prompts[data],
            reply_markup: {
              force_reply: true,
              selective: true
            }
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

      const isAdmin =
        env.CREATOR_X_ADMIN_ID &&
        String(chatId) === String(env.CREATOR_X_ADMIN_ID);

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
            "⚠️ فشل فحص Magic Hour:\n" + error.message
          );
        }

        return new Response("OK");
      }

      if (input === "/mhestimate") {
        if (!isAdmin) {
          await sendMessage(env, chatId, "هذا الأمر مخصص لمدير البوت فقط.");
          return new Response("OK");
        }

        await sendMessage(
          env,
          chatId,
          "🔎 بفحص الرصيد وتجربة مدد الفيديو من 5 إلى ثانية واحدة...\n" +
          "لن يتم إنشاء فيديو أو خصم رصيد."
        );

        try {
          const account = await checkMagicHourAccount(env);

          assertFreeOnlyAccount(account);

          const balance = Number(account.credits);

          if (!Number.isFinite(balance)) {
            throw new Error("تعذر قراءة رصيد الحساب.");
          }

          const choice = await findAffordableVideoSettings(
            env,
            balance
          );

          if (!choice) {
            await sendMessage(
              env,
              chatId,
              "❌ لا توجد مدة فيديو تناسب رصيدك الحالي.\n\n" +
              "الرصيد: " + balance + " كريدت\n" +
              "المدد التي تم اختبارها: 5 و4 و3 و2 و1 ثانية.\n" +
              "الدقة: " + MH_RESOLUTION + "\n" +
              "الصوت: مفعّل\n\n" +
              "لم يتم إنشاء فيديو أو خصم رصيد."
            );
          } else {
            await sendMessage(
              env,
              chatId,
              "✅ تم العثور على إعداد يناسب رصيدك!\n\n" +
              "المدة: " + choice.seconds + " ثوانٍ\n" +
              "الدقة: " + MH_RESOLUTION + "\n" +
              "النموذج: " + MH_MODEL + "\n" +
              "الصوت: مفعّل\n" +
              "التكلفة التقديرية: " + choice.credits + " كريدت\n" +
              "رصيدك الحالي: " + balance + " كريدت\n" +
              "المتبقي المتوقع: " + (balance - choice.credits) +
              " كريدت\n\n" +
              "لم يتم إنشاء فيديو أو خصم رصيد.\n" +
              "لإنشاء الفيديو استخدم /mhcreate متبوعًا بالوصف."
            );
          }
        } catch (error) {
          await sendMessage(
            env,
            chatId,
            "⚠️ تعذر حساب التكلفة:\n" + error.message +
            "\n\nلم يتم إنشاء فيديو أو خصم رصيد."
          );
        }

        return new Response("OK");
      }

      if (input.startsWith("/mhcreate")) {
        if (!isAdmin) {
          await sendMessage(env, chatId, "هذا الأمر مخصص لمدير البوت فقط.");
          return new Response("OK");
        }

        const prompt = input.slice("/mhcreate".length).trim();

        if (!prompt) {
          await sendMessage(
            env,
            chatId,
            "اكتب الأمر بهذا الشكل:\n\n" +
            "/mhcreate وصف الفيديو باللغة الإنجليزية أو العربية"
          );
          return new Response("OK");
        }

        if (prompt.length > 1800) {
          await sendMessage(
            env,
            chatId,
            "وصف الفيديو طويل جدًا. اختصره إلى 1800 حرف."
          );
          return new Response("OK");
        }

        try {
          const account = await checkMagicHourAccount(env);
          assertFreeOnlyAccount(account);

          const balance = Number(account.credits);

          if (!Number.isFinite(balance)) {
            throw new Error("تعذر قراءة رصيد الحساب.");
          }

          const choice = await findAffordableVideoSettings(
            env,
            balance
          );

          if (!choice) {
            throw new Error(
              "لا توجد مدة فيديو حتى ثانية واحدة تناسب رصيدك الحالي (" +
              balance +
              " كريدت). لم يتم إنشاء فيديو أو خصم رصيد."
            );
          }

          await telegram(env, "sendMessage", {
            chat_id: chatId,
            text:
              "🎬 مراجعة طلب إنشاء الفيديو\n\n" +
              "الوصف:\n" + prompt +
              "\nالمدة: " + choice.seconds + " ثوانٍ" +
              "\nالدقة: " + MH_RESOLUTION +
              "\nالنموذج: " + MH_MODEL +
              "\nالصوت: مفعّل" +
              "\nالتكلفة التقديرية: " + choice.credits +
              "\nالرصيد الحالي: " + balance +
              "\nAuto Reload: Disabled" +
              "\n\nهل توافق على إنشاء الفيديو وخصم الرصيد؟",
            reply_markup: {
              inline_keyboard: [[
                {
                  text: "✅ موافق على الإنشاء",
                  callback_data: "mh_confirm"
                },
                {
                  text: "❌ إلغاء",
                  callback_data: "mh_cancel"
                }
              ]]
            }
          });

        } catch (error) {
          await sendMessage(
            env,
            chatId,
            "⚠️ لم يتم إرسال طلب إنشاء الفيديو:\n" +
            error.message
          );
        }

        return new Response("OK");
      }

      const commandParts = input.trim().split(" ").filter(Boolean);

      if (commandParts[0]?.split("@")[0] === "/mhstatus") {
        if (!isAdmin) {
          await sendMessage(env, chatId, "هذا الأمر مخصص لمدير البوت فقط.");
          return new Response("OK");
        }

        const projectId = commandParts.slice(1).join(" ");

        if (!projectId) {
          await sendMessage(
            env,
            chatId,
            "اكتب الأمر هكذا:\n/mhstatus PROJECT_ID"
          );
          return new Response("OK");
        }

        try {
          const result = await getMagicHourVideoStatus(env, projectId);
          const videoUrl = findMagicHourVideoUrl(result);

          if (videoUrl) {
            try {
              await telegram(env, "sendVideo", {
                chat_id: chatId,
                video: videoUrl,
                caption: "🎬 فيديو Creator X جاهز"
              });
            } catch (sendError) {
              await sendMessage(
                env,
                chatId,
                "تعذر إرسال الفيديو كملف، هذا رابط المشاهدة:\n" + videoUrl
              );
            }
          } else {
            await sendMessage(env, chatId, formatMagicHourStatus(result));
          }
        } catch (error) {
          await sendMessage(
            env,
            chatId,
            "⚠️ تعذر فحص الفيديو:\n" + error.message
          );
        }

        return new Response("OK");
      }


      if (input === "/rfbalance" || input === "/rfmodels") {
        if (!isAdmin) {
          await sendMessage(env, chatId, "هذا الأمر مخصص لمدير البوت فقط.");
          return new Response("OK");
        }
        try {
          const path = input === "/rfbalance" ? "/account/balance" : "/models?type=text-to-video";
          const data = await renderfulRequest(env, "GET", path);
          await sendMessage(env, chatId, "✅ Renderful " + (input === "/rfbalance" ? "Balance" : "Text-to-Video Models") + ":\n" + JSON.stringify(data, null, 2).slice(0, 3500) + "\n\nلم يتم إنشاء فيديو أو خصم رصيد.");
        } catch (error) {
          await sendMessage(env, chatId, "⚠️ Renderful: " + error.message);
        }
        return new Response("OK");
      }

      if (input.startsWith("/rfcreate")) {
        if (!isAdmin) {
          await sendMessage(env, chatId, "هذا الأمر مخصص لمدير البوت فقط.");
          return new Response("OK");
        }
        const prompt = input.slice("/rfcreate".length).trim();
        if (!prompt) {
          await sendMessage(env, chatId, "اكتب: /rfcreate وصف الفيديو");
          return new Response("OK");
        }
        try {
          const models = await renderfulRequest(env, "GET", "/models?type=text-to-video");
          const list = models?.models || models?.data?.models || models?.data || [];
          const first = Array.isArray(list) ? list[0] : null;
          const model = typeof first === "string" ? first : (first?.id || first?.model || first?.model_id);
          if (!model) throw new Error("لم أستطع تحديد موديل text-to-video من قائمة Renderful. استخدم /rfmodels لمراجعة الموديلات.");
          await telegram(env, "sendMessage", {
            chat_id: chatId,
            text: "🎬 تأكيد إنشاء فيديو عبر Renderful\n\nالموديل: " + model + "\nالوصف:\n" + prompt + "\n\nتنبيه: تكلفة هذا الموديل غير مؤكدة من API؛ قد يخصم رصيدًا. لن يُرسل الطلب إلا بعد موافقتك.",
            reply_markup: { inline_keyboard: [[{ text: "✅ أوافق على الإرسال", callback_data: "rf_confirm" }, { text: "❌ إلغاء", callback_data: "mh_cancel" }]] }
          });
        } catch (error) {
          await sendMessage(env, chatId, "⚠️ تعذر تجهيز Renderful: " + error.message);
        }
        return new Response("OK");
      }

      if (input.startsWith("/rfstatus")) {
        if (!isAdmin) {
          await sendMessage(env, chatId, "هذا الأمر مخصص لمدير البوت فقط.");
          return new Response("OK");
        }
        const id = input.slice("/rfstatus".length).trim();
        if (!id) {
          await sendMessage(env, chatId, "اكتب: /rfstatus GENERATION_ID");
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
            "⚠️ فشل فحص Magic Hour:\n" + error.message
          );
        }

        return new Response("OK");
      }

      if (input === "/mhestimate") {
        if (!isAdmin) {
          await sendMessage(env, chatId, "هذا الأمر مخصص لمدير البوت فقط.");
          return new Response("OK");
        }

        await sendMessage(
          env,
          chatId,
          "🔎 بفحص الرصيد وتجربة مدد الفيديو من 5 إلى ثانية واحدة...\n" +
          "لن يتم إنشاء فيديو أو خصم رصيد."
        );

        try {
          const account = await checkMagicHourAccount(env);

          assertFreeOnlyAccount(account);

          const balance = Number(account.credits);

          if (!Number.isFinite(balance)) {
            throw new Error("تعذر قراءة رصيد الحساب.");
          }

          const choice = await findAffordableVideoSettings(
            env,
            balance
          );

          if (!choice) {
            await sendMessage(
              env,
              chatId,
              "❌ لا توجد مدة فيديو تناسب رصيدك الحالي.\n\n" +
              "الرصيد: " + balance + " كريدت\n" +
              "المدد التي تم اختبارها: 5 و4 و3 و2 و1 ثانية.\n" +
              "الدقة: " + MH_RESOLUTION + "\n" +
              "الصوت: مفعّل\n\n" +
              "لم يتم إنشاء فيديو أو خصم رصيد."
            );
          } else {
            await sendMessage(
              env,
              chatId,
              "✅ تم العثور على إعداد يناسب رصيدك!\n\n" +
              "المدة: " + choice.seconds + " ثوانٍ\n" +
              "الدقة: " + MH_RESOLUTION + "\n" +
              "النموذج: " + MH_MODEL + "\n" +
              "الصوت: مفعّل\n" +
              "التكلفة التقديرية: " + choice.credits + " كريدت\n" +
              "رصيدك الحالي: " + balance + " كريدت\n" +
              "المتبقي المتوقع: " + (balance - choice.credits) +
              " كريدت\n\n" +
              "لم يتم إنشاء فيديو أو خصم رصيد.\n" +
              "لإنشاء الفيديو استخدم /mhcreate متبوعًا بالوصف."
            );
          }
        } catch (error) {
          await sendMessage(
            env,
            chatId,
            "⚠️ تعذر حساب التكلفة:\n" + error.message +
            "\n\nلم يتم إنشاء فيديو أو خصم رصيد."
          );
        }

        return new Response("OK");
      }

      if (input.startsWith("/mhcreate")) {
        if (!isAdmin) {
          await sendMessage(env, chatId, "هذا الأمر مخصص لمدير البوت فقط.");
          return new Response("OK");
        }

        const prompt = input.slice("/mhcreate".length).trim();

        if (!prompt) {
          await sendMessage(
            env,
            chatId,
            "اكتب الأمر بهذا الشكل:\n\n" +
            "/mhcreate وصف الفيديو باللغة الإنجليزية أو العربية"
          );
          return new Response("OK");
        }

        if (prompt.length > 1800) {
          await sendMessage(
            env,
            chatId,
            "وصف الفيديو طويل جدًا. اختصره إلى 1800 حرف."
          );
          return new Response("OK");
        }

        try {
          const account = await checkMagicHourAccount(env);
          assertFreeOnlyAccount(account);

          const balance = Number(account.credits);

          if (!Number.isFinite(balance)) {
            throw new Error("تعذر قراءة رصيد الحساب.");
          }

          const choice = await findAffordableVideoSettings(
            env,
            balance
          );

          if (!choice) {
            throw new Error(
              "لا توجد مدة فيديو حتى ثانية واحدة تناسب رصيدك الحالي (" +
              balance +
              " كريدت). لم يتم إنشاء فيديو أو خصم رصيد."
            );
          }

          await telegram(env, "sendMessage", {
            chat_id: chatId,
            text:
              "🎬 مراجعة طلب إنشاء الفيديو\n\n" +
              "الوصف:\n" + prompt +
              "\nالمدة: " + choice.seconds + " ثوانٍ" +
              "\nالدقة: " + MH_RESOLUTION +
              "\nالنموذج: " + MH_MODEL +
              "\nالصوت: مفعّل" +
              "\nالتكلفة التقديرية: " + choice.credits +
              "\nالرصيد الحالي: " + balance +
              "\nAuto Reload: Disabled" +
              "\n\nهل توافق على إنشاء الفيديو وخصم الرصيد؟",
            reply_markup: {
              inline_keyboard: [[
                {
                  text: "✅ موافق على الإنشاء",
                  callback_data: "mh_confirm"
                },
                {
                  text: "❌ إلغاء",
                  callback_data: "mh_cancel"
                }
              ]]
            }
          });

        } catch (error) {
          await sendMessage(
            env,
            chatId,
            "⚠️ لم يتم إرسال طلب إنشاء الفيديو:\n" +
            error.message
          );
        }

        return new Response("OK");
      }

      const commandParts = input.trim().split(" ").filter(Boolean);

      if (commandParts[0]?.split("@")[0] === "/mhstatus") {
        if (!isAdmin) {
          await sendMessage(env, chatId, "هذا الأمر مخصص لمدير البوت فقط.");
          return new Response("OK");
        }

        const projectId = commandParts.slice(1).join(" ");

        if (!projectId) {
          await sendMessage(
            env,
            chatId,
            "اكتب الأمر هكذا:\n/mhstatus PROJECT_ID"
          );
          return new Response("OK");
        }

        try {
          const result = await getMagicHourVideoStatus(env, projectId);
          const videoUrl = findMagicHourVideoUrl(result);

          if (videoUrl) {
            try {
              await telegram(env, "sendVideo", {
                chat_id: chatId,
                video: videoUrl,
                caption: "🎬 فيديو Creator X جاهز"
              });
            } catch (sendError) {
              await sendMessage(
                env,
                chatId,
                "تعذر إرسال الفيديو كملف، هذا رابط المشاهدة:\n" + videoUrl
              );
            }
          } else {
            await sendMessage(env, chatId, formatMagicHourStatus(result));
          }
        } catch (error) {
          await sendMessage(
            env,
            chatId,
            "⚠️ تعذر فحص الفيديو:\n" + error.message
          );
        }

        return new Response("OK");
      }


      if (input === "/rfbalance" || input === "/rfmodels") {
        if (!isAdmin) {
          await sendMessage(env, chatId, "هذا الأمر مخصص لمدير البوت فقط.");
          return new Response("OK");
        }
        try {
          const path = input === "/rfbalance" ? "/account/balance" : "/models?type=text-to-video";
          const data = await renderfulRequest(env, "GET", path);
          await sendMessage(env, chatId, "✅ Renderful " + (input === "/rfbalance" ? "Balance" : "Text-to-Video Models") + ":\n" + JSON.stringify(data, null, 2).slice(0, 3500) + "\n\nلم يتم إنشاء فيديو أو خصم رصيد.");
        } catch (error) {
          await sendMessage(env, chatId, "⚠️ Renderful: " + error.message);
        }
        return new Response("OK");
      }

      if (input.startsWith("/rfcreate")) {
        if (!isAdmin) {
          await sendMessage(env, chatId, "هذا الأمر مخصص لمدير البوت فقط.");
          return new Response("OK");
        }
        const prompt = input.slice("/rfcreate".length).trim();
        if (!prompt) {
          await sendMessage(env, chatId, "اكتب: /rfcreate وصف الفيديو");
          return new Response("OK");
        }
        try {
          const models = await renderfulRequest(env, "GET", "/models?type=text-to-video");
          const list = models?.models || models?.data?.models || models?.data || [];
          const first = Array.isArray(list) ? list[0] : null;
          const model = typeof first === "string" ? first : (first?.id || first?.model || first?.model_id);
          if (!model) throw new Error("لم أستطع تحديد موديل text-to-video من قائمة Renderful. استخدم /rfmodels لمراجعة الموديلات.");
          await telegram(env, "sendMessage", {
            chat_id: chatId,
            text: "🎬 تأكيد إنشاء فيديو عبر Renderful\n\nالموديل: " + model + "\nالوصف:\n" + prompt + "\n\nتنبيه: تكلفة هذا الموديل غير مؤكدة من API؛ قد يخصم رصيدًا. لن يُرسل الطلب إلا بعد موافقتك.",
            reply_markup: { inline_keyboard: [[{ text: "✅ أوافق على الإرسال", callback_data: "rf_confirm" }, { text: "❌ إلغاء", callback_data: "mh_cancel" }]] }
          });
        } catch (error) {
          await sendMessage(env, chatId, "⚠️ تعذر تجهيز Renderful: " + error.message);
        }
        return new Response("OK");
      }

      if (input.startsWith("/rfstatus")) {
        if (!isAdmin) {
          await sendMessage(env, chatId, "هذا الأمر مخصص لمدير البوت فقط.");
          return new Response("OK");
        }
        const id = input.slice("/rfstatus".length).trim();
        if (!id) {
          await sendMessage(env, chatId, "اكتب: /rfstatus GENERATION_ID");
          return new Response("OK");
                  }
        try {
          const data = await renderfulRequest(env, "GET", "/generations/" + encodeURIComponent(id));
          const job = data?.data || data;
          const status = job?.status || "unknown";
          const output = Array.isArray(job?.outputs) ? job.outputs.find(x => typeof x === "string") || job.outputs.find(x => x?.url)?.url : (job?.output?.url || job?.video_url || job?.url);
          if (status === "completed" && output) {
            await telegram(env, "sendVideo", { chat_id: chatId, video: output, caption: "🎬 فيديو Renderful جاهز" });
          } else {
            await sendMessage(env, chatId, "🎬 Renderful\nID: " + id + "\nالحالة: " + status + "\n" + (job?.error ? "الخطأ: " + JSON.stringify(job.error) : "لم يكتمل الفيديو بعد."));
          }
        } catch (error) {
          await sendMessage(env, chatId, "⚠️ تعذر فحص Renderful: " + error.message);
        }
        return new Response("OK");
      }

      if (input.startsWith("/sscreate")) {
        if (!isAdmin) {
          await sendMessage(env, chatId, "هذا الأمر مخصص لمدير البوت فقط.");
          return new Response("OK");
        }
        const prompt = input.slice("/sscreate".length).trim();
        if (!prompt) {
          await sendMessage(env, chatId, "اكتب: /sscreate النص الذي يظهر على الفيديو");
          return new Response("OK");
        }
        await telegram(env, "sendMessage", {
          chat_id: chatId,
          text: "🎞️ تأكيد إنشاء فيديو عنوان عبر Shotstack Sandbox\n\nالوصف:\n" + prompt + "\n\nتنبيه: هذا ينشئ فيديو عنوان/بطاقة نصية مدته 8 ثوانٍ، وليس توليد مشاهد AI. بيئة Sandbox عادةً لا تخصم رصيدًا من عملية الرندر نفسها، لكن أي عناصر AI مدفوعة مستثناة. لن يُرسل الطلب إلا بعد موافقتك.",
          reply_markup: { inline_keyboard: [[{ text: "✅ أوافق على الإرسال", callback_data: "ss_confirm" }, { text: "❌ إلغاء", callback_data: "mh_cancel" }]] }
        });
        return new Response("OK");
      }

      if (input.startsWith("/ssstatus")) {
        if (!isAdmin) {
          await sendMessage(env, chatId, "هذا الأمر مخصص لمدير البوت فقط.");
          return new Response("OK");
        }
        const id = input.slice("/ssstatus".length).trim();
        if (!id) {
          await sendMessage(env, chatId, "اكتب: /ssstatus RENDER_ID");
          return new Response("OK");
        }
        try {
          const data = await shotstackRequest(env, "GET", "/render/" + encodeURIComponent(id));
          const job = data?.response || data;
          if (job?.status === "done" && job?.url) {
            await telegram(env, "sendVideo", { chat_id: chatId, video: job.url, caption: "🎬 فيديو Shotstack جاهز" });
          } else {
            await sendMessage(env, chatId, "🎞️ Shotstack\nID: " + id + "\nالحالة: " + (job?.status || "unknown") + "\n" + (job?.error || "لم يكتمل الفيديو بعد."));
          }
        } catch (error) {
          await sendMessage(env, chatId, "⚠️ تعذر فحص Shotstack: " + error.message);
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
              [
                { text: "🎞️ الاستوديو", callback_data: "studio" }
              ]
            ]
          }
        });

        return new Response("OK");
      }

      if (input.startsWith("/voice")) {
        const text = input.slice(6).trim();

        if (!text) {
          await sendMessage(
            env,
            chatId,
            "اكتب /voice ثم النص المراد تحويله إلى تعليق صوتي."
          );
        } else {
          ctx.waitUntil(
            generateVoice(env, chatId, text).catch(async error => {
              console.error("VOICE_BACKGROUND_ERROR", error);
              await sendMessage(env, chatId, "⚠️ خطأ في الصوت: " + error.message);
            })
          );
        }

        return new Response("OK");
      }

      if (input.startsWith("/script")) {
        const prompt = input.slice(7).trim();

        if (!prompt) {
          await sendMessage(env, chatId, "اكتب /script وبعدها فكرة الفيديو.");
        } else {
          ctx.waitUntil(
            generateScript(env, chatId, prompt).catch(async error => {
              console.error("SCRIPT_BACKGROUND_ERROR", error);
              await sendMessage(env, chatId, "⚠️ خطأ في السكريبت: " + error.message);
            })
          );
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
          ctx.waitUntil(
            generateProduction(env, chatId, prompt).catch(async error => {
              console.error("PRODUCTION_BACKGROUND_ERROR", error);
              await sendMessage(env, chatId, "⚠️ خطأ في الإنتاج: " + error.message);
            })
          );
        }

        return new Response("OK");
      }

      const replyText = message.reply_to_message?.text || "";

      if (replyText.includes("تحويله إلى تعليق صوتي")) {
        ctx.waitUntil(
          generateVoice(env, chatId, input).catch(async error => {
            console.error("VOICE_BACKGROUND_ERROR", error);
            await sendMessage(env, chatId, "⚠️ خطأ في الصوت: " + error.message);
          })
        );
        return new Response("OK");
      }

      if (replyText.includes("خطة إنتاج")) {
        ctx.waitUntil(
          generateProduction(env, chatId, input).catch(async error => {
            console.error("PRODUCTION_BACKGROUND_ERROR", error);
            await sendMessage(env, chatId, "⚠️ خطأ في الإنتاج: " + error.message);
          })
        );
        return new Response("OK");
      }

      if (replyText.includes("فكرة الفيديو") ||
          replyText.includes("الموضوع")) {
        ctx.waitUntil(
          generateScript(env, chatId, input).catch(async error => {
            console.error("SCRIPT_BACKGROUND_ERROR", error);
            await sendMessage(env, chatId, "⚠️ خطأ في السكريبت: " + error.message);
          })
        );
        return new Response("OK");
      }

      await sendMessage(
        env,
        chatId,
        "أهلاً بك في Creator X 🚀\n" +
        "اكتب /start لعرض الخدمات.\n" +
        "/script لكتابة سكريبت.\n" +
        "/voice لتحويل النص إلى تعليق صوتي.\n" +
        "/produce لإعداد خطة إنتاج.\n" +
        "/mhcheck لفحص حساب Magic Hour.\n" +
        "/mhestimate لتقدير تكلفة الفيديو حسب الرصيد.\n" +
        "/mhcreate وصف الفيديو لطلب إنشائه.\n" +
        "/mhstatus PROJECT_ID لمتابعة Magic Hour.\n" +
        "/rfbalance و /rfmodels لفحص Renderful.\n" +
        "/rfcreate وصف الفيديو ثم /rfstatus ID.\n" +
        "/sscreate نص العنوان ثم /ssstatus ID."
      );

      return new Response("OK");

    } catch (error) {
      console.error(
        "TELEGRAM_ERROR",
        error?.stack || error?.message || error
      );
      return new Response("OK");
    }
  }
};


async function renderfulRequest(env, method, path, body) {
  if (!env.RENDERFUL_API_KEY) throw new Error("RENDERFUL_API_KEY غير موجود في Cloudflare Secrets.");
  const response = await fetch("https://api.renderful.ai/api/v1" + path, {
    method,
    headers: {
      Authorization: "Bearer " + env.RENDERFUL_API_KEY,
      Accept: "application/json",
      "Content-Type": "application/json"
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(60000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.message || data?.error || "Renderful HTTP " + response.status);
  return data;
}

async function createRenderfulVideo(env, prompt) {
  const models = await renderfulRequest(env, "GET", "/models?type=text-to-video");
  const list = models?.models || models?.data?.models || models?.data || [];
  const first = Array.isArray(list) ? list[0] : null;
  const model = typeof first === "string" ? first : (first?.id || first?.model || first?.model_id);
  if (!model) throw new Error("لا يوجد موديل text-to-video متاح في Renderful.");
  return await renderfulRequest(env, "POST", "/generations", {
    type: "text-to-video",
    model,
    input: { prompt, aspect_ratio: "16:9", duration: 5 }
  });
}

async function shotstackRequest(env, method, path, body) {
  if (!env.SHOTSTACK_API_KEY) throw new Error("SHOTSTACK_API_KEY غير موجود في Cloudflare Secrets.");
  const response = await fetch("https://api.shotstack.io/edit/stage" + path, {
    method,
    headers: {
      "x-api-key": env.SHOTSTACK_API_KEY,
      Accept: "application/json",
      "Content-Type": "application/json"
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(60000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.message || data?.error || "Shotstack HTTP " + response.status);
  return data;
}

async function createShotstackTitleVideo(env, title) {
  return await shotstackRequest(env, "POST", "/render", {
    timeline: {
      background: "#101827",
      tracks: [{
        clips: [{
          asset: {
            type: "title",
            text: title.slice(0, 180),
            style: "minimal",
            size: "xlarge",
            position: "center"
          },
          start: 0,
          length: 8
        }]
      }]
    },
    output: {
      format: "mp4",
      resolution: "sd",
      aspectRatio: "16:9"
    }
  });
}
async function withTimeout(promise, ms, label = "operation") {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(label + " timeout after " + ms + "ms")), ms);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function generateWithAI(env, systemPrompt, prompt, maxTokens) {
  const errors = [];

  if (env.GEMINI_API_KEY) {
    try {
      const result = await generateGemini(env, systemPrompt, prompt, maxTokens);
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
        GROQ_MODEL,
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
      const result = await withTimeout(
        env.AI.run(QWEN_MODEL, {
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: prompt }
          ],
          max_tokens: maxTokens,
          chat_template_kwargs: { enable_thinking: false }
        }),
        45000,
        "Qwen"
      );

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
      }),
      signal: AbortSignal.timeout(25000)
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
    }),
    signal: AbortSignal.timeout(25000)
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
      env,
      chatId,
      "⚠️ خطأ في التوليد:\n" + error.message.slice(0, 700)
    );
  }
}

// ================================================
// Gemini TTS - التعليق الصوتي
// ================================================

async function generateVoice(env, chatId, text) {
  if (!env.GEMINI_API_KEY) {
    await sendMessage(
      env,
      chatId,
      "⚠️ مفتاح GEMINI_API_KEY غير موجود في Cloudflare Secrets."
    );
    return;
  }

  if (text.length > 3000) {
    await sendMessage(
      env,
      chatId,
      "النص طويل. قسّمه إلى مقاطع لا تتجاوز 3000 حرف."
    );
    return;
  }

  await sendMessage(env, chatId, "🎙️ جاري إنشاء التعليق الصوتي...");

  try {
    const response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/interactions",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": env.GEMINI_API_KEY
        },
        body: JSON.stringify({
          model: "gemini-3.8-flash-tts",
          input: [{
            type: "user_input",
            content: [{
              type: "text",
              text: text,
              annotations: [{
                type: "speech_metadata",
                style:
                  "Egyptian Arabic documentary narrator. " +
                  "Deep mature masculine voice, calm, mysterious, " +
                  "cinematic delivery, clear pronunciation, measured pace."
              }]
            }]
          }],
          response_format: {
            type: "audio"
          },
          generation_config: {
            speech_config: [
              {
                voice: env.GEMINI_TTS_VOICE || "Algenib"
              }
            ]
          }
        }),
        signal: AbortSignal.timeout(60000)
      }
    );

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new Error(
        data?.error?.message || "Gemini TTS HTTP " + response.status
      );
    }

    const audioData = data?.steps
      ?.filter(step => step.type === "model_output")
      ?.flatMap(step => step.content || [])
      ?.filter(item => item.type === "audio")
      ?.at(-1)?.data;

    if (!audioData) {
      throw new Error("Gemini لم يُرجع ملفًا صوتيًا.");
    }

    const binary = atob(audioData);
    const bytes = new Uint8Array(binary.length);

    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }

    const form = new FormData();
    form.append("chat_id", String(chatId));
    form.append("title", "Creator X Voiceover");
    form.append("performer", "Creator X");
    form.append(
      "audio",
      new Blob([bytes], { type: "audio/wav" }),
      "creator-x-voice.wav"
    );

    const sent = await fetch(
      "https://api.telegram.org/bot" +
      env.BOT_TOKEN +
      "/sendAudio",
      {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(60000)
      }
    );

    const sentData = await sent.json().catch(() => ({}));

    if (!sent.ok || !sentData.ok) {
      throw new Error(
        sentData.description || "تعذر إرسال الملف الصوتي."
      );
    }

    await sendMessage(
      env,
      chatId,
      "✅ تم إنشاء التعليق الصوتي وإرساله كملف WAV."
    );

  } catch (error) {
    console.error("VOICE_ERROR", error);

    await sendMessage(
      env,
      chatId,
      "⚠️ تعذر إنشاء الصوت:\n" +
      String(error.message).slice(0, 800)
    );
  }
}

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
      String(error.message).slice(0, 800)
    );
  }
}

async function sendLongMessage(env, chatId, text) {
  const chunks = text.match(/[\s\S]{1,3900}/g) || ["لم يصل النص."];

  for (const chunk of chunks) {
    await sendMessage(env, chatId, chunk);
  }
}

// ================================================
// Telegram API
// ================================================

async function telegram(env, method, data) {
  if (!env.BOT_TOKEN) {
    throw new Error("BOT_TOKEN is missing");
  }

  const response = await fetch(
    `https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(25000)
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

// ================================================
// Magic Hour
// ================================================

function findMagicHourVideoUrl(value, depth = 0) {
  if (!value || depth > 8) return null;

  if (typeof value === "string") {
    const lower = value.toLowerCase();
    const isVideo = [".mp4", ".mov", ".webm"].some(ext =>
      lower.includes(ext)
    );

    return (value.startsWith("https://") ||
            value.startsWith("http://")) && isVideo
      ? value
      : null;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findMagicHourVideoUrl(item, depth + 1);
      if (found) return found;
    }
    return null;
  }

  if (typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (/video|download|output|url/i.test(key)) {
        const found = findMagicHourVideoUrl(item, depth + 1);
        if (found) return found;
      }
    }

    for (const item of Object.values(value)) {
      const found = findMagicHourVideoUrl(item, depth + 1);
      if (found) return found;
    }
  }

  return null;
}

async function checkMagicHourAccount(env) {
  if (!env.MAGIC_HOUR_API_KEY) {
    throw new Error(
      "MAGIC_HOUR_API_KEY غير موجود في Cloudflare Secrets"
    );
  }

  const response = await fetch("https://api.magichour.ai/v1/account", {
    method: "GET",
    headers: {
      Authorization: `Bearer ${env.MAGIC_HOUR_API_KEY}`,
      Accept: "application/json"
    },
    signal: AbortSignal.timeout(25000)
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
      data?.autoReload ??
      null
  };
}

async function estimateMagicHourVideo(env, seconds = MH_SECONDS) {
  if (!env.MAGIC_HOUR_API_KEY) {
    throw new Error("MAGIC_HOUR_API_KEY غير موجود");
  }

  const url = new URL(
    "https://api.magichour.ai/v1/estimate/video"
  );

  url.searchParams.set("tool", "text-to-video");
  url.searchParams.set("end_seconds", String(seconds));
  url.searchParams.set("model", MH_MODEL);
  url.searchParams.set("resolution", MH_RESOLUTION);
  url.searchParams.set("audio", String(MH_AUDIO));

  const response = await fetch(url.toString(), {
    method: "GET",
    headers: {
      Authorization: `Bearer ${env.MAGIC_HOUR_API_KEY}`,
      Accept: "application/json"
    },
    signal: AbortSignal.timeout(25000)
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      data?.message || data?.error || `HTTP ${response.status}`
    );
  }

  return data;
}

function getEstimatedCredits(data) {
  const candidates = [
    data?.estimated_credits,
    data?.credits,
    data?.estimate?.estimated_credits,
    data?.data?.estimated_credits
  ];

  for (const value of candidates) {
    const number = Number(value);

    if (Number.isFinite(number) && number > 0) {
      return number;
    }
  }

  return NaN;
}

async function findAffordableVideoSettings(env, balance) {
  if (!Number.isFinite(balance) || balance <= 0) {
    return null;
  }

  for (const seconds of MH_DURATION_OPTIONS) {
    const estimate = await estimateMagicHourVideo(env, seconds);
    const credits = getEstimatedCredits(estimate);

    if (Number.isFinite(credits) &&
        credits > 0 &&
        credits <= balance) {
      return {
        seconds,
        credits
      };
    }
  }

  return null;
}

function isAutoReloadDisabled(value) {
  return [
    "disabled",
    "false",
    "off",
    "no",
    "0"
  ].includes(String(value ?? "").trim().toLowerCase());
}

function assertFreeOnlyAccount(account) {
  const tier = String(account?.tier ?? "").trim().toLowerCase();

  if (tier !== "free" && tier !== "free plan") {
    throw new Error(
      "حماية الميزانية: لم يتم تأكيد أن حساب Magic Hour على الخطة المجانية. لن يتم إنشاء فيديو أو خصم رصيد."
    );
  }

  if (!isAutoReloadDisabled(account?.autoReload)) {
    throw new Error(
      "حماية الميزانية: Auto Reload ليس Disabled بشكل مؤكد. لن يتم إنشاء فيديو أو خصم رصيد."
    );
  }
}

async function createMagicHourVideo(
  env,
  prompt,
  idempotencyKey,
  seconds = MH_SECONDS
) {
  if (!env.MAGIC_HOUR_API_KEY) {
    throw new Error("MAGIC_HOUR_API_KEY غير موجود");
  }

  const response = await fetch(
    "https://api.magichour.ai/v1/text-to-video",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.MAGIC_HOUR_API_KEY}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        "Idempotency-Key": String(idempotencyKey)
      },
      body: JSON.stringify({
        end_seconds: seconds,
        style: {
          prompt
        },
        aspect_ratio: "16:9",
        audio: MH_AUDIO,
        model: MH_MODEL,
        name: "Creator X video",
        resolution: MH_RESOLUTION
      }),
      signal: AbortSignal.timeout(60000)
    }
  );

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      data?.message ||
      data?.error ||
      `Magic Hour HTTP ${response.status}`
    );
  }

  return data;
}

async function getMagicHourVideoStatus(env, projectId) {
  const response = await fetch(
    "https://api.magichour.ai/v1/video-projects/" +
    encodeURIComponent(projectId),
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${env.MAGIC_HOUR_API_KEY}`,
        Accept: "application/json"
      },
      signal: AbortSignal.timeout(25000)
    }
  );

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      data?.message ||
      data?.error ||
      `Magic Hour HTTP ${response.status}`
    );
  }

  return data;
}

function formatMagicHourStatus(data) {
  const project = data?.project || data?.data || data;

  const status =
    project?.status ||
    project?.state ||
    "غير معروف";

  const id =
    project?.id ||
    project?.project_id ||
    "غير متاح";

  const credits =
    project?.credits_charged ??
    "غير متاح";

  const downloads =
    project?.downloads ||
    data?.downloads ||
    {};

  let videoUrl =
    project?.video_url ||
    project?.download_url ||
    null;

  if (!videoUrl && typeof downloads === "string") {
    videoUrl = downloads;
  }

  if (!videoUrl && Array.isArray(downloads)) {
    videoUrl =
      downloads.find(item => typeof item === "string") ||
      downloads.find(item => item?.url)?.url ||
      null;
  }

  if (!videoUrl && downloads && typeof downloads === "object") {
    videoUrl =
      Object.values(downloads).find(
        item => typeof item === "string" &&
          item.startsWith("https://")
      ) ||
      Object.values(downloads).find(item => item?.url)?.url ||
      null;
  }

  let text =
    "🎬 حالة فيديو Creator X\n\n" +
    "Project ID: " + id + "\n" +
    "الحالة: " + status + "\n" +
    "الرصيد المستخدم: " + credits;

  if (videoUrl) {
    text += "\n\nرابط الفيديو:\n" + videoUrl;
  } else if (status === "complete") {
    text += "\n\nاكتمل الفيديو، لكن لم يصل رابط التنزيل في الاستجابة.";
  } else {
    text += "\n\nالفيديو لم يكتمل بعد. افحص نفس Project ID لاحقًا.";
  }

  return text;
}
