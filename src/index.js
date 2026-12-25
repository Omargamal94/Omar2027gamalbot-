
if (input === "/mhcheck") {
  if (
    !env.CREATOR_X_ADMIN_ID ||
    String(chatId) !== String(env.CREATOR_X_ADMIN_ID)
  ) {
    await sendMessage(env, chatId, "هذا الأمر مخصص لمدير البوت فقط.");
    return new Response("OK");
  }

  await sendMessage(
    env,
    chatId,
    "🔎 جاري فحص Magic Hour بدون إنشاء فيديو أو خصم رصيد..."
  );

  try {
    const result = await checkMagicHourAccount(env);

    await sendMessage(
      env,
      chatId,
      "✅ نتيجة الفحص\n" +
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
