
import os
from telegram import Update, InlineKeyboardButton, InlineKeyboardMarkup
from telegram.ext import (
    Application,
    CommandHandler,
    CallbackQueryHandler,
    ContextTypes
)

TOKEN = os.environ.get("BOT_TOKEN")

async def start(update: Update, context: ContextTypes.DEFAULT_TYPE):
    keyboard = [
        [
            InlineKeyboardButton("🎨 توليد الصور | Images", callback_data="images"),
            InlineKeyboardButton("🎬 توليد الفيديو | Videos", callback_data="videos")
        ],
        [
            InlineKeyboardButton("🎙️ التعليق الصوتي | Voice", callback_data="voice"),
            InlineKeyboardButton("🧑‍💻 استنساخ صوتي | Clone", callback_data="clone")
        ],
        [
            InlineKeyboardButton("✍️ كتابة سكريبت | Script", callback_data="script"),
            InlineKeyboardButton("🎞️ صناعة فيديو كامل | Studio", callback_data="studio")
        ]
    ]

    await update.message.reply_text(
        "🚀 أهلاً بك في Creator X!\n\n"
        "استوديو الإبداع بالذكاء الاصطناعي.\n"
        "Your personal AI creative studio.\n\n"
        "اختر الخدمة التي تريد استخدامها:",
        reply_markup=InlineKeyboardMarkup(keyboard)
    )

async def menu(update: Update, context: ContextTypes.DEFAULT_TYPE):
    query = update.callback_query
    await query.answer()

    messages = {
        "images": "🎨 قسم توليد الصور قيد التجهيز.",
        "videos": "🎬 قسم توليد الفيديو قيد التجهيز.",
        "voice": "🎙️ قسم التعليق الصوتي قيد التجهيز.",
        "clone": "🧑‍💻 قسم استنساخ الصوت قيد التجهيز.",
        "script": "✍️ قسم كتابة السكريبت قيد التجهيز.",
        "studio": "🎞️ الاستوديو الكامل قيد التجهيز."
    }

    await query.message.reply_text(
        messages.get(query.data, "مرحباً بك في Creator X!")
    )

def main():
    if not TOKEN:
        raise RuntimeError("BOT_TOKEN is missing!")

    app = Application.builder().token(TOKEN).build()
    app.add_handler(CommandHandler("start", start))
    app.add_handler(CallbackQueryHandler(menu))
    app.run_polling()

if __name__ == "__main__":
    main()
